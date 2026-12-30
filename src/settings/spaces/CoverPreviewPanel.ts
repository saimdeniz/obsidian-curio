import type {
	CoverStudioConfig,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { hasSpaceCoverRole, resolveRecordCoverSrc } from '../../core/CoverResolver';
import {
	contrastInkForHex,
	getValueStyle,
	normalizeShelfSpineColorMode,
	resolveShelfCoverArtBand,
	resolveSpineColor,
	resolveStripeBrand,
} from '../../core/CoverStudio';
import { extractCoverDominantColor, getCachedCoverColor } from '../../core/CoverColorExtractor';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { createEditorialSegmented, createIcon } from '../../ui/primitives';
import { resolveBookSpineFinish } from '../../core/ShelfLayout';
import { normalizeShelfMaterial, normalizeShelfSpineFinish } from '../../views/records/ShelfRenderer';
import { t } from '../../i18n';

export type CoverPreviewMode = 'card' | 'books' | 'spine' | 'box';
export type CoverPreviewWidth = 'compact' | 'default' | 'wide';

export interface CoverPreviewState {
	previewMode: CoverPreviewMode;
	previewWidth: CoverPreviewWidth;
	sampleCycle: number;
}

export interface CoverPreviewPanelParams {
	parent: HTMLElement;
	activeSpace: SpaceConfig;
	studio: CoverStudioConfig;
	spaceIndex: SpaceIndex;
	baseRecords: VaultRecord[];
	propByKey: Map<string, PropertyDescriptor>;
	state: CoverPreviewState;
}

const SYNTH_COVER_SWATCHES = ['#355872', '#7a3f52', '#2e6656', '#7a5934'];

function firstValStr(raw: unknown): string {
	if (raw === null || raw === undefined) return '';
	const v: unknown = Array.isArray(raw) ? raw[0] : raw;
	if (typeof v === 'string') return v.replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	return '';
}

/**
 * Sticky 0ms WYSIWYG Live Preview panel for Cover & Shelf settings
 * (Card | Books | Spines | Box modes, S/M/L card width toggle, real Space sample cycling).
 */
export function renderCoverPreviewPanel(
	params: CoverPreviewPanelParams,
): { redraw: () => void; setMode: (mode: CoverPreviewMode) => void } {
	const { parent, activeSpace, studio, spaceIndex, baseRecords, propByKey, state } = params;

	const samplePoolForProp = (prop: string): string[] => {
		const seen: string[] = [];
		const seenSet = new Set<string>();
		const styledHits: string[] = [];
		const propPrefix = `${prop.trim().toLowerCase()}::`;

		const pushVal = (s: string) => {
			const clean = s.trim();
			const low = clean.toLowerCase();
			if (!clean || seenSet.has(low)) return;
			seenSet.add(low);
			seen.push(clean);
		};

		for (const rec of baseRecords.slice(0, 180)) {
			const raw = rec.fields[prop];
			const items = Array.isArray(raw) ? raw : [raw];
			for (const it of items) {
				const s = firstValStr(it);
				if (!s) continue;
				const low = s.toLowerCase();
				const hasStyle = Boolean(
					studio.valueStyles?.[`${propPrefix}${low}`]
					|| studio.logoMappings?.[low]
					|| studio.valueColors?.[low],
				);
				if (hasStyle && !styledHits.includes(s)) styledHits.push(s);
				pushVal(s);
			}
			if (seen.length >= 16) break;
		}
		for (const fullK of Object.keys(studio.valueStyles ?? {})) {
			if (fullK.startsWith(propPrefix)) pushVal(fullK.slice(propPrefix.length));
		}
		return styledHits.length ? [...styledHits, ...seen.filter(v => !styledHits.includes(v))] : seen;
	};

	const sampleValueForProp = (prop: string, offset = 0): { val: string; isBool: boolean } => {
		const desc = propByKey.get(prop);
		if (desc?.type === 'boolean') return { val: 'true', isBool: true };
		const pool = samplePoolForProp(prop);
		if (pool.length) {
			return { val: pool[(state.sampleCycle + offset) % pool.length], isBool: false };
		}
		return { val: desc?.type === 'number' ? '9.5' : prop, isBool: false };
	};

	const buildPreviewOverrides = (): Record<string, { vals: string[]; isBool: boolean }> => {
		const out: Record<string, { vals: string[]; isBool: boolean }> = {};
		for (const s of studio.slots ?? []) {
			if (!s.property || out[s.property]) continue;
			const desc = propByKey.get(s.property);
			if (desc?.type === 'boolean') {
				out[s.property] = { vals: ['true'], isBool: true };
				continue;
			}
			const pool = samplePoolForProp(s.property);
			const isMultiProp = desc?.type === 'list'
				|| baseRecords.slice(0, 120).some(r => Array.isArray(r.fields[s.property]) && (r.fields[s.property] as unknown[]).length > 1);
			if (isMultiProp && pool.length >= 2) {
				const count = Math.min(4, pool.length);
				const rotated: string[] = [];
				for (let i = 0; i < count; i++) {
					rotated.push(pool[(state.sampleCycle + i) % pool.length]);
				}
				out[s.property] = { vals: rotated, isBool: false };
			} else {
				const sample = sampleValueForProp(s.property);
				out[s.property] = { vals: [sample.val], isBool: sample.isBool };
			}
		}
		return out;
	};

	const previewCard = parent.createDiv('bc-cs-prev-box');
	const prevTop = previewCard.createDiv('bc-cs-prev-head');
	prevTop.createSpan({ text: t('cs_live_preview').toUpperCase(), cls: 'bc-cs-slot-lbl bc-mono' });
	const prevHeadActs = prevTop.createDiv('bc-cs-prev-head-acts');

	const prevWidthBtn = prevHeadActs.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-cs-dir-btn bc-mono',
		attr: { 'aria-label': t('cs_prev_size_toggle') },
	});
	const syncPrevWidthBtn = () => {
		prevWidthBtn.setText(state.previewWidth === 'compact' ? 'S' : state.previewWidth === 'wide' ? 'L' : 'M');
	};
	syncPrevWidthBtn();

	const cycleBtn = prevHeadActs.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-btn-icon',
		attr: { 'aria-label': t('cs_cycle_sample') },
	});
	createIcon(cycleBtn, 'refresh-cw', 12);

	const prevModeHost = previewCard.createDiv();
	const prevStage = previewCard.createDiv('bc-cs-prev-stage');
	const prevCaption = previewCard.createDiv('bc-cs-prev-caption bc-mono');

	const renderSyntheticArt = (host: HTMLElement, title: string, hueIdx: number) => {
		const art = host.createDiv('bc-cs-synth-art');
		art.dataset.tone = String(hueIdx % 4);
		art.createDiv({ text: title.slice(0, 2).toUpperCase(), cls: 'bc-cs-synth-mono bc-display' });
		art.createDiv({ text: activeSpace.name.toUpperCase(), cls: 'bc-cs-synth-sub bc-mono' });
	};

	const renderSyntheticProgress = (host: HTMLElement) => {
		if (!studio.progress?.enabled) return;
		const barWrap = host.createDiv('bc-cs-prog-wrap');
		const track = barWrap.createDiv('bc-cs-prog-track');
		track.createDiv('bc-cs-prog-fill is-demo');
		if (studio.progress.showLabel !== false) {
			barWrap.createSpan({ text: '68%', cls: 'bc-cs-prog-lbl bc-mono' });
		}
	};

	const sampleShelfRecords = (count: number): { title: string; rec: VaultRecord | null; coverSrc: string | null }[] => {
		const demoTitles = ['Chronicle I', 'Odyssey', 'Vanguard', 'Solstice'];
		const out: { title: string; rec: VaultRecord | null; coverSrc: string | null }[] = [];
		const pool = baseRecords.length ? baseRecords : [];
		for (let i = 0; i < count; i++) {
			const rec = pool.length ? pool[(state.sampleCycle * 3 + i) % pool.length] : null;
			const coverSrc = rec ? resolveRecordCoverSrc(activeSpace, rec, spaceIndex) : null;
			out.push({ title: rec?.title ?? demoTitles[i % demoTitles.length], rec, coverSrc });
		}
		return out;
	};

	const redraw = () => {
		prevStage.empty();
		const stripeProp = studio.shelf?.stripeProperty?.trim() || '';
		const colorProp = studio.shelf?.colorProperty?.trim() || '';
		const spineColorMode = normalizeShelfSpineColorMode(studio.shelf?.spineColorMode);
		const overrides = buildPreviewOverrides();
		const demoTitles = ['Chronicle I', 'Odyssey', 'Vanguard', 'Solstice'];
		const mainTitle = demoTitles[state.sampleCycle % demoTitles.length];
		const stripeSample = stripeProp ? sampleValueForProp(stripeProp).val : '';
		prevCaption.setText(stripeSample ? `${mainTitle} · ${stripeSample}` : mainTitle);

		if (state.previewMode === 'books' || state.previewMode === 'spine') {
			const material = normalizeShelfMaterial(studio.shelf?.material);
			const spineFinish = normalizeShelfSpineFinish(studio.shelf?.spineFinish);
			const leanEndBook = Boolean(studio.shelf?.leanEndBook);
			const shelfGlow = Boolean(studio.shelf?.shelfGlow);
			const faceOutFavorites = Boolean(studio.shelf?.faceOutFavorites);
			const brassPlaques = Boolean(studio.shelf?.brassPlaques);
			const cabinetFrame = Boolean(studio.shelf?.cabinetFrame);

			const shelfUnit = prevStage.createDiv('bc-cs-prev-shelf');
			shelfUnit.dataset.shelfMat = material;
			if (state.previewMode === 'books' && spineFinish !== 'mixed') {
				shelfUnit.dataset.shelfFin = spineFinish;
			}
			if (shelfGlow) shelfUnit.classList.add('is-shelf-glow');
			if (cabinetFrame) shelfUnit.classList.add('is-shelf-cabinet');
			if (leanEndBook) shelfUnit.classList.add('is-shelf-lean');

			const shelfWrap = shelfUnit.createDiv('bc-cs-prev-spines');
			const showPreviewFaceOut = faceOutFavorites;
			const samples = sampleShelfRecords(showPreviewFaceOut ? 3 : 4);

			// If Face-Out Favorites is active, prefer a real favorited cover (or any cover) for slot 0
			if (showPreviewFaceOut && samples.length > 0 && !samples[0].coverSrc) {
				if (hasSpaceCoverRole(activeSpace)) {
					const favWithCover = baseRecords.find(
						r => isRecordFavorite(activeSpace, r) && Boolean(resolveRecordCoverSrc(activeSpace, r, spaceIndex)),
					);
					const anyWithCover = favWithCover ?? baseRecords.find(r => Boolean(resolveRecordCoverSrc(activeSpace, r, spaceIndex)));
					const resolvedSrc = anyWithCover ? resolveRecordCoverSrc(activeSpace, anyWithCover, spaceIndex) : null;
					if (anyWithCover && resolvedSrc) {
						samples[0] = { title: anyWithCover.title, rec: anyWithCover, coverSrc: resolvedSrc };
					}
				}
			}

			for (let i = 0; i < samples.length; i++) {
				const sample = samples[i];
				const sVal = stripeProp
					? (sample.rec ? firstValStr(sample.rec.fields[stripeProp]) : sampleValueForProp(stripeProp, i).val)
					: '';
				const sBrand = sVal ? resolveStripeBrand(sVal, studio, spaceIndex, stripeProp) : null;
				const colorVal = colorProp
					? (sample.rec ? firstValStr(sample.rec.fields[colorProp]) : sampleValueForProp(colorProp, i).val)
					: '';
				const colorCustom = colorVal ? (getValueStyle(studio, colorProp, colorVal)?.color ?? null) : null;
				const usesCoverColor = spineColorMode === 'cover';
				const coverArtBand = resolveShelfCoverArtBand(studio.shelf);
				const cachedCover = usesCoverColor && sample.coverSrc
					? getCachedCoverColor(sample.coverSrc)
					: null;
				const coverColor = typeof cachedCover === 'string'
					? cachedCover
					: (!sample.coverSrc && usesCoverColor ? SYNTH_COVER_SWATCHES[(state.sampleCycle + i) % SYNTH_COVER_SWATCHES.length] : null);
				const resolved = resolveSpineColor({
					mode: spineColorMode,
					titleSeed: sample.title,
					brandColor: sBrand?.color,
					colorPropValue: colorVal,
					colorPropCustomColor: colorCustom,
					coverColor,
				});

				if (showPreviewFaceOut && i === 0) {
					const faceOut = shelfWrap.createDiv('bc-book-faceout is-prev');
					if (sample.coverSrc) {
						const img = faceOut.createEl('img', {
							cls: 'bc-book-faceout-img',
							attr: { decoding: 'async', alt: sample.title },
						});
						img.src = sample.coverSrc;
					} else {
						renderSyntheticArt(faceOut, sample.title, state.sampleCycle + 1);
					}
				} else if (state.previewMode === 'books') {
					const isLeaningEnd = leanEndBook && i === samples.length - 1;
					const hasBandImg = coverArtBand && Boolean(sample.coverSrc);
					const bSpine = shelfWrap.createDiv(
						`bc-cs-prev-book-el${isLeaningEnd ? ' is-leaning-end' : ''}${hasBandImg ? ' is-cover-band' : ''}`,
					);
					if (spineFinish === 'mixed') {
						bSpine.dataset.spineFin = resolveBookSpineFinish('mixed', sample.title);
					}
					const hPx = 178 + ((i * 7 + state.sampleCycle * 3) % 4) * 6;
					bSpine.style.setProperty('--bc-spine-h', `${hPx}px`);
					bSpine.style.setProperty('--bc-spine-bg', resolved.bg);
					bSpine.style.setProperty('--bc-spine-ink', resolved.ink);
					if (hasBandImg && sample.coverSrc) {
						if (sBrand && spineColorMode !== 'stripe') {
							const topCap = bSpine.createDiv('bc-spine-top-band-cap');
							topCap.style.setProperty('--bc-band-bg', sBrand.color);
						}
						const band = bSpine.createDiv('bc-spine-cover-band');
						band.createEl('img', {
							cls: 'bc-spine-cover-img',
							attr: { decoding: 'async', alt: '', src: sample.coverSrc },
						});
					} else if (sBrand && spineColorMode !== 'stripe') {
						const tag = bSpine.createDiv('bc-book-stripe-tag');
						tag.style.setProperty('--bc-band-bg', sBrand.color);
					} else {
						bSpine.createDiv('bc-book-rib');
					}
					bSpine.createSpan({ text: sample.title, cls: 'bc-spine-title' });
					bSpine.createDiv('bc-book-rib bc-book-rib-foot');
					if (usesCoverColor && sample.coverSrc && cachedCover === undefined) {
						void extractCoverDominantColor(sample.coverSrc).then((hex) => {
							if (!hex || !bSpine.isConnected) return;
							bSpine.style.setProperty('--bc-spine-bg', hex);
							bSpine.style.setProperty('--bc-spine-ink', contrastInkForHex(hex));
						});
					}
				} else {
					const hasCaseBand = coverArtBand && Boolean(sample.coverSrc);
					const gSpine = shelfWrap.createDiv(
						`bc-game-spine bc-cs-prev-spine-el${hasCaseBand ? ' is-cover-band' : ''}`,
					);
					gSpine.style.setProperty('--bc-band-bg', sBrand?.color ?? resolved.bg);
					gSpine.style.setProperty('--bc-band-ink', sBrand?.ink ?? resolved.ink);
					gSpine.style.setProperty('--bc-spine-tint', resolved.bg);
					const topBand = gSpine.createDiv('bc-game-spine-band bc-mono');
					if (sBrand?.logo?.kind === 'image') {
						topBand.createEl('img', { cls: 'bc-shelf-spine-logo', attr: { loading: 'lazy', decoding: 'async', alt: sBrand.logo.label, src: sBrand.logo.src } });
					} else if (sBrand?.logo?.kind === 'icon') {
						createIcon(topBand, sBrand.logo.icon, 13);
					} else {
						topBand.setText(sBrand?.short || '•');
					}
					if (hasCaseBand && sample.coverSrc) {
						const cBand = gSpine.createDiv('bc-game-spine-cover-band');
						cBand.createEl('img', {
							cls: 'bc-spine-cover-img',
							attr: { loading: 'lazy', decoding: 'async', alt: '', src: sample.coverSrc },
						});
					}
					const mid = gSpine.createDiv('bc-game-spine-body');
					mid.createSpan({ text: sample.title, cls: 'bc-spine-title' });
					gSpine.createDiv('bc-game-spine-foot');
					if (usesCoverColor && sample.coverSrc && cachedCover === undefined) {
						void extractCoverDominantColor(sample.coverSrc).then((hex) => {
							if (!hex || !gSpine.isConnected) return;
							gSpine.style.setProperty('--bc-spine-tint', hex);
							if (!sBrand) {
								gSpine.style.setProperty('--bc-band-bg', hex);
								gSpine.style.setProperty('--bc-band-ink', contrastInkForHex(hex));
							}
						});
					}
				}
			}
			const prevLedge = shelfUnit.createDiv(
				brassPlaques ? 'bc-shelf-ledge bc-cs-prev-ledge has-plaque' : 'bc-shelf-ledge bc-cs-prev-ledge',
			);
			if (brassPlaques) {
				const pl = prevLedge.createSpan('bc-shelf-plaque bc-mono');
				pl.createSpan({ text: activeSpace.name, cls: 'bc-shelf-plaque-lbl' });
				pl.createSpan({ text: '·', cls: 'bc-shelf-plaque-sep' });
				pl.createSpan({ text: String(baseRecords.length || samples.length), cls: 'bc-shelf-plaque-cnt' });
			}
			return;
		}

		const widthCls = state.previewWidth === 'compact'
			? ' is-prev-compact'
			: state.previewWidth === 'wide'
				? ' is-prev-wide'
				: '';

		if (state.previewMode === 'box') {
			const brand = stripeSample ? resolveStripeBrand(stripeSample, studio, spaceIndex, stripeProp) : null;
			const box = prevStage.createDiv(`bc-game-box bc-cs-prev-card-el${widthCls}`);
			if (stripeSample && brand) {
				const hdr = box.createDiv('bc-game-box-hdr bc-mono');
				hdr.style.setProperty('--bc-band-bg', brand.color);
				hdr.style.setProperty('--bc-band-ink', brand.ink);
				if (brand.logo?.kind === 'image') {
					hdr.createEl('img', { cls: 'bc-shelf-box-logo', attr: { loading: 'lazy', decoding: 'async', alt: brand.logo.label, src: brand.logo.src } });
				} else if (brand.logo?.kind === 'icon') {
					createIcon(hdr, brand.logo.icon, 12);
				}
				hdr.createSpan({ text: stripeSample });
			}
			const cover = box.createDiv('bc-game-box-cover');
			renderSyntheticArt(cover, mainTitle, state.sampleCycle);
			renderCoverStudioOverlays(cover, null, activeSpace, spaceIndex, overrides, undefined, true);
			renderSyntheticProgress(cover);
			box.createDiv({ text: mainTitle, cls: 'bc-game-box-title' });
			return;
		}

		// Standard Card Preview
		const card = prevStage.createDiv(`bc-rat-card bc-cs-prev-card-el${widthCls}`);
		const media = card.createDiv('bc-rat-media bc-card-media');
		renderSyntheticArt(media, mainTitle, state.sampleCycle);
		renderCoverStudioOverlays(media, null, activeSpace, spaceIndex, overrides, undefined, true);
		renderSyntheticProgress(media);
		const body = card.createDiv('bc-rat-card-body');
		body.createDiv({ text: mainTitle, cls: 'bc-rat-card-title' });
	};

	prevWidthBtn.onclick = () => {
		state.previewWidth = state.previewWidth === 'default'
			? 'compact'
			: state.previewWidth === 'compact'
				? 'wide'
				: 'default';
		syncPrevWidthBtn();
		redraw();
	};
	cycleBtn.onclick = () => {
		state.sampleCycle++;
		redraw();
	};

	const renderPrevModeBar = () => {
		prevModeHost.empty();
		createEditorialSegmented<CoverPreviewMode>({
			parent: prevModeHost,
			fullWidth: true,
			value: state.previewMode,
			options: [
				{ value: 'card', label: t('cs_prev_card') },
				{ value: 'books', label: t('cs_shelf_bookshelf_short') },
				{ value: 'spine', label: t('cs_shelf_spine_short') },
				{ value: 'box', label: t('cs_shelf_box_short') },
			],
			onChange: (next) => {
				state.previewMode = next;
				redraw();
			},
		});
	};
	renderPrevModeBar();

	const setMode = (next: CoverPreviewMode) => {
		if (state.previewMode === next) {
			redraw();
			return;
		}
		state.previewMode = next;
		renderPrevModeBar();
		redraw();
	};

	return { redraw, setMode };
}
