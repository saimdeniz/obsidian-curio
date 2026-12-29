import type { OverviewBuiltinCardConfig, TimeScope } from '../../../types';
import type { SpaceSeriesSummary } from '../CrossSpaceOverview';
import { renderEditorialDonut } from '../../../widgets/EditorialDonut';
import { bindChartTooltip, createIcon } from '../../../ui/primitives';
import { formatLocaleNumber, t } from '../../../i18n';

export interface ArchiveMixPanelParams {
	grid: HTMLElement;
	cfg: OverviewBuiltinCardConfig;
	editMode: boolean;
	timeScope: TimeScope;
	scopeBadgeText: string;
	summaries: SpaceSeriesSummary[];
	totalMixRecords: number;
	attachEditChrome: (cell: HTMLElement, head: HTMLElement, cfg: OverviewBuiltinCardConfig) => void;
	onSwitchSpace: (spaceId: string) => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onRedraw: () => void;
}

export function renderArchiveMixPanel(params: ArchiveMixPanelParams): void {
	const {
		grid,
		cfg,
		editMode,
		timeScope,
		scopeBadgeText,
		summaries,
		totalMixRecords,
		attachEditChrome,
		onSwitchSpace,
		onSave,
		onRedraw,
	} = params;

	const cell = grid.createEl('article', { cls: `bc-cell bc-span-${cfg.span} bc-h-standard` });
	const head = cell.createDiv('bc-cell-header');
	const titleGroup = head.createDiv('bc-cell-title-group');
	if (editMode) createIcon(titleGroup, 'grip-vertical', 13);
	const mixTitle = timeScope === 'library'
		? t('ov_space_share')
		: `${t('ov_space_share')} (${scopeBadgeText})`;
	titleGroup.createSpan({ text: mixTitle, cls: 'bc-cell-title', attr: { 'aria-label': mixTitle } });

	const mode = cfg.viewMode ?? 'donut';
	const rightHead = head.createDiv('bc-ov-head-right');
	const modeToggle = rightHead.createDiv('bc-ov-mini-seg');
	for (const vm of ['donut', 'bar'] as const) {
		const b = modeToggle.createEl('button', {
			type: 'button',
			text: vm === 'donut' ? t('ov_view_donut') : t('ov_view_bar'),
			cls: 'bc-ov-mini-seg-btn bc-mono',
		});
		b.dataset.active = String(mode === vm);
		b.onclick = async () => {
			if (cfg.viewMode === vm) return;
			cfg.viewMode = vm;
			await onSave(false);
			onRedraw();
		};
	}
	rightHead.createSpan({ text: formatLocaleNumber(totalMixRecords), cls: 'bc-cell-field' });
	attachEditChrome(cell, head, cfg);

	const body = cell.createDiv('bc-cell-body');
	if (totalMixRecords === 0) {
		body.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return;
	}

	const sortedMix = [...summaries].sort((a, b) => b.mixCount - a.mixCount);
	if (mode === 'donut') {
		renderEditorialDonut({
			parent: body,
			totalText: formatLocaleNumber(totalMixRecords),
			entries: sortedMix.map(s => {
				const pct = Math.round((s.mixCount / totalMixRecords) * 100);
				return {
					label: s.space.name,
					valueText: formatLocaleNumber(s.mixCount),
					percent: pct,
					fraction: s.mixCount / totalMixRecords,
					color: `var(${s.hueVar})`,
					onClick: () => onSwitchSpace(s.space.id),
					tooltipTitle: s.space.name,
					tooltipValue: formatLocaleNumber(s.mixCount),
					tooltipSub: `${pct}%`,
					tooltipHint: t('set_open_space'),
				};
			}),
		});
		return;
	}

	const maxCnt = Math.max(...sortedMix.map(s => s.mixCount), 1);
	const list = body.createDiv('bc-xmix-hbar-list bc-scroll');
	const rowEls: HTMLElement[] = [];
	const setFocus = (idx: number | null) => {
		rowEls.forEach((el, i) => {
			el.classList.toggle('is-active', idx === i);
			el.classList.toggle('is-dimmed', idx !== null && idx !== i);
		});
	};
	sortedMix.forEach((s, idx) => {
		const pct = Math.round((s.mixCount / totalMixRecords) * 100);
		const wPct = s.mixCount > 0 ? Math.max(2, (s.mixCount / maxCnt) * 100) : 0;
		const row = list.createEl('button', { type: 'button', cls: 'bc-xmix-hbar-row' });

		const top = row.createDiv('bc-xmix-hbar-top');
		const left = top.createDiv('bc-xmix-left');
		const dot = left.createSpan('bc-xmix-dot');
		dot.style.background = `var(${s.hueVar})`;
		left.createSpan({ text: s.space.name, cls: 'bc-xmix-name' });

		const right = top.createDiv('bc-xmix-right');
		right.createSpan({ text: formatLocaleNumber(s.mixCount), cls: 'bc-xmix-cnt bc-mono' });
		right.createSpan({ text: `${pct}%`, cls: 'bc-xmix-pct bc-mono' });

		const track = row.createDiv('bc-xmix-hbar-track');
		if (wPct > 0) {
			const fill = track.createDiv('bc-xmix-hbar-fill');
			fill.style.width = `${wPct.toFixed(1)}%`;
			fill.style.background = `var(${s.hueVar})`;
		}

		row.onclick = () => onSwitchSpace(s.space.id);
		row.addEventListener('mouseenter', () => setFocus(idx));
		row.addEventListener('mouseleave', () => setFocus(null));
		bindChartTooltip(row, {
			title: s.space.name,
			value: formatLocaleNumber(s.mixCount),
			sub: `${pct}%`,
			hint: t('set_open_space'),
		});
		rowEls.push(row);
	});
}
