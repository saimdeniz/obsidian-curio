import type { CalendarDimRule, PosterDisplayConfig, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { appendStarRating } from '../../core/RatingUtils';
import { safeStr } from '../../core/utils';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { createIcon } from '../../ui/primitives';

/** Resolves effective poster card dimensions & fit, inheriting Space's primary Library view by default. */
export function resolveSpacePosterStyle(
	space: SpaceConfig,
	override?: PosterDisplayConfig,
): PosterDisplayConfig {
	if (override) return override;
	const base = space.baseViews[0];
	return {
		cardSize: base ? Math.max(100, Math.min(220, Math.round(base.cardSize))) : 136,
		imageFit: base?.imageFit ?? 'cover',
		aspectRatio: base ? Math.max(0.6, Math.min(2.0, base.aspectRatio)) : 1.5,
	};
}

/** Checks whether a record matches a Space's Calendar visibility rule (e.g. `completed = true` or `status = Done`). */
export function matchesDimRule(
	record: VaultRecord,
	space: SpaceConfig,
	rule?: CalendarDimRule,
): boolean {
	if (!rule || !rule.property || rule.mode === 'show') return false;
	const raw = FormulaEngine.getRecordValue(record, rule.property, space.formulas);
	if (raw === undefined || raw === null) return false;
	const target = rule.value.trim().toLowerCase();
	if (typeof raw === 'boolean') {
		return String(raw) === (target || 'true');
	}
	if (Array.isArray(raw)) {
		return raw.some(v => String(v ?? '').trim().toLowerCase() === target);
	}
	const str = safeStr(raw).trim().toLowerCase();
	if (!target) return Boolean(str);
	return str === target;
}

/** Formats up to 2 compact metadata snippets for a Calendar card or row. */
export function extractMetaSnippets(
	record: VaultRecord,
	space: SpaceConfig,
	fields: string[],
): string[] {
	const out: string[] = [];
	for (const key of fields.slice(0, 2)) {
		const raw = FormulaEngine.getRecordValue(record, key, space.formulas);
		if (raw === undefined || raw === null || raw === '') continue;
		if (typeof raw === 'boolean') {
			if (raw) out.push(key);
		} else if (Array.isArray(raw)) {
			const first = raw.map(v => String(v ?? '').trim()).filter(Boolean)[0];
			if (first) out.push(first);
		} else {
			out.push(safeStr(raw).trim());
		}
	}
	return out;
}

/**
 * Shared 2:3 Editorial Poster Card (`object-fit: contain` over subtle matte frame)
 * used by Calendar Grid, Calendar Agenda, Home Dashboard shelves, and Poster History.
 */
export function renderPosterCard(params: {
	parent: HTMLElement;
	record: VaultRecord;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	badge?: string;
	metaText?: string;
	showRating?: boolean;
	faded?: boolean;
	compact?: boolean;
	imageFit?: 'cover' | 'contain';
	aspectRatio?: number;
	onClick: () => void;
}): HTMLElement {
	const {
		parent, record, space, spaceIndex, badge, metaText,
		showRating, faded, compact, imageFit, aspectRatio, onClick,
	} = params;

	const card = parent.createEl('article', {
		cls: `bc-poster-card ${faded ? 'is-faded' : ''} ${compact ? 'is-compact' : ''}`,
		attr: { role: 'button', tabindex: '0' },
	});
	card.onclick = (e) => {
		e.stopPropagation();
		onClick();
	};
	card.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			e.stopPropagation();
			onClick();
		}
	});

	const frame = card.createDiv('bc-poster-frame bc-card-media');
	if (aspectRatio && Number.isFinite(aspectRatio)) {
		frame.style.aspectRatio = `${(1 / aspectRatio).toFixed(4)}`;
	}
	const src = resolveRecordCoverSrc(space, record, spaceIndex);
	if (src) {
		const img = frame.createEl('img', {
			cls: 'bc-poster-img',
			attr: { loading: 'lazy', decoding: 'async', alt: record.title, src },
		});
		if (imageFit) img.style.objectFit = imageFit;
	} else {
		const ph = frame.createDiv('bc-poster-ph');
		createIcon(ph, 'file-text', compact ? 18 : 22);
		ph.createSpan({ text: record.title.slice(0, 2).toUpperCase(), cls: 'bc-mono' });
	}

	const hasCoverStudio = Boolean(space.coverStudio?.slots?.some(s => s.property?.trim()) || space.coverStudio?.progress?.enabled);
	if (hasCoverStudio) {
		renderCoverStudioOverlays(frame, record, space, spaceIndex);
	}

	const hasTopLeftSlot = Boolean(space.coverStudio?.slots?.some(s => s.position === 'top_left' && s.property?.trim()));
	if (badge && !hasTopLeftSlot) {
		frame.createSpan({ text: badge, cls: 'bc-poster-badge bc-mono' });
	}

	const body = card.createDiv('bc-poster-body');
	body.createDiv({ text: record.title, cls: 'bc-poster-title', attr: { 'aria-label': record.title } });

	const ratingField = space.features.diaryRatingField;
	const ratingScale = space.features.diaryRatingScale ?? 10;
	const rawRating = showRating && ratingField
		? FormulaEngine.getRecordValue(record, ratingField, space.formulas)
		: undefined;
	const hasRating = Boolean(
		showRating &&
		ratingField &&
		rawRating !== undefined &&
		rawRating !== null &&
		rawRating !== '' &&
		!(typeof rawRating === 'number' && !Number.isFinite(rawRating)),
	);

	const effectiveMeta = badge && hasTopLeftSlot && !(metaText && metaText.includes(badge))
		? (metaText ? `${badge} · ${metaText}` : '')
		: metaText;

	if (effectiveMeta || hasRating || (showRating && ratingField)) {
		const sub = body.createDiv('bc-poster-sub bc-mono');
		if (hasRating && ratingField) {
			appendStarRating(sub, rawRating, ratingScale, compact ? 9 : 11);
		}
		if (effectiveMeta) {
			const m = sub.createSpan({ text: effectiveMeta });
			m.classList.add('bc-u-ellipsis');
		}
	}

	return card;
}

/**
 * Attaches the non-draggable secondary-date glass corner pill (cover cards) or inline micro-badge
 * (coverless cards) so Grid & List layouts share identical styling with zero body-height drift.
 */
export function applyCalendarSecondaryBadge(card: HTMLElement, fieldName: string, iso: string): void {
	card.draggable = false;
	card.classList.add('is-secondary');
	card.setAttribute('aria-label', `${fieldName} · ${iso}`);
	const frame = card.querySelector<HTMLElement>('.bc-poster-frame');
	if (frame) {
		const pill = frame.createSpan('bc-cal-sec-corner');
		pill.createSpan('bc-cal-sec-dot');
		pill.createSpan({ text: fieldName, cls: 'bc-cal-sec-corner-lbl' });
		return;
	}
	const body = card.querySelector<HTMLElement>('.bc-poster-body');
	if (body) {
		const micro = body.createSpan('bc-cal-sec-micro');
		micro.createSpan('bc-cal-sec-dot');
		micro.createSpan({ text: fieldName });
	}
}
