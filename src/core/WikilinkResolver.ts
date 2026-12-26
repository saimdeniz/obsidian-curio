import { type App, TFile, getAllTags } from 'obsidian';
import type { SpaceConfig, VaultRecord, WikilinkModifierKey } from '../types';
import type { SpaceIndex } from './SpaceIndex';

const STRICT_WIKILINK_RE = /^\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]$/;
const FORBIDDEN_PROP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface ParsedWikilink {
	target: string;
	subpath?: string;
	alias?: string;
	display: string;
	raw: string;
}

export interface ResolvedWikilink extends ParsedWikilink {
	file: TFile;
}

/**
 * Strictly parses a standalone Obsidian `[[...]]` wikilink string.
 * - Never matches plain text or partial/embedded links.
 * - Rejects empty or whitespace-only link targets.
 */
export function parseStrictWikilink(raw: unknown): ParsedWikilink | null {
	if (typeof raw !== 'string') return null;
	const trimmed = raw.trim();
	const match = STRICT_WIKILINK_RE.exec(trimmed);
	if (!match) return null;

	const target = match[1].trim();
	if (!target || target.includes('[')) return null;

	const subpath = match[2]?.trim() || undefined;
	const alias = match[3]?.trim() || undefined;
	const parts = target.split('/');
	const lastSegment = parts[parts.length - 1]?.trim() || target;
	const display = alias || lastSegment;

	return {
		target,
		...(subpath !== undefined ? { subpath } : {}),
		...(alias !== undefined ? { alias } : {}),
		display,
		raw: trimmed,
	};
}

/**
 * Strict read-only wikilink resolver.
 * Returns a `ResolvedWikilink` ONLY when `raw` already contains valid `[[...]]` syntax
 * AND `app.metadataCache.getFirstLinkpathDest` resolves to an EXISTING `.md` `TFile`.
 * Never creates notes and never converts plain text into links.
 */
export function resolveExistingWikilink(
	app: App,
	raw: unknown,
	sourcePath: string,
): ResolvedWikilink | null {
	const parsed = parseStrictWikilink(raw);
	if (!parsed) return null;

	const file = app.metadataCache.getFirstLinkpathDest(parsed.target, sourcePath);
	if (!file || typeof file.path !== 'string' || typeof file.extension !== 'string') {
		return null;
	}
	if (file.extension.toLowerCase() !== 'md') return null;

	return { ...parsed, file };
}

/**
 * Strict read-only cross-note property lookup via an existing `[[Wikilink]]`.
 * Supports a single wikilink string or an array (using the first existing target).
 * Returns `undefined` cleanly when unresolved, missing, or referencing a prototype key.
 */
export function lookupWikilinkProperty(
	app: App,
	linkValue: unknown,
	targetProp: string,
	sourcePath: string,
): unknown {
	const prop = typeof targetProp === 'string' ? targetProp.trim() : '';
	if (!prop || FORBIDDEN_PROP_KEYS.has(prop)) return undefined;

	let resolved: ResolvedWikilink | null = null;
	if (Array.isArray(linkValue)) {
		for (let i = 0; i < linkValue.length; i++) {
			resolved = resolveExistingWikilink(app, linkValue[i], sourcePath);
			if (resolved) break;
		}
	} else {
		resolved = resolveExistingWikilink(app, linkValue, sourcePath);
	}
	if (!resolved) return undefined;

	const { file } = resolved;
	if (prop === 'file.name') return file.basename;
	if (prop === 'file.path') return file.path;
	if (prop === 'file.folder') return file.parent?.path ?? '';

	const fm = app.metadataCache.getFileCache(file)?.frontmatter;
	if (!fm || !Object.prototype.hasOwnProperty.call(fm, prop)) return undefined;
	return fm[prop];
}

export interface IncomingBacklinkGroup {
	space: SpaceConfig;
	records: VaultRecord[];
}

interface ReverseBacklinkCacheEntry {
	resolvedRef: Record<string, Record<string, number>>;
	version: number;
	sourceCount: number;
	reverse: Map<string, string[]>;
}

const fallbackReverseCache = new WeakMap<App, ReverseBacklinkCacheEntry>();

function getCachedReverseBacklinks(
	app: App,
	targetPath: string,
	spaceIndex: SpaceIndex,
): readonly string[] {
	// Primary O(1) path: use SpaceIndex's metadata-invalidated reverse link graph
	if (typeof (spaceIndex as Partial<SpaceIndex>).getIncomingBacklinkSources === 'function') {
		return spaceIndex.getIncomingBacklinkSources(targetPath);
	}

	const resolved = (app.metadataCache as { resolvedLinks?: Record<string, Record<string, number>> } | undefined)?.resolvedLinks;
	if (!resolved || typeof resolved !== 'object') return [];

	const version = typeof (spaceIndex as Partial<SpaceIndex>).getVersion === 'function'
		? spaceIndex.getVersion()
		: -1;
	const cached = fallbackReverseCache.get(app);
	if (cached && cached.resolvedRef === resolved && cached.version === version) {
		if (cached.sourceCount > 0) {
			return cached.reverse.get(targetPath) ?? [];
		}
		let hasAny = false;
		for (const sourceKey in resolved) {
			if (Object.prototype.hasOwnProperty.call(resolved, sourceKey)) {
				hasAny = true;
				break;
			}
		}
		if (!hasAny) return cached.reverse.get(targetPath) ?? [];
	}

	const reverse = new Map<string, string[]>();
	const sources = Object.keys(resolved);
	for (let i = 0; i < sources.length; i++) {
		const sourcePath = sources[i];
		const targets = resolved[sourcePath];
		if (!targets) continue;
		for (const destPath of Object.keys(targets)) {
			if (destPath === sourcePath) continue;
			let list = reverse.get(destPath);
			if (!list) {
				list = [];
				reverse.set(destPath, list);
			}
			list.push(sourcePath);
		}
	}
	fallbackReverseCache.set(app, { resolvedRef: resolved, version, sourceCount: sources.length, reverse });
	return reverse.get(targetPath) ?? [];
}

/**
 * Strict read-only incoming backlinks for 	argetPath, grouped by the Curio Space(s) that contain each
 * linking source note. Uses pp.metadataCache.resolvedLinks only (returns [] when unavailable);
 * self-links are excluded. Spaces with no linking notes are omitted; Space order follows spaces.
 */
export function getIncomingBacklinks(
	app: App,
	targetPath: string,
	spaces: SpaceConfig[],
	spaceIndex: SpaceIndex,
): IncomingBacklinkGroup[] {
	if (!targetPath || !spaces.length) return [];

	const sources = getCachedReverseBacklinks(app, targetPath, spaceIndex);
	if (!sources.length) return [];

	const groups: IncomingBacklinkGroup[] = [];
	for (const space of spaces) {
		// Fast path: pre-filter candidate source files against the Space's source rule
		// BEFORE calling findNoteByPath so unvisited Spaces are never synchronously full-indexed unnecessarily.
		let candidateSources: readonly string[] = sources;
		if (space.source.mode === 'folder' && space.source.value.trim()) {
			const cleanFolder = space.source.value.trim().replace(/^\/+|\/+$/g, '');
			const prefix = `${cleanFolder}/`;
			candidateSources = sources.filter(p => p.startsWith(prefix));
			if (!candidateSources.length) continue;
		} else if (space.source.mode === 'tag' && space.source.value.trim()) {
			const rawTag = space.source.value.trim().replace(/^#/, '').toLowerCase();
			candidateSources = sources.filter((p) => {
				const af = app.vault.getAbstractFileByPath(p);
				if (!(af instanceof TFile)) return false;
				const fc = app.metadataCache.getFileCache(af);
				const tags = fc ? (getAllTags(fc) ?? []) : [];
				return tags.some(t => {
					const norm = t.replace(/^#/, '').toLowerCase();
					return norm === rawTag || norm.startsWith(`${rawTag}/`);
				});
			});
			if (!candidateSources.length) continue;
		} else if (space.source.mode === 'property' && space.source.propertyKey?.trim()) {
			const propKey = space.source.propertyKey.trim();
			const expectedVal = space.source.propertyValue?.trim().toLowerCase() ?? '';
			candidateSources = sources.filter((p) => {
				const af = app.vault.getAbstractFileByPath(p);
				if (!(af instanceof TFile)) return false;
				const fm: Record<string, unknown> | undefined = app.metadataCache.getFileCache(af)?.frontmatter;
				if (!fm || !Object.prototype.hasOwnProperty.call(fm, propKey)) return false;
				const rawVal: unknown = fm[propKey];
				if (rawVal === null || rawVal === undefined || rawVal === '') return false;
				if (!expectedVal) return true;
				const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
				return vals.some(v => String(v ?? '').trim().toLowerCase() === expectedVal);
			});
			if (!candidateSources.length) continue;
		}
		const records: VaultRecord[] = [];
		for (const sourcePath of candidateSources) {
			const hit = spaceIndex.findNoteByPath(sourcePath, [space]);
			if (hit) records.push(hit.item);
		}
		if (records.length) groups.push({ space, records });
	}
	return groups;
}

/** Checks whether the configured modifier key (`ctrl` includes macOS Cmd) is held on a mouse event. */
export function isWikilinkModifierPressed(e: MouseEvent, key: WikilinkModifierKey = 'ctrl'): boolean {
	if (key === 'alt') return e.altKey;
	if (key === 'shift') return e.shiftKey;
	return e.ctrlKey || e.metaKey;
}

/**
 * Resolves whether clicking a `[[Wikilink]]` in SideInspector should open the target note
 * or filter Library by that value, honoring per-Space default + modifier override.
 */
export function resolveWikilinkClickAction(e: MouseEvent, space?: SpaceConfig): 'open' | 'filter' {
	const baseAction = space?.wikilinkDefaultAction === 'filter' ? 'filter' : 'open';
	const modKey: WikilinkModifierKey = space?.wikilinkModifierKey ?? 'ctrl';
	if (isWikilinkModifierPressed(e, modKey)) {
		return baseAction === 'open' ? 'filter' : 'open';
	}
	return baseAction;
}