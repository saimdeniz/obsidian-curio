import type { SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { FormulaEngine } from '../core/FormulaEngine';
import { appendStarRating } from '../core/RatingUtils';
import { renderCoverStudioOverlays } from './CoverStudioRenderer';
import { createIcon } from './primitives';

export interface ArchivePosterCardParams {
	rec: VaultRecord;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	coverKey?: string;
	isDone?: boolean;
	rating?: { raw: number; scale: number } | null;
	fallbackMeta?: string;
	rankIndex?: number;
	/** When true, clicking the cover opens inspector (allows interactive edit buttons inside body). */
	clickTarget?: 'card' | 'media';
	onOpen: () => void;
	renderBodyExtra?: (body: HTMLElement) => void;
}

/**
 * Unified editorial poster card shared across Collection (Favorites & Summary),
 * Ratings Wall, and List Detail grids (zero duplicated cover/badge/star builders).
 */
export function renderArchivePosterCard(params: ArchivePosterCardParams): HTMLElement {
	const {
		rec,
		space,
		spaceIndex,
		coverKey,
		isDone,
		rating,
		fallbackMeta,
		rankIndex,
		clickTarget = 'card',
		onOpen,
		renderBodyExtra,
	} = params;

	const card = createEl('article', { cls: `bc-rat-card${isDone ? ' is-done' : ''}` });
	if (clickTarget === 'card') card.onclick = onOpen;

	const media = card.createDiv('bc-rat-media bc-card-media');
	if (clickTarget === 'media') media.onclick = onOpen;

	const rawImg = coverKey ? FormulaEngine.getRecordValue(rec, coverKey, space.formulas) : null;
	const src = rawImg ? spaceIndex.resolveImageSrc(rawImg) : null;
	if (src) {
		media.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: rec.title, src } });
	} else {
		media.createDiv({ text: rec.title.slice(0, 2).toUpperCase(), cls: 'bc-rat-ph bc-display' });
	}

	renderCoverStudioOverlays(media, rec, space, spaceIndex);

	if (rankIndex !== undefined) {
		const bar = card.createDiv('bc-lst-sh-bar bc-mono');
		bar.createSpan({ text: `#${rankIndex}`, cls: 'bc-lst-sh-idx' });
		if (rating) bar.createSpan({ text: String(rating.raw), cls: 'bc-lst-sh-score' });
		if (isDone) {
			const ck = bar.createSpan('bc-lst-sh-done');
			createIcon(ck, 'check', 10);
		}
	}

	const body = card.createDiv('bc-rat-card-body');
	body.createDiv({ text: rec.title, cls: 'bc-rat-card-title', attr: { title: rec.title } });

	if (rankIndex === undefined && (rating || fallbackMeta)) {
		const meta = body.createDiv('bc-rat-card-meta bc-mono');
		if (rating) {
			const starsEl = meta.createSpan('bc-rat-stars');
			appendStarRating(starsEl, rating.raw, rating.scale, 11);
			meta.createSpan({ text: String(rating.raw), cls: 'bc-rat-raw' });
		} else if (fallbackMeta) {
			meta.createSpan({ text: fallbackMeta });
		}
	}

	renderBodyExtra?.(body);
	return card;
}
