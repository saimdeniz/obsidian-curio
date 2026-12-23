import type { SavedBaseView, ShelfViewMode, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { toFiniteNumber } from '../../core/DateUtils';
import { resolveStripeBrand } from '../../core/CoverStudio';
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
	registerObserver: (obs: IntersectionObserver) => void;
}

const BOOK_PALETTE = [
	'#384c66', '#5a3a4b', '#2f5a4a', '#6b4933', '#49426b',
	'#5d5233', '#2e5766', '#693b3b', '#3f5238', '#4d4658',
];

function hashColor(str: string): string {
	let h = 0;
	for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
	return BOOK_PALETTE[Math.abs(h) % BOOK_PALETTE.length];
}

function extractFirstString(raw: unknown): string {
	if (raw === null || raw === undefined) return '';
	const v: unknown = Array.isArray(raw) ? raw[0] : raw;
	if (typeof v === 'string') return v.replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	return '';
}

/**
 * 60fps Physical Shelf View (Library 3rd layout mode alongside Cards & Table):
 * - Chunks items into isolated physical `.bc-shelf-row` shelves with CSS `content-visibility: auto`
 *   and `contain: layout style paint` so offscreen shelves cost 0ms GPU/layout work even at 3,000+ records.
 * - Spines (`bookshelf` & `gameshelf_spine`) use pure lightweight CSS lighting/ribbing with ZERO
 *   per-spine `<img>` decode or `filter: blur()` for instant 60fps scrolling.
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
	const showTitle = shelfCfg?.showTitleOnSpine !== false;
	const imgProp = view.imageProperty || space.roles.coverImage || '';

	let minThick = Infinity;
	let maxThick = -Infinity;
	if (mode === 'bookshelf' && thickProp) {
		for (const r of items) {
			const n = toFiniteNumber(FormulaEngine.getRecordValue(r, thickProp, space.formulas));
			if (n !== null && n > 0) {
				if (n < minThick) minThick = n;
				if (n > maxThick) maxThick = n;
			}
		}
	}
	const hasThickRange = Number.isFinite(minThick) && Number.isFinite(maxThick) && maxThick > minThick;

	// Chunk into physical shelf rows so each row gets content-visibility: auto + real shelf ledge!
	const boxPerRow = Math.max(4, Math.min(10, Math.round(1120 / Math.max(120, (view.cardSize || 168) + 14))));
	const rowSize = mode === 'gameshelf_box' ? boxPerRow : 20;
	const rows: VaultRecord[][] = [];
	for (let i = 0; i < items.length; i += rowSize) {
		rows.push(items.slice(i, i + rowSize));
	}

	const shelfRoot = parent.createDiv(`bc-shelf-stage bc-shelf-mode-${mode}`);

	attachBatchLoader({
		parent,
		total: rows.length,
		batchSize: 4,
		rootMargin: '480px',
		registerObserver,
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

					if (mode === 'bookshelf') {
						const spine = rowEl.createEl('button', {
							type: 'button',
							cls: 'bc-book-spine',
							attr: { title: rec.title },
						});
						const thickNum = thickProp ? toFiniteNumber(FormulaEngine.getRecordValue(rec, thickProp, space.formulas)) : null;
						let wPx = 38;
						if (thickNum !== null && thickNum > 0) {
							const norm = hasThickRange
								? (thickNum - minThick) / (maxThick - minThick)
								: Math.min(1, thickNum / 600);
							wPx = Math.round(28 + norm * 38);
						}
						const hPx = 196 + ((Math.abs(rec.title.length * 13 + i * 7) % 5) * 6);
						const spineColor = brand?.color ?? hashColor(rec.title);
						spine.style.setProperty('--bc-spine-w', `${wPx}px`);
						spine.style.setProperty('--bc-spine-h', `${hPx}px`);
						spine.style.setProperty('--bc-spine-bg', spineColor);

						spine.createDiv('bc-book-rib');
						if (showTitle) {
							spine.createSpan({ text: rec.title, cls: 'bc-spine-title' });
						}
						if (thickNum !== null && thickNum > 0) {
							spine.createSpan({ text: String(Math.round(thickNum)), cls: 'bc-spine-foot bc-mono' });
						}
						spine.onclick = () => onOpenInspector(space, allSorted, rec.filePath);
					} else if (mode === 'gameshelf_spine') {
						const gSpine = rowEl.createEl('button', {
							type: 'button',
							cls: 'bc-game-spine',
							attr: { title: stripeRaw ? `${rec.title} · ${stripeRaw}` : rec.title },
						});
						const bandColor = brand?.color ?? hashColor(stripeRaw || rec.title);
						gSpine.style.setProperty('--bc-band-bg', bandColor);
						if (brand?.ink) gSpine.style.setProperty('--bc-band-ink', brand.ink);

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
						const rawImg = imgProp ? FormulaEngine.getRecordValue(rec, imgProp, space.formulas) : null;
						const coverSrc = rawImg ? spaceIndex.resolveImageSrc(rawImg) : null;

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
}
