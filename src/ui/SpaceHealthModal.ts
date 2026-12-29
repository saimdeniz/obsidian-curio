import type { DrilldownFilter, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import {
	auditSpaceHealth,
	type SpaceHealthCheckId,
	type SpaceHealthCheckResult,
} from '../core/SpaceHealthAudit';
import { createIcon } from './primitives';
import { createEditorialModal } from './primitives/ModalShell';
import { formatLocaleNumber, t } from '../i18n';

export interface SpaceHealthModalParams {
	studioRoot: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	records: VaultRecord[];
	onDrillToLibrary?: (spaceId: string, filter: DrilldownFilter) => void;
}

let shTitleSeq = 0;

function getCheckMeta(check: SpaceHealthCheckResult): { icon: string; title: string; desc: string } {
	const map: Record<SpaceHealthCheckId, { icon: string; title: string; desc: string }> = {
		missing_cover: {
			icon: 'image-off',
			title: t('sh_chk_cover'),
			desc: check.fieldHint ? t('sh_chk_cover_desc', { fields: check.fieldHint }) : t('sh_chk_cover'),
		},
		missing_date: {
			icon: 'calendar-off',
			title: t('sh_chk_date'),
			desc: check.fieldHint ? t('sh_chk_date_desc', { field: check.fieldHint }) : t('sh_chk_date'),
		},
		out_of_range_rating: {
			icon: 'alert-triangle',
			title: t('sh_chk_rating'),
			desc: check.fieldHint ? t('sh_chk_rating_desc', { field: check.fieldHint }) : t('sh_chk_rating'),
		},
		duplicate_titles: {
			icon: 'copy',
			title: t('sh_chk_dups'),
			desc: t('sh_chk_dups_desc'),
		},
	};
	return map[check.id];
}

function getScoreTone(score: number): 'ok' | 'warn' | 'err' {
	if (score >= 90) return 'ok';
	if (score >= 65) return 'warn';
	return 'err';
}

/**
 * Space Health Audit modal (Studio v3 visual language):
 * - Read-only metadata integrity summary with SVG score ring + 4 stat tiles
 * - Actionable check list with 1-click "Open in Library →" drilldowns
 */
export function openSpaceHealthModal(params: SpaceHealthModalParams): void {
	const { studioRoot, space, spaceIndex, records, onDrillToLibrary } = params;
	const report = auditSpaceHealth(space, records, spaceIndex);

	const modal = createEditorialModal({
		studioRoot,
		boxClass: 'bc-sh-modal bc-wb3-dialog',
		maxWidth: '620px',
		showHead: false,
	});
	const { box, close } = modal;

	// ── Studio v3 Header ────────────────────────────────────────────────────
	const head = box.createDiv('bc-wb3-head is-simple');
	const headLeft = head.createDiv('bc-wb3-head-left');
	const headIco = headLeft.createDiv('bc-wb3-head-ico');
	createIcon(headIco, 'heart-pulse', 15);
	const headTitles = headLeft.createDiv('bc-wb3-head-titles');
	const titleId = `bc-sh-title-${++shTitleSeq}`;
	const titleEl = headTitles.createDiv({
		text: t('sh_title', { space: space.name }),
		cls: 'bc-wb3-head-title',
	});
	titleEl.id = titleId;
	box.setAttribute('aria-labelledby', titleId);
	headTitles.createDiv({
		text: t('sh_sub', { count: formatLocaleNumber(report.total) }),
		cls: 'bc-wb3-head-sub',
	});

	const closeBtn = head.createEl('button', {
		type: 'button',
		cls: 'bc-wb3-close-btn',
		attr: { 'aria-label': t('done') },
	});
	createIcon(closeBtn, 'x', 15);
	closeBtn.onclick = close;

	// ── Body ────────────────────────────────────────────────────────────────
	const body = box.createDiv('bc-sh-body bc-scroll');

	// 1. Score Ring + 4 KPI Tiles
	const hero = body.createDiv('bc-sh-hero');
	const scoreTone = getScoreTone(report.healthScore);

	const ringWrap = hero.createDiv('bc-sh-ring-wrap');
	ringWrap.dataset.tone = scoreTone;
	const r = 24;
	const circ = 2 * Math.PI * r;
	const offset = circ * (1 - report.healthScore / 100);
	const svg = ringWrap.createSvg('svg', {
		cls: 'bc-sh-ring-svg',
		attr: { viewBox: '0 0 58 58', width: '58', height: '58', 'aria-hidden': 'true' },
	});
	svg.createSvg('circle', {
		cls: 'bc-sh-ring-track',
		attr: { cx: '29', cy: '29', r: String(r) },
	});
	svg.createSvg('circle', {
		cls: 'bc-sh-ring-arc',
		attr: {
			cx: '29',
			cy: '29',
			r: String(r),
			'stroke-dasharray': circ.toFixed(2),
			'stroke-dashoffset': offset.toFixed(2),
		},
	});
	ringWrap.createDiv({
		text: `${report.healthScore}%`,
		cls: 'bc-sh-ring-val bc-mono',
	});

	const statsGrid = hero.createDiv('bc-sh-stats');
	const addStat = (label: string, value: number, tone?: 'ok' | 'warn' | 'err') => {
		const tile = statsGrid.createDiv('bc-sh-stat');
		if (tone) tile.dataset.tone = tone;
		tile.createDiv({ text: formatLocaleNumber(value), cls: 'bc-sh-stat-val bc-mono' });
		tile.createDiv({ text: label, cls: 'bc-sh-stat-lbl' });
	};
	addStat(t('sh_stat_total'), report.total);
	addStat(t('sh_stat_complete'), report.complete, 'ok');
	addStat(t('sh_stat_missing'), report.missingFieldsCount, report.missingFieldsCount > 0 ? 'warn' : undefined);
	addStat(t('sh_stat_issues'), report.issuesCount, report.issuesCount > 0 ? 'err' : undefined);

	// 2. Metadata Checks Group Card
	const checksGroup = body.createDiv('bc-wb3-group');
	const checksHead = checksGroup.createDiv('bc-wb3-group-head');
	checksHead.createSpan({ text: t('sh_grp_checks'), cls: 'bc-wb3-group-title bc-mono' });
	checksHead.createSpan({ text: t('sh_readonly_hint'), cls: 'bc-wb3-group-hint bc-mono' });
	const checksBody = checksGroup.createDiv('bc-wb3-group-body bc-sh-checks');

	for (const chk of report.checks) {
		const meta = getCheckMeta(chk);
		const row = checksBody.createDiv('bc-sh-row');
		row.dataset.severity = chk.severity;

		const left = row.createDiv('bc-sh-row-left');
		const icoTile = left.createDiv('bc-sh-row-ico');
		icoTile.dataset.severity = chk.severity;
		createIcon(icoTile, chk.count === 0 ? 'check' : meta.icon, 14);

		const copy = left.createDiv('bc-sh-row-copy');
		copy.createDiv({ text: meta.title, cls: 'bc-sh-row-title' });
		copy.createDiv({ text: meta.desc, cls: 'bc-sh-row-desc bc-mono' });

		const right = row.createDiv('bc-sh-row-right');
		if (chk.count === 0) {
			const okBadge = right.createSpan({ text: t('sh_all_clear'), cls: 'bc-sh-ok-badge bc-mono' });
			okBadge.dataset.severity = 'ok';
		} else {
			const cntPill = right.createSpan({
				text: formatLocaleNumber(chk.count),
				cls: 'bc-sh-cnt-pill bc-mono',
			});
			cntPill.dataset.severity = chk.severity;

			if (onDrillToLibrary) {
				const drillBtn = right.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-sh-drill-btn',
				});
				drillBtn.createSpan({ text: t('sh_open_library') });
				createIcon(drillBtn, 'arrow-right', 12);
				drillBtn.onclick = () => {
					close();
					const ratingField = space.features.diaryRatingField?.trim();
					const drillSorts = chk.id === 'out_of_range_rating' && ratingField
						? [{ id: 'sh-sort-rating', property: ratingField, direction: 'desc' as const }]
						: [{ id: 'sh-sort-title', property: '', direction: 'asc' as const }];
					onDrillToLibrary(space.id, {
						rules: [],
						filePaths: chk.filePaths,
						sorts: drillSorts,
						label: `${t('sh_drill_prefix')}: ${meta.title}`,
					});
				};
			}
		}
	}

	// ── Footer ──────────────────────────────────────────────────────────────
	const foot = box.createDiv('bc-modal-foot bc-wb3-foot bc-rc-foot');
	foot.createSpan({ text: t('sh_foot_hint'), cls: 'bc-mono bc-u-faint-xs' });
	const doneBtn = foot.createEl('button', {
		type: 'button',
		text: t('done'),
		cls: 'bc-btn bc-btn-accent',
	});
	doneBtn.onclick = close;
}
