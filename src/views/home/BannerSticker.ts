import type { BannerStickerConfig } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { createIcon } from '../../ui/primitives';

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

export interface BannerStickerEditCallbacks {
	/** Optional visual scale factor (e.g. Settings compact preview scales height proportionally). */
	scale?: number;
	onLiveChange?: (sticker: BannerStickerConfig) => void;
	onCommit: (sticker: BannerStickerConfig) => void | Promise<void>;
}

/** Applies live CSS custom properties for positioning a Banner Mascot / Sticker with zero static inline assignments. */
export function applyBannerStickerVars(
	el: HTMLElement,
	sticker: BannerStickerConfig,
	scale = 1,
): void {
	const x = Math.min(100, Math.max(0, Number.isFinite(sticker.x) ? sticker.x : 82));
	const y = Math.min(STICKER_MAX_Y, Math.max(STICKER_MIN_Y, Number.isFinite(sticker.y) ? sticker.y : 0));
	const h = Math.min(STICKER_MAX_HEIGHT, Math.max(STICKER_MIN_HEIGHT, Number.isFinite(sticker.height) ? sticker.height : 200));
	const s = scale > 0 && Number.isFinite(scale) ? scale : 1;
	el.style.setProperty('--bc-sticker-x', `${x}%`);
	el.style.setProperty('--bc-sticker-y', `${Math.round(y * s)}px`);
	el.style.setProperty('--bc-sticker-h', `${Math.round(h * s)}px`);
	el.style.setProperty('--bc-sticker-flip', sticker.flipX ? '-1' : '1');
}

/**
 * Appends the optional Banner Mascot / Sticker image to a banner container if enabled & resolvable.
 * When `editable` is supplied (Profile / Dashboard Edit Mode or Settings Preview), wraps the sticker
 * with smooth pointer-captured drag, floating in-bounds control pill (`- / px / + / Flip`),
 * and an always-reachable bottom-right resize handle so even tall mascots never clip off-screen!
 */
export function appendBannerSticker(
	parent: HTMLElement,
	sticker: BannerStickerConfig | undefined,
	spaceIndex: SpaceIndex,
	editable?: BannerStickerEditCallbacks,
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
		applyBannerStickerVars(img, sticker, 1);
		return img;
	}

	const box = parent.createDiv('bc-banner-sticker-box');
	const img = box.createEl('img', {
		cls: 'bc-banner-sticker-img',
		attr: { decoding: 'async', alt: '', draggable: 'false', src },
	});
	img.draggable = false;
	applyBannerStickerVars(box, sticker, scale);

	// Always-reachable floating control bar anchored cleanly near bottom center of the sticker
	const bar = box.createDiv('bc-sticker-edit-bar bc-mono');
	const decBtn = bar.createEl('button', { type: 'button', cls: 'bc-sticker-bar-btn', text: '−', attr: { 'aria-label': 'Smaller' } });
	const sizeLbl = bar.createSpan({ text: `${Math.round(sticker.height)}px`, cls: 'bc-sticker-bar-sz' });
	const incBtn = bar.createEl('button', { type: 'button', cls: 'bc-sticker-bar-btn', text: '+', attr: { 'aria-label': 'Larger' } });
	const flipBtn = bar.createEl('button', { type: 'button', cls: 'bc-sticker-bar-btn', attr: { 'aria-label': 'Flip' } });
	createIcon(flipBtn, 'flip-horizontal-2', 11);

	const syncBox = () => {
		applyBannerStickerVars(box, sticker, scale);
		sizeLbl.setText(`${Math.round(sticker.height)}px`);
		editable.onLiveChange?.(sticker);
	};

	const stepSize = (delta: number) => {
		sticker.height = Math.round(
			Math.min(STICKER_MAX_HEIGHT, Math.max(STICKER_MIN_HEIGHT, (sticker.height || 200) + delta)),
		);
		syncBox();
		void editable.onCommit(sticker);
	};

	decBtn.onclick = (e) => { e.stopPropagation(); stepSize(-20); };
	incBtn.onclick = (e) => { e.stopPropagation(); stepSize(20); };
	flipBtn.onclick = (e) => {
		e.stopPropagation();
		sticker.flipX = !sticker.flipX;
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
			handle.setPointerCapture(e.pointerId);
			const startX = e.clientX;
			const startY = e.clientY;
			const startH = sticker.height || 200;
			box.classList.add('is-dragging');

			const onMove = (mv: PointerEvent) => {
				const outX = (mv.clientX - startX) * c.sx;
				const outY = (mv.clientY - startY) * c.sy;
				// Use the stronger outward drag component so diagonal or single-axis drags feel 100% natural
				const rawDelta = Math.abs(outY) >= Math.abs(outX) ? outY : outX;
				const delta = rawDelta / Math.max(0.35, scale);
				sticker.height = Math.round(
					Math.min(STICKER_MAX_HEIGHT, Math.max(STICKER_MIN_HEIGHT, startH + delta)),
				);
				syncBox();
			};
			const onUp = (up: PointerEvent) => {
				if (handle.hasPointerCapture(up.pointerId)) {
					handle.releasePointerCapture(up.pointerId);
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

	// Shift + Mouse Wheel over mascot smoothly scales height
	box.addEventListener('wheel', (e) => {
		if (!e.shiftKey) return;
		e.preventDefault();
		e.stopPropagation();
		stepSize(e.deltaY < 0 ? 12 : -12);
	}, { passive: false });

	// Direct Drag Anywhere on Sticker Box to Reposition X% & Y px
	box.addEventListener('pointerdown', (e) => {
		if ((e.target as HTMLElement | null)?.closest('.bc-sticker-edit-bar, .bc-sticker-resize-handle')) {
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		const rect = parent.getBoundingClientRect();
		if (rect.width <= 0) return;
		box.setPointerCapture(e.pointerId);
		const startClientX = e.clientX;
		const startClientY = e.clientY;
		const startX = sticker.x;
		const startY = sticker.y;
		box.classList.add('is-dragging');

		const onMove = (mv: PointerEvent) => {
			const dxPct = ((mv.clientX - startClientX) / rect.width) * 100;
			const dyPx = (startClientY - mv.clientY) / Math.max(0.35, scale);
			sticker.x = Math.round(Math.min(100, Math.max(0, startX + dxPct)));
			sticker.y = Math.round(Math.min(STICKER_MAX_Y, Math.max(STICKER_MIN_Y, startY + dyPx)));
			syncBox();
		};
		const onUp = (up: PointerEvent) => {
			if (box.hasPointerCapture(up.pointerId)) {
				box.releasePointerCapture(up.pointerId);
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
