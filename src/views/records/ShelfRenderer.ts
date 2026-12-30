import type {
	SavedBaseView,
	ShelfMaterial,
	ShelfPropConfig,
	ShelfSpineColorMode,
	ShelfSpineFinish,
	ShelfViewMode,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { toFiniteNumber } from '../../core/DateUtils';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import {
	contrastInkForHex,
	getValueStyle,
	normalizeShelfSpineColorMode,
	resolveShelfCoverArtBand,
	resolveSpineColor,
	resolveStripeBrand,
} from '../../core/CoverStudio';
import {
	buildPackedShelfRows,
	computeShelfSpineHeight,
	resolveBookSpineFinish,
	resolveBookSpineTypo,
	SHELF_FACEOUT_WIDTH_PX,
	type ShelfPackedRow,
} from '../../core/ShelfLayout';
import {
	extractCoverDominantColor,
	getCachedCoverColor,
	sampleDominantHexFromImage,
} from '../../core/CoverColorExtractor';
import { getShelfFastThumbSrc, recordShelfCoverLoaded } from '../../core/ShelfThumbCache';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { attachBatchLoader, createIcon } from '../../ui/primitives';
import {
	renderShelfFigureElement,
	wireShelfDropZone,
	type ShelfDecorateContext,
} from './ShelfFigureRenderer';

export interface ShelfRowPlaqueOptions {
	label: string;
	countLabel: string;
	collapsed?: boolean;
	onToggleCollapse?: () => void;
}

export interface ShelfRenderParams {
	parent: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	registerObserver: (obs: { disconnect(): void }) => void;
	groupKey?: string;
	plaque?: ShelfRowPlaqueOptions;
	isFiltered?: boolean;
	decorate?: ShelfDecorateContext;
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
	coverArtBand: boolean;
	showTitle: boolean;
	imgProp: string;
	material: ShelfMaterial;
	spineFinish: ShelfSpineFinish;
	leanEndBook: boolean;
	shelfGlow: boolean;
	faceOutFavorites: boolean;
	horizontalStacks: boolean;
	brassPlaques: boolean;
	cabinetFrame: boolean;
	props: ShelfPropConfig[];
	isFiltered: boolean;
	decorate?: ShelfDecorateContext;
	thickByPath: Map<string, number | null>;
	widthByPath: Map<string, number>;
	faceOutByPath: Map<string, string>;
	coverSrcByPath: Map<string, string | null>;
	lastAvailRowWidth: number;
	isScrolling?: () => boolean;
}

export function normalizeShelfMaterial(raw?: string): ShelfMaterial {
	if (raw === 'walnut' || raw === 'oak' || raw === 'slate' || raw === 'alcove') return raw;
	return 'hairline';
}

export function normalizeShelfSpineFinish(raw?: string): ShelfSpineFinish {
	if (raw === 'ribbed' || raw === 'foil' || raw === 'linen' || raw === 'mixed') return raw;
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

/** Computes exact inner usable shelf row width after row padding, cabinet borders, and decorate end-zone. */
export function resolveShelfInnerWidth(
	hostWidth: number,
	opts: { cabinetFrame?: boolean; decorateMode?: boolean },
): number {
	const chromeW = 28
		+ (opts.cabinetFrame ? 14 : 0)
		+ (opts.decorateMode ? 64 : 0)
		+ 12;
	return Math.max(220, hostWidth - chromeW);
}

function measureShelfWidth(
	shelfRoot: HTMLElement,
	parent: HTMLElement,
	opts: { cabinetFrame?: boolean; decorateMode?: boolean },
): number {
	const w = shelfRoot.clientWidth
		|| parent.clientWidth
		|| shelfRoot.closest<HTMLElement>('.bc-records-results')?.clientWidth
		|| shelfRoot.closest<HTMLElement>('.bc-workspace')?.clientWidth
		|| 1040;
	return resolveShelfInnerWidth(w, opts);
}

/** Precomputes thickness ranges, face-out covers & spine widths once for a Space shelf pass. */
export function createShelfRowContext(params: {
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	isFiltered?: boolean;
	decorate?: ShelfDecorateContext;
}): ShelfRowRenderContext {
	const {
		space,
		view,
		items,
		allSorted,
		spaceIndex,
		onOpenInspector,
		isFiltered = false,
		decorate,
	} = params;
	const shelfCfg = space.coverStudio?.shelf;
	const mode: ShelfViewMode = view.shelfMode ?? shelfCfg?.mode ?? 'bookshelf';
	const thickProp = shelfCfg?.thicknessProperty?.trim() || '';
	const stripeProp = shelfCfg?.stripeProperty?.trim() || '';
	const colorProp = shelfCfg?.colorProperty?.trim() || '';
	const spineColorMode = normalizeShelfSpineColorMode(shelfCfg?.spineColorMode);
	const coverArtBand = resolveShelfCoverArtBand(shelfCfg);
	const showTitle = shelfCfg?.showTitleOnSpine !== false;
	const imgProp = view.imageProperty ?? space.roles.coverImage ?? '';
	const material = normalizeShelfMaterial(shelfCfg?.material);
	const spineFinish = normalizeShelfSpineFinish(shelfCfg?.spineFinish);
	const leanEndBook = Boolean(shelfCfg?.leanEndBook);
	const shelfGlow = Boolean(shelfCfg?.shelfGlow);
	const faceOutFavorites = Boolean(shelfCfg?.faceOutFavorites);
	const horizontalStacks = Boolean(shelfCfg?.horizontalStacks);
	const brassPlaques = Boolean(shelfCfg?.brassPlaques);
	const cabinetFrame = Boolean(shelfCfg?.cabinetFrame);
	const props = Array.isArray(shelfCfg?.props) ? shelfCfg.props : [];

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
	if (mode === 'bookshelf' || mode === 'gameshelf_spine') {
		for (const r of items) {
			if (faceOutFavorites && imgProp && isRecordFavorite(space, r)) {
				const coverSrc = resolveRecordCoverSrc(space, r, spaceIndex, imgProp);
				if (coverSrc) {
					faceOutByPath.set(r.filePath, coverSrc);
					widthByPath.set(r.filePath, SHELF_FACEOUT_WIDTH_PX);
					continue;
				}
			}
			if (mode === 'bookshelf') {
				const tNum = thickByPath.get(r.filePath) ?? null;
				widthByPath.set(r.filePath, computeBookSpineWidth(r, tNum, hasThickRange, minThick, maxThick));
			} else {
				widthByPath.set(r.filePath, 34);
			}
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
		coverArtBand,
		showTitle,
		imgProp,
		material,
		spineFinish,
		leanEndBook,
		shelfGlow,
		faceOutFavorites,
		horizontalStacks,
		brassPlaques,
		cabinetFrame,
		props,
		isFiltered,
		decorate,
		thickByPath,
		widthByPath,
		faceOutByPath,
		coverSrcByPath: new Map<string, string | null>(),
		lastAvailRowWidth: 0,
	};
}

/** Packs records, horizontal stacks, and placed shelf figures into physical shelf rows. */
export function packShelfRowsV2(
	ctx: ShelfRowRenderContext,
	items: VaultRecord[],
	availRowWidth: number,
	groupKey = '',
): ShelfPackedRow[] {
	ctx.lastAvailRowWidth = availRowWidth;
	const liveProps = ctx.space.coverStudio?.shelf?.props;
	ctx.props = Array.isArray(liveProps) ? liveProps : [];
	return buildPackedShelfRows({
		items,
		availRowWidth,
		mode: ctx.mode,
		groupKey,
		widthByPath: ctx.widthByPath,
		faceOutByPath: ctx.faceOutByPath,
		horizontalStacks: ctx.horizontalStacks,
		leanEndBook: ctx.leanEndBook,
		props: ctx.props,
		isFiltered: ctx.isFiltered,
		boxCardSize: ctx.view.cardSize || 168,
	});
}

/** Backwards-compatible flat record row packer returning `VaultRecord[][]`. */
export function packRecordsForShelfMode(
	ctx: ShelfRowRenderContext,
	items: VaultRecord[],
	availRowWidth: number,
): VaultRecord[][] {
	return packShelfRowsV2(ctx, items, availRowWidth, '').map(row => {
		const recs: VaultRecord[] = [];
		for (const e of row.entries) {
			if (e.kind === 'record') recs.push(e.rec);
			else if (e.kind === 'stack') recs.push(...e.records);
		}
		return recs;
	});
}

function appendPlaqueToLedge(ledgeEl: HTMLElement, plaque: ShelfRowPlaqueOptions): void {
	const btn = ledgeEl.createEl('button', {
		type: 'button',
		cls: 'bc-shelf-plaque bc-mono',
		attr: {
			'aria-label': `${plaque.label} · ${plaque.countLabel}`,
			'aria-expanded': String(!plaque.collapsed),
		},
	});
	if (plaque.collapsed) {
		createIcon(btn, 'chevron-right', 11, 'bc-shelf-plaque-chev');
	}
	btn.createSpan({ text: plaque.label, cls: 'bc-shelf-plaque-lbl' });
	btn.createSpan({ text: '·', cls: 'bc-shelf-plaque-sep' });
	btn.createSpan({ text: plaque.countLabel, cls: 'bc-shelf-plaque-cnt' });
	if (plaque.onToggleCollapse) {
		btn.onclick = (e) => {
			e.stopPropagation();
			plaque.onToggleCollapse?.();
		};
	}
}

/** Renders a collapsed group shelf ledge carrying a clickable brass plaque. */
export function renderCollapsedPlaqueShelfRow(
	ctx: ShelfRowRenderContext,
	plaque: ShelfRowPlaqueOptions,
): HTMLElement {
	const wrap = createDiv('bc-shelf-row-wrap is-plaque-collapsed');
	wrap.dataset.shelfMat = ctx.material;
	if (ctx.cabinetFrame) wrap.classList.add('is-shelf-cabinet');
	const ledge = wrap.createDiv('bc-shelf-ledge has-plaque');
	appendPlaqueToLedge(ledge, { ...plaque, collapsed: true });
	return wrap;
}

/** Builds a single physical `.bc-shelf-row-wrap` DOM element (shared by Virtual & Paginated Shelf). */
export function renderShelfRowElement(
	ctx: ShelfRowRenderContext,
	packedRow: ShelfPackedRow,
	plaque?: ShelfRowPlaqueOptions,
): HTMLElement {
	const {
		space,
		allSorted,
		spaceIndex,
		onOpenInspector,
		mode,
		stripeProp,
		colorProp,
		spineColorMode,
		coverArtBand,
		showTitle,
		imgProp,
		material,
		spineFinish,
		leanEndBook,
		shelfGlow,
		faceOutFavorites,
		cabinetFrame,
		decorate,
		thickByPath,
		widthByPath,
		faceOutByPath,
		coverSrcByPath,
	} = ctx;

	const isDecorating = Boolean(decorate?.decorateMode);
	const rowEntries = packedRow.entries;

	const usesCoverColor = spineColorMode === 'cover';
	const isCoverBand = coverArtBand;

	const getCoverSrc = (rec: VaultRecord): string | null => {
		if (!imgProp) return null;
		const cached = coverSrcByPath.get(rec.filePath);
		if (cached !== undefined) return cached;
		const resolved = resolveRecordCoverSrc(space, rec, spaceIndex, imgProp);
		coverSrcByPath.set(rec.filePath, resolved);
		return resolved;
	};

	const wireColorFromImgOrExtract = (
		imgEl: HTMLImageElement,
		coverSrc: string,
		hostEl: HTMLElement,
		onHex: (hex: string) => void,
	) => {
		const applyFromImg = () => {
			if (!hostEl.isConnected) return;
			const sampled = sampleDominantHexFromImage(imgEl, coverSrc);
			if (typeof sampled === 'string') {
				onHex(sampled);
				return;
			}
			if (sampled === undefined) {
				// CORS-tainted external image -> fall back to async CORS sampler
				void extractCoverDominantColor(coverSrc, () => hostEl.isConnected).then((hex) => {
					if (hex && hostEl.isConnected) onHex(hex);
				});
			}
		};
		if (imgEl.complete && imgEl.naturalWidth > 0) {
			applyFromImg();
		} else {
			imgEl.addEventListener('load', applyFromImg, { once: true });
		}
	};

	const mountShelfThumbImg = (
		host: HTMLElement,
		cls: string,
		rawSrc: string,
		widthAttr: string,
		heightAttr: string,
	): HTMLImageElement => {
		const fast = getShelfFastThumbSrc(rawSrc);
		const scrolling = Boolean(ctx.isScrolling?.());
		const img = host.createEl('img', {
			cls,
			attr: { decoding: 'async', width: widthAttr, height: heightAttr, alt: '' },
		});
		const onLoaded = () => {
			img.classList.add('is-loaded');
			recordShelfCoverLoaded(img, rawSrc);
		};
		img.addEventListener('load', onLoaded, { once: true });
		if (fast.isCached || !scrolling) {
			img.src = fast.src;
			if (img.complete && img.naturalWidth > 0) {
				img.classList.add('is-loaded');
			}
		} else {
			// Defer uncached decode until scroll settles (~75ms) to keep rapid scrolling locked at 60fps
			img.dataset.deferSrc = rawSrc;
		}
		return img;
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
		const cachedCover = usesCoverColor && coverSrc ? getCachedCoverColor(coverSrc) : null;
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
			needsCoverExtract: usesCoverColor && Boolean(coverSrc) && cachedCover === undefined,
		};
	};

	const rowWrap = createDiv('bc-shelf-row-wrap');
	rowWrap.dataset.shelfMat = material;
	if (mode === 'bookshelf' && spineFinish !== 'mixed') {
		rowWrap.dataset.shelfFin = spineFinish;
	}
	if (shelfGlow) rowWrap.classList.add('is-shelf-glow');
	if (cabinetFrame) rowWrap.classList.add('is-shelf-cabinet');
	if ((mode === 'bookshelf' || mode === 'gameshelf_spine') && leanEndBook) {
		rowWrap.classList.add('is-shelf-lean');
	}
	if (isDecorating) rowWrap.classList.add('is-decorate');

	const rowEl = rowWrap.createDiv('bc-shelf-row');
	const itemsHost = mode === 'gameshelf_box' ? rowEl : rowEl.createDiv('bc-shelf-row-items');

	const appendDropGap = (anchorRecordPath: string) => {
		if (!isDecorating || mode === 'gameshelf_box') return;
		const gap = itemsHost.createDiv('bc-shelf-drop-gap');
		wireShelfDropZone(gap, { kind: 'after_record', recordPath: anchorRecordPath }, decorate);
	};

	if (isDecorating && mode !== 'gameshelf_box' && packedRow.rowIndex === 0) {
		appendDropGap(`__start__::${packedRow.groupKey}`);
	}

	for (let i = 0; i < rowEntries.length; i++) {
		const entry = rowEntries[i];

		// ── Inline User-Placed 3D Figure ────────────────────────────────────
		if (entry.kind === 'prop') {
			renderShelfFigureElement({
				parent: itemsHost,
				prop: entry.prop,
				spaceIndex,
				isOnStack: false,
				decorate,
			});
			continue;
		}

		// ── Horizontal Stack (2–3 Books or Disc Cases + Top Figure Slot!) ───
		if (entry.kind === 'stack') {
			const stackCol = itemsHost.createDiv('bc-shelf-stack-col');
			const topSlot = stackCol.createDiv('bc-shelf-stack-top');
			wireShelfDropZone(topSlot, { kind: 'on_stack', recordPath: entry.anchorPath }, decorate);
			for (const tp of entry.topProps) {
				renderShelfFigureElement({
					parent: topSlot,
					prop: tp,
					spaceIndex,
					isOnStack: true,
					decorate,
				});
			}

			const stackItemsEl = stackCol.createDiv('bc-shelf-stack-items');
			entry.records.forEach((rec, sIdx) => {
				const stripeRaw = stripeProp
					? extractFirstString(FormulaEngine.getRecordValue(rec, stripeProp, space.formulas))
					: '';
				const brand = stripeRaw ? resolveStripeBrand(stripeRaw, space.coverStudio, spaceIndex, stripeProp) : null;
				const isCase = mode === 'gameshelf_spine';
				const needCover = usesCoverColor || (!isCase && isCoverBand);
				const coverSrc = needCover ? getCoverSrc(rec) : null;
				const { resolved, needsCoverExtract } = resolveRecordSpineColor(rec, brand?.color, coverSrc);
				const hasFlatThumb = !isCase && isCoverBand && Boolean(coverSrc);
				const flatBtn = stackItemsEl.createEl('button', {
					type: 'button',
					cls: isCase
						? 'bc-shelf-flat is-case'
						: (hasFlatThumb ? 'bc-shelf-flat is-book has-thumb' : 'bc-shelf-flat is-book'),
					attr: { 'aria-label': stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
				});
				const wPx = 132 - sIdx * 7;
				const hPx = isCase ? 22 : 25;
				flatBtn.setCssProps({
					'--bc-flat-w': `${wPx}px`,
					'--bc-flat-h': `${hPx}px`,
					'--bc-spine-bg': resolved.bg,
					'--bc-spine-ink': resolved.ink,
				});
				const applyFlatHex = (hex: string) => {
					flatBtn.setCssProps({
						'--bc-spine-bg': hex,
						'--bc-spine-ink': contrastInkForHex(hex),
					});
				};
				if (isCase) {
					const cap = flatBtn.createSpan('bc-shelf-flat-cap bc-mono');
					cap.setCssProps({
						'--bc-band-bg': brand?.color ?? resolved.bg,
						'--bc-band-ink': brand?.ink ?? resolved.ink,
					});
					if (brand?.logo?.kind === 'icon') {
						createIcon(cap, brand.logo.icon, 10);
					} else {
						cap.setText((brand?.short || '•').slice(0, 4));
					}
					if (needsCoverExtract && coverSrc) {
						void extractCoverDominantColor(coverSrc, () => flatBtn.isConnected).then((hex) => {
							if (hex && flatBtn.isConnected) applyFlatHex(hex);
						});
					}
				} else if (hasFlatThumb && coverSrc) {
					const thumb = flatBtn.createSpan('bc-shelf-flat-thumb');
					const thumbImg = mountShelfThumbImg(thumb, 'bc-shelf-flat-thumb-img', coverSrc, '20', '25');
					if (needsCoverExtract) {
						wireColorFromImgOrExtract(thumbImg, coverSrc, flatBtn, applyFlatHex);
					}
				} else if (needsCoverExtract && coverSrc) {
					void extractCoverDominantColor(coverSrc, () => flatBtn.isConnected).then((hex) => {
						if (hex && flatBtn.isConnected) applyFlatHex(hex);
					});
				}
				if (showTitle) {
					flatBtn.createSpan({ text: rec.title, cls: 'bc-shelf-flat-title' });
				}
				flatBtn.onclick = () => onOpenInspector(space, allSorted, rec.filePath);
			});

			const lastStackRec = entry.records[entry.records.length - 1];
			if (lastStackRec) appendDropGap(lastStackRec.filePath);
			continue;
		}

		// ── Standard Record Entry (Face-Out, Book Spine, Game Case Spine, or Box) ──
		const rec = entry.rec;
		const stripeRaw = stripeProp ? extractFirstString(FormulaEngine.getRecordValue(rec, stripeProp, space.formulas)) : '';
		const brand = stripeRaw ? resolveStripeBrand(stripeRaw, space.coverStudio, spaceIndex, stripeProp) : null;
		const faceOutCoverSrc = (mode === 'bookshelf' || mode === 'gameshelf_spine') && faceOutFavorites
			? (faceOutByPath.get(rec.filePath) ?? null)
			: null;
		const coverSrc = faceOutCoverSrc ?? (
			imgProp && (mode === 'gameshelf_box' || usesCoverColor || isCoverBand)
				? getCoverSrc(rec)
				: null
		);
		const isLeaningEnd = packedRow.canLeanLast && i === rowEntries.length - 1;

		if ((mode === 'bookshelf' || mode === 'gameshelf_spine') && faceOutCoverSrc) {
			const faceOut = itemsHost.createEl('button', {
				type: 'button',
				cls: mode === 'gameshelf_spine' ? 'bc-book-faceout is-case-faceout' : 'bc-book-faceout',
				attr: { 'aria-label': stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
			});
			if (mode === 'gameshelf_spine' && stripeRaw && brand) {
				const topStrip = faceOut.createDiv('bc-faceout-case-hdr bc-mono');
				topStrip.setCssProps({ '--bc-band-bg': brand.color, '--bc-band-ink': brand.ink });
				topStrip.setText(brand.short || stripeRaw.slice(0, 6));
			}
			const img = faceOut.createEl('img', {
				cls: 'bc-book-faceout-img',
				attr: { decoding: 'async', alt: rec.title },
			});
			img.src = faceOutCoverSrc;
			faceOut.onclick = () => onOpenInspector(space, allSorted, rec.filePath);
		} else if (mode === 'bookshelf') {
			const hasCoverBandImg = isCoverBand && Boolean(coverSrc);
			const spine = itemsHost.createEl('button', {
				type: 'button',
				cls: `bc-book-spine${isLeaningEnd ? ' is-leaning-end' : ''}${hasCoverBandImg ? ' is-cover-band' : ''}`,
				attr: { 'aria-label': stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
			});
			const itemFinish = resolveBookSpineFinish(spineFinish, rec.title);
			if (spineFinish === 'mixed') {
				spine.dataset.spineFin = itemFinish;
			}
			if (spineFinish === 'mixed' || isCoverBand) {
				spine.dataset.spineTypo = resolveBookSpineTypo(rec.title);
			}
			const thickNum = thickByPath.get(rec.filePath) ?? null;
			const wPx = widthByPath.get(rec.filePath) ?? 38;
			const hPx = computeShelfSpineHeight(rec.title, 'bookshelf');

			const { resolved, needsCoverExtract } = resolveRecordSpineColor(rec, brand?.color, coverSrc);
			spine.setCssProps({
				'--bc-spine-w': `${wPx}px`,
				'--bc-spine-h': `${hPx}px`,
				'--bc-spine-bg': resolved.bg,
				'--bc-spine-ink': resolved.ink,
			});

			const applySpineHex = (hex: string) => {
				spine.setCssProps({
					'--bc-spine-bg': hex,
					'--bc-spine-ink': contrastInkForHex(hex),
				});
			};

			if (hasCoverBandImg && coverSrc) {
				if (brand && spineColorMode !== 'stripe') {
					const topCap = spine.createDiv('bc-spine-top-band-cap');
					topCap.setCssProps({ '--bc-band-bg': brand.color });
				}
				const band = spine.createDiv('bc-spine-cover-band');
				const bandImg = mountShelfThumbImg(band, 'bc-spine-cover-img', coverSrc, '44', '54');
				if (needsCoverExtract) {
					wireColorFromImgOrExtract(bandImg, coverSrc, spine, applySpineHex);
				}
			} else {
				if (needsCoverExtract && coverSrc) {
					void extractCoverDominantColor(coverSrc, () => spine.isConnected).then((hex) => {
						if (hex && spine.isConnected) applySpineHex(hex);
					});
				}
				if (brand && spineColorMode !== 'stripe') {
					const tagBand = spine.createDiv('bc-book-stripe-tag');
					tagBand.setCssProps({ '--bc-band-bg': brand.color });
				} else {
					spine.createDiv('bc-book-rib');
				}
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
			const hasCaseCoverBand = isCoverBand && Boolean(coverSrc);
			const gSpine = itemsHost.createEl('button', {
				type: 'button',
				cls: `bc-game-spine${isLeaningEnd ? ' is-leaning-end' : ''}${hasCaseCoverBand ? ' is-cover-band' : ''}`,
				attr: { 'aria-label': stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
			});
			const { resolved, needsCoverExtract } = resolveRecordSpineColor(rec, brand?.color, coverSrc);
			const bandColor = brand?.color ?? resolved.bg;
			const bandInk = brand?.ink ?? resolved.ink;
			const hPx = computeShelfSpineHeight(rec.title, 'gameshelf_spine');
			gSpine.setCssProps({
				'--bc-spine-h': `${hPx}px`,
				'--bc-band-bg': bandColor,
				'--bc-band-ink': bandInk,
				'--bc-spine-tint': resolved.bg,
			});

			const applyCaseHex = (hex: string) => {
				gSpine.setCssProps({ '--bc-spine-tint': hex });
				if (!brand) {
					gSpine.setCssProps({
						'--bc-band-bg': hex,
						'--bc-band-ink': contrastInkForHex(hex),
					});
				}
			};

			const topBand = gSpine.createDiv('bc-game-spine-band bc-mono');
			if (brand?.logo?.kind === 'image') {
				topBand.createEl('img', {
					cls: 'bc-shelf-spine-logo',
					attr: { decoding: 'async', alt: brand.logo.label, src: brand.logo.src },
				});
			} else if (brand?.logo?.kind === 'icon') {
				createIcon(topBand, brand.logo.icon, 13);
			} else {
				topBand.setText(brand?.short || '•');
			}

			if (hasCaseCoverBand && coverSrc) {
				const cBand = gSpine.createDiv('bc-game-spine-cover-band');
				const caseImg = mountShelfThumbImg(cBand, 'bc-spine-cover-img', coverSrc, '36', '42');
				if (needsCoverExtract) {
					wireColorFromImgOrExtract(caseImg, coverSrc, gSpine, applyCaseHex);
				}
			} else if (needsCoverExtract && coverSrc) {
				void extractCoverDominantColor(coverSrc, () => gSpine.isConnected).then((hex) => {
					if (hex && gSpine.isConnected) applyCaseHex(hex);
				});
			}

			const mid = gSpine.createDiv('bc-game-spine-body');
			if (showTitle) {
				mid.createSpan({ text: rec.title, cls: 'bc-spine-title' });
			}
			gSpine.createDiv('bc-game-spine-foot');
			gSpine.onclick = () => onOpenInspector(space, allSorted, rec.filePath);
		} else {
			const box = itemsHost.createEl('article', {
				cls: 'bc-game-box',
				attr: { 'aria-label': rec.title },
			});
			box.onclick = () => onOpenInspector(space, allSorted, rec.filePath);

			if (stripeRaw && brand) {
				const hdr = box.createDiv('bc-game-box-hdr bc-mono');
				hdr.setCssProps({ '--bc-band-bg': brand.color, '--bc-band-ink': brand.ink });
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

		appendDropGap(rec.filePath);
	}

	// ── Right-hand Shelf End Zone (hosts shelf_end figures + drop target) ──
	if (mode !== 'gameshelf_box' && (packedRow.endProps.length > 0 || isDecorating)) {
		const endZone = rowEl.createDiv('bc-shelf-end-zone');
		wireShelfDropZone(
			endZone,
			{
				kind: 'shelf_end',
				...(packedRow.groupKey ? { groupKey: packedRow.groupKey } : {}),
				rowIndex: packedRow.rowIndex,
			},
			decorate,
		);
		for (const ep of packedRow.endProps) {
			renderShelfFigureElement({
				parent: endZone,
				prop: ep,
				spaceIndex,
				isOnStack: false,
				decorate,
			});
		}
	}

	const ledge = rowWrap.createDiv(plaque ? 'bc-shelf-ledge has-plaque' : 'bc-shelf-ledge');
	if (plaque) {
		appendPlaqueToLedge(ledge, plaque);
	}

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
		groupKey = '',
		plaque,
		isFiltered = false,
		decorate,
	} = params;

	const ctx = createShelfRowContext({
		space,
		view,
		items,
		allSorted,
		spaceIndex,
		onOpenInspector,
		isFiltered,
		decorate,
	});
	const shelfRoot = parent.createDiv(`bc-shelf-stage bc-shelf-mode-${ctx.mode}`);
	shelfRoot.dataset.shelfMat = ctx.material;
	if (ctx.mode === 'bookshelf' && ctx.spineFinish !== 'mixed') {
		shelfRoot.dataset.shelfFin = ctx.spineFinish;
	}
	if (ctx.shelfGlow) shelfRoot.classList.add('is-shelf-glow');
	if (ctx.cabinetFrame) shelfRoot.classList.add('is-shelf-cabinet');
	if ((ctx.mode === 'bookshelf' || ctx.mode === 'gameshelf_spine') && ctx.leanEndBook) {
		shelfRoot.classList.add('is-shelf-lean');
	}
	if (decorate?.decorateMode) shelfRoot.classList.add('is-decorate');

	let innerObservers: IntersectionObserver[] = [];

	const clearInnerObservers = () => {
		for (const o of innerObservers) o.disconnect();
		innerObservers = [];
	};

	const mountRowsForWidth = (availRowWidth: number) => {
		clearInnerObservers();
		shelfRoot.empty();

		const rows = packShelfRowsV2(ctx, items, availRowWidth, groupKey);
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
					frag.appendChild(
						renderShelfRowElement(ctx, rows[rIdx], rIdx === 0 ? plaque : undefined),
					);
				}
				shelfRoot.appendChild(frag);
			},
		});
	};

	const measureOpts = { cabinetFrame: ctx.cabinetFrame, decorateMode: Boolean(decorate?.decorateMode) };
	let lastAvailWidth = measureShelfWidth(shelfRoot, parent, measureOpts);
	mountRowsForWidth(lastAvailWidth);

	const win = parent.ownerDocument.defaultView ?? window;
	if (items.length > 6 && typeof win.ResizeObserver === 'function') {
		let resizeRaf: number | null = null;
		const ro = new win.ResizeObserver(() => {
			if (resizeRaf !== null) win.cancelAnimationFrame(resizeRaf);
			resizeRaf = win.requestAnimationFrame(() => {
				resizeRaf = null;
				if (!shelfRoot.isConnected) return;
				const nextW = measureShelfWidth(shelfRoot, parent, measureOpts);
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
