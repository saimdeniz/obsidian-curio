import type { App, CachedMetadata, TFile } from 'obsidian';
import type { NotesSourceMode, SpaceConfig, VaultRecord } from '../../types';
import { FormulaEngine } from '../../core/FormulaEngine';
import { extractDate, toNumber } from '../../core/DateUtils';

export function isVaultFile(f: unknown): f is TFile {
	return Boolean(f && typeof f === 'object' && 'stat' in f && 'extension' in f);
}

export interface ExtractedNoteEntry {
	rec: VaultRecord;
	markdown: string;
	mtime: number;
	entryDate: Date | null;
	ratingRaw: number | null;
	headingTarget?: string;
	haystack: string;
}

interface CacheSlot {
	mtime: number;
	configKey: string;
	markdown: string;
}

function getNotesConfigKey(space: SpaceConfig): string {
	const mode: NotesSourceMode = space.features.notesSourceMode ?? 'heading';
	const headingName = (space.features.notesHeading ?? 'Notes').trim();
	const propKey = (space.features.notesProperty ?? '').trim();
	return `${mode}|${headingName.toLowerCase()}|${propKey}`;
}

function findFrontmatterEndLine(lines: string[]): number {
	if (lines.length < 2 || lines[0].trim() !== '---') return 0;
	for (let i = 1; i < lines.length; i++) {
		const tr = lines[i].trim();
		if (tr === '---' || tr === '...') return i + 1;
	}
	return 0;
}

/**
 * Strips template-only noise (horizontal rules `---`, HTML comments, empty lines)
 * so empty boilerplate headings like `## Notes\n---` are reliably treated as empty.
 */
export function cleanExtractedMarkdown(raw: string): string {
	const s = raw.replace(/<!--[\s\S]*?-->/g, '');
	const lines = s.split(/\r?\n/);
	let start = 0;
	let end = lines.length - 1;
	const isNoise = (line: string) => {
		const trimmed = line.trim();
		return !trimmed || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed);
	};
	while (start <= end && isNoise(lines[start])) start++;
	while (end >= start && isNoise(lines[end])) end--;
	if (start > end) return '';
	return lines.slice(start, end + 1).join('\n').trim();
}

/**
 * 0-Disk-I/O RAM pre-filter for `heading` mode using `metadataCache.headings` + `metadataCache.sections`.
 * Returns `false` when the heading is missing or has no non-heading/non-thematicBreak sections before the next peer heading.
 */
export function hasHeadingContentInCache(
	fc: CachedMetadata | null | undefined,
	headingName: string,
	fileSize: number,
): boolean {
	const target = headingName.trim().toLowerCase();
	if (!target) return false;
	if (!fc) return true;

	const headings = fc.headings ?? [];
	const idx = headings.findIndex(h => h.heading.trim().toLowerCase() === target);
	if (idx < 0) return false;

	const targetHeading = headings[idx];
	const startOff = targetHeading.position.end.offset;
	const nextPeer = headings.slice(idx + 1).find(nh => nh.level <= targetHeading.level);
	const endOff = nextPeer ? nextPeer.position.start.offset : Number.POSITIVE_INFINITY;

	if (Array.isArray(fc.sections)) {
		return fc.sections.some(sec =>
			sec.type !== 'thematicBreak' &&
			sec.type !== 'heading' &&
			sec.type !== 'yaml' &&
			sec.position.start.offset >= startOff &&
			sec.position.start.offset < endOff,
		);
	}

	const nextEnd = nextPeer ? nextPeer.position.start.offset : fileSize;
	return (nextEnd - startOff) > 1;
}

/**
 * 0-Disk-I/O RAM pre-filter for `body` mode using `metadataCache.sections`.
 * Returns `false` when the note only contains `yaml`, `heading`, or `thematicBreak` sections.
 */
export function hasBodyContentInCache(fc: CachedMetadata | null | undefined): boolean {
	if (!fc) return true;
	if (Array.isArray(fc.sections)) {
		return fc.sections.some(sec =>
			sec.type !== 'yaml' &&
			sec.type !== 'heading' &&
			sec.type !== 'thematicBreak',
		);
	}
	return true;
}

/**
 * Extracts content under a matching Markdown heading (case-insensitive, any level)
 * up to the next heading of equal or higher level. Skips frontmatter and fenced code blocks.
 */
export function extractHeadingSection(content: string, headingName: string): string {
	const target = headingName.trim().toLowerCase();
	if (!target) return '';
	const lines = content.split(/\r?\n/);
	const bodyStart = findFrontmatterEndLine(lines);
	let foundLevel = 0;
	let fenceChar: string | null = null;
	let fenceLen = 0;
	const collected: string[] = [];

	for (let i = bodyStart; i < lines.length; i++) {
		const line = lines[i];
		const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
		if (fenceMatch) {
			const ch = fenceMatch[1][0];
			const len = fenceMatch[1].length;
			if (!fenceChar) {
				fenceChar = ch;
				fenceLen = len;
			} else if (ch === fenceChar && len >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
				fenceChar = null;
				fenceLen = 0;
			}
			if (foundLevel > 0) collected.push(line);
			continue;
		}

		if (!fenceChar) {
			const m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
			if (m) {
				const lvl = m[1].length;
				const text = m[2].trim().toLowerCase();
				if (foundLevel === 0) {
					if (text === target) foundLevel = lvl;
				} else if (lvl <= foundLevel) {
					break;
				} else {
					collected.push(line);
				}
				continue;
			}
		}

		if (foundLevel > 0) {
			collected.push(line);
		}
	}

	return cleanExtractedMarkdown(collected.join('\n'));
}

/** Strips YAML frontmatter, H1 title, standalone image embeds, and horizontal rules from a full note body. */
export function extractMeaningfulBody(content: string): string {
	const body = content.replace(/^---(?:\r?\n[\s\S]*?)?\r?\n---(?:\r?\n|$)/, '');
	const lines = body.split(/\r?\n/).filter(l => {
		const tr = l.trim();
		if (/^#\s+/.test(tr)) return false;
		if (/^!\[\[[^\]]+\]\]$/.test(tr)) return false;
		if (/^!\[[^\]]*\]\([^)]+\)$/.test(tr)) return false;
		return true;
	});
	return cleanExtractedMarkdown(lines.join('\n'));
}

/**
 * Pure, YAML-safe heading section replacement.
 * - Locates the target heading (`^#{1,6}\s+<heading>\s*$`, case-insensitive, skipping frontmatter & code fences)
 *   and replaces ONLY its section up to the next heading of equal or higher level.
 * - Preserves a leading `---` template separator right beneath the heading when present.
 * - If the heading does not exist and `nextMarkdown.trim()` is non-empty, appends `\n\n## ${headingName}\n${trimmed}\n`
 *   without touching YAML frontmatter.
 */
export function replaceHeadingSection(raw: string, headingName: string, nextMarkdown: string): string {
	const cleanHeading = headingName.trim();
	const target = cleanHeading.toLowerCase();
	if (!target) return raw;

	const eol = raw.includes('\r\n') ? '\r\n' : '\n';
	const trimmed = nextMarkdown.trim();
	const lines = raw.split(/\r?\n/);
	const bodyStart = findFrontmatterEndLine(lines);

	let headingIdx = -1;
	let headingLevel = 0;
	let sectionEndIdx = lines.length;
	let fenceChar: string | null = null;
	let fenceLen = 0;

	for (let i = bodyStart; i < lines.length; i++) {
		const line = lines[i];
		const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
		if (fenceMatch) {
			const ch = fenceMatch[1][0];
			const len = fenceMatch[1].length;
			if (!fenceChar) {
				fenceChar = ch;
				fenceLen = len;
			} else if (ch === fenceChar && len >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
				fenceChar = null;
				fenceLen = 0;
			}
			continue;
		}
		if (fenceChar) continue;

		const m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
		if (!m) continue;
		const lvl = m[1].length;
		const text = m[2].trim().toLowerCase();
		if (headingIdx === -1) {
			if (text === target) {
				headingIdx = i;
				headingLevel = lvl;
			}
		} else if (lvl <= headingLevel) {
			sectionEndIdx = i;
			break;
		}
	}

	if (headingIdx === -1) {
		if (!trimmed) return raw;
		const nextBody = trimmed.split(/\r?\n/).join(eol);
		const base = raw.replace(/[\r\n]+$/, '');
		if (!base) {
			return `## ${cleanHeading}${eol}${nextBody}${eol}`;
		}
		return `${base}${eol}${eol}## ${cleanHeading}${eol}${nextBody}${eol}`;
	}

	const existingSection = lines.slice(headingIdx + 1, sectionEndIdx);
	const hasLeadingHr = existingSection.length > 0 && /^(-{3,}|\*{3,}|_{3,})$/.test(existingSection[0].trim());
	const replacementLines: string[] = [];

	if (hasLeadingHr && !/^(-{3,}|\*{3,}|_{3,})(\r?\n|$)/.test(trimmed)) {
		replacementLines.push(existingSection[0]);
	}
	if (trimmed) {
		replacementLines.push(...trimmed.split(/\r?\n/));
	}
	if (sectionEndIdx < lines.length) {
		if (replacementLines.length === 0 || replacementLines[replacementLines.length - 1].trim() !== '') {
			replacementLines.push('');
		}
	}

	const outLines = [
		...lines.slice(0, headingIdx + 1),
		...replacementLines,
		...lines.slice(sectionEndIdx),
	];
	let out = outLines.join(eol);
	if (raw.endsWith('\n') && !out.endsWith('\n')) {
		out += eol;
	}
	return out;
}

/**
 * Pure, YAML-safe body replacement.
 * Preserves the leading `---\n...\n---\n` frontmatter block intact and replaces only the Markdown body below it.
 */
export function replaceNoteBody(raw: string, nextMarkdown: string): string {
	const eol = raw.includes('\r\n') ? '\r\n' : '\n';
	const fmMatch = raw.match(/^---(?:\r?\n[\s\S]*?)?\r?\n---(?:\r?\n|$)/);
	const trimmed = nextMarkdown.trim();
	const normalizedBody = trimmed ? `${trimmed.split(/\r?\n/).join(eol)}${eol}` : '';

	if (fmMatch) {
		const fmBlock = fmMatch[0];
		if (!normalizedBody) return fmBlock;
		const fmWithNl = fmBlock.endsWith('\n') ? fmBlock : `${fmBlock}${eol}`;
		return `${fmWithNl}${normalizedBody}`;
	}

	return normalizedBody;
}

/** Returns the deduplicated ordered list of configured Markdown heading tabs for a Space. */
export function getSpaceNoteHeadings(space: SpaceConfig): string[] {
	const primary = (space.features.notesHeading ?? 'Notes').trim() || 'Notes';
	const seen = new Set<string>([primary.toLowerCase()]);
	const out: string[] = [primary];
	for (const raw of space.features.notesHeadings ?? []) {
		const clean = raw.replace(/^#+\s*/, '').trim();
		if (!clean) continue;
		const low = clean.toLowerCase();
		if (seen.has(low)) continue;
		seen.add(low);
		out.push(clean);
	}
	return out;
}

/** Reads multiple Markdown heading sections from a single note in one cachedRead pass. */
export async function readNoteHeadingsMap(
	app: App,
	file: TFile,
	headings: string[],
): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	const rawContent = await app.vault.cachedRead(file);
	for (const h of headings) {
		out.set(h, extractHeadingSection(rawContent, h));
	}
	return out;
}

/**
 * Reads the current extracted note string (or `''`) for a single Vault file according to the Space's Notes source config.
 */
export async function readSingleNoteContent(
	app: App,
	file: TFile,
	space: SpaceConfig,
	headingOverride?: string,
): Promise<string> {
	const mode: NotesSourceMode = space.features.notesSourceMode ?? 'heading';

	if (mode === 'property') {
		const propKey = (space.features.notesProperty ?? '').trim();
		if (!propKey) return '';
		const fc = app.metadataCache.getFileCache(file);
		const raw: unknown = fc?.frontmatter?.[propKey];
		if (typeof raw === 'string') return cleanExtractedMarkdown(raw);
		if (Array.isArray(raw)) return cleanExtractedMarkdown(raw.map(String).join('\n'));
		return '';
	}

	if (mode === 'heading') {
		const headingName = (headingOverride ?? space.features.notesHeading ?? 'Notes').trim();
		if (!headingName) return '';
		const rawContent = await app.vault.cachedRead(file);
		return extractHeadingSection(rawContent, headingName);
	}

	const rawContent = await app.vault.cachedRead(file);
	return extractMeaningfulBody(rawContent);
}

/**
 * Safely writes updated note Markdown back to the Vault file according to the Space's Notes source config,
 * never corrupting YAML frontmatter or unrelated sections.
 */
export async function writeNoteContent(
	app: App,
	file: TFile,
	space: SpaceConfig,
	nextMarkdown: string,
	headingOverride?: string,
): Promise<void> {
	const mode: NotesSourceMode = space.features.notesSourceMode ?? 'heading';

	if (mode === 'property') {
		const propKey = (space.features.notesProperty ?? '').trim();
		if (!propKey) return;
		const trimmed = nextMarkdown.trim();
		await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			if (trimmed) {
				fm[propKey] = trimmed;
			} else {
				fm[propKey] = null;
			}
		});
		return;
	}

	if (mode === 'heading') {
		const headingName = (headingOverride ?? space.features.notesHeading ?? 'Notes').trim();
		if (!headingName) return;
		await app.vault.process(file, (raw) => replaceHeadingSection(raw, headingName, nextMarkdown));
		return;
	}

	await app.vault.process(file, (raw) => replaceNoteBody(raw, nextMarkdown));
}

const EXTRACT_BATCH_SIZE = 16;

/**
 * High-performance lazy Notes Extractor with 0-Disk-I/O `metadataCache.sections` pre-filtering + mtime cache.
 * Skips boilerplate `## Notes\n---` and empty-body files in RAM without touching disk!
 */
export class NotesExtractor {
	private cache = new Map<string, CacheSlot>();

	public clearCache(): void {
		this.cache.clear();
	}

	public invalidateFile(filePath: string): void {
		this.cache.delete(filePath);
	}

	public updateCacheEntry(filePath: string, mtime: number, space: SpaceConfig, markdown: string): void {
		this.cache.set(filePath, {
			mtime,
			configKey: getNotesConfigKey(space),
			markdown: cleanExtractedMarkdown(markdown),
		});
	}

	async extractForSpace(app: App, space: SpaceConfig, records: VaultRecord[]): Promise<ExtractedNoteEntry[]> {
		const mode: NotesSourceMode = space.features.notesSourceMode ?? 'heading';
		const headingName = (space.features.notesHeading ?? 'Notes').trim();
		const propKey = (space.features.notesProperty ?? '').trim();
		const configKey = getNotesConfigKey(space);
		const ratingKey = space.features.diaryRatingField;
		const dateKey = space.features.diaryEndDate ?? space.roles.primaryDate;

		const processRecord = async (rec: VaultRecord): Promise<ExtractedNoteEntry | null> => {
			let md = '';
			const file = app.vault.getAbstractFileByPath(rec.filePath);
			const mtime = isVaultFile(file) ? file.stat.mtime : 0;

			if (mode === 'property') {
				if (propKey) {
					const raw = FormulaEngine.getRecordValue(rec, propKey, space.formulas);
					if (typeof raw === 'string') md = cleanExtractedMarkdown(raw);
					else if (Array.isArray(raw)) md = cleanExtractedMarkdown(raw.map(String).join('\n'));
				}
			} else if (isVaultFile(file)) {
				const cached = this.cache.get(rec.filePath);
				if (cached && cached.mtime === mtime && cached.configKey === configKey) {
					md = cached.markdown;
				} else {
					const fc = app.metadataCache.getFileCache(file);
					const shouldRead = mode === 'heading'
						? hasHeadingContentInCache(fc, headingName, file.stat.size)
						: hasBodyContentInCache(fc);

					if (shouldRead) {
						const rawContent = await app.vault.cachedRead(file);
						md = mode === 'heading'
							? extractHeadingSection(rawContent, headingName)
							: extractMeaningfulBody(rawContent);
					}
					this.cache.set(rec.filePath, { mtime, configKey, markdown: md });
				}
			}

			if (!md) return null;

			const entryDate = dateKey ? extractDate(FormulaEngine.getRecordValue(rec, dateKey, space.formulas)) : null;
			const ratingNum = ratingKey ? toNumber(FormulaEngine.getRecordValue(rec, ratingKey, space.formulas)) : NaN;
			const ratingRaw = Number.isFinite(ratingNum) ? ratingNum : null;

			return {
				rec,
				markdown: md,
				mtime,
				entryDate,
				ratingRaw,
				headingTarget: mode === 'heading' ? headingName : undefined,
				haystack: `${rec.title} ${md}`.toLowerCase(),
			};
		};

		const results: ExtractedNoteEntry[] = [];
		for (let i = 0; i < records.length; i += EXTRACT_BATCH_SIZE) {
			const batch = records.slice(i, i + EXTRACT_BATCH_SIZE);
			const settled = await Promise.all(batch.map(processRecord));
			for (const entry of settled) {
				if (entry) results.push(entry);
			}
		}

		return results;
	}
}
