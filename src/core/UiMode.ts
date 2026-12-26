import { Platform } from 'obsidian';
import type { UiMode } from '../types';

export type ResolvedUiMode = 'desktop' | 'mobile';

/** Pane width threshold (px) below which `'auto'` switches to Mobile App Mode. */
export const MOBILE_AUTO_BREAKPOINT = 640;

/**
 * Pure resolver for Curio's effective UI mode (`'desktop'` vs `'mobile'`).
 * - `'mobile'`  -> always `'mobile'` (allows live mobile preview on desktop)
 * - `'desktop'` -> always `'desktop'`
 * - `'auto'` (or undefined) -> `'mobile'` on Obsidian mobile or narrow panes (`<= 640px`), else `'desktop'`.
 */
export function resolveEffectiveUiMode(
	setting: UiMode | undefined,
	containerWidth: number,
	isPlatformMobile: boolean,
): ResolvedUiMode {
	if (setting === 'mobile') return 'mobile';
	if (setting === 'desktop') return 'desktop';
	return isPlatformMobile || (containerWidth > 0 && containerWidth <= MOBILE_AUTO_BREAKPOINT)
		? 'mobile'
		: 'desktop';
}

/** Safely reads `Platform.isMobile` from Obsidian (safe in non-Obsidian / unit-test environments). */
export function isObsidianMobile(): boolean {
	try {
		return Boolean((Platform as { isMobile?: boolean } | undefined)?.isMobile);
	} catch {
		return false;
	}
}
