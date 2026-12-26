import { type App, type CachedMetadata, type TAbstractFile, TFile, getAllTags } from 'obsidian';
import type {
	FilterGroup,
	PropertyDescriptor,
	PropertyType,
	SpaceConfig,
	TimeScope,
	VaultRecord,
} from '../types';
import { daysBetweenInclusive, extractDate, formatDateUTC, isStrictDateString, toNumber } from './DateUtils';
import { isRecordFavorite } from './FavoritesUtils';
import { curioExtensions } from './ExtensionRegistry';
import { evaluateFormula, FormulaEngine } from './FormulaEngine';
import { QueryEngine } from './QueryEngine';
import { lookupWikilinkProperty } from './WikilinkResolver';
import { isWritableFrontmatterKey, safeStr } from './utils';

const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp|gif|avif|svg)$/i;
const MD_EXT_RE = /\.md$/i;
const LOOKUP_FN_RE = /\blookup\s*\(/;
const MAX_SCOPED_CACHE = 64;
const MAX_IMAGE_SRC_CACHE = 4096;
const SINGLE_SELF_WRITE_TTL_MS = 2200;
const BATCH_SELF_WRITE_TTL_MS = 6000;
const BATCH_CONCURRENCY = 5;
const EMPTY_STRING_ARRAY: readonly string[] = [];

export type BatchPropertyOp =
	| { mode: 'set'; value: unknown }
	| { mode: 'clear' }
	| { mode: 'list_append'; values: string[] }
	| { mode: 'list_remove'; values: string[] };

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
	folderPrefix: string;
	hasLookupFormula: boolean;
	hasExtraFilters: boolean;
	hasAddonFields: boolean;
}

export type FileChangeStatus = 'none' | 'quiet' | 'changed';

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
	private recentSelfWrites = new Map<string, number>();
	private writeQueues = new Map<string, Promise<boolean>>();
	private linkGraphCache: LinkGraphSnapshot | null = null;
	private version = 0;

	constructor(private app: App) {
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

	private enqueueFileWrite(filePath: string, task: () => Promise<boolean>): Promise<boolean> {
		const prev = this.writeQueues.get(filePath) ?? Promise.resolve(true);
		const next = prev.catch(() => true).then(task);
		this.writeQueues.set(filePath, next);
		void next.finally(() => {
			if (this.writeQueues.get(filePath) === next) {
				this.writeQueues.delete(filePath);
			}
		});
		return next;
	}

	private applyRecordMutationInPlace(
		filePath: string,
		key: string,
		storedValue: unknown,
		shouldDelete: boolean,
	): void {
		for (const cached of this.cache.values()) {
			const rec = cached.byPath.get(filePath);
			if (!rec) continue;
			if (shouldDelete) delete rec.fields[key];
			else rec.fields[key] = Array.isArray(storedValue) ? [...(storedValue as unknown[])] : storedValue;
			rec.fileFields['file.favorite'] = isRecordFavorite(cached.space, rec);
			if (key === 'title' && typeof storedValue === 'string' && storedValue.trim()) {
				rec.title = storedValue.trim();
			}
			if (!shouldDelete && !cached.schemaKeys.has(key)) {
				cached.schemaKeys.add(key);
				const inferredType: PropertyType = typeof storedValue === 'boolean'
					? 'boolean'
					: typeof storedValue === 'number'
						? 'number'
						: Array.isArray(storedValue)
							? 'list'
							: (typeof storedValue === 'string' && isStrictDateString(storedValue) ? 'date' : 'text');
				const desc: PropertyDescriptor = {
					key,
					kind: 'note',
					type: inferredType,
					coverage: cached.records.length > 0 ? 1 / cached.records.length : 1,
					sampleValues: [safeStr(storedValue)].filter(Boolean),
				};
				cached.schema.push(desc);
				cached.schemaByKey.set(key, desc);
			}
		}
	}

	private normalizeListFrontmatterValue(raw: unknown): string[] {
		if (raw === null || raw === undefined || raw === '') return [];
		if (Array.isArray(raw)) {
			const out: string[] = [];
			for (let i = 0; i < raw.length; i++) {
				const s = safeStr(raw[i]).trim();
				if (s) out.push(s);
			}
			return out;
		}
		const s = safeStr(raw).trim();
		return s ? [s] : [];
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
		if (!filePath || !isWritableFrontmatterKey(key) || curioExtensions.isAddonFieldKey(key.trim())) {
			return Promise.resolve(false);
		}
		const cleanKey = key.trim();
		const quiet = opts?.quiet ?? true;

		return this.enqueueFileWrite(filePath, () =>
			this.executeNotePropertyWrite(filePath, cleanKey, nextValue, quiet),
		);
	}

	/**
	 * Batch-updates a single frontmatter property across multiple notes with bounded concurrency (5),
	 * per-file write serialization, YAML key-order preservation (`fm[key] = null`, never `delete`),
	 * post-resolve 6000ms echo suppression, in-place cache mutation, and a single final `scopedCache.clear()` + `version++`.
	 */
	async batchUpdateNoteProperty(
		filePaths: string[],
		key: string,
		op: BatchPropertyOp,
		opts?: { onProgress?: (done: number, total: number) => void },
	): Promise<{ updated: number; failed: number }> {
		const uniquePaths: string[] = [];
		const seen = new Set<string>();
		for (let i = 0; i < filePaths.length; i++) {
			const fp = filePaths[i];
			if (fp && !seen.has(fp)) {
				seen.add(fp);
				uniquePaths.push(fp);
			}
		}
		const total = uniquePaths.length;
		if (total === 0) return { updated: 0, failed: 0 };

		if (!isWritableFrontmatterKey(key) || curioExtensions.isAddonFieldKey(key.trim())) {
			try { opts?.onProgress?.(total, total); } catch { /* isolate callback */ }
			return { updated: 0, failed: total };
		}
		const cleanKey = key.trim();

		let updated = 0;
		let failed = 0;
		let done = 0;
		let cursor = 0;
		const workerCount = Math.min(BATCH_CONCURRENCY, total);

		const runWorker = async (): Promise<void> => {
			while (cursor < total) {
				const fp = uniquePaths[cursor++];
				const ok = await this.enqueueFileWrite(fp, () =>
					this.executeBatchFileWrite(fp, cleanKey, op),
				);
				if (ok) updated++;
				else failed++;
				done++;
				try { opts?.onProgress?.(done, total); } catch { /* isolate callback */ }
			}
		};

		const workers: Promise<void>[] = [];
		for (let i = 0; i < workerCount; i++) {
			workers.push(runWorker());
		}
		await Promise.all(workers);

		if (updated > 0) {
			this.linkGraphCache = null;
			this.scopedCache.clear();
			this.version++;
		}
		return { updated, failed };
	}

	private async executeBatchFileWrite(
		filePath: string,
		key: string,
		op: BatchPropertyOp,
	): Promise<boolean> {
		const af = this.app.vault.getAbstractFileByPath(filePath);
		if (!(af instanceof TFile)) return false;

		let nextRecordVal: unknown = undefined;
		let shouldDeleteFromRecord = false;
		let didMutate = true;

		try {
			// Guard against synchronous metadataCache echo before processFrontMatter resolves
			this.recentSelfWrites.set(filePath, Date.now() + BATCH_SELF_WRITE_TTL_MS);
			await this.app.fileManager.processFrontMatter(af, (fm: Record<string, unknown>) => {
				const hasKey = Object.prototype.hasOwnProperty.call(fm, key);
				if (op.mode === 'clear') {
					// Preserve YAML property order: clear existing keys in-place instead of deleting
					if (hasKey) fm[key] = null;
					shouldDeleteFromRecord = true;
					return;
				}
				if (op.mode === 'set') {
					const val = op.value;
					const isEmpty = val === undefined
						|| val === null
						|| val === ''
						|| (Array.isArray(val) && val.length === 0);
					if (isEmpty) {
						if (hasKey) fm[key] = null;
						shouldDeleteFromRecord = true;
					} else if (Array.isArray(val)) {
						const arr = val as unknown[];
						fm[key] = [...arr];
						nextRecordVal = [...arr];
						shouldDeleteFromRecord = false;
					} else {
						fm[key] = val;
						nextRecordVal = val;
						shouldDeleteFromRecord = false;
					}
					return;
				}
				if (op.mode === 'list_append') {
					const existing = this.normalizeListFrontmatterValue(hasKey ? fm[key] : undefined);
					const seenLower = new Set(existing.map(v => v.toLowerCase()));
					for (let i = 0; i < op.values.length; i++) {
						const trimmed = op.values[i].trim();
						if (!trimmed) continue;
						const low = trimmed.toLowerCase();
						if (!seenLower.has(low)) {
							seenLower.add(low);
							existing.push(trimmed);
						}
					}
					if (existing.length === 0) {
						if (hasKey) fm[key] = null;
						shouldDeleteFromRecord = true;
					} else {
						fm[key] = existing;
						nextRecordVal = [...existing];
						shouldDeleteFromRecord = false;
					}
					return;
				}
				// op.mode === 'list_remove'
				const removeSet = new Set(
					op.values.map(v => v.trim().toLowerCase()).filter(Boolean),
				);
				if (!hasKey || removeSet.size === 0) {
					didMutate = false;
					return;
				}
				const rawCur = fm[key];
				if (Array.isArray(rawCur)) {
					const remaining = (rawCur as unknown[]).filter(
						item => !removeSet.has(safeStr(item).trim().toLowerCase()),
					);
					if (remaining.length === 0) {
						fm[key] = null;
						shouldDeleteFromRecord = true;
					} else {
						fm[key] = remaining;
						nextRecordVal = [...remaining];
						shouldDeleteFromRecord = false;
					}
				} else if (rawCur !== null && rawCur !== undefined && rawCur !== '') {
					if (removeSet.has(safeStr(rawCur).trim().toLowerCase())) {
						fm[key] = null;
						shouldDeleteFromRecord = true;
					} else {
						didMutate = false;
					}
				} else {
					didMutate = false;
				}
			});

			// Stamp AFTER processFrontMatter resolves with full 6000ms echo-suppression window
			this.recentSelfWrites.set(filePath, Date.now() + BATCH_SELF_WRITE_TTL_MS);

			if (didMutate) {
				this.applyRecordMutationInPlace(filePath, key, nextRecordVal, shouldDeleteFromRecord);
			}
			return true;
		} catch (err) {
			this.recentSelfWrites.delete(filePath);
			console.error('[Curio] Failed batch frontmatter update:', key, filePath, err);
			return false;
		}
	}

	private async executeNotePropertyWrite(
		filePath: string,
		key: string,
		nextValue: unknown,
		quiet: boolean,
	): Promise<boolean> {
		const af = this.app.vault.getAbstractFileByPath(filePath);
		if (!(af instanceof TFile)) return false;

		const shouldDelete =
			nextValue === undefined
			|| nextValue === null
			|| nextValue === ''
			|| (Array.isArray(nextValue) && nextValue.length === 0);
		const storedValue = Array.isArray(nextValue) ? [...(nextValue as unknown[])] : nextValue;

		try {
			if (quiet) this.recentSelfWrites.set(filePath, Date.now() + SINGLE_SELF_WRITE_TTL_MS);
			await this.app.fileManager.processFrontMatter(af, (fm: Record<string, unknown>) => {
				if (shouldDelete) {
					// Preserve original YAML property order: clear existing keys in-place instead of deleting them!
					if (Object.prototype.hasOwnProperty.call(fm, key)) fm[key] = null;
				} else {
					fm[key] = storedValue;
				}
			});
			if (quiet) this.recentSelfWrites.set(filePath, Date.now() + SINGLE_SELF_WRITE_TTL_MS);
			this.applyRecordMutationInPlace(filePath, key, storedValue, shouldDelete);
			this.linkGraphCache = null;
			this.scopedCache.clear();
			this.version++;
			return true;
		} catch (err) {
			if (quiet) this.recentSelfWrites.delete(filePath);
			console.error('[Curio] Failed to update frontmatter:', key, err);
			return false;
		}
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
		}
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
		const { mode, value, propertyKey, propertyValue } = space.source;
		if (mode === 'folder') {
			const clean = (value ?? '').trim().replace(/^\/+|\/+$/g, '');
			if (!clean) return true;
			const prefix = `${clean}/`;
			return file.path.startsWith(prefix) || file.parent?.path === clean;
		}
		if (mode === 'tag') {
			const rawTag = (value ?? '').trim().toLowerCase();
			if (!rawTag || !fileCache) return false;
			const normalized = rawTag.startsWith('#') ? rawTag : `#${rawTag}`;
			const tags = getAllTags(fileCache) ?? [];
			return tags.some(tg => tg.toLowerCase() === normalized || tg.toLowerCase().startsWith(`${normalized}/`));
		}
		const pKey = (propertyKey ?? value?.split('=')[0] ?? '').trim();
		const pVal = (propertyValue ?? value?.split('=').slice(1).join('=') ?? '').trim().toLowerCase();
		if (!pKey) return false;
		const fm = fileCache?.frontmatter;
		if (!fm || !(pKey in fm)) return false;
		if (!pVal) return fm[pKey] !== null && fm[pKey] !== undefined && fm[pKey] !== '';
		const actual: unknown = fm[pKey];
		if (Array.isArray(actual)) {
			return actual.some(v => safeStr(v).trim().toLowerCase() === pVal);
		}
		return safeStr(actual).trim().toLowerCase() === pVal;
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
		const nextTitle = (typeof fm['title'] === 'string' && fm['title'].trim()) ? fm['title'].trim() : file.basename;
		const nextFileFields: Record<string, unknown> = {
			...existing.fileFields,
			'file.size': file.stat.size,
			'file.mtime': formatDateUTC(new Date(file.stat.mtime)),
			'file.tags': Array.from(new Set(allTags)),
			'file.links': fileCache?.links?.length ?? 0,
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
			const newBase = newPath.split('/').pop()?.toLowerCase() ?? '';
			const prevBase = prevPath.split('/').pop()?.toLowerCase() ?? '';
			let imageRelevant = false;
			for (const [k, v] of this.imageSrcCache.entries()) {
				const kLow = k.toLowerCase();
				if (
					(newBase && (kLow.endsWith(newBase) || kLow === newPath.toLowerCase()))
					|| (prevBase && (kLow.endsWith(prevBase) || kLow === prevPath.toLowerCase()))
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

		const now = Date.now();
		if (this.recentSelfWrites.size > 0) {
			for (const [p, expiresAt] of this.recentSelfWrites.entries()) {
				if (now > expiresAt) this.recentSelfWrites.delete(p);
			}
		}
		const isQuietSelfWrite = kind === 'changed' && !oldPath && newPath !== '' && this.recentSelfWrites.has(newPath);
		if (isQuietSelfWrite) {
			this.recentSelfWrites.delete(newPath);
		}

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
					this.cache.delete(spaceId);
					changed = true;
					membershipMayHaveChanged = true;
				} else if (
					!entry.folderPrefix
					|| (normNew !== '' && normNew.startsWith(entry.folderPrefix))
					|| (normPrev !== '' && normPrev.startsWith(entry.folderPrefix))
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
			{ key: 'file.favorite', kind: 'file', type: 'boolean', coverage: 1, sampleValues: ['true', 'false'] },
		];

		const folderClean = space.source.mode === 'folder'
			? (space.source.value ?? '').trim().replace(/^\/+|\/+$/g, '')
			: '';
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
			folderPrefix: folderClean ? `${folderClean}/` : '',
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

	private matchSourceFiles(space: SpaceConfig): TFile[] {
		const allFiles = this.app.vault.getMarkdownFiles();
		const { mode, value, propertyKey, propertyValue } = space.source;

		if (mode === 'folder') {
			const clean = (value ?? '').trim().replace(/^\/+|\/+$/g, '');
			if (!clean) return allFiles;
			const prefix = clean + '/';
			return allFiles.filter(f => f.path.startsWith(prefix) || f.parent?.path === clean);
		}

		if (mode === 'tag') {
			const rawTag = (value ?? '').trim().toLowerCase();
			if (!rawTag) return [];
			const normalized = rawTag.startsWith('#') ? rawTag : `#${rawTag}`;
			return allFiles.filter(f => {
				const cache = this.app.metadataCache.getFileCache(f);
				if (!cache) return false;
				const tags = getAllTags(cache) ?? [];
				return tags.some(tg => tg.toLowerCase() === normalized || tg.toLowerCase().startsWith(normalized + '/'));
			});
		}

		// mode === 'property'
		const pKey = (propertyKey ?? value?.split('=')[0] ?? '').trim();
		const pVal = (propertyValue ?? value?.split('=').slice(1).join('=') ?? '').trim().toLowerCase();
		if (!pKey) return [];
		return allFiles.filter(f => {
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			if (!fm || !(pKey in fm)) return false;
			if (!pVal) return fm[pKey] !== null && fm[pKey] !== undefined && fm[pKey] !== '';
			const actual: unknown = fm[pKey];
			if (Array.isArray(actual)) {
				return actual.some(v => safeStr(v).trim().toLowerCase() === pVal);
			}
			return safeStr(actual).trim().toLowerCase() === pVal;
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
