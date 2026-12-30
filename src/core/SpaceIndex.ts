import { type App, type CachedMetadata, type TAbstractFile, TFile, TFolder, getAllTags } from 'obsidian';
import type {
	FilterGroup,
	PropertyDescriptor,
	PropertyType,
	SpaceConfig,
	SpaceSourceConfig,
	TimeScope,
	VaultRecord,
} from '../types';
import { daysBetweenInclusive, extractDate, formatDateUTC, isStrictDateString, toNumber } from './DateUtils';
import { isRecordFavorite } from './FavoritesUtils';
import { curioExtensions } from './ExtensionRegistry';
import { evaluateFormula, FormulaEngine } from './FormulaEngine';
import { QueryEngine } from './QueryEngine';
import { type BatchPropertyOp, SpaceMutationQueue } from './SpaceMutationQueue';
import { lookupWikilinkProperty } from './WikilinkResolver';
import { safeStr } from './utils';

export type { BatchPropertyOp } from './SpaceMutationQueue';

export const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp|gif|avif|svg)$/i;
const COVER_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif)$/i;
const MD_EXT_RE = /\.md$/i;
const LOOKUP_FN_RE = /\blookup\s*\(/;
const MAX_SCOPED_CACHE = 64;
const MAX_IMAGE_SRC_CACHE = 4096;
const MAX_EXCERPT_CACHE = 1000;
const EMPTY_STRING_ARRAY: readonly string[] = [];

export interface CacheFileMetrics {
	words: number;
	readingMin: number;
	headings: number;
	embeds: number;
	tasks: number;
	tasksDone: number;
	tasksOpen: number;
	cover: string;
}

export interface CleanMarkdownExcerpt {
	excerpt: string;
	exactWords: number;
}

/**
 * Computes zero-disk-I/O virtual file metrics directly from Obsidian's in-memory `CachedMetadata`
 * and `TFile.stat`. Safe to run synchronously across 10,000+ notes during Space indexing.
 */
export function extractCacheFileMetrics(
	file: TFile,
	fileCache: CachedMetadata | null | undefined,
): CacheFileMetrics {
	const headings = fileCache?.headings?.length ?? 0;
	const embedsArr = fileCache?.embeds ?? [];
	const embeds = embedsArr.length;

	let tasks = 0;
	let tasksDone = 0;
	const listItems = fileCache?.listItems;
	if (listItems) {
		for (let i = 0; i < listItems.length; i++) {
			const item = listItems[i];
			if (typeof item.task === 'string') {
				tasks++;
				if (item.task !== ' ') tasksDone++;
			}
		}
	}
	const tasksOpen = tasks - tasksDone;

	let cover = '';
	for (let i = 0; i < embedsArr.length; i++) {
		const rawLink = embedsArr[i]?.link;
		if (typeof rawLink !== 'string' || !rawLink) continue;
		const target = rawLink.split(/[|#]/)[0].trim();
		if (COVER_IMAGE_EXT_RE.test(target)) {
			cover = `[[${rawLink}]]`;
			break;
		}
	}

	const fmEnd = fileCache?.frontmatterPosition?.end?.offset ?? 0;
	const bodyBytes = Math.max(0, (file.stat?.size ?? 0) - fmEnd);
	const words = bodyBytes > 0 ? Math.max(1, Math.round(bodyBytes / 5.8)) : 0;
	const readingMin = words > 0 ? Math.max(1, Math.round(words / 220)) : 0;

	return {
		words,
		readingMin,
		headings,
		embeds,
		tasks,
		tasksDone,
		tasksOpen,
		cover,
	};
}

/**
 * Strips YAML frontmatter, fenced code blocks, embeds, and markdown formatting to produce a clean
 * plain-text excerpt (truncated on a word boundary) and an exact body word count.
 */
export function extractCleanMarkdownExcerpt(
	rawMarkdown: string,
	maxLen = 160,
): CleanMarkdownExcerpt {
	if (!rawMarkdown) return { excerpt: '', exactWords: 0 };

	let text = rawMarkdown.replace(/^\uFEFF?---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/, '');
	text = text.replace(/```[\s\S]*?```/g, ' ');
	text = text.replace(/~~~[\s\S]*?~~~/g, ' ');
	text = text.replace(/!\[\[[^\]]*\]\]/g, ' ');
	text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
	text = text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
	text = text.replace(/\[\[([^\]]+)\]\]/g, '$1');
	text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
	text = text.replace(/^[ \t]*(?:>[ \t]?)+/gm, '');
	text = text.replace(/^[ \t]*#{1,6}[ \t]+/gm, '');
	text = text.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[^\]]\][ \t]*/gm, '');
	text = text.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '');
	text = text.replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '');
	text = text.replace(/`([^`]+)`/g, '$1');
	text = text.replace(/`/g, '');
	text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, '$1');
	text = text.replace(/\*\*([^*\n]+)\*\*/g, '$1');
	text = text.replace(/\*([^*\n]+)\*/g, '$1');
	text = text.replace(/~~([^~\n]+)~~/g, '$1');
	text = text.replace(/(^|[^\w])___([^_\n]+)___(?=[^\w]|$)/g, '$1$2');
	text = text.replace(/(^|[^\w])__([^_\n]+)__(?=[^\w]|$)/g, '$1$2');
	text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, '$1$2');

	const cleaned = text.replace(/\s+/g, ' ').trim();
	const exactWords = cleaned ? cleaned.split(/\s+/).length : 0;

	if (maxLen <= 0 || !cleaned) {
		return { excerpt: '', exactWords };
	}
	if (cleaned.length <= maxLen) {
		return { excerpt: cleaned, exactWords };
	}
	if (maxLen === 1) {
		return { excerpt: '…', exactWords };
	}

	const limit = maxLen - 1;
	let slice = cleaned.slice(0, limit);
	if (cleaned[limit] !== ' ') {
		const lastSpace = slice.lastIndexOf(' ');
		if (lastSpace > 0) {
			slice = slice.slice(0, lastSpace);
		}
	}
	return { excerpt: `${slice.trimEnd()}…`, exactWords };
}

interface LinkGraphSnapshot {
	resolvedRef: Record<string, Record<string, number>> | null;
	sourceCount: number;
	incoming: Map<string, number>;
	outgoing: Map<string, number>;
	reverseBacklinks: Map<string, string[]>;
}

function computeFormulasSignature(formulas?: Record<string, string>): string {
	if (!formulas) return '';
	const entries = Object.entries(formulas);
	if (entries.length === 0) return '';
	let sig = '';
	for (let i = 0; i < entries.length; i++) {
		sig += `${entries[i][0]}=${entries[i][1]}\0`;
	}
	return sig;
}

function buildSchemaMap(
	baseSchema: readonly PropertyDescriptor[],
	formulas?: Record<string, string>,
): Map<string, PropertyDescriptor> {
	const map = new Map<string, PropertyDescriptor>();
	for (let i = 0; i < baseSchema.length; i++) {
		map.set(baseSchema[i].key, baseSchema[i]);
	}
	if (formulas) {
		for (const [name, expr] of Object.entries(formulas)) {
			const key = `formula.${name}`;
			map.set(key, {
				key,
				kind: 'formula',
				type: 'number',
				coverage: 1,
				sampleValues: [],
				formulaExpr: expr,
			});
		}
	}
	return map;
}

/**
 * Single O(Links) pass over `metadataCache.resolvedLinks` producing distinct incoming/outgoing
 * resolved-link counts and reverse incoming-backlink source arrays per file path (self-links excluded).
 */
function buildLinkGraph(app: App): LinkGraphSnapshot {
	const incoming = new Map<string, number>();
	const outgoing = new Map<string, number>();
	const reverseBacklinks = new Map<string, string[]>();
	const resolved = (app.metadataCache as { resolvedLinks?: Record<string, Record<string, number>> } | undefined)?.resolvedLinks;
	if (!resolved || typeof resolved !== 'object') {
		return { resolvedRef: null, sourceCount: 0, incoming, outgoing, reverseBacklinks };
	}
	const sources = Object.keys(resolved);
	for (let i = 0; i < sources.length; i++) {
		const source = sources[i];
		const targets = resolved[source];
		if (!targets) continue;
		let out = 0;
		for (const target of Object.keys(targets)) {
			if (target === source) continue;
			out++;
			incoming.set(target, (incoming.get(target) ?? 0) + 1);
			let rev = reverseBacklinks.get(target);
			if (!rev) {
				rev = [];
				reverseBacklinks.set(target, rev);
			}
			rev.push(source);
		}
		if (out > 0) outgoing.set(source, out);
	}
	return { resolvedRef: resolved, sourceCount: sources.length, incoming, outgoing, reverseBacklinks };
}

interface FieldStatsAccumulator {
	typeCounts: Map<PropertyType, number>;
	nonEmptyCount: number;
	uniq: Set<string>;
	sampleValues: string[];
}

interface CachedSpaceData {
	space: SpaceConfig;
	records: VaultRecord[];
	byPath: Map<string, VaultRecord>;
	schema: PropertyDescriptor[];
	schemaKeys: Set<string>;
	schemaByKey: Map<string, PropertyDescriptor>;
	schemaByKeyFormulasSig: string;
	timestamp: number;
	sourceMode: SpaceConfig['source']['mode'];
	folderPrefixes: string[];
	excludePrefixes: string[];
	hasLookupFormula: boolean;
	hasExtraFilters: boolean;
	hasAddonFields: boolean;
}

export type FileChangeStatus = 'none' | 'quiet' | 'changed';

/** Normalizes a vault folder path by trimming whitespace, unifying separators, and stripping outer slashes. */
export function normalizeFolderPath(raw: string): string {
	return raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/**
 * Resolves the active source values for a Space (supporting both multi-value `source.values`
 * and legacy single-value `source.value` / `source.propertyValue` configurations).
 * Returns normalized, deduplicated, non-empty strings preserving first-seen casing.
 */
export function resolveSourceValues(source: SpaceSourceConfig): string[] {
	const rawList: string[] = source.values && source.values.length > 0
		? source.values
		: source.mode === 'property'
			? (() => {
				const fallback = (
					source.propertyValue
					?? (source.value && source.value.includes('=')
						? source.value.split('=').slice(1).join('=')
						: '')
				).trim();
				return fallback ? [fallback] : [];
			})()
			: (source.value?.trim() ? [source.value.trim()] : []);

	const seen = new Set<string>();
	const out: string[] = [];
	for (let i = 0; i < rawList.length; i++) {
		const raw = rawList[i];
		if (typeof raw !== 'string') continue;
		let clean: string;
		if (source.mode === 'folder') {
			clean = normalizeFolderPath(raw);
		} else if (source.mode === 'tag') {
			const trimmed = raw.trim();
			if (!trimmed || trimmed === '#') continue;
			clean = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
		} else {
			clean = raw.trim();
		}
		if (!clean) continue;
		const key = clean.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(clean);
	}
	return out;
}

/**
 * Checks whether a vault file/folder path falls under any excluded folder prefix
 * (exact match or nested child path, case-insensitive).
 */
export function isPathExcluded(filePath: string, excludeFolders?: string[]): boolean {
	if (!filePath || !excludeFolders || excludeFolders.length === 0) return false;
	const normFile = normalizeFolderPath(filePath).toLowerCase();
	if (!normFile) return false;
	for (let i = 0; i < excludeFolders.length; i++) {
		const raw = excludeFolders[i];
		if (typeof raw !== 'string') continue;
		const clean = normalizeFolderPath(raw).toLowerCase();
		if (!clean) continue;
		if (normFile === clean || normFile.startsWith(`${clean}/`)) {
			return true;
		}
	}
	return false;
}

function isNormalizedPathExcluded(normLowerPath: string, excludePrefixes: readonly string[]): boolean {
	if (!normLowerPath || excludePrefixes.length === 0) return false;
	for (let i = 0; i < excludePrefixes.length; i++) {
		const ex = excludePrefixes[i];
		if (!ex) continue;
		const bare = ex.endsWith('/') ? ex.slice(0, -1) : ex;
		if (normLowerPath === bare || normLowerPath.startsWith(`${bare}/`)) {
			return true;
		}
	}
	return false;
}

function matchesSpaceFolder(
	filePath: string,
	folderPrefixes: readonly string[],
	excludePrefixes: readonly string[],
): boolean {
	if (!filePath) return false;
	const norm = normalizeFolderPath(filePath).toLowerCase();
	if (!norm) return false;
	if (isNormalizedPathExcluded(norm, excludePrefixes)) return false;
	if (folderPrefixes.length === 0) return true;
	for (let i = 0; i < folderPrefixes.length; i++) {
		const fp = folderPrefixes[i];
		if (!fp) continue;
		const bare = fp.endsWith('/') ? fp.slice(0, -1) : fp;
		if (norm === bare || norm.startsWith(`${bare}/`)) {
			return true;
		}
	}
	return false;
}

export function hasActiveFilterGroup(group?: FilterGroup | null): group is FilterGroup {
	if (!group) return false;
	if (group.rules.some(r => Boolean(r.property))) return true;
	if (group.groups?.some(g => hasActiveFilterGroup(g))) return true;
	return false;
}

/**
 * Live Space Indexer & Auto-Schema Discovery Engine.
 * - Matches notes by Folder, Tag, or Property (zero hardcoded domain assumptions)
 * - Extracts 3-tier Obsidian Bases properties: Note frontmatter, File metadata, and Formula definitions
 * - Caches parsed records per Space and invalidates cleanly on vault/metadata changes
 */
export class SpaceIndex {
	private cache = new Map<string, CachedSpaceData>();
	private scopedCache = new Map<string, VaultRecord[]>();
	private imageSrcCache = new Map<string, string | null>();
	private excerptCache = new Map<string, { mtime: number; excerpt: string; exactWords: number }>();
	private mutations: SpaceMutationQueue;
	private linkGraphCache: LinkGraphSnapshot | null = null;
	private version = 0;

	constructor(private app: App) {
		this.mutations = new SpaceMutationQueue(this.app, {
			getCachedSpaces: () => this.cache.values(),
			onMutationCommitted: () => {
				this.linkGraphCache = null;
				this.scopedCache.clear();
				this.version++;
			},
		});
		FormulaEngine.setDefaultLookupResolver((linkValue, targetProp, sourcePath) =>
			lookupWikilinkProperty(this.app, linkValue, targetProp, sourcePath),
		);
	}

	/** Evaluates a formula expression against a record with strict read-only wikilink lookup resolution. */
	evaluateRecordFormula(expression: string, record: VaultRecord): unknown {
		return evaluateFormula(expression, record, {
			resolveLookup: (linkValue, targetProp) =>
				lookupWikilinkProperty(this.app, linkValue, targetProp, record.filePath),
		});
	}

	/**
	 * Returns a cached snapshot of resolved vault link counts and reverse incoming backlinks.
	 * Invalidated automatically whenever markdown metadata or vault structure changes.
	 */
	private getLinkGraph(): LinkGraphSnapshot {
		const resolved = (this.app.metadataCache as { resolvedLinks?: Record<string, Record<string, number>> } | undefined)?.resolvedLinks ?? null;
		if (this.linkGraphCache && this.linkGraphCache.resolvedRef === resolved) {
			if (this.linkGraphCache.sourceCount > 0) {
				return this.linkGraphCache;
			}
			// O(1) check whether an initially empty resolvedLinks map has since been populated
			let hasAnySource = false;
			if (resolved) {
				for (const sourceKey in resolved) {
					if (Object.prototype.hasOwnProperty.call(resolved, sourceKey)) {
						hasAnySource = true;
						break;
					}
				}
			}
			if (!hasAnySource) return this.linkGraphCache;
		}
		this.linkGraphCache = buildLinkGraph(this.app);
		return this.linkGraphCache;
	}

	/**
	 * O(1) lookup of source file paths linking to `targetPath` (self-links excluded),
	 * backed by `SpaceIndex`'s metadata-invalidated reverse backlinks cache.
	 */
	getIncomingBacklinkSources(targetPath: string): readonly string[] {
		if (!targetPath) return EMPTY_STRING_ARRAY;
		return this.getLinkGraph().reverseBacklinks.get(targetPath) ?? EMPTY_STRING_ARRAY;
	}

	/**
	 * Safely updates a single frontmatter property on a vault note via a per-file serialized
	 * `fileManager.processFrontMatter` queue and optimistically syncs cached Space records & schema
	 * so cover badges, Side Inspector, and Library inline edits reflect changes in 0ms without races.
	 */
	updateNoteProperty(
		filePath: string,
		key: string,
		nextValue: unknown,
		opts?: { quiet?: boolean },
	): Promise<boolean> {
		return this.mutations.updateNoteProperty(filePath, key, nextValue, opts);
	}

	/**
	 * Batch-updates a single frontmatter property across multiple notes with bounded concurrency (5),
	 * per-file write serialization, YAML key-order preservation (`fm[key] = null`, never `delete`),
	 * post-resolve 6000ms echo suppression, in-place cache mutation, and a single final `scopedCache.clear()` + `version++`.
	 */
	batchUpdateNoteProperty(
		filePaths: string[],
		key: string,
		op: BatchPropertyOp,
		opts?: { onProgress?: (done: number, total: number) => void },
	): Promise<{ updated: number; failed: number }> {
		return this.mutations.batchUpdateNoteProperty(filePaths, key, op, opts);
	}

	/**
	 * Locates which Curio Space owns a given vault markdown file path.
	 * Searches already-cached Spaces first; when `spaces` is provided, lazily checks
	 * uncached configured Spaces so cross-space wikilink jumps always resolve accurately.
	 */
	findNoteByPath(
		filePath: string,
		spaces?: readonly SpaceConfig[],
	): { spaceId: string; item: VaultRecord } | null {
		if (!filePath) return null;
		if (spaces) {
			for (const space of spaces) {
				const cached = this.cache.get(space.id);
				if (!cached) continue;
				const match = cached.byPath.get(filePath);
				if (match) return { spaceId: space.id, item: match };
			}
			for (const space of spaces) {
				if (this.cache.has(space.id)) continue;
				const indexed = this.ensureIndexed(space);
				const match = indexed.byPath.get(filePath);
				if (match) return { spaceId: space.id, item: match };
			}
			return null;
		}
		for (const [spaceId, entry] of this.cache.entries()) {
			const match = entry.byPath.get(filePath);
			if (match) return { spaceId, item: match };
		}
		return null;
	}

	getVersion(): number {
		return this.version;
	}

	invalidate(spaceId?: string): void {
		this.version++;
		this.scopedCache.clear();
		this.linkGraphCache = null;
		if (spaceId) this.cache.delete(spaceId);
		else {
			this.cache.clear();
			this.imageSrcCache.clear();
			this.excerptCache.clear();
		}
	}

	/**
	 * Lazily reads and caches a clean plain-text excerpt for a single note (keyed by mtime, bounded FIFO to 1,000 entries),
	 * and refines `file.words` / `file.readingMin` in-place on any cached `VaultRecord` for `filePath`.
	 */
	async getNoteExcerpt(filePath: string): Promise<string> {
		if (!filePath) return '';
		const file = this.app.vault.getAbstractFileByPath(filePath);
		if (!(file instanceof TFile)) return '';

		const mtime = file.stat?.mtime ?? 0;
		const applyRefinedWords = (exactWords: number): void => {
			const readingMin = exactWords > 0 ? Math.max(1, Math.round(exactWords / 220)) : 0;
			for (const entry of this.cache.values()) {
				const rec = entry.byPath.get(filePath);
				if (rec) {
					rec.fileFields['file.words'] = exactWords;
					rec.fileFields['file.readingMin'] = readingMin;
				}
			}
		};

		const cached = this.excerptCache.get(filePath);
		if (cached && cached.mtime === mtime) {
			applyRefinedWords(cached.exactWords);
			return cached.excerpt;
		}

		let raw: string;
		try {
			raw = await this.app.vault.cachedRead(file);
		} catch {
			return '';
		}

		const { excerpt, exactWords } = extractCleanMarkdownExcerpt(raw);
		if (this.excerptCache.size >= MAX_EXCERPT_CACHE && !this.excerptCache.has(filePath)) {
			const oldest = this.excerptCache.keys().next().value;
			if (oldest !== undefined) this.excerptCache.delete(oldest);
		}
		this.excerptCache.set(filePath, { mtime, excerpt, exactWords });
		applyRefinedWords(exactWords);
		return excerpt;
	}

	/** Invalidates cached Space records & scoped queries while preserving resolved cover `imageSrcCache`. */
	invalidateRecordsOnly(spaceId?: string): void {
		this.version++;
		this.scopedCache.clear();
		this.linkGraphCache = null;
		if (spaceId) this.cache.delete(spaceId);
		else this.cache.clear();
	}

	private matchesSourceFile(space: SpaceConfig, file: TFile, fileCache: CachedMetadata | null): boolean {
		const { mode, value, propertyKey, excludeFolders } = space.source;
		if (isPathExcluded(file.path, excludeFolders)) return false;

		if (mode === 'folder') {
			const folders = resolveSourceValues(space.source);
			if (folders.length === 0) return true;
			const normFile = normalizeFolderPath(file.path).toLowerCase();
			const normParent = file.parent?.path ? normalizeFolderPath(file.parent.path).toLowerCase() : '';
			return folders.some(clean => {
				const low = clean.toLowerCase();
				return normFile === low || normFile.startsWith(`${low}/`) || normParent === low;
			});
		}

		if (mode === 'tag') {
			const rawTags = resolveSourceValues(space.source);
			if (rawTags.length === 0 || !fileCache) return false;
			const normalizedTags = rawTags.map(tg => (tg.startsWith('#') ? tg : `#${tg}`).toLowerCase());
			const tags = getAllTags(fileCache) ?? [];
			return tags.some(tg => {
				const low = tg.toLowerCase();
				return normalizedTags.some(nt => low === nt || low.startsWith(`${nt}/`));
			});
		}

		const pKey = (propertyKey ?? value?.split('=')[0] ?? '').trim();
		if (!pKey) return false;
		const fm = fileCache?.frontmatter;
		if (!fm || !(pKey in fm)) return false;
		const targetVals = resolveSourceValues(space.source).map(v => v.toLowerCase());
		if (targetVals.length === 0) {
			const rawVal: unknown = fm[pKey];
			if (rawVal === null || rawVal === undefined || rawVal === '') return false;
			if (Array.isArray(rawVal)) return rawVal.length > 0;
			return true;
		}
		const actual: unknown = fm[pKey];
		if (Array.isArray(actual)) {
			return actual.some(v => targetVals.includes(safeStr(v).trim().toLowerCase()));
		}
		return targetVals.includes(safeStr(actual).trim().toLowerCase());
	}

	/**
	 * Attempts an O(1) in-place patch of a single cached markdown record when its frontmatter changes,
	 * including tag, property, and extra-filter Spaces when membership is unchanged.
	 * Returns `'patched'` on in-place update, `'unchanged'` when the file is outside the Space,
	 * or `'evict'` when membership or schema changed and full re-indexing is required.
	 */
	private tryPatchCachedRecord(entry: CachedSpaceData, file: TFile): 'patched' | 'unchanged' | 'evict' {
		const existing = entry.byPath.get(file.path);
		const fileCache = this.app.metadataCache.getFileCache(file);
		const matchesSrc = this.matchesSourceFile(entry.space, file, fileCache);

		if (!existing) {
			if (!matchesSrc) return 'unchanged';
			if (!entry.hasExtraFilters) return 'evict';
			const fm = fileCache?.frontmatter ?? {};
			const fields: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(fm)) {
				if (k === 'position') continue;
				fields[k] = v;
			}
			const allTags = fileCache ? (getAllTags(fileCache) ?? []) : [];
			const metrics = extractCacheFileMetrics(file, fileCache);
			const candidate: VaultRecord = {
				filePath: file.path,
				basename: file.basename,
				title: (typeof fm['title'] === 'string' && fm['title'].trim()) ? fm['title'].trim() : file.basename,
				fields,
				fileFields: {
					'file.name': file.basename,
					'file.folder': file.parent?.path ?? '',
					'file.path': file.path,
					'file.ext': file.extension,
					'file.size': file.stat.size,
					'file.ctime': formatDateUTC(new Date(file.stat.ctime)),
					'file.mtime': formatDateUTC(new Date(file.stat.mtime)),
					'file.tags': Array.from(new Set(allTags)),
					'file.links': fileCache?.links?.length ?? 0,
					'file.words': metrics.words,
					'file.readingMin': metrics.readingMin,
					'file.headings': metrics.headings,
					'file.embeds': metrics.embeds,
					'file.tasks': metrics.tasks,
					'file.tasksDone': metrics.tasksDone,
					'file.tasksOpen': metrics.tasksOpen,
					'file.cover': metrics.cover,
				},
			};
			const passesExtra = QueryEngine.filterRecords([candidate], {
				globalFilters: entry.space.source.extraFilters,
				formulas: entry.space.formulas,
			}).length > 0;
			return passesExtra ? 'evict' : 'unchanged';
		}

		if (!matchesSrc) return 'evict';

		const fm = fileCache?.frontmatter ?? {};
		const nextFields: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(fm)) {
			if (k === 'position') continue;
			if (!entry.schemaKeys.has(k)) {
				return 'evict';
			}
			nextFields[k] = v;
		}

		const allTags = fileCache ? (getAllTags(fileCache) ?? []) : [];
		const metrics = extractCacheFileMetrics(file, fileCache);
		const nextTitle = (typeof fm['title'] === 'string' && fm['title'].trim()) ? fm['title'].trim() : file.basename;
		const nextFileFields: Record<string, unknown> = {
			...existing.fileFields,
			'file.size': file.stat.size,
			'file.mtime': formatDateUTC(new Date(file.stat.mtime)),
			'file.tags': Array.from(new Set(allTags)),
			'file.links': fileCache?.links?.length ?? 0,
			'file.words': metrics.words,
			'file.readingMin': metrics.readingMin,
			'file.headings': metrics.headings,
			'file.embeds': metrics.embeds,
			'file.tasks': metrics.tasks,
			'file.tasksDone': metrics.tasksDone,
			'file.tasksOpen': metrics.tasksOpen,
			'file.cover': metrics.cover,
		};

		if (entry.hasExtraFilters) {
			const candidate: VaultRecord = {
				...existing,
				title: nextTitle,
				fields: nextFields,
				fileFields: nextFileFields,
			};
			const stillPasses = QueryEngine.filterRecords([candidate], {
				globalFilters: entry.space.source.extraFilters,
				formulas: entry.space.formulas,
			}).length > 0;
			if (!stillPasses) return 'evict';
		}

		existing.fields = nextFields;
		existing.title = nextTitle;
		existing.fileFields = nextFileFields;
		existing.fileFields['file.favorite'] = isRecordFavorite(entry.space, existing);

		if (entry.hasAddonFields) {
			const providers = curioExtensions.getRecordFieldsFor(entry.space, entry.records);
			const nextAddon: Record<string, unknown> = {};
			for (const provider of providers) {
				try {
					const resolved = provider.resolve(existing, entry.space);
					if (!resolved) continue;
					for (const [k, v] of Object.entries(resolved)) {
						if (v !== undefined && v !== null && v !== '') nextAddon[k] = v;
					}
				} catch { /* isolate faulty addon field provider */ }
			}
			existing.addonFields = Object.keys(nextAddon).length > 0 ? nextAddon : undefined;
		}

		entry.timestamp = Date.now();
		return 'patched';
	}

	/**
	 * Targeted file-level cache maintenance with O(1) incremental patching for in-place frontmatter edits:
	 * - Returns `'none'` when no cached Space or image was affected.
	 * - Returns `'quiet'` when the change is the echo of Curio's own optimistic Cover Badge edit (no full grid flash!).
	 * - Returns `'changed'` when views should schedule a debounced external refresh.
	 */
	handleFileChange(file?: TAbstractFile, oldPath?: string, kind: 'changed' | 'create' | 'delete' | 'rename' = 'changed'): FileChangeStatus {
		if (!file && !oldPath) {
			this.invalidate();
			return 'changed';
		}

		const newPath = file?.path ?? '';
		const prevPath = oldPath ?? '';
		const isImage = (newPath !== '' && IMAGE_EXT_RE.test(newPath))
			|| (prevPath !== '' && IMAGE_EXT_RE.test(prevPath));
		const isMd = (newPath !== '' && MD_EXT_RE.test(newPath))
			|| (prevPath !== '' && MD_EXT_RE.test(prevPath));

		let changed = false;
		let membershipMayHaveChanged = false;

		if (isImage) {
			const newNorm = newPath.replace(/^\/+/, '').toLowerCase();
			const prevNorm = prevPath.replace(/^\/+/, '').toLowerCase();
			const newBase = newNorm.split('/').pop() ?? '';
			const prevBase = prevNorm.split('/').pop() ?? '';
			let imageRelevant = false;
			for (const [k, v] of this.imageSrcCache.entries()) {
				// Strip wikilink brackets/aliases (e.g. "[[covers/dune.jpg|200]]" -> "covers/dune.jpg")
				const kClean = k.replace(/^!?\[\[/, '').replace(/\]\]$/, '').split('|')[0].trim().replace(/^\/+/, '').toLowerCase();
				if (
					(newBase && (kClean === newNorm || kClean === newBase || kClean.endsWith(`/${newBase}`)))
					|| (prevBase && (kClean === prevNorm || kClean === prevBase || kClean.endsWith(`/${prevBase}`)))
					|| (v === null && (kind === 'create' || kind === 'rename'))
				) {
					this.imageSrcCache.delete(k);
					imageRelevant = true;
				}
			}
			if (imageRelevant) {
				changed = true;
			}
		}

		const isQuietSelfWrite = this.mutations.consumeQuietSelfWrite(newPath, kind, oldPath);

		if (isMd) {
			this.linkGraphCache = null;
			const normNew = newPath.replace(/^\/+/, '');
			const normPrev = prevPath.replace(/^\/+/, '');
			const canPatchInPlace = kind === 'changed' && !oldPath && file instanceof TFile;
			for (const [spaceId, entry] of this.cache.entries()) {
				if (canPatchInPlace) {
					const patchResult = this.tryPatchCachedRecord(entry, file);
					if (patchResult === 'patched') {
						changed = true;
						continue;
					}
					if (patchResult === 'unchanged') {
						if (entry.hasLookupFormula) changed = true;
						continue;
					}
					this.cache.delete(spaceId);
					changed = true;
					membershipMayHaveChanged = true;
					continue;
				}
				if (entry.sourceMode !== 'folder') {
					const normNewLower = normalizeFolderPath(normNew).toLowerCase();
					const normPrevLower = normalizeFolderPath(normPrev).toLowerCase();
					const newExcluded = normNewLower !== '' && isNormalizedPathExcluded(normNewLower, entry.excludePrefixes);
					const prevExcluded = normPrevLower !== '' && isNormalizedPathExcluded(normPrevLower, entry.excludePrefixes);
					const affectsSpace = (normNewLower !== '' && !newExcluded)
						|| (normPrevLower !== '' && !prevExcluded)
						|| (normNewLower === '' && normPrevLower === '');
					if (affectsSpace) {
						this.cache.delete(spaceId);
						changed = true;
						membershipMayHaveChanged = true;
					} else if (entry.hasLookupFormula) {
						changed = true;
					}
				} else if (
					matchesSpaceFolder(normNew, entry.folderPrefixes, entry.excludePrefixes)
					|| matchesSpaceFolder(normPrev, entry.folderPrefixes, entry.excludePrefixes)
				) {
					this.cache.delete(spaceId);
					changed = true;
					if (entry.hasExtraFilters) membershipMayHaveChanged = true;
				} else if (entry.hasLookupFormula) {
					changed = true;
				}
			}
		}

		if (changed) {
			this.version++;
			this.scopedCache.clear();
		}
		if (!changed) return 'none';
		return (isQuietSelfWrite && !membershipMayHaveChanged) ? 'quiet' : 'changed';
	}

	/**
	 * Targeted invalidation for a single vault/metadata file event (backwards-compatible boolean wrapper).
	 */
	invalidateFile(file?: TAbstractFile, oldPath?: string): boolean {
		return this.handleFileChange(file, oldPath, oldPath ? 'rename' : 'changed') !== 'none';
	}

	/**
	 * Lightweight matched-file count for draft/saved Spaces (e.g. Space Wizard preview).
	 * Uses identical source & extraFilter rules without running schema discovery,
	 * mutating `this.cache`, or bumping `this.version`.
	 */
	countMatchedFiles(space: SpaceConfig): number {
		const files = this.matchSourceFiles(space);
		const extraFilters = space.source.extraFilters;
		if (!hasActiveFilterGroup(extraFilters)) {
			return files.length;
		}
		const linkCounts = this.getLinkGraph();
		const rawRecords = new Array<VaultRecord>(files.length);
		for (let i = 0; i < files.length; i++) {
			const file = files[i];
			const fileCache = this.app.metadataCache.getFileCache(file);
			const fm = fileCache?.frontmatter ?? {};
			const fields: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(fm)) {
				if (k === 'position') continue;
				fields[k] = v;
			}
			const allTags = fileCache ? (getAllTags(fileCache) ?? []) : [];
			const outLinks = fileCache?.links?.length ?? 0;
			const metrics = extractCacheFileMetrics(file, fileCache);
			rawRecords[i] = {
				filePath: file.path,
				basename: file.basename,
				title: (typeof fm['title'] === 'string' && fm['title'].trim()) ? fm['title'].trim() : file.basename,
				fields,
				fileFields: {
					'file.name': file.basename,
					'file.folder': file.parent?.path ?? '',
					'file.path': file.path,
					'file.ext': file.extension,
					'file.size': file.stat.size,
					'file.ctime': formatDateUTC(new Date(file.stat.ctime)),
					'file.mtime': formatDateUTC(new Date(file.stat.mtime)),
					'file.tags': Array.from(new Set(allTags)),
					'file.links': outLinks,
					'file.backlinks': linkCounts.incoming.get(file.path) ?? 0,
					'file.outlinks': linkCounts.outgoing.get(file.path) ?? 0,
					'file.words': metrics.words,
					'file.readingMin': metrics.readingMin,
					'file.headings': metrics.headings,
					'file.embeds': metrics.embeds,
					'file.tasks': metrics.tasks,
					'file.tasksDone': metrics.tasksDone,
					'file.tasksOpen': metrics.tasksOpen,
					'file.cover': metrics.cover,
				},
			};
		}
		return QueryEngine.filterRecords(rawRecords, {
			globalFilters: extraFilters,
			formulas: space.formulas,
		}).length;
	}

	/** Returns all records matching a Space's source + global filters (unscoped by time). */
	getBaseRecords(space: SpaceConfig): VaultRecord[] {
		return this.ensureIndexed(space).records;
	}

	/** Returns the live auto-discovered 3-tier schema (Note + File + Formula properties). */
	getSchema(space: SpaceConfig): PropertyDescriptor[] {
		const baseSchema = this.ensureIndexed(space).schema;
		const formulaEntries: PropertyDescriptor[] = Object.entries(space.formulas ?? {}).map(
			([name, expr]) => ({
				key: `formula.${name}`,
				kind: 'formula',
				type: 'number',
				coverage: 1,
				sampleValues: [],
				formulaExpr: expr,
			}),
		);
		return [...baseSchema, ...formulaEntries];
	}

	/**
	 * Returns a cached `Map<key, PropertyDescriptor>` for the Space's 3-tier schema
	 * (Note + Addon + File + Formula), rebuilt automatically whenever schema or `space.formulas` change.
	 */
	getSchemaMap(space: SpaceConfig): Map<string, PropertyDescriptor> {
		const data = this.ensureIndexed(space);
		const sig = computeFormulasSignature(space.formulas);
		if (sig !== data.schemaByKeyFormulasSig) {
			data.schemaByKey = buildSchemaMap(data.schema, space.formulas);
			data.schemaByKeyFormulasSig = sig;
		}
		return data.schemaByKey;
	}

	/** Returns Space records filtered by active TimeScope (library / year / month) with date-range proration. */
	getScopedRecords(
		space: SpaceConfig,
		scope: TimeScope,
		year: number,
		month: number,
	): VaultRecord[] {
		const all = this.getBaseRecords(space);
		if (scope === 'library') return all;

		const primaryDateKey = space.roles.primaryDate;
		const startDateKey = space.roles.rangeStartDate;
		const periodRule = space.roles.periodFilter;

		// Never fall back silently to file.ctime (causes all notes created this year to flood Year scope);
		// when no date role is configured yet, return all records while DashboardPane surfaces a clickable prompt.
		if (!primaryDateKey && !startDateKey) {
			return all;
		}

		const dateField = periodRule?.property
			? `${primaryDateKey ?? ''}|${startDateKey ?? ''}|${periodRule.property}:${periodRule.operator}:${periodRule.value ?? ''}`
			: (startDateKey ? `${primaryDateKey ?? ''}|${startDateKey}` : (primaryDateKey ?? ''));
		const scopedKey = `${space.id}|${this.version}|${scope}|${year}|${month}|${dateField}`;
		const cachedScoped = this.scopedCache.get(scopedKey);
		if (cachedScoped) return cachedScoped;

		const out: VaultRecord[] = [];
		const compiledPeriodRule = periodRule && periodRule.property
			? QueryEngine.compileRule(periodRule)
			: null;
		const periodStart = scope === 'year'
			? Date.UTC(year, 0, 1)
			: Date.UTC(year, month - 1, 1);
		const periodEnd = scope === 'year'
			? Date.UTC(year, 11, 31)
			: Date.UTC(year, month, 0);

		for (const rec of all) {
			// Optional period inclusion rule (e.g. where played is true)
			if (compiledPeriodRule) {
				if (!QueryEngine.matchesCompiledRule(rec, compiledPeriodRule, space.formulas)) continue;
			}

			const endRaw = primaryDateKey
				? (primaryDateKey.startsWith('file.') ? rec.fileFields[primaryDateKey] : rec.fields[primaryDateKey])
				: undefined;
			const startRaw = startDateKey
				? (startDateKey.startsWith('file.') ? rec.fileFields[startDateKey] : rec.fields[startDateKey])
				: undefined;

			const dEnd = extractDate(endRaw);
			const dStart = extractDate(startRaw);
			if (!dEnd && !dStart) continue;

			if (dStart && dEnd && dStart.getTime() <= dEnd.getTime()) {
				const sTime = dStart.getTime();
				const eTime = dEnd.getTime();
				const ovStart = Math.max(sTime, periodStart);
				const ovEnd = Math.min(eTime, periodEnd);
				if (ovStart > ovEnd) continue;

				const totalDays = daysBetweenInclusive(dStart, dEnd);
				const ovDays = daysBetweenInclusive(new Date(ovStart), new Date(ovEnd));
				const factor = totalDays > 1 ? Math.min(1, ovDays / totalDays) : 1;
				out.push(factor < 1 ? { ...rec, prorationFactor: factor } : rec);
			} else {
				const single = dEnd ?? dStart!;
				const t = single.getTime();
				if (t < periodStart || t > periodEnd) continue;
				out.push(rec);
			}
		}

		if (this.scopedCache.size >= MAX_SCOPED_CACHE && !this.scopedCache.has(scopedKey)) {
			const oldest = this.scopedCache.keys().next().value;
			if (oldest !== undefined) this.scopedCache.delete(oldest);
		}
		this.scopedCache.set(scopedKey, out);
		return out;
	}

	/** Resolve a cover image frontmatter value (URL or wiki/vault path) to a renderable img src (cached). */
	resolveImageSrc(raw: unknown): string | null {
		if (!raw || typeof raw !== 'string') return null;
		const s = raw.trim();
		if (!s) return null;
		const isDataUri = /^data:/i.test(s);
		const shouldCache = !(isDataUri && s.length > 512);
		if (shouldCache && this.imageSrcCache.has(s)) {
			const hit = this.imageSrcCache.get(s) ?? null;
			this.imageSrcCache.delete(s);
			this.imageSrcCache.set(s, hit);
			return hit;
		}

		let resolved: string | null = null;
		if (/^https?:\/\//i.test(s) || /^data:image\/(png|jpe?g|webp|gif|avif);/i.test(s)) {
			resolved = s;
		} else if (!isDataUri) {
			const wikiMatch = s.match(/^\[\[(.*?)(?:\]\]|\|)/);
			const target = wikiMatch ? wikiMatch[1].trim() : s;
			if (/\.(jpg|jpeg|png|webp|gif|svg|avif)$/i.test(target)) {
				const file = this.app.metadataCache.getFirstLinkpathDest(target, '')
					?? this.app.vault.getAbstractFileByPath(target);
				if (file instanceof TFile) {
					resolved = this.app.vault.getResourcePath(file);
				}
			}
		}
		if (shouldCache) {
			if (this.imageSrcCache.size >= MAX_IMAGE_SRC_CACHE && !this.imageSrcCache.has(s)) {
				const oldest = this.imageSrcCache.keys().next().value;
				if (oldest !== undefined) this.imageSrcCache.delete(oldest);
			}
			this.imageSrcCache.set(s, resolved);
		}
		return resolved;
	}

	private ensureIndexed(space: SpaceConfig): CachedSpaceData {
		const existing = this.cache.get(space.id);
		if (existing && Date.now() - existing.timestamp < 1_800_000) {
			return existing;
		}

		const files = this.matchSourceFiles(space);
		const linkCounts = this.getLinkGraph();
		const rawRecords: VaultRecord[] = [];
		const fieldStats = new Map<string, FieldStatsAccumulator>();

		for (const file of files) {
			const fileCache = this.app.metadataCache.getFileCache(file);
			const fm = fileCache?.frontmatter ?? {};
			const fields: Record<string, unknown> = {};

			for (const [k, v] of Object.entries(fm)) {
				if (k === 'position') continue;
				fields[k] = v;

				let entry = fieldStats.get(k);
				if (!entry) {
					entry = { typeCounts: new Map(), nonEmptyCount: 0, uniq: new Set(), sampleValues: [] };
					fieldStats.set(k, entry);
				}
				const inferred = this.inferType(v);
				if (inferred) {
					entry.typeCounts.set(inferred, (entry.typeCounts.get(inferred) ?? 0) + 1);
				}
				if (v !== null && v !== undefined && v !== '') {
					if (Array.isArray(v)) {
						if (v.length > 0) {
							entry.nonEmptyCount++;
							for (let i = 0; i < v.length; i++) {
								const s = String(v[i] ?? '').trim();
								if (s && !entry.uniq.has(s)) {
									entry.uniq.add(s);
									if (entry.sampleValues.length < 8) entry.sampleValues.push(s);
								}
							}
						}
					} else {
						entry.nonEmptyCount++;
						const s = String(v).trim();
						if (s && !entry.uniq.has(s)) {
							entry.uniq.add(s);
							if (entry.sampleValues.length < 8) entry.sampleValues.push(s);
						}
					}
				}
			}

			const allTags = fileCache ? (getAllTags(fileCache) ?? []) : [];
			const outLinks = fileCache?.links?.length ?? 0;
			const metrics = extractCacheFileMetrics(file, fileCache);

			const fileFields: Record<string, unknown> = {
				'file.name': file.basename,
				'file.folder': file.parent?.path ?? '',
				'file.path': file.path,
				'file.ext': file.extension,
				'file.size': file.stat.size,
				'file.ctime': formatDateUTC(new Date(file.stat.ctime)),
				'file.mtime': formatDateUTC(new Date(file.stat.mtime)),
				'file.tags': Array.from(new Set(allTags)),
				'file.links': outLinks,
				'file.backlinks': linkCounts.incoming.get(file.path) ?? 0,
				'file.outlinks': linkCounts.outgoing.get(file.path) ?? 0,
				'file.favorite': isRecordFavorite(space, { filePath: file.path, fields }),
				'file.words': metrics.words,
				'file.readingMin': metrics.readingMin,
				'file.headings': metrics.headings,
				'file.embeds': metrics.embeds,
				'file.tasks': metrics.tasks,
				'file.tasksDone': metrics.tasksDone,
				'file.tasksOpen': metrics.tasksOpen,
				'file.cover': metrics.cover,
			};

			rawRecords.push({
				filePath: file.path,
				basename: file.basename,
				title: (typeof fm['title'] === 'string' && fm['title'].trim()) ? fm['title'].trim() : file.basename,
				fields,
				fileFields,
			});
		}

		// Apply Space's optional extra source filters
		const records = space.source.extraFilters
			? QueryEngine.filterRecords(rawRecords, { globalFilters: space.source.extraFilters, formulas: space.formulas })
			: rawRecords;

		// Merge virtual read-only fields from linked Curio addons (never written to note YAML)
		const addonFieldProviders = curioExtensions.getRecordFieldsFor(space, records);
		const addonSchema: PropertyDescriptor[] = [];
		if (addonFieldProviders.length > 0) {
			const addonStats = new Map<string, { type: PropertyType; nonEmpty: number; uniq: Set<string>; samples: string[] }>();
			for (const provider of addonFieldProviders) {
				for (const spec of provider.fields) {
					if (!addonStats.has(spec.key)) {
						addonStats.set(spec.key, { type: spec.type, nonEmpty: 0, uniq: new Set(), samples: [] });
					}
				}
			}

			for (let i = 0; i < records.length; i++) {
				const rec = records[i];
				for (const provider of addonFieldProviders) {
					try {
						const resolved = provider.resolve(rec, space);
						if (!resolved) continue;
						if (!rec.addonFields) rec.addonFields = {};
						for (const [k, v] of Object.entries(resolved)) {
							if (v === undefined || v === null || v === '') continue;
							rec.addonFields[k] = v;
							const stat = addonStats.get(k);
							if (stat) {
								stat.nonEmpty++;
								const str = safeStr(v).trim();
								if (str && !stat.uniq.has(str)) {
									stat.uniq.add(str);
									if (stat.samples.length < 8) stat.samples.push(str);
								}
							}
						}
					} catch { /* isolate faulty addon field provider */ }
				}
			}

			const recTotal = Math.max(1, records.length);
			for (const [key, stat] of addonStats.entries()) {
				addonSchema.push({
					key,
					kind: 'addon',
					type: stat.type,
					coverage: stat.nonEmpty / recTotal,
					nonEmptyCount: stat.nonEmpty,
					distinctCount: stat.uniq.size,
					sampleValues: stat.samples,
				});
			}
		}

		const byPath = new Map<string, VaultRecord>();
		for (let i = 0; i < records.length; i++) {
			byPath.set(records[i].filePath, records[i]);
		}

		// Build Note property descriptors from single-pass streamed accumulators
		const total = Math.max(1, files.length);
		const noteSchema: PropertyDescriptor[] = [];
		for (const [key, stat] of fieldStats.entries()) {
			const type = this.resolveSchemaPropertyType(key, stat.typeCounts);
			noteSchema.push({
				key,
				kind: 'note',
				type,
				coverage: stat.nonEmptyCount / total,
				nonEmptyCount: stat.nonEmptyCount,
				distinctCount: stat.uniq.size,
				sampleValues: stat.sampleValues,
			});
		}
		noteSchema.sort((a, b) => b.coverage - a.coverage || a.key.localeCompare(b.key));

		// Built-in Obsidian File properties (Bases 3-tier model)
		const fileSchema: PropertyDescriptor[] = [
			{ key: 'file.name',   kind: 'file', type: 'text',   coverage: 1, sampleValues: [] },
			{ key: 'file.folder', kind: 'file', type: 'text',   coverage: 1, sampleValues: [] },
			{ key: 'file.mtime',  kind: 'file', type: 'date',   coverage: 1, sampleValues: [] },
			{ key: 'file.ctime',  kind: 'file', type: 'date',   coverage: 1, sampleValues: [] },
			{ key: 'file.tags',   kind: 'file', type: 'list',   coverage: 1, sampleValues: [] },
			{ key: 'file.links',  kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.backlinks', kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.outlinks',  kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.size',   kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.words',      kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.readingMin', kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.headings',   kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.embeds',     kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.tasks',      kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.tasksDone',  kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.tasksOpen',  kind: 'file', type: 'number', coverage: 1, sampleValues: [] },
			{ key: 'file.cover',      kind: 'file', type: 'text',   coverage: 1, sampleValues: [] },
			{ key: 'file.favorite', kind: 'file', type: 'boolean', coverage: 1, sampleValues: ['true', 'false'] },
		];

		const folderPrefixes = space.source.mode === 'folder'
			? resolveSourceValues(space.source).map(clean => `${clean.toLowerCase()}/`)
			: [];
		const excludePrefixes = (space.source.excludeFolders ?? [])
			.map(raw => (typeof raw === 'string' ? normalizeFolderPath(raw).toLowerCase() : ''))
			.filter(Boolean)
			.map(clean => `${clean}/`);
		const hasLookupFormula = Object.values(space.formulas ?? {}).some(
			expr => typeof expr === 'string' && LOOKUP_FN_RE.test(expr),
		);
		const schema = [...noteSchema, ...addonSchema, ...fileSchema];
		const schemaByKeyFormulasSig = computeFormulasSignature(space.formulas);
		const data: CachedSpaceData = {
			space,
			records,
			byPath,
			schema,
			schemaKeys: new Set(noteSchema.map(d => d.key)),
			schemaByKey: buildSchemaMap(schema, space.formulas),
			schemaByKeyFormulasSig,
			timestamp: Date.now(),
			sourceMode: space.source.mode,
			folderPrefixes,
			excludePrefixes,
			hasLookupFormula,
			hasExtraFilters: hasActiveFilterGroup(space.source.extraFilters),
			hasAddonFields: addonFieldProviders.length > 0,
		};
		this.cache.set(space.id, data);
		const scopedPrefix = `${space.id}|`;
		for (const k of this.scopedCache.keys()) {
			if (k.startsWith(scopedPrefix)) this.scopedCache.delete(k);
		}
		return data;
	}

	private collectFolderMarkdownFiles(
		folder: TFolder,
		out: TFile[],
		folderCtor: typeof TFolder,
		seen: Set<string>,
		excludeFolders?: string[],
	): void {
		if (excludeFolders?.length && isPathExcluded(folder.path, excludeFolders)) return;
		const children = folder.children;
		if (!Array.isArray(children)) return;
		for (let i = 0; i < children.length; i++) {
			const child = children[i];
			if (child instanceof TFile) {
				if (
					child.extension.toLowerCase() === 'md'
					&& !seen.has(child.path)
					&& !isPathExcluded(child.path, excludeFolders)
				) {
					seen.add(child.path);
					out.push(child);
				}
			} else if (child instanceof folderCtor) {
				this.collectFolderMarkdownFiles(child, out, folderCtor, seen, excludeFolders);
			}
		}
	}

	private matchSourceFiles(space: SpaceConfig): TFile[] {
		const { mode, value, propertyKey, excludeFolders } = space.source;

		if (mode === 'folder') {
			const folders = resolveSourceValues(space.source);
			if (folders.length === 0) {
				const all = this.app.vault.getMarkdownFiles();
				return excludeFolders?.length
					? all.filter(f => !isPathExcluded(f.path, excludeFolders))
					: all;
			}
			let folderCtor: (typeof TFolder) | null;
			try {
				folderCtor = typeof TFolder === 'function' ? TFolder : null;
			} catch {
				folderCtor = null;
			}
			const canLookupByPath = Boolean(
				folderCtor && typeof this.app.vault.getAbstractFileByPath === 'function',
			);
			const seen = new Set<string>();
			const out: TFile[] = [];
			let allVaultMd: TFile[] | null = null;

			for (let i = 0; i < folders.length; i++) {
				const clean = folders[i];
				if (canLookupByPath && folderCtor) {
					const rootFolder = this.app.vault.getAbstractFileByPath(clean);
					if (rootFolder instanceof folderCtor) {
						this.collectFolderMarkdownFiles(rootFolder, out, folderCtor, seen, excludeFolders);
						continue;
					}
					if (rootFolder instanceof TFile) {
						if (
							rootFolder.extension.toLowerCase() === 'md'
							&& !seen.has(rootFolder.path)
							&& !isPathExcluded(rootFolder.path, excludeFolders)
						) {
							seen.add(rootFolder.path);
							out.push(rootFolder);
						}
						continue;
					}
					if (rootFolder === null) {
						continue;
					}
				}
				if (allVaultMd === null) {
					allVaultMd = this.app.vault.getMarkdownFiles();
				}
				const cleanLow = clean.toLowerCase();
				const prefixLow = `${cleanLow}/`;
				for (let j = 0; j < allVaultMd.length; j++) {
					const f = allVaultMd[j];
					if (seen.has(f.path) || isPathExcluded(f.path, excludeFolders)) continue;
					const normFile = normalizeFolderPath(f.path).toLowerCase();
					const normParent = f.parent?.path ? normalizeFolderPath(f.parent.path).toLowerCase() : '';
					if (normFile === cleanLow || normFile.startsWith(prefixLow) || normParent === cleanLow) {
						seen.add(f.path);
						out.push(f);
					}
				}
			}
			return out;
		}

		const allFiles = this.app.vault.getMarkdownFiles();

		if (mode === 'tag') {
			const rawTags = resolveSourceValues(space.source);
			if (rawTags.length === 0) return [];
			const normalizedTags = rawTags.map(tg => (tg.startsWith('#') ? tg : `#${tg}`).toLowerCase());
			return allFiles.filter(f => {
				if (isPathExcluded(f.path, excludeFolders)) return false;
				const cache = this.app.metadataCache.getFileCache(f);
				if (!cache) return false;
				const tags = getAllTags(cache) ?? [];
				return tags.some(tg => {
					const low = tg.toLowerCase();
					return normalizedTags.some(nt => low === nt || low.startsWith(`${nt}/`));
				});
			});
		}

		// mode === 'property'
		const pKey = (propertyKey ?? value?.split('=')[0] ?? '').trim();
		if (!pKey) return [];
		const targetVals = resolveSourceValues(space.source).map(v => v.toLowerCase());
		return allFiles.filter(f => {
			if (isPathExcluded(f.path, excludeFolders)) return false;
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			if (!fm || !(pKey in fm)) return false;
			if (targetVals.length === 0) {
				const rawVal: unknown = fm[pKey];
				if (rawVal === null || rawVal === undefined || rawVal === '') return false;
				if (Array.isArray(rawVal)) return rawVal.length > 0;
				return true;
			}
			const actual: unknown = fm[pKey];
			if (Array.isArray(actual)) {
				return actual.some(v => targetVals.includes(safeStr(v).trim().toLowerCase()));
			}
			return targetVals.includes(safeStr(actual).trim().toLowerCase());
		});
	}

	private inferType(value: unknown): PropertyType | null {
		if (value === null || value === undefined) return null;
		if (typeof value === 'boolean') return 'boolean';
		if (typeof value === 'number') return 'number';
		if (Array.isArray(value)) return 'list';
		if (value instanceof Date) return 'date';
		if (typeof value === 'string') {
			const s = value.trim();
			if (!s) return null;
			if (isStrictDateString(s) && extractDate(s) !== null) return 'date';
			if (!isNaN(toNumber(s, NaN))) return 'number';
			return 'text';
		}
		return 'text';
	}

	private getObsidianAssignedType(key: string): PropertyType | null {
		const mgr = (this.app as {
			metadataTypeManager?: {
				getAssignedType?: (k: string) => string | undefined;
				assignedTypes?: Record<string, string>;
				properties?: Record<string, { type?: string; widget?: string }>;
			};
		}).metadataTypeManager;
		if (!mgr) return null;
		const low = key.toLowerCase();
		const propEntry = mgr.properties?.[low] ?? mgr.properties?.[key];
		const raw = mgr.getAssignedType?.(low)
			?? mgr.getAssignedType?.(key)
			?? mgr.assignedTypes?.[low]
			?? mgr.assignedTypes?.[key]
			?? propEntry?.type
			?? propEntry?.widget;
		switch (raw) {
			case 'multitext':
			case 'tags':
			case 'aliases':
				return 'list';
			case 'date':
			case 'datetime':
				return 'date';
			case 'number':
				return 'number';
			case 'checkbox':
				return 'boolean';
			case 'text':
				return 'text';
			default:
				return null;
		}
	}

	private resolveSchemaPropertyType(key: string, counts: Map<PropertyType, number>): PropertyType {
		const assigned = this.getObsidianAssignedType(key);
		if (counts.size === 0) {
			return assigned ?? 'text';
		}
		if (assigned === 'date') {
			// Respect Obsidian's explicit date assignment even when values are year-only strings (e.g. "1998")
			if ((counts.get('date') ?? 0) > 0 || (counts.get('number') ?? 0) > 0 || (counts.get('text') ?? 0) > 0) {
				return 'date';
			}
		}
		if (assigned === 'list' || assigned === 'boolean') {
			// Respect Obsidian's explicit multitext/checkbox type when present alongside plain text or nulls
			if (assigned === 'list' && (counts.get('list') ?? 0) > 0) return 'list';
			if (assigned === 'boolean' && (counts.get('boolean') ?? 0) > 0) return 'boolean';
			if (counts.size === 1 && counts.has('text') && assigned === 'list') return 'list';
		}
		// If a property contains YAML arrays alongside plain strings, prefer 'list' so multi-item editors stay intact
		const listCount = counts.get('list') ?? 0;
		const textCount = counts.get('text') ?? 0;
		if (listCount > 0 && listCount + textCount >= Array.from(counts.values()).reduce((a, b) => a + b, 0)) {
			if (assigned === 'list' || listCount >= Math.max(1, Math.floor((listCount + textCount) * 0.15))) {
				return 'list';
			}
		}
		return this.dominantTypeFromCounts(counts);
	}

	private dominantTypeFromCounts(counts: Map<PropertyType, number>): PropertyType {
		let bestType: PropertyType = 'text';
		let bestCount = 0;
		for (const [t, c] of counts.entries()) {
			if (c > bestCount) {
				bestCount = c;
				bestType = t;
			}
		}
		return bestType;
	}
}
