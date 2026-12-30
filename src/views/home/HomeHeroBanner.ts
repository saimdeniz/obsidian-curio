import type {
	CurioSettings,
	DrilldownFilter,
	FilterOperator,
	FilterRule,
	HomeHeroMetric,
	HomeHeroPreset,
	PropertyDescriptor,
	SpaceConfig,
	StudioViewMode,
	VaultRecord,
} from '../../types';
import { DEFAULT_PROFILE } from '../../types';
import { applyAvatarCropVars, applyAvatarSizeVar, normalizeAvatarShape } from '../../core/CoverResolver';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { Aggregator } from '../../core/Aggregator';
import { openIndexMetricModal, type SmartCardOption } from '../../widgets/IndexStrip';
import { attachListDragReorder, bindChartTooltip, createIcon } from '../../ui/primitives';
import { appendBannerSticker } from './BannerSticker';
import { formatLocaleNumber, t, tList } from '../../i18n';

export const YTD_SPECTRUM = [
	'#2EB8AC', '#3B82D6', '#3CA978', '#8F5BD6', '#4E6BE8', '#C4457F',
	'#C99738', '#A663CC', '#2EA3B8', '#D97B38', '#C98A3E', '#DF4B5A',
] as const;

const MAX_HERO_METRICS = 6;

export function defaultHeroMetrics(): HomeHeroMetric[] {
	return [
		{ id: 'hero-total', preset: 'total' },
		{ id: 'hero-logged', preset: 'logged_year' },
		{ id: 'hero-active', preset: 'in_progress' },
		{ id: 'hero-rating', preset: 'avg_rating' },
	];
}

export function ensureHomeHeroMetrics(space: SpaceConfig): HomeHeroMetric[] {
	if (!space.homeHeroMetrics || space.homeHeroMetrics.length === 0) {
		space.homeHeroMetrics = defaultHeroMetrics();
	}
	return space.homeHeroMetrics;
}

export interface HeroKpiItem {
	id?: string;
	label: string;
	value: string;
	sub: string;
	icon: string;
	hue: number;
	onClick?: () => void;
	onEdit?: (anchor: HTMLElement) => void;
	onDelete?: () => Promise<void>;
}

export interface HeroBannerOptions {
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	subtitleParts: string[];
	editMode?: boolean;
	onSaveSticker?: () => void | Promise<void>;
	onAddKpi?: (anchor: HTMLElement) => void;
	onReorderKpi?: (fromId: string, toId: string) => Promise<void>;
	kpis: HeroKpiItem[];
}

/** Full-Bleed Hero Banner + Floating Frosted Glass 1–6 KPI Ribbon */
export function renderHeroBanner(container: HTMLElement, opts: HeroBannerOptions): void {
	const { settings, spaceIndex } = opts;
	const profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}) };
	const displayName = profile.displayName.trim() || DEFAULT_PROFILE.displayName;
	const avatarSrc = profile.avatarPath ? spaceIndex.resolveImageSrc(profile.avatarPath) : null;
	const bannerSrc = profile.bannerPath ? spaceIndex.resolveImageSrc(profile.bannerPath) : null;
	const focusY = profile.bannerFocusY ?? 35;

	const hasPhoto = Boolean(bannerSrc && profile.showBanner !== false);
	const hero = container.createEl('section', { cls: hasPhoto ? 'bc-home-hero-bleed has-photo' : 'bc-home-hero-bleed' });
	hero.dataset.avatarShape = normalizeAvatarShape(profile.avatarShape);
	applyAvatarSizeVar(hero, profile);
	if (hasPhoto && bannerSrc) {
		const img = hero.createEl('img', { cls: 'bc-profile-banner-img', attr: { loading: 'lazy', decoding: 'async', alt: '', src: bannerSrc } });
		img.style.objectPosition = `center ${focusY}%`;
		hero.createDiv('bc-profile-banner-scrim');
	} else {
		hero.createDiv('bc-home-hero-bg');
	}

	appendBannerSticker(
		hero,
		settings.profile?.bannerSticker ?? profile.bannerSticker,
		spaceIndex,
		opts.editMode && opts.onSaveSticker
			? { onCommit: () => opts.onSaveSticker?.() }
			: undefined,
		'dashboard',
	);

	const inner = hero.createDiv('bc-home-hero-stack');

	const topRow = inner.createDiv('bc-hero-id');
	const av = topRow.createDiv('bc-hero-avatar is-lg');
	if (avatarSrc) {
		const avImg = av.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: displayName, src: avatarSrc } });
		applyAvatarCropVars(avImg, profile);
	} else av.createSpan({ text: displayName.slice(0, 1).toUpperCase(), cls: 'bc-display' });

	const greetCol = topRow.createDiv('bc-hero-meta-col');
	greetCol.createDiv({ text: t('home_hello', { name: displayName }), cls: 'bc-display bc-home-greeting' });
	const sub = greetCol.createDiv('bc-hero-sub bc-mono');
	opts.subtitleParts.forEach((part, i) => {
		if (i > 0) sub.createSpan({ text: '·' });
		sub.createSpan({ text: part });
	});

	const glassRibbon = inner.createDiv('bc-hero-glass-ribbon');
	const totalCols = Math.max(1, opts.kpis.length + (opts.onAddKpi ? 1 : 0));
	glassRibbon.style.setProperty('--bc-kpi-cols', String(totalCols));

	let draggedId: string | null = null;
	for (const kpi of opts.kpis) {
		const isEditable = Boolean(opts.editMode && (kpi.onEdit || kpi.onDelete));
		const cell = glassRibbon.createEl(isEditable ? 'div' : 'button', {
			...(isEditable ? {} : { attr: { type: 'button' } }),
			cls: `bc-hero-glass-cell bc-glass-hue-${kpi.hue}`,
		});
		if (!isEditable && kpi.onClick) cell.onclick = kpi.onClick;
		else if (!isEditable) cell.classList.add('bc-cursor-default');

		if (isEditable && kpi.id && opts.onReorderKpi) {
			const reorderKpi = opts.onReorderKpi;
			attachListDragReorder({
				el: cell,
				container: glassRibbon,
				id: kpi.id,
				getDraggedId: () => draggedId,
				setDraggedId: (next) => { draggedId = next; },
				onReorder: (fromId, toId) => reorderKpi(fromId, toId),
			});
		}

		const top = cell.createDiv('bc-hero-glass-top');
		const lblWrap = top.createDiv();
		lblWrap.classList.add('bc-s-207');
		if (isEditable) createIcon(lblWrap, 'grip-vertical', 11, 'bc-drag-grip');
		lblWrap.createSpan({ text: kpi.label, cls: 'bc-hero-glass-lbl bc-mono', attr: { 'aria-label': kpi.label } });

		if (isEditable) {
			const acts = top.createDiv('bc-hero-glass-actions');
			if (kpi.onEdit) {
				const eBtn = acts.createEl('button', {
					type: 'button',
					cls: 'bc-span-chip',
					attr: { 'aria-label': t('ix_edit_btn') },
				});
				createIcon(eBtn, 'pencil', 11);
				eBtn.classList.add('bc-s-208');
				eBtn.onclick = (e) => { e.stopPropagation(); kpi.onEdit?.(eBtn); };
			}
			if (kpi.onDelete) {
				const dBtn = acts.createEl('button', {
					type: 'button',
					cls: 'bc-span-chip bc-btn-danger',
					attr: { 'aria-label': t('remove_widget') },
				});
				createIcon(dBtn, 'x', 11);
				dBtn.classList.add('bc-s-208');
				dBtn.onclick = async (e) => { e.stopPropagation(); await kpi.onDelete?.(); };
			}
		} else {
			const ico = top.createSpan('bc-hero-glass-ico');
			createIcon(ico, kpi.icon, 13);
		}

		cell.createDiv({ text: kpi.value, cls: 'bc-hero-glass-val bc-display', attr: { 'aria-label': kpi.value } });
		cell.createDiv({ text: kpi.sub, cls: 'bc-hero-glass-sub bc-mono', attr: { 'aria-label': kpi.sub } });
	}

	if (opts.onAddKpi) {
		const addCell = glassRibbon.createEl('button', {
			type: 'button',
			cls: 'bc-hero-glass-add bc-mono',
			attr: { 'aria-label': t('card_add') },
		});
		createIcon(addCell, 'plus', 13);
		addCell.createSpan({ text: t('card_add').replace(/^\+\s*/, '') });
		addCell.onclick = () => opts.onAddKpi?.(addCell);
	}
}

export interface SpaceHeroBannerParams {
	container: HTMLElement;
	studioRoot: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	editMode: boolean;
	curYear: number;
	ytdTotal: number;
	inProgCount: number;
	primaryDateKey?: string;
	startKey?: string;
	endKey?: string;
	ratingKey?: string;
	ratingScale: number;
	ratingSum: number;
	ratingCount: number;
	onSaveAndRedraw: () => Promise<void>;
	onSaveSilent?: () => void | Promise<void>;
	onNavigateView: (view: StudioViewMode) => void;
	onJumpStatsPeriod: (scope: 'library' | 'year' | 'month', year?: number, month?: number) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
}

/** Builds Space-level customizable 1–6 KPI ribbon presets & renders the full-bleed Hero Banner. */
export function renderSpaceHeroBanner(params: SpaceHeroBannerParams): void {
	const {
		container,
		studioRoot,
		settings,
		spaceIndex,
		space,
		records,
		schema,
		editMode,
		curYear,
		ytdTotal,
		inProgCount,
		primaryDateKey,
		startKey,
		endKey,
		ratingKey,
		ratingScale,
		ratingSum,
		ratingCount,
		onSaveAndRedraw,
		onSaveSilent,
		onNavigateView,
		onJumpStatsPeriod,
		onDrillToRecords,
		onDrillRulesToRecords,
	} = params;

	const subParts = [space.name.toUpperCase(), String(curYear)];

	const heroMetrics = space.homeHeroMetrics?.length ? space.homeHeroMetrics : defaultHeroMetrics();

	const buildHeroSmartPresets = (editItem?: HomeHeroMetric): SmartCardOption<HomeHeroPreset>[] => {
		const used = new Set(heroMetrics.filter(m => m.id !== editItem?.id && m.preset).map(m => m.preset!));
		return [
			{
				id: 'total',
				icon: 'layers',
				label: t('home_total_records'),
				previewValue: formatLocaleNumber(records.length),
				previewSub: space.name,
				alreadyAdded: used.has('total'),
			},
			{
				id: 'logged_year',
				icon: 'calendar-check',
				label: t('home_logged_year', { year: curYear }),
				previewValue: formatLocaleNumber(ytdTotal),
				previewSub: primaryDateKey ?? '—',
				alreadyAdded: used.has('logged_year'),
			},
			{
				id: 'in_progress',
				icon: 'circle-dot',
				label: t('home_active_count'),
				previewValue: String(inProgCount),
				previewSub: startKey ? `${startKey} → …` : '—',
				alreadyAdded: used.has('in_progress'),
			},
			{
				id: 'avg_rating',
				icon: 'star',
				label: t('home_avg_rating'),
				previewValue: ratingCount > 0 ? (ratingSum / ratingCount).toFixed(2) : '—',
				previewSub: ratingKey ? t('score_stat_out_of', { max: ratingScale }) : t('nav_dashboard'),
				alreadyAdded: used.has('avg_rating'),
			},
		];
	};

	const kpis: HeroKpiItem[] = heroMetrics.slice(0, MAX_HERO_METRICS).map((item, idx) => {
		const hue = (idx % 6) + 1;
		let label: string;
		let value: string;
		let sub: string;
		let icon: string;
		let onClick: (() => void) | undefined;

		if (item.metric) {
			const ix = item.metric;
			const res = Aggregator.computeSpaceMetric(space, records, ix);
			label = ix.aggregation === 'formula' ? `${ix.label} · ƒ` : ix.label;
			value = res.display;
			sub = ix.field || t(`agg_${ix.aggregation}` as Parameters<typeof t>[0]);
			icon = ix.aggregation === 'formula' ? 'sigma' : ix.aggregation === 'percent_true' ? 'percent' : 'gauge';
			if (ix.field) onClick = () => onDrillToRecords(space.id, ix.field, '', false, 'not_empty');
		} else if (item.preset === 'total') {
			label = t('home_total_records');
			value = formatLocaleNumber(records.length);
			sub = space.name;
			icon = 'layers';
			onClick = () => onNavigateView('records');
		} else if (item.preset === 'logged_year') {
			label = t('home_logged_year', { year: curYear });
			value = formatLocaleNumber(ytdTotal);
			sub = primaryDateKey ?? '—';
			icon = 'calendar-check';
			onClick = () => {
				if (primaryDateKey && onDrillRulesToRecords) {
					onDrillRulesToRecords(space.id, {
						rules: [
							{ id: 'hero-yr-from', property: primaryDateKey, operator: 'gte', value: `${curYear}-01-01` },
							{ id: 'hero-yr-to', property: primaryDateKey, operator: 'lte', value: `${curYear}-12-31` },
						],
						label: t('home_logged_year', { year: curYear }),
					});
				} else {
					onJumpStatsPeriod('year', curYear);
				}
			};
		} else if (item.preset === 'in_progress') {
			label = t('home_active_count');
			value = String(inProgCount);
			sub = startKey ? `${startKey} → …` : '—';
			icon = 'circle-dot';
			onClick = () => {
				const cfgBlock = space.homeBlocks?.find(b => b.type === 'in_progress');
				const useProp = cfgBlock?.ruleMode === 'property_match' || (!cfgBlock?.ruleMode && Boolean(cfgBlock?.filterProp));
				const rules: FilterRule[] = [];
				if (useProp && cfgBlock?.filterProp) {
					const op = cfgBlock.filterOp ?? 'is';
					const val = (cfgBlock.filterVal ?? 'true').trim();
					if (op === 'not_empty') {
						rules.push({ id: 'hero-ip', property: cfgBlock.filterProp, operator: 'not_empty', value: '' });
					} else if (!val) {
						rules.push({ id: 'hero-ip', property: cfgBlock.filterProp, operator: op === 'is_not' ? 'empty' : 'not_empty', value: '' });
					} else {
						rules.push({ id: 'hero-ip', property: cfgBlock.filterProp, operator: op, value: val });
					}
				} else {
					const sKey = cfgBlock?.startDateField || startKey;
					const eKey = cfgBlock?.endDateField || endKey;
					if (sKey) {
						rules.push({ id: 'hero-ip-start', property: sKey, operator: 'not_empty', value: '' });
						if (eKey) rules.push({ id: 'hero-ip-end', property: eKey, operator: 'empty', value: '' });
					}
				}
				if (rules.length > 0 && onDrillRulesToRecords) {
					onDrillRulesToRecords(space.id, { rules, label: t('home_active_count') });
				} else {
					onNavigateView('records');
				}
			};
		} else {
			label = t('home_avg_rating');
			value = ratingCount > 0 ? (ratingSum / ratingCount).toFixed(2) : '—';
			sub = ratingKey ? t('score_stat_out_of', { max: ratingScale }) : t('nav_dashboard');
			icon = 'star';
			onClick = () => {
				if (ratingKey && onDrillRulesToRecords) {
					onDrillRulesToRecords(space.id, {
						rules: [{ id: 'hero-rated', property: ratingKey, operator: 'not_empty', value: '' }],
						label: t('home_avg_rating'),
					});
				} else {
					onJumpStatsPeriod('library');
				}
			};
		}

		return {
			id: item.id,
			label,
			value,
			sub,
			icon,
			hue,
			onClick,
			onEdit: editMode
				? () => {
					openIndexMetricModal<HomeHeroPreset>({
						studioRoot,
						space,
						records,
						schema,
						initial: item.metric,
						smartCards: {
							mode: 'edit',
							initialPreset: item.metric ? undefined : (item.preset ?? 'total'),
							presets: buildHeroSmartPresets(item),
							onSelectPreset: async (nextPreset) => {
								const list = ensureHomeHeroMetrics(space);
								const i = list.findIndex(x => x.id === item.id);
								if (i >= 0) list[i] = { id: item.id, preset: nextPreset };
								await onSaveAndRedraw();
							},
						},
						onSaveMetric: async (updated) => {
							const list = ensureHomeHeroMetrics(space);
							const i = list.findIndex(x => x.id === item.id);
							if (i >= 0) list[i] = { id: item.id, metric: updated };
							await onSaveAndRedraw();
						},
					});
				}
				: undefined,
			onDelete: editMode && heroMetrics.length > 1
				? async () => {
					const list = ensureHomeHeroMetrics(space);
					space.homeHeroMetrics = list.filter(x => x.id !== item.id);
					await onSaveAndRedraw();
				}
				: undefined,
		};
	});

	renderHeroBanner(container, {
		settings,
		spaceIndex,
		subtitleParts: subParts,
		kpis,
		editMode,
		onSaveSticker: onSaveSilent ?? onSaveAndRedraw,
		onAddKpi: editMode && heroMetrics.length < MAX_HERO_METRICS
			? () => {
				openIndexMetricModal<HomeHeroPreset>({
					studioRoot,
					space,
					records,
					schema,
					smartCards: {
						mode: 'add',
						presets: buildHeroSmartPresets(),
						onSelectPreset: async (preset) => {
							const list = ensureHomeHeroMetrics(space);
							if (list.length < MAX_HERO_METRICS) {
								list.push({ id: `hero-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, preset });
							}
							await onSaveAndRedraw();
						},
					},
					onSaveMetric: async (cfg) => {
						const list = ensureHomeHeroMetrics(space);
						if (list.length < MAX_HERO_METRICS) {
							list.push({ id: cfg.id, metric: cfg });
						}
						await onSaveAndRedraw();
					},
				});
			}
			: undefined,
		onReorderKpi: editMode
			? async (fromId, toId) => {
				const list = ensureHomeHeroMetrics(space);
				const fromIdx = list.findIndex(x => x.id === fromId);
				const toIdx = list.findIndex(x => x.id === toId);
				if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
				const [moved] = list.splice(fromIdx, 1);
				list.splice(toIdx, 0, moved);
				await onSaveAndRedraw();
			}
			: undefined,
	});
}

export interface YtdStripParams {
	container: HTMLElement;
	spaceId: string;
	dateField: string;
	curYear: number;
	ytdTotal: number;
	ytdMonths: number[];
	curMonthIdx: number;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
	onJumpStatsPeriod: (scope: 'library' | 'year' | 'month', year?: number, month?: number) => void;
}

/** Full-Bleed 12-Month YTD Spectrum Strip v2 (Trakt-inspired editorial pacing ribbon) */
export function renderYtdStrip(params: YtdStripParams): void {
	const {
		container, spaceId, dateField, curYear, ytdTotal, ytdMonths, curMonthIdx,
		onDrillRulesToRecords, onJumpStatsPeriod,
	} = params;
	const maxMo = Math.max(1, ...ytdMonths);
	const peakVal = Math.max(0, ...ytdMonths);
	const peakIdx = peakVal > 0 ? ytdMonths.indexOf(peakVal) : -1;
	const monthsShort = tList('months_short');
	const monthsFull = tList('months_full');

	const now = new Date();
	const jan1 = Date.UTC(curYear, 0, 1);
	const nextJan1 = Date.UTC(curYear + 1, 0, 1);
	const yearElapsedPct = Math.min(100, Math.max(1, Math.round(((now.getTime() - jan1) / (nextJan1 - jan1)) * 100)));
	const daysInCurMonth = new Date(Date.UTC(curYear, curMonthIdx + 1, 0)).getUTCDate();
	const daysLeftInMonth = Math.max(0, daysInCurMonth - now.getUTCDate() + 1);

	const unitFor = (n: number) => (n === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many'));
	const pad2 = (n: number) => String(n).padStart(2, '0');

	const ytdWrap = container.createDiv('bc-ytd-bleed');
	const ytd = ytdWrap.createDiv('bc-ytd-strip');

	// Cell 0: Year to Date Summary -> drills straight into Library filtered to the full year
	const ytdHead = ytd.createEl('button', { type: 'button', cls: 'bc-ytd-head' });
	const headTop = ytdHead.createDiv('bc-ytd-mo-top');
	headTop.createSpan({ text: String(curYear), cls: 'bc-mono bc-ytd-yr' });
	headTop.createSpan({ text: t('home_ytd_badge'), cls: 'bc-mono bc-ytd-badge is-head' });

	const headCnt = ytdHead.createDiv('bc-ytd-count-line');
	headCnt.createSpan({ text: formatLocaleNumber(ytdTotal), cls: 'bc-mono bc-ytd-count-num' });
	headCnt.createSpan({ text: unitFor(ytdTotal), cls: 'bc-ytd-count-unit' });

	const yrTrack = ytdHead.createDiv('bc-ytd-yr-prog');
	const yrFill = yrTrack.createDiv('bc-ytd-yr-prog-fill');
	yrFill.style.width = `${yearElapsedPct}%`;

	bindChartTooltip(ytdHead, {
		title: `${curYear} · ${t('home_ytd_badge')}`,
		value: `${formatLocaleNumber(ytdTotal)} ${unitFor(ytdTotal)}`,
		sub: `${dateField} · ${t('home_ytd_elapsed', { pct: yearElapsedPct })}`,
		hint: t('chart_click_filter'),
	});
	ytdHead.onclick = () => {
		if (onDrillRulesToRecords && dateField) {
			onDrillRulesToRecords(spaceId, {
				rules: [
					{ id: 'ytd-yr-from', property: dateField, operator: 'gte', value: `${curYear}-01-01` },
					{ id: 'ytd-yr-to', property: dateField, operator: 'lte', value: `${curYear}-12-31` },
				],
				label: `${curYear} · ${t('home_ytd_badge')}`,
			});
		} else {
			onJumpStatsPeriod('year', curYear);
		}
	};

	// Cells 1..12: Vibrant Monthly Spectrum Cells -> drills straight into Library filtered to that exact month
	for (let m = 0; m < 12; m++) {
		const count = ytdMonths[m] ?? 0;
		const isCur = m === curMonthIdx;
		const isPeak = count > 0 && m === peakIdx;
		const color = YTD_SPECTRUM[m];
		const sharePct = ytdTotal > 0 ? Math.round((count / ytdTotal) * 100) : 0;

		const cell = ytd.createEl('button', { type: 'button', cls: 'bc-ytd-mo' });
		cell.style.setProperty('--bc-ytd-color', color);
		if (isCur) cell.dataset.current = 'true';
		if (isPeak) cell.dataset.peak = 'true';
		if (count === 0) cell.dataset.zero = 'true';

		const topRow = cell.createDiv('bc-ytd-mo-top');
		topRow.createSpan({ text: monthsShort[m].toUpperCase(), cls: 'bc-mono bc-ytd-mo-lbl' });
		if (isCur && daysLeftInMonth > 0) {
			topRow.createSpan({ text: t('home_ytd_days_left', { days: daysLeftInMonth }), cls: 'bc-mono bc-ytd-badge is-days' });
		} else if (isPeak) {
			topRow.createSpan({ text: '★', cls: 'bc-mono bc-ytd-peak', attr: { 'aria-label': t('home_ytd_peak') } });
		}

		const cntLine = cell.createDiv('bc-ytd-count-line');
		cntLine.createSpan({ text: formatLocaleNumber(count), cls: 'bc-mono bc-ytd-count-num' });
		cntLine.createSpan({ text: unitFor(count), cls: 'bc-ytd-count-unit' });

		const track = cell.createDiv('bc-ytd-bar-track');
		if (count > 0) {
			const fill = track.createDiv('bc-ytd-bar-fill');
			fill.style.width = `${Math.max(12, Math.round((count / maxMo) * 100))}%`;
		}

		bindChartTooltip(cell, {
			title: `${monthsFull[m]} ${curYear}`,
			value: `${formatLocaleNumber(count)} ${unitFor(count)}`,
			sub: t('home_ytd_share', { pct: sharePct }),
			hint: t('chart_click_filter'),
		});
		cell.onclick = () => {
			if (onDrillRulesToRecords && dateField) {
				const moNum = m + 1;
				const lastDay = new Date(Date.UTC(curYear, moNum, 0)).getUTCDate();
				onDrillRulesToRecords(spaceId, {
					rules: [
						{ id: 'ytd-mo-from', property: dateField, operator: 'gte', value: `${curYear}-${pad2(moNum)}-01` },
						{ id: 'ytd-mo-to', property: dateField, operator: 'lte', value: `${curYear}-${pad2(moNum)}-${pad2(lastDay)}` },
					],
					label: `${monthsFull[m]} ${curYear}`,
				});
			} else {
				onJumpStatsPeriod('month', curYear, m + 1);
			}
		};
	}
}
