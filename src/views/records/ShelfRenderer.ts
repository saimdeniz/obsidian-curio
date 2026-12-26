import type {
	SavedBaseView,
	ShelfMaterial,
	ShelfSpineColorMode,
	ShelfSpineFinish,
	ShelfViewMode,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { toFiniteNumber } from '../../core/DateUtils';
import { isRecordFavorite } from '../../core/FavoritesUtils';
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

export interface ShelfRowRenderContext {
	space: SpaceConfig;
	view: SavedBaseView;
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	mode: ShelfViewMode;
	thickProp: string;
	stripeProp: string;
	colorProp: string;
	spineColorMode: ShelfSpineColorMode;
	showTitle: boolean;
	imgProp: string;
	material: ShelfMaterial;
	spineFinish: ShelfSpineFinish;
	leanEndBook: boolean;
	shelfGlow: boolean;
	faceOutFavorites: boolean;
	thickByPath: Map<string, number | null>;
	widthByPath: Map<string, number>;
	faceOutByPath: Map<string, string>;
	lastAvailRowWidth: number;
}

const SHELF_FACEOUT_WIDTH_PX = 116;
const SHELF_GAP_PX = 4;
const SHELF_LEAN_MIN_FREE_PX = 24;

export function normalizeShelfMaterial(raw?: string): ShelfMaterial {
	if (raw === 'walnut' || raw === 'oak' || raw === 'slate' || raw === 'alcove') return raw;
	return 'hairline';
}

export function normalizeShelfSpineFinish(raw?: string): ShelfSpineFinish {
	if (raw === 'ribbed' || raw === 'foil' || raw === 'linen') return raw;
	return 'matte';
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

/** Precomputes thickness ranges & spine widths once for a Space shelf pass (shared by Virtual & Paginated Shelf). */
export function createShelfRowContext(params: {
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
}): ShelfRowRenderContext {
	const { space, view, items, allSorted, spaceIndex, onOpenInspector } = params;
	const shelfCfg = space.coverStudio?.shelf;
	const mode: ShelfViewMode = view.shelfMode ?? shelfCfg?.mode ?? 'bookshelf';
	const thickProp = shelfCfg?.thicknessProperty?.trim() || '';
	const stripeProp = shelfCfg?.stripeProperty?.trim() || '';
	const colorProp = shelfCfg?.colorProperty?.trim() || '';
	const spineColorMode = normalizeShelfSpineColorMode(shelfCfg?.spineColorMode);
	const showTitle = shelfCfg?.showTitleOnSpine !== false;
	const imgProp = view.imageProperty || space.roles.coverImage || '';
	const material = normalizeShelfMaterial(shelfCfg?.material);
	const spineFinish = normalizeShelfSpineFinish(shelfCfg?.spineFinish);
	const leanEndBook = Boolean(shelfCfg?.leanEndBook);
	const shelfGlow = Boolean(shelfCfg?.shelfGlow);
	const faceOutFavorites = Boolean(shelfCfg?.faceOutFavorites);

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
	const faceOutByPath = new Map<string, string>();
	if (mode === 'bookshelf') {
		for (const r of items) {
			if (faceOutFavorites && imgProp && isRecordFavorite(space, r)) {
				const rawImg = FormulaEngine.getRecordValue(r, imgProp, space.formulas);
				const coverSrc = rawImg ? spaceIndex.resolveImageSrc(rawImg) : null;
				if (coverSrc) {
					faceOutByPath.set(r.filePath, coverSrc);
					widthByPath.set(r.filePath, SHELF_FACEOUT_WIDTH_PX);
					continue;
				}
			}
			const tNum = thickByPath.get(r.filePath) ?? null;
			widthByPath.set(r.filePath, computeBookSpineWidth(r, tNum, hasThickRange, minThick, maxThick));
		}
	}

	return {
		space,
		view,
		allSorted,
		spaceIndex,
		onOpenInspector,
		mode,
		thickProp,
		stripeProp,
		colorProp,
		spineColorMode,
		showTitle,
		imgProp,
		material,
		spineFinish,
		leanEndBook,
		shelfGlow,
		faceOutFavorites,
		thickByPath,
		widthByPath,
		faceOutByPath,
		lastAvailRowWidth: 0,
	};
}

/** Packs records into shelf rows matching the active shelf mode and available row width. */
export function packRecordsForShelfMode(
	ctx: ShelfRowRenderContext,
	items: VaultRecord[],
	availRowWidth: number,
): VaultRecord[][] {
	ctx.lastAvailRowWidth = availRowWidth;
	if (ctx.mode === 'gameshelf_box') {
		const boxW = Math.max(120, ctx.view.cardSize || 168);
		const boxPerRow = Math.max(3, Math.min(12, Math.floor((availRowWidth + 14) / (boxW + 14))));
		const rows: VaultRecord[][] = [];
		for (let i = 0; i < items.length; i += boxPerRow) {
			rows.push(items.slice(i, i + boxPerRow));
		}
		return rows;
	}
	if (ctx.mode === 'bookshelf') {
		return packShelfRows(items, availRowWidth, r => ctx.widthByPath.get(r.filePath) ?? 38, SHELF_GAP_PX);
	}
	return packShelfRows(items, availRowWidth, () => 34, SHELF_GAP_PX);
}

/** Builds a single physical `.bc-shelf-row-wrap` DOM element (shared by Virtual & Paginated Shelf). */
export function renderShelfRowElement(ctx: ShelfRowRenderContext, rowItems: VaultRecord[]): HTMLElement {
	const {
		space,
		allSorted,
		spaceIndex,
		onOpenInspector,
		mode,
		stripeProp,
		colorProp,
		spineColorMode,
		showTitle,
		imgProp,
		material,
		spineFinish,
		leanEndBook,
		shelfGlow,
		faceOutFavorites,
		thickByPath,
		widthByPath,
		faceOutByPath,
		lastAvailRowWidth,
	} = ctx;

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

	const rowWrap = createDiv('bc-shelf-row-wrap');
	rowWrap.dataset.shelfMat = material;
	if (mode === 'bookshelf') {
		rowWrap.dataset.shelfFin = spineFinish;
	}
	if (shelfGlow) {
		rowWrap.classList.add('is-shelf-glow');
	}
	if (mode === 'bookshelf' && leanEndBook) {
		rowWrap.classList.add('is-shelf-lean');
	}

	let shouldLeanLastSpine = false;
	if (mode === 'bookshelf' && leanEndBook && rowItems.length >= 2) {
		const lastRec = rowItems[rowItems.length - 1];
		if (!faceOutByPath.has(lastRec.filePath)) {
			let usedWidth = Math.max(0, rowItems.length - 1) * SHELF_GAP_PX;
			for (let j = 0; j < rowItems.length; j++) {
				usedWidth += widthByPath.get(rowItems[j].filePath) ?? 38;
			}
			shouldLeanLastSpine = lastAvailRowWidth <= 0 || (lastAvailRowWidth - usedWidth) >= SHELF_LEAN_MIN_FREE_PX;
		}
	}

	const rowEl = rowWrap.createDiv('bc-shelf-row');

	for (let i = 0; i < rowItems.length; i++) {
		const rec = rowItems[i];
		const stripeRaw = stripeProp ? extractFirstString(FormulaEngine.getRecordValue(rec, stripeProp, space.formulas)) : '';
		const brand = stripeRaw ? resolveStripeBrand(stripeRaw, space.coverStudio, spaceIndex, stripeProp) : null;
		const faceOutCoverSrc = mode === 'bookshelf' && faceOutFavorites
			? (faceOutByPath.get(rec.filePath) ?? null)
			: null;
		const rawImg = !faceOutCoverSrc && imgProp && (mode === 'gameshelf_box' || spineColorMode === 'cover')
			? FormulaEngine.getRecordValue(rec, imgProp, space.formulas)
			: null;
		const coverSrc = faceOutCoverSrc ?? (rawImg ? spaceIndex.resolveImageSrc(rawImg) : null);

		if (mode === 'bookshelf' && faceOutCoverSrc) {
			const faceOut = rowEl.createEl('button', {
				type: 'button',
				cls: 'bc-book-faceout',
				attr: { title: stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
			});
			const img = faceOut.createEl('img', {
				cls: 'bc-book-faceout-img',
				attr: { loading: 'lazy', decoding: 'async', alt: rec.title },
			});
			img.src = faceOutCoverSrc;
			faceOut.onclick = () => onOpenInspector(space, allSorted, rec.filePath);
		} else if (mode === 'bookshelf') {
			const isLeaningEnd = shouldLeanLastSpine && i === rowItems.length - 1;
			const spine = rowEl.createEl('button', {
				type: 'button',
				cls: isLeaningEnd ? 'bc-book-spine is-leaning-end' : 'bc-book-spine',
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
	return rowWrap;
}

/**
 * Physical Shelf View renderer for paginated mode (Scroll mode uses VirtualRecordsRenderer
 * for O(1) windowed DOM count across 3,000+ records and grouped shelves).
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

	const ctx = createShelfRowContext({ space, view, items, allSorted, spaceIndex, onOpenInspector });
	const shelfRoot = parent.createDiv(`bc-shelf-stage bc-shelf-mode-${ctx.mode}`);
	shelfRoot.dataset.shelfMat = ctx.material;
	if (ctx.mode === 'bookshelf') {
		shelfRoot.dataset.shelfFin = ctx.spineFinish;
	}
	if (ctx.shelfGlow) shelfRoot.classList.add('is-shelf-glow');
	if (ctx.mode === 'bookshelf' && ctx.leanEndBook) shelfRoot.classList.add('is-shelf-lean');
	let innerObservers: IntersectionObserver[] = [];

	const clearInnerObservers = () => {
		for (const o of innerObservers) o.disconnect();
		innerObservers = [];
	};

	const mountRowsForWidth = (availRowWidth: number) => {
		clearInnerObservers();
		shelfRoot.empty();

		const rows = packRecordsForShelfMode(ctx, items, availRowWidth);
		attachBatchLoader({
			parent: shelfRoot,
			total: rows.length,
			batchSize: 6,
			rootMargin: '640px',
			registerObserver: (obs) => {
				innerObservers.push(obs);
			},
			onRenderBatch: (startRow, endRow) => {
				const frag = createFragment();
				for (let rIdx = startRow; rIdx < endRow; rIdx++) {
					frag.appendChild(renderShelfRowElement(ctx, rows[rIdx]));
				}
				shelfRoot.appendChild(frag);
			},
		});
	};

	let lastAvailWidth = measureShelfWidth(shelfRoot, parent);
	mountRowsForWidth(lastAvailWidth);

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
	} else {
		registerObserver({ disconnect: clearInnerObservers });
	}
}
