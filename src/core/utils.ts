/**
 * Generates a short collision-resistant identifier with an optional prefix.
 */
export function uid(prefix = 'id'): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Clamps a numeric value `n` to the inclusive range `[min, max]`.
 */
export function clamp(n: number, min: number, max: number): number {
	if (min > max) return Math.min(min, Math.max(max, n));
	return Math.min(max, Math.max(min, n));
}

/**
 * Returns `true` when focus currently rests inside a text-editable form control
 * (`INPUT`, `TEXTAREA`, `SELECT`, or `contenteditable`) in `doc` (or the active document).
 */
export function isEditableFocused(doc?: Document): boolean {
	const targetDoc = doc
		?? (typeof activeDocument !== 'undefined' ? activeDocument : undefined);
	const ae = targetDoc?.activeElement as HTMLElement | null | undefined;
	if (!ae) return false;
	const tag = ae.tagName;
	if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
	if (ae.isContentEditable) return true;
	const ce = ae.getAttribute?.('contenteditable');
	return ce === '' || ce === 'true';
}

/**
 * Maps a non-negative count against a maximum into a 5-step heatmap intensity bucket (`0..4`).
 */
export function heatmapLevelFor(count: number, max: number): number {
	if (!Number.isFinite(count) || count <= 0) return 0;
	const effMax = Math.max(Number.isFinite(max) ? max : 1, 1);
	const ratio = count / effMax;
	if (ratio <= 0.25) return 1;
	if (ratio <= 0.50) return 2;
	if (ratio <= 0.75) return 3;
	return 4;
}

/**
 * Safely converts an unknown frontmatter/field value to a readable string without ever producing `[object Object]`.
 */
export function safeStr(v: unknown): string {
	if (v === null || v === undefined) return '';
	if (typeof v === 'string') return v;
	if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
	if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : '';
	if (Array.isArray(v)) return v.map(safeStr).filter(Boolean).join(', ');
	if (typeof v === 'object') {
		try { return JSON.stringify(v); } catch { return ''; }
	}
	return '';
}

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Strips Obsidian `[[Target|Alias]]` / `[[Target]]` wikilink brackets to a clean display label. */
export function stripWikilinkSyntax(raw: string): string {
	return raw.replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
}

/** Returns today's local calendar date formatted as `YYYY-MM-DD`. */
export function getLocalIsoToday(): string {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

/** Returns true when `key` is a writable Markdown YAML frontmatter property (not `file.*`, `formula.*`, `addon.*`, or prototype keys). */
export function isWritableFrontmatterKey(key: string): boolean {
	const trimmed = key.trim();
	if (!trimmed) return false;
	if (trimmed.startsWith('file.') || trimmed.startsWith('formula.') || trimmed.startsWith('addon.')) return false;
	if (trimmed === '__proto__' || trimmed === 'constructor' || trimmed === 'prototype') return false;
	return true;
}
