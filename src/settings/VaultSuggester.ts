import { TFile, TFolder, getAllTags, type App } from 'obsidian';
import { safeStr } from '../core/utils';

const SUGGEST_CACHE_TTL_MS = 5000;
const MAX_PROP_VALUE_CACHE_KEYS = 64;

interface TimedListEntry {
	at: number;
	value: string[];
}

interface AppSuggesterCache {
	folders?: TimedListEntry;
	tags?: TimedListEntry;
	propertyKeys?: TimedListEntry;
	images?: TimedListEntry;
	propertyValues: Map<string, TimedListEntry>;
}

const suggesterCacheByApp = new WeakMap<App, AppSuggesterCache>();

function getAppCache(app: App): AppSuggesterCache {
	let entry = suggesterCacheByApp.get(app);
	if (!entry) {
		entry = { propertyValues: new Map() };
		suggesterCacheByApp.set(app, entry);
	}
	return entry;
}

function readFreshCopy(entry: TimedListEntry | undefined, now: number): string[] | null {
	if (!entry || now - entry.at >= SUGGEST_CACHE_TTL_MS) return null;
	return [...entry.value];
}

/** Scans vault metadata cleanly for Settings Note Source auto-suggestions. */
export function getVaultFolders(app: App): string[] {
	const cache = getAppCache(app);
	const now = Date.now();
	const hit = readFreshCopy(cache.folders, now);
	if (hit) return hit;

	const folders: string[] = [];
	for (const f of app.vault.getAllLoadedFiles()) {
		if (f instanceof TFolder && f.path && f.path !== '/') {
			folders.push(f.path);
		}
	}
	folders.sort((a, b) => a.localeCompare(b));
	cache.folders = { at: now, value: folders };
	return [...folders];
}

export function getVaultTags(app: App): string[] {
	const cache = getAppCache(app);
	const now = Date.now();
	const hit = readFreshCopy(cache.tags, now);
	if (hit) return hit;

	const tags = new Set<string>();
	for (const file of app.vault.getMarkdownFiles()) {
		const fileCache = app.metadataCache.getFileCache(file);
		if (!fileCache) continue;
		for (const tg of getAllTags(fileCache) ?? []) {
			tags.add(tg);
		}
	}
	const out = [...tags].sort((a, b) => a.localeCompare(b));
	cache.tags = { at: now, value: out };
	return [...out];
}

export function getVaultPropertyKeys(app: App): string[] {
	const cache = getAppCache(app);
	const now = Date.now();
	const hit = readFreshCopy(cache.propertyKeys, now);
	if (hit) return hit;

	const counts = new Map<string, number>();
	for (const file of app.vault.getMarkdownFiles()) {
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!fm) continue;
		for (const k of Object.keys(fm)) {
			if (k === 'position') continue;
			counts.set(k, (counts.get(k) ?? 0) + 1);
		}
	}
	const out = [...counts.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, 80)
		.map(([k]) => k);
	cache.propertyKeys = { at: now, value: out };
	return [...out];
}

export function getVaultPropertyValues(app: App, propKey: string): string[] {
	if (!propKey) return [];
	const cache = getAppCache(app);
	const now = Date.now();
	const hit = readFreshCopy(cache.propertyValues.get(propKey), now);
	if (hit) return hit;

	const counts = new Map<string, number>();
	for (const file of app.vault.getMarkdownFiles()) {
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!fm || !(propKey in fm)) continue;
		const raw: unknown = fm[propKey];
		if (Array.isArray(raw)) {
			for (const item of raw) {
				const s = safeStr(item).trim();
				if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
			}
		} else if (raw !== null && raw !== undefined) {
			const s = safeStr(raw).trim();
			if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
		}
	}
	const out = [...counts.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, 60)
		.map(([v]) => v);
	if (cache.propertyValues.size >= MAX_PROP_VALUE_CACHE_KEYS && !cache.propertyValues.has(propKey)) {
		const oldest = cache.propertyValues.keys().next().value;
		if (oldest !== undefined) cache.propertyValues.delete(oldest);
	}
	cache.propertyValues.set(propKey, { at: now, value: out });
	return [...out];
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg']);

/** Lists image files inside the vault for Avatar / Banner pickers (zero base64 bloat in data.json). */
export function getVaultImages(app: App, preferredFolder?: string): string[] {
	const cache = getAppCache(app);
	const now = Date.now();
	let all = readFreshCopy(cache.images, now);
	if (!all) {
		const out: string[] = [];
		for (const f of app.vault.getFiles()) {
			if (f instanceof TFile && IMAGE_EXTS.has(f.extension.toLowerCase())) {
				out.push(f.path);
			}
		}
		out.sort((a, b) => a.localeCompare(b));
		cache.images = { at: now, value: out };
		all = [...out];
	}

	const clean = preferredFolder
		? preferredFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
		: '';
	if (!clean) return all;

	const prefix = `${clean.toLowerCase()}/`;
	const preferred: string[] = [];
	const rest: string[] = [];
	for (const p of all) {
		if (p.toLowerCase().startsWith(prefix)) {
			preferred.push(p);
		} else {
			rest.push(p);
		}
	}
	return preferred.length > 0 ? [...preferred, ...rest] : all;
}

/** Discovers common Markdown headings across a list of file paths (e.g. "Notes", "Review", "Highlights"). */
export function getCommonHeadings(app: App, filePaths: string[]): string[] {
	const counts = new Map<string, number>();
	const cap = Math.min(filePaths.length, 400);
	for (let i = 0; i < cap; i++) {
		const f = app.vault.getAbstractFileByPath(filePaths[i]);
		if (!(f instanceof TFile)) continue;
		const headings = app.metadataCache.getFileCache(f)?.headings;
		if (!headings) continue;
		const seenInFile = new Set<string>();
		for (const h of headings) {
			const clean = h.heading.trim();
			if (!clean || h.level <= 1 || seenInFile.has(clean)) continue;
			seenInFile.add(clean);
			counts.set(clean, (counts.get(clean) ?? 0) + 1);
		}
	}
	return [...counts.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, 24)
		.map(([k]) => k);
}
