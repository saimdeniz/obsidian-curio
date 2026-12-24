import type { SavedBaseView, ShelfViewMode, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { toFiniteNumber } from '../../core/DateUtils';
import {
	contrastInkForHex,
	getValueStyle,
	normalizeShelfSpineColorMode,
	packShelfRows,
	resolveSpineColor,
	resolveStripeBrand,
} from '../../core/CoverStudio';
import { extractCoverDominantColor, getCachedCoverColor } from '../../core/CoverColorExtractor';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { attachBatchLoader, createIcon } from '../../ui/primitives';

export interface ShelfRenderParams {
	parent: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	registerObserver: (obs: { disconnect(): void }) => void;
}

function extractFirstString(raw: unknown): string {
	if (raw === null || raw === undefined) return '';
	const v: unknown = Array.isArray(raw) ? raw[0] : raw;
	if (typeof v === 'string') return v.replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	return '';
}

function computeBookSpineWidth(
	rec: VaultRecord,
	thickNum: number | null,
	hasThickRange: boolean,
	minThick: number,
	maxThick: number,
): number {
	if (thickNum !== null && thickNum > 0) {
		const norm = hasThickRange
			? (thickNum - minThick) / (maxThick - minThick)
			: Math.min(1, thickNum / 600);
		return Math.round(28 + norm * 38);
	}
	// Subtle natural width rhythm (33–43px) when no thickness property is mapped
	let h = 0;
	for (let i = 0; i < rec.title.length; i++) h = (h * 31 + rec.title.charCodeAt(i)) | 0;
	return 33 + (Math.abs(h) % 6) * 2;
}

function measureShelfWidth(shelfRoot: HTMLElement, parent: HTMLElement): number {
	const w = shelfRoot.clientWidth
		|| parent.clientWidth
		|| shelfRoot.closest<HTMLElement>('.bc-records-results')?.clientWidth
		|| shelfRoot.closest<HTMLElement>('.bc-workspace')?.clientWidth
		|| 1040;
	return Math.max(240, w - 30);
}

/**
 * 60fps Physical Shelf View (Library 3rd layout mode alongside Cards & Table):
 * - Packs items dynamically to the live container width (and re-packs cleanly on panel/window resize)
 *   with CSS `content-visibility: auto` and `contain: layout style paint`.
 * - Supports 3 Spine Color Modes: Editorial Palette (per-record or grouped by property),
 *   Cover Dominant Color (lazy cached 16x16 canvas extraction), and Top Band with subtle tone variation.
 */
export function renderShelfView(params: ShelfRenderParams): void {
	const {
		parent,
		space,
		view,
		items,
		allSorted,
		spaceIndex,
		onOpenInspector,
		registerObserver,
	} = params;

	const shelfCfg = space.coverStudio?.shelf;
	const mode: ShelfViewMode = view.shelfMode ?? shelfCfg?.mode ?? 'bookshelf';
	const thickProp = shelfCfg?.thicknessProperty?.trim() || '';
	const stripeProp = shelfCfg?.stripeProperty?.trim() || '';
	const colorProp = shelfCfg?.colorProperty?.trim() || '';
	const spineColorMode = normalizeShelfSpineColorMode(shelfCfg?.spineColorMode);
	const showTitle = shelfCfg?.showTitleOnSpine !== false;
	const imgProp = view.imageProperty || space.roles.coverImage || '';

	let minThick = Infinity;
	let maxThick = -Infinity;
	const thickByPath = new Map<string, number | null>();
	if (mode === 'bookshelf' && thickProp) {
		for (const r of items) {
			const n = toFiniteNumber(FormulaEngine.getRecordValue(r, thickProp, space.formulas));
			thickByPath.set(r.filePath, n);
			if (n !== null && n > 0) {
				if (n < minThick) minThick = n;
				if (n > maxThick) maxThick = n;
			}
		}
	}
	const hasThickRange = Number.isFinite(minThick) && Number.isFinite(maxThick) && maxThick > minThick;

	const widthByPath = new Map<string, number>();
	if (mode === 'bookshelf') {
		for (const r of items) {
			const tNum = thickByPath.get(r.filePath) ?? null;
			widthByPath.set(r.filePath, computeBookSpineWidth(r, tNum, hasThickRange, minThick, maxThick));
		}
	}

	const shelfRoot = parent.createDiv(`bc-shelf-stage bc-shelf-mode-${mode}`);
	let innerObservers: IntersectionObserver[] = [];

	const clearInnerObservers = () => {
		for (const o of innerObservers) o.disconnect();
		innerObservers = [];
	};

	const resolveRecordSpineColor = (
		rec: VaultRecord,
		brandColor: string | null | undefined,
		coverSrc: string | null,
	) => {
		const colorPropVal = colorProp
			? extractFirstString(FormulaEngine.getRecordValue(rec, colorProp, space.formulas))
			: '';
		const colorPropCustom = colorPropVal
			? (getValueStyle(space.coverStudio, colorProp, colorPropVal)?.color ?? null)
			: null;
		const cachedCover = spineColorMode === 'cover' && coverSrc ? getCachedCoverColor(coverSrc) : null;
		const resolved = resolveSpineColor({
			mode: spineColorMode,
			titleSeed: rec.title,
			brandColor,
			colorPropValue: colorPropVal,
			colorPropCustomColor: colorPropCustom,
			coverColor: typeof cachedCover === 'string' ? cachedCover : null,
		});
		return {
			resolved,
			needsCoverExtract: spineColorMode === 'cover' && Boolean(coverSrc) && cachedCover === undefined,
		};
	};

	const mountRowsForWidth = (availRowWidth: number) => {
		clearInnerObservers();
		shelfRoot.empty();

		let rows: VaultRecord[][];
		if (mode === 'gameshelf_box') {
			const boxW = Math.max(120, view.cardSize || 168);
			const boxPerRow = Math.max(3, Math.min(12, Math.floor((availRowWidth + 14) / (boxW + 14))));
			rows = [];
			for (let i = 0; i < items.length; i += boxPerRow) {
				rows.push(items.slice(i, i + boxPerRow));
			}
		} else if (mode === 'bookshelf') {
			rows = packShelfRows(items, availRowWidth, r => widthByPath.get(r.filePath) ?? 38, 4);
		} else {
			rows = packShelfRows(items, availRowWidth, () => 34, 4);
		}

		attachBatchLoader({
			parent: shelfRoot,
			total: rows.length,
			batchSize: 6,
			rootMargin: '640px',
			registerObserver: (obs) => {
				innerObservers.push(obs);
				registerObserver(obs);
			},
			onRenderBatch: (startRow, endRow) => {
				const frag = createFragment();
				for (let rIdx = startRow; rIdx < endRow; rIdx++) {
					const rowItems = rows[rIdx];
					const rowWrap = createDiv('bc-shelf-row-wrap');
					const rowEl = rowWrap.createDiv('bc-shelf-row');

					for (let i = 0; i < rowItems.length; i++) {
						const rec = rowItems[i];
						const stripeRaw = stripeProp ? extractFirstString(FormulaEngine.getRecordValue(rec, stripeProp, space.formulas)) : '';
						const brand = stripeRaw ? resolveStripeBrand(stripeRaw, space.coverStudio, spaceIndex, stripeProp) : null;
						const rawImg = imgProp && (mode === 'gameshelf_box' || spineColorMode === 'cover')
							? FormulaEngine.getRecordValue(rec, imgProp, space.formulas)
							: null;
						const coverSrc = rawImg ? spaceIndex.resolveImageSrc(rawImg) : null;

						if (mode === 'bookshelf') {
							const spine = rowEl.createEl('button', {
								type: 'button',
								cls: 'bc-book-spine',
								attr: { title: stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
							});
							const thickNum = thickByPath.get(rec.filePath) ?? null;
							const wPx = widthByPath.get(rec.filePath) ?? 38;
							const hPx = 196 + ((Math.abs(rec.title.length * 13 + i * 7) % 6) * 5);

							const { resolved, needsCoverExtract } = resolveRecordSpineColor(rec, brand?.color, coverSrc);
							spine.style.setProperty('--bc-spine-w', `${wPx}px`);
							spine.style.setProperty('--bc-spine-h', `${hPx}px`);
							spine.style.setProperty('--bc-spine-bg', resolved.bg);
							spine.style.setProperty('--bc-spine-ink', resolved.ink);

							if (needsCoverExtract && coverSrc) {
								void extractCoverDominantColor(coverSrc, () => spine.isConnected).then((hex) => {
									if (!hex || !spine.isConnected) return;
									spine.style.setProperty('--bc-spine-bg', hex);
									spine.style.setProperty('--bc-spine-ink', contrastInkForHex(hex));
								});
							}

							if (brand && spineColorMode !== 'stripe') {
								const tagBand = spine.createDiv('bc-book-stripe-tag');
								tagBand.style.setProperty('--bc-band-bg', brand.color);
							} else {
								spine.createDiv('bc-book-rib');
							}
							if (showTitle) {
								spine.createSpan({ text: rec.title, cls: 'bc-spine-title' });
							}
							if (thickNum !== null && thickNum > 0) {
								spine.createSpan({ text: String(Math.round(thickNum)), cls: 'bc-spine-foot bc-mono' });
							} else {
								spine.createDiv('bc-book-rib bc-book-rib-foot');
							}
							spine.onclick = () => onOpenInspector(space, allSorted, rec.filePath);
						} else if (mode === 'gameshelf_spine') {
							const gSpine = rowEl.createEl('button', {
								type: 'button',
								cls: 'bc-game-spine',
								attr: { title: stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
							});
							const { resolved, needsCoverExtract } = resolveRecordSpineColor(rec, brand?.color, coverSrc);
							const bandColor = brand?.color ?? resolved.bg;
							const bandInk = brand?.ink ?? resolved.ink;
							gSpine.style.setProperty('--bc-band-bg', bandColor);
							gSpine.style.setProperty('--bc-band-ink', bandInk);
							gSpine.style.setProperty('--bc-spine-tint', resolved.bg);

							if (needsCoverExtract && coverSrc) {
								void extractCoverDominantColor(coverSrc, () => gSpine.isConnected).then((hex) => {
									if (!hex || !gSpine.isConnected) return;
									gSpine.style.setProperty('--bc-spine-tint', hex);
									if (!brand) {
										gSpine.style.setProperty('--bc-band-bg', hex);
										gSpine.style.setProperty('--bc-band-ink', contrastInkForHex(hex));
									}
								});
							}

							const topBand = gSpine.createDiv('bc-game-spine-band bc-mono');
							if (brand?.logo?.kind === 'image') {
								topBand.createEl('img', {
									cls: 'bc-shelf-spine-logo',
									attr: { loading: 'lazy', decoding: 'async', alt: brand.logo.label, src: brand.logo.src },
								});
							} else if (brand?.logo?.kind === 'icon') {
								createIcon(topBand, brand.logo.icon, 13);
							} else {
								topBand.setText(brand?.short || '•');
							}

							const mid = gSpine.createDiv('bc-game-spine-body');
							if (showTitle) {
								mid.createSpan({ text: rec.title, cls: 'bc-spine-title' });
							}
							gSpine.createDiv('bc-game-spine-foot');
							gSpine.onclick = () => onOpenInspector(space, allSorted, rec.filePath);
						} else {
							const box = rowEl.createEl('article', {
								cls: 'bc-game-box',
								attr: { title: rec.title },
							});
							box.onclick = () => onOpenInspector(space, allSorted, rec.filePath);

							if (stripeRaw && brand) {
								const hdr = box.createDiv('bc-game-box-hdr bc-mono');
								hdr.style.setProperty('--bc-band-bg', brand.color);
								hdr.style.setProperty('--bc-band-ink', brand.ink);
								if (brand.logo?.kind === 'image') {
									hdr.createEl('img', {
										cls: 'bc-shelf-box-logo',
										attr: { loading: 'lazy', decoding: 'async', alt: brand.logo.label, src: brand.logo.src },
									});
								} else if (brand.logo?.kind === 'icon') {
									createIcon(hdr, brand.logo.icon, 12);
								}
								hdr.createSpan({ text: stripeRaw });
							}

							const cover = box.createDiv('bc-game-box-cover');
							if (coverSrc) {
								cover.createEl('img', {
									cls: 'bc-game-box-img',
									attr: { loading: 'lazy', decoding: 'async', alt: rec.title, src: coverSrc },
								});
							} else {
								cover.createDiv({ text: rec.title, cls: 'bc-game-box-fallback' });
							}
							renderCoverStudioOverlays(cover, rec, space, spaceIndex);
							box.createDiv({ text: rec.title, cls: 'bc-game-box-title' });
						}
					}

					rowWrap.createDiv('bc-shelf-ledge');
					frag.appendChild(rowWrap);
				}
				shelfRoot.appendChild(frag);
			},
		});
	};

	let lastAvailWidth = measureShelfWidth(shelfRoot, parent);
	mountRowsForWidth(lastAvailWidth);

	// Re-pack shelf rows smoothly when window or Side Inspector resizes (skip tiny single-row groups)
	const win = parent.ownerDocument.defaultView ?? window;
	if (items.length > 6 && typeof win.ResizeObserver === 'function') {
		let resizeRaf: number | null = null;
		const ro = new win.ResizeObserver(() => {
			if (resizeRaf !== null) win.cancelAnimationFrame(resizeRaf);
			resizeRaf = win.requestAnimationFrame(() => {
				resizeRaf = null;
				if (!shelfRoot.isConnected) return;
				const nextW = measureShelfWidth(shelfRoot, parent);
				if (Math.abs(nextW - lastAvailWidth) >= 24) {
					lastAvailWidth = nextW;
					mountRowsForWidth(nextW);
				}
			});
		});
		ro.observe(shelfRoot);
		registerObserver({
			disconnect: () => {
				if (resizeRaf !== null) {
					win.cancelAnimationFrame(resizeRaf);
					resizeRaf = null;
				}
				clearInnerObservers();
				ro.disconnect();
			},
		});
	}
}
