import type {
	BannerStickerConfig,
	BannerStickerModePlacement,
	BannerStickerViewMode,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { createIcon } from '../../ui/primitives';
import { t } from '../../i18n';

export const DEFAULT_BANNER_STICKER: BannerStickerConfig = {
	path: '',
	enabled: false,
	x: 82,
	y: 0,
	height: 200,
	flipX: false,
};

export const STICKER_MIN_HEIGHT = 48;
export const STICKER_MAX_HEIGHT = 460;
export const STICKER_MIN_Y = -120;
export const STICKER_MAX_Y = 120;

export const BANNER_STICKER_VIEW_SCALES: Record<BannerStickerViewMode, number> = {
	profile: 1.0,
	dashboard: 0.82,
	slim: 0.44,
};

export interface ResolvedBannerStickerPlacement {
	x: number;
	y: number;
	height: number;
	flipX: boolean;
	isCustom: boolean;
}

export interface BannerStickerEditCallbacks {
	/** Optional visual scale factor (defaults to 1 for true 1:1 previews & live banners). */
	scale?: number;
	onLiveChange?: (sticker: BannerStickerConfig) => void;
	onCommit: (sticker: BannerStickerConfig) => void | Promise<void>;
}

function clampX(val: unknown, fallback = DEFAULT_BANNER_STICKER.x): number {
	return Math.round(Math.min(100, Math.max(0, typeof val === 'number' && Number.isFinite(val) ? val : fallback)));
}

function clampY(val: unknown, fallback = DEFAULT_BANNER_STICKER.y): number {
	return Math.round(
		Math.min(STICKER_MAX_Y, Math.max(STICKER_MIN_Y, typeof val === 'number' && Number.isFinite(val) ? val : fallback)),
	);
}

function clampHeight(val: unknown, fallback = DEFAULT_BANNER_STICKER.height): number {
	return Math.round(
		Math.min(
			STICKER_MAX_HEIGHT,
			Math.max(STICKER_MIN_HEIGHT, typeof val === 'number' && Number.isFinite(val) ? val : fallback),
		),
	);
}

export function getBannerStickerModeLabel(viewMode: BannerStickerViewMode): string {
	if (viewMode === 'dashboard') return t('nav_home');
	if (viewMode === 'slim') return t('flyout_archive');
	return t('nav_profile');
}

/**
 * Resolves the effective sticker placement for a given banner view mode:
 * - Uses explicit per-view override (`sticker.views?.[viewMode]`) when present.
 * - Otherwise applies smart proportional height/offset scaling (`profile`: 1.0, `dashboard`: 0.82, `slim`: 0.44)
 *   so the mascot looks naturally proportioned across all 3 banner heights with zero manual tweaking.
 */
export function resolveBannerStickerPlacement(
	sticker: BannerStickerConfig,
	viewMode: BannerStickerViewMode = 'profile',
): ResolvedBannerStickerPlacement {
	const baseX = clampX(sticker.x, DEFAULT_BANNER_STICKER.x);
	const baseY = clampY(sticker.y, DEFAULT_BANNER_STICKER.y);
	const baseH = clampHeight(sticker.height, DEFAULT_BANNER_STICKER.height);
	const baseFlipX = Boolean(sticker.flipX);

	const autoScale = BANNER_STICKER_VIEW_SCALES[viewMode] ?? 1;
	const autoY = clampY(Math.round(baseY * autoScale), 0);
	const autoH = clampHeight(Math.round(baseH * autoScale), DEFAULT_BANNER_STICKER.height);

	const ov = sticker.views?.[viewMode];
	const isCustom = Boolean(
		ov &&
		(ov.x !== undefined || ov.y !== undefined || ov.height !== undefined || ov.flipX !== undefined),
	);

	return {
		x: ov?.x !== undefined ? clampX(ov.x, baseX) : baseX,
		y: ov?.y !== undefined ? clampY(ov.y, autoY) : autoY,
		height: ov?.height !== undefined ? clampHeight(ov.height, autoH) : autoH,
		flipX: ov?.flipX !== undefined ? Boolean(ov.flipX) : baseFlipX,
		isCustom,
	};
}

/** Updates only `sticker.views[viewMode]`, keeping the other 2 banner modes untouched. */
export function updateBannerStickerViewPlacement(
	sticker: BannerStickerConfig,
	viewMode: BannerStickerViewMode,
	patch: Partial<BannerStickerModePlacement>,
): ResolvedBannerStickerPlacement {
	const cur = resolveBannerStickerPlacement(sticker, viewMode);
	if (!sticker.views) sticker.views = {};
	sticker.views[viewMode] = {
		x: patch.x !== undefined ? clampX(patch.x, cur.x) : cur.x,
		y: patch.y !== undefined ? clampY(patch.y, cur.y) : cur.y,
		height: patch.height !== undefined ? clampHeight(patch.height, cur.height) : cur.height,
		flipX: patch.flipX !== undefined ? Boolean(patch.flipX) : cur.flipX,
	};
	return resolveBannerStickerPlacement(sticker, viewMode);
}

/** Removes the explicit per-view override for `viewMode`, restoring smart proportional auto-scaling. */
export function resetBannerStickerViewPlacement(
	sticker: BannerStickerConfig,
	viewMode: BannerStickerViewMode,
): ResolvedBannerStickerPlacement {
	if (sticker.views) {
		delete sticker.views[viewMode];
		if (Object.keys(sticker.views).length === 0) {
			delete sticker.views;
		}
	}
	return resolveBannerStickerPlacement(sticker, viewMode);
}

/** Applies live CSS custom properties for positioning a Banner Mascot / Sticker with zero static inline assignments. */
export function applyBannerStickerVars(
	el: HTMLElement,
	sticker: BannerStickerConfig,
	scale = 1,
	viewMode: BannerStickerViewMode = 'profile',
): void {
	const placed = resolveBannerStickerPlacement(sticker, viewMode);
	const s = scale > 0 && Number.isFinite(scale) ? scale : 1;
	el.style.setProperty('--bc-sticker-x', `${placed.x}%`);
	el.style.setProperty('--bc-sticker-y', `${Math.round(placed.y * s)}px`);
	el.style.setProperty('--bc-sticker-h', `${Math.round(placed.height * s)}px`);
	el.style.setProperty('--bc-sticker-flip', placed.flipX ? '-1' : '1');
}

/**
 * Appends the optional Banner Mascot / Sticker image to a banner container if enabled & resolvable.
 * When `editable` is supplied (Profile / Dashboard Edit Mode or Settings Preview), wraps the sticker
 * with smooth pointer-captured drag, floating in-bounds control pill (`Mode · - / px / + / Flip / Reset`),
 * and 4 corner resize handles scoped independently to `viewMode`.
 */
export function appendBannerSticker(
	parent: HTMLElement,
	sticker: BannerStickerConfig | undefined,
	spaceIndex: SpaceIndex,
	editable?: BannerStickerEditCallbacks,
	viewMode: BannerStickerViewMode = 'profile',
): HTMLElement | null {
	if (!sticker || !sticker.enabled || !sticker.path?.trim()) return null;
	const src = spaceIndex.resolveImageSrc(sticker.path.trim());
	if (!src) return null;

	const scale = editable?.scale ?? 1;

	if (!editable) {
		const img = parent.createEl('img', {
			cls: 'bc-banner-sticker',
			attr: { loading: 'lazy', decoding: 'async', alt: '', src },
		});
		img.dataset.viewMode = viewMode;
		applyBannerStickerVars(img, sticker, 1, viewMode);
		return img;
	}

	let placement = resolveBannerStickerPlacement(sticker, viewMode);

	const box = parent.createDiv('bc-banner-sticker-box');
	box.dataset.viewMode = viewMode;
	box.dataset.custom = String(placement.isCustom);

	const img = box.createEl('img', {
		cls: 'bc-banner-sticker-img',
		attr: { loading: 'lazy', decoding: 'async', alt: '', draggable: 'false', src },
	});
	img.draggable = false;
	applyBannerStickerVars(box, sticker, scale, viewMode);

	// Always-reachable floating control bar anchored safely in-bounds
	const bar = box.createDiv('bc-sticker-edit-bar bc-mono');
	bar.createSpan({ text: getBannerStickerModeLabel(viewMode), cls: 'bc-sticker-bar-mode' });
	bar.createSpan({ cls: 'bc-sticker-bar-sep' });
	const decBtn = bar.createEl('button', { type: 'button', cls: 'bc-sticker-bar-btn', text: '−', attr: { 'aria-label': 'Smaller' } });
	const sizeLbl = bar.createSpan({ text: `${Math.round(placement.height)}px`, cls: 'bc-sticker-bar-sz' });
	const incBtn = bar.createEl('button', { type: 'button', cls: 'bc-sticker-bar-btn', text: '+', attr: { 'aria-label': 'Larger' } });
	const flipBtn = bar.createEl('button', {
		type: 'button',
		cls: 'bc-sticker-bar-btn',
		attr: { 'aria-label': t('set_sticker_flip') },
	});
	createIcon(flipBtn, 'flip-horizontal-2', 11);

	const resetBtn = bar.createEl('button', {
		type: 'button',
		cls: 'bc-sticker-bar-btn is-reset',
		attr: { 'aria-label': t('wb_widget_color_reset') },
	});
	createIcon(resetBtn, 'rotate-ccw', 11);
	resetBtn.classList.toggle('bc-hidden', !placement.isCustom);

	const syncBox = () => {
		placement = resolveBannerStickerPlacement(sticker, viewMode);
		applyBannerStickerVars(box, sticker, scale, viewMode);
		sizeLbl.setText(`${Math.round(placement.height)}px`);
		box.dataset.custom = String(placement.isCustom);
		resetBtn.classList.toggle('bc-hidden', !placement.isCustom);
		editable.onLiveChange?.(sticker);
	};

	const stepSize = (delta: number) => {
		const cur = resolveBannerStickerPlacement(sticker, viewMode);
		updateBannerStickerViewPlacement(sticker, viewMode, { height: cur.height + delta });
		syncBox();
		void editable.onCommit(sticker);
	};

	decBtn.onclick = (e) => { e.stopPropagation(); stepSize(-20); };
	incBtn.onclick = (e) => { e.stopPropagation(); stepSize(20); };
	flipBtn.onclick = (e) => {
		e.stopPropagation();
		const cur = resolveBannerStickerPlacement(sticker, viewMode);
		updateBannerStickerViewPlacement(sticker, viewMode, { flipX: !cur.flipX });
		syncBox();
		void editable.onCommit(sticker);
	};
	resetBtn.onclick = (e) => {
		e.stopPropagation();
		resetBannerStickerViewPlacement(sticker, viewMode);
		syncBox();
		void editable.onCommit(sticker);
	};

	// 4 Figma-style intuitive corner resize handles (dragging outward ALWAYS grows smoothly!)
	const corners: { id: 'nw' | 'ne' | 'sw' | 'se'; sx: number; sy: number }[] = [
		{ id: 'nw', sx: -1, sy: -1 },
		{ id: 'ne', sx: 1,  sy: -1 },
		{ id: 'sw', sx: -1, sy: 1 },
		{ id: 'se', sx: 1,  sy: 1 },
	];

	for (const c of corners) {
		const handle = box.createDiv(`bc-sticker-resize-handle is-${c.id}`);
		handle.addEventListener('pointerdown', (e) => {
			e.preventDefault();
			e.stopPropagation();
			try {
				handle.setPointerCapture(e.pointerId);
			} catch {
				// Ignore synthetic or cancelled pointer events
			}
			const startX = e.clientX;
			const startY = e.clientY;
			const startH = resolveBannerStickerPlacement(sticker, viewMode).height;
			box.classList.add('is-dragging');

			const onMove = (mv: PointerEvent) => {
				const outX = (mv.clientX - startX) * c.sx;
				const outY = (mv.clientY - startY) * c.sy;
				const rawDelta = Math.abs(outY) >= Math.abs(outX) ? outY : outX;
				const delta = rawDelta / Math.max(0.35, scale);
				updateBannerStickerViewPlacement(sticker, viewMode, { height: startH + delta });
				syncBox();
			};
			const onUp = (up: PointerEvent) => {
				try {
					if (handle.hasPointerCapture(up.pointerId)) {
						handle.releasePointerCapture(up.pointerId);
					}
				} catch {
					// Ignore synthetic or cancelled pointer events
				}
				box.classList.remove('is-dragging');
				handle.removeEventListener('pointermove', onMove);
				handle.removeEventListener('pointerup', onUp);
				handle.removeEventListener('pointercancel', onUp);
				void editable.onCommit(sticker);
			};
			handle.addEventListener('pointermove', onMove);
			handle.addEventListener('pointerup', onUp);
			handle.addEventListener('pointercancel', onUp);
		});
	}

	// Shift + Mouse Wheel over mascot smoothly scales height for the active viewMode
	box.addEventListener('wheel', (e) => {
		if (!e.shiftKey) return;
		e.preventDefault();
		e.stopPropagation();
		stepSize(e.deltaY < 0 ? 12 : -12);
	}, { passive: false });

	// Direct Drag Anywhere on Sticker Box to Reposition X% & Y px for the active viewMode
	box.addEventListener('pointerdown', (e) => {
		if ((e.target as HTMLElement | null)?.closest('.bc-sticker-edit-bar, .bc-sticker-resize-handle')) {
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		const rect = parent.getBoundingClientRect();
		if (rect.width <= 0) return;
		try {
			box.setPointerCapture(e.pointerId);
		} catch {
			// Ignore synthetic or cancelled pointer events
		}
		const startClientX = e.clientX;
		const startClientY = e.clientY;
		const startPlacement = resolveBannerStickerPlacement(sticker, viewMode);
		box.classList.add('is-dragging');

		const onMove = (mv: PointerEvent) => {
			const dxPct = ((mv.clientX - startClientX) / rect.width) * 100;
			const dyPx = (startClientY - mv.clientY) / Math.max(0.35, scale);
			updateBannerStickerViewPlacement(sticker, viewMode, {
				x: startPlacement.x + dxPct,
				y: startPlacement.y + dyPx,
			});
			syncBox();
		};
		const onUp = (up: PointerEvent) => {
			try {
				if (box.hasPointerCapture(up.pointerId)) {
					box.releasePointerCapture(up.pointerId);
				}
			} catch {
				// Ignore synthetic or cancelled pointer events
			}
			box.classList.remove('is-dragging');
			box.removeEventListener('pointermove', onMove);
			box.removeEventListener('pointerup', onUp);
			box.removeEventListener('pointercancel', onUp);
			void editable.onCommit(sticker);
		};
		box.addEventListener('pointermove', onMove);
		box.addEventListener('pointerup', onUp);
		box.addEventListener('pointercancel', onUp);
	});

	return box;
}
