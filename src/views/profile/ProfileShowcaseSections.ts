import type {
	FilterOperator,
	ProfileHeroTimeRange,
	ProfileShowcaseConfig,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { Aggregator } from '../../core/Aggregator';
import { FormulaEngine } from '../../core/FormulaEngine';
import { extractDate, formatDateUTC, formatNumberCompact, toNumber } from '../../core/DateUtils';
import { formatScaledNumber, resolvePropertyFormat } from '../../core/NumberFormat';
import { extractRecordRating, getSpaceRatingConfig } from '../../core/RatingUtils';
import { getSpaceFavorites } from '../../core/FavoritesUtils';
import { distribution } from '../../core/aggregation/CategoryAggregator';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createEditorialToggle,
	createIcon,
} from '../../ui/primitives';
import { formatLocaleNumber, t, tList } from '../../i18n';
import { getCategoryCandidateFields } from '../home/HomeHelpers';

export interface ProfileShowcaseContext {
	parent: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	spaceIndex: SpaceIndex;
	bio?: string;
	editMode: boolean;
	onSaveAndRerender: () => Promise<void>;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
}

function ensureShowcaseConfig(space: SpaceConfig): ProfileShowcaseConfig {
	if (!space.profileShowcase) space.profileShowcase = {};
	return space.profileShowcase;
}

function pickDefaultNumericField(space: SpaceConfig, schema: PropertyDescriptor[]): string {
	const nums = schema.filter(p => (p.kind === 'note' || p.kind === 'formula') && p.type === 'number');
	const ratingKey = space.features.diaryRatingField;
	const preferred = nums.find(p => p.key !== ratingKey && /time|hour|min|page|dur|play|length|word/i.test(p.key));
	return preferred?.key ?? nums.find(p => p.key !== ratingKey)?.key ?? nums[0]?.key ?? '';
}

function formatNumericFieldVal(space: SpaceConfig, field: string, value: number): string {
	const fmt = resolvePropertyFormat(space, field);
	return fmt ? formatScaledNumber(value, fmt, { compact: false }) : formatNumberCompact(value, 1);
}

function filterRecordsByHeroRange(
	records: VaultRecord[],
	range: ProfileHeroTimeRange,
	dateKey: string | undefined,
	formulas: Record<string, string>,
): { scoped: VaultRecord[]; activeDays: number } {
	if (!dateKey) return { scoped: records, activeDays: 0 };
	const now = new Date();
	const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	const curYear = now.getUTCFullYear();
	const dayMs = 86_400_000;
	const minMs = range === 'week'
		? todayUtcMs - 6 * dayMs
		: range === 'month'
			? todayUtcMs - 29 * dayMs
			: -Infinity;

	const scoped: VaultRecord[] = [];
	const days = new Set<string>();
	for (const rec of records) {
		const d = extractDate(FormulaEngine.getRecordValue(rec, dateKey, formulas));
		if (range === 'all') {
			scoped.push(rec);
			if (d) days.add(formatDateUTC(d));
			continue;
		}
		if (!d) continue;
		const dMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
		if (range === 'year') {
			if (d.getUTCFullYear() === curYear) {
				scoped.push(rec);
				days.add(formatDateUTC(d));
			}
		} else if (dMs >= minMs && dMs <= todayUtcMs + dayMs) {
			scoped.push(rec);
			days.add(formatDateUTC(d));
		}
	}
	return { scoped, activeDays: days.size };
}

/**
 * 1. Full-Bleed Atmospheric All-Time Hero Strip + Time-Range Switcher + 2-Col Latest Highlights Ribbon (WeTrakr).
 * 100% Zero-Hardcoded: Hero metric field, date field, time window, aggregation & label are user-configurable.
 */
export function renderProfileAllTimeHero(ctx: ProfileShowcaseContext): void {
	const { parent, space, records, schema, editMode, onSaveAndRerender, onOpenInspector } = ctx;
	const cfg = ensureShowcaseConfig(space);
	if (cfg.showAllTimeHero === false && !editMode) return;

	const numericProps = schema.filter(p => (p.kind === 'note' || p.kind === 'formula') && p.type === 'number');
	const dateProps = schema.filter(p => p.type === 'date');
	const heroField = cfg.heroMetricField !== undefined ? cfg.heroMetricField : pickDefaultNumericField(space, schema);
	const heroAgg = cfg.heroMetricAgg ?? (heroField ? 'sum' : 'count');
	const dateKey = cfg.heroDateField || space.features.diaryEndDate || space.roles.primaryDate || space.features.diaryStartDate || dateProps[0]?.key;
	const activeRange: ProfileHeroTimeRange = dateKey ? (cfg.heroTimeRange ?? 'all') : 'all';

	const rangeLabelMap: Record<ProfileHeroTimeRange, string> = {
		week: t('prof_range_week'),
		month: t('prof_range_month'),
		year: t('prof_range_year'),
		all: t('prof_range_all'),
	};
	const heroLabel = cfg.heroMetricLabel?.trim()
		|| (heroField ? `${rangeLabelMap[activeRange]} · ${heroField}` : rangeLabelMap[activeRange]);

	const { scoped: scopedRecords, activeDays } = filterRecordsByHeroRange(records, activeRange, dateKey, space.formulas);

	// Compute hero value on scoped records
	let heroValText = formatLocaleNumber(scopedRecords.length);
	let heroSubText = `${formatLocaleNumber(scopedRecords.length)} ${t('home_total_records')}`;
	if (heroField && heroAgg !== 'count') {
		const stats = Aggregator.numericStats(scopedRecords, heroField, space.formulas);
		const numVal = heroAgg === 'avg' ? stats.avg : stats.sum;
		heroValText = formatNumericFieldVal(space, heroField, numVal);
		heroSubText = `${heroField} · ${heroAgg} · ${formatLocaleNumber(scopedRecords.length)} ${t('home_total_records')}`;
	}

	// Compact secondary Space counters (computed on scoped window)
	const favCount = getSpaceFavorites(space, scopedRecords).length;
	const { field: ratingKey, scale: ratingScale } = getSpaceRatingConfig(space);
	const loggedKey = space.features.diaryEndDate || space.roles.primaryDate;
	let loggedCount = 0;
	let ratedCount = 0;
	let ratedSum = 0;
	let topRatedRec: { rec: VaultRecord; raw: number; stars: number } | null = null;
	let latestRec: { rec: VaultRecord; date: Date; iso: string } | null = null;

	for (const rec of scopedRecords) {
		if (loggedKey && extractDate(FormulaEngine.getRecordValue(rec, loggedKey, space.formulas))) {
			loggedCount++;
		}
		const r = extractRecordRating(rec, space);
		if (r) {
			ratedCount++;
			ratedSum += r.raw;
			if (!topRatedRec || r.stars > topRatedRec.stars) {
				topRatedRec = { rec, raw: r.raw, stars: r.stars };
			}
		}
		if (dateKey) {
			const d = extractDate(FormulaEngine.getRecordValue(rec, dateKey, space.formulas));
			if (d && (!latestRec || d.getTime() > latestRec.date.getTime())) {
				latestRec = { rec, date: d, iso: formatDateUTC(d) };
			}
		}
	}

	// Band 1: Full-Bleed Atmospheric Hero
	const band = parent.createDiv('bc-prof-hero-band bc-fullbleed-band');
	if (editMode) {
		const eBar = band.createDiv('bc-prof-inline-cfg');
		const visWrap = eBar.createDiv('bc-edit-inline-toggle');
		visWrap.createSpan({ text: t('prof_sec_alltime'), cls: 'bc-mono' });
		createEditorialToggle({
			parent: visWrap,
			checked: cfg.showAllTimeHero !== false,
			onChange: async (on) => { cfg.showAllTimeHero = on; await onSaveAndRerender(); },
		});
		if (cfg.showAllTimeHero !== false) {
			createEditorialDropdown({
				parent: eBar,
				mono: true,
				value: heroField,
				options: [
					{ value: '', label: `${t('home_total_records')} (Count)` },
					...numericProps.map(p => ({ value: p.key, label: p.key, meta: p.type })),
				],
				onChange: async (v) => {
					cfg.heroMetricField = v;
					if (!v) cfg.heroMetricAgg = 'count';
					else if (cfg.heroMetricAgg === 'count') cfg.heroMetricAgg = 'sum';
					await onSaveAndRerender();
				},
			});
			if (heroField) {
				createEditorialDropdown<'sum' | 'avg'>({
					parent: eBar,
					mono: true,
					value: heroAgg === 'avg' ? 'avg' : 'sum',
					options: [
						{ value: 'sum', label: t('agg_sum') },
						{ value: 'avg', label: t('agg_avg') },
					],
					onChange: async (v) => { cfg.heroMetricAgg = v; await onSaveAndRerender(); },
				});
			}
			const lblIn = eBar.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono bc-prof-cfg-in',
				placeholder: t('prof_custom_lbl_ph'),
				value: cfg.heroMetricLabel ?? '',
			});
			lblIn.addEventListener('change', () => {
				cfg.heroMetricLabel = lblIn.value.trim() || undefined;
				void onSaveAndRerender();
			});
		}
		if (cfg.showAllTimeHero === false) return;
	}

	band.createDiv({ text: heroLabel, cls: 'bc-prof-hero-eyebrow bc-mono' });
	band.createDiv({ text: heroValText, cls: 'bc-prof-hero-big bc-display' });
	band.createDiv({ text: heroSubText, cls: 'bc-prof-hero-sub bc-mono' });

	const miniRow = band.createDiv('bc-prof-mini-row');
	const addMini = (val: string, lbl: string) => {
		const m = miniRow.createDiv('bc-prof-mini-kpi');
		m.createDiv({ text: val, cls: 'bc-prof-mini-val bc-mono' });
		m.createDiv({ text: lbl, cls: 'bc-prof-mini-lbl' });
	};
	addMini(formatLocaleNumber(scopedRecords.length), space.name);
	if (loggedKey && loggedCount > 0 && loggedCount !== scopedRecords.length) {
		addMini(formatLocaleNumber(loggedCount), t('prof_logged_short'));
	}
	if (ratingKey) {
		addMini(formatLocaleNumber(ratedCount), t('nav_ratings'));
		if (ratedCount > 0) addMini(`${(ratedSum / ratedCount).toFixed(2)} / ${ratingScale}`, t('home_avg_rating'));
	}
	addMini(formatLocaleNumber(favCount), t('prof_favorites'));
	if (dateKey) addMini(formatLocaleNumber(activeDays), t('prof_active_days'));
	if (space.lists?.length) addMini(formatLocaleNumber(space.lists.length), t('nav_lists'));

	// Time-Range Segmented Switcher (WeTrakr: LAST WEEK | LAST MONTH | THIS YEAR | ALL TIME + date field picker)
	if (dateKey) {
		const rangeRow = band.createDiv('bc-prof-range-row');
		const seg = rangeRow.createDiv('bc-prof-range-seg bc-mono');
		const ranges: ProfileHeroTimeRange[] = ['week', 'month', 'year', 'all'];
		for (const r of ranges) {
			const b = seg.createEl('button', {
				type: 'button',
				text: rangeLabelMap[r],
				cls: 'bc-prof-range-btn',
			});
			b.dataset.active = String(activeRange === r);
			b.onclick = () => {
				if (activeRange === r) return;
				cfg.heroTimeRange = r;
				void onSaveAndRerender();
			};
		}

		if (dateProps.length > 1) {
			const cfgBtn = rangeRow.createEl('button', {
				type: 'button',
				cls: 'bc-prof-range-cfg-btn',
				attr: { 'aria-label': `${t('prof_hero_date_field')}: ${dateKey}`, title: `${t('prof_hero_date_field')}: ${dateKey}` },
			});
			createIcon(cfgBtn, 'sliders-horizontal', 13);
			cfgBtn.onclick = (e) => {
				e.stopPropagation();
				const popKey = `prof-hero-date-${space.id}`;
				if (closePopoverForHost(cfgBtn, popKey)) return;
				const { el: pop, close } = createAnchoredPopover({
					host: cfgBtn,
					key: popKey,
					align: 'left',
					width: '216px',
					maxHeight: 280,
				});
				pop.addClass('bc-profile-flyout');
				pop.createDiv({ text: t('prof_hero_date_field'), cls: 'bc-flyout-sec bc-mono' });
				for (const dp of dateProps) {
					const row = pop.createEl('button', { type: 'button', cls: 'bc-flyout-item' });
					row.dataset.active = String(dp.key === dateKey);
					const l = row.createSpan('bc-flyout-item-l');
					createIcon(l, 'calendar', 13);
					l.createSpan({ text: dp.key, cls: 'bc-mono' });
					row.onclick = () => {
						cfg.heroDateField = dp.key;
						close();
						void onSaveAndRerender();
					};
				}
			};
		}
	}

	// Band 2: Full-Bleed 2-Col Latest Highlights Ribbon
	if (latestRec || topRatedRec) {
		const rib = parent.createDiv('bc-prof-latest-band bc-fullbleed-band');
		const grid = rib.createDiv('bc-prof-latest-grid');
		if (latestRec) {
			const hit = latestRec;
			const cell = grid.createEl('button', { type: 'button', cls: 'bc-prof-latest-cell' });
			cell.createDiv({ text: `${t('prof_latest_logged')} · ${dateKey}`, cls: 'bc-prof-hero-eyebrow bc-mono' });
			const row = cell.createDiv('bc-prof-latest-line');
			row.createSpan({ text: hit.rec.title, cls: 'bc-prof-latest-title' });
			row.createSpan({ text: hit.iso, cls: 'bc-mono bc-prof-latest-meta' });
			cell.onclick = () => onOpenInspector(space, [hit.rec], hit.rec.filePath);
		}
		if (topRatedRec) {
			const hit = topRatedRec;
			const cell = grid.createEl('button', { type: 'button', cls: 'bc-prof-latest-cell' });
			cell.createDiv({ text: `${t('prof_top_rated')} · ${ratingKey}`, cls: 'bc-prof-hero-eyebrow bc-mono' });
			const row = cell.createDiv('bc-prof-latest-line');
			row.createSpan({ text: hit.rec.title, cls: 'bc-prof-latest-title' });
			row.createSpan({ text: `★ ${hit.raw}`, cls: 'bc-mono bc-prof-latest-score' });
			cell.onclick = () => onOpenInspector(space, [hit.rec], hit.rec.filePath);
		}
	}
}

/**
 * 2. Zero-Hardcoded WeTrakr Profile Showcase Modules:
 *    - `#1` Spotlight + `2x2` Runner-Ups (any numeric property + custom title)
 *    - 3-Column Dynamic Property Breakdowns (any 3 properties + custom titles: categorical bars OR date decades)
 *    - Habits (2x2 streak/weekday/day) + Ratings Spectrum Split
 */
export function renderProfileShowcaseModules(ctx: ProfileShowcaseContext): void {
	const { parent, space, records, schema, spaceIndex, editMode, onSaveAndRerender, onOpenInspector, onDrillToRecords } = ctx;
	const cfg = ensureShowcaseConfig(space);
	const coverKey = space.roles.coverImage;
	const numericProps = schema.filter(p => (p.kind === 'note' || p.kind === 'formula') && p.type === 'number');
	const catCandidates = getCategoryCandidateFields(schema, coverKey);
	const dateProps = schema.filter(p => p.type === 'date');

	// ── A. #1 Spotlight + 2x2 Runner-Ups ────────────────────────────────────
	if (cfg.showSpotlight !== false || editMode) {
		const spotField = cfg.spotlightField || pickDefaultNumericField(space, schema);
		const spotTitle = cfg.spotlightTitle?.trim() || (spotField ? `${t('prof_spotlight_prefix')} · ${spotField}` : t('prof_spotlight_prefix'));
		const ranked = spotField
			? records
				.map(rec => ({ rec, val: toNumber(FormulaEngine.getRecordValue(rec, spotField, space.formulas)) }))
				.filter((x): x is { rec: VaultRecord; val: number } => x.val !== null && x.val > 0)
				.sort((a, b) => b.val - a.val || a.rec.title.localeCompare(b.rec.title))
				.slice(0, 5)
			: [];

		if (ranked.length > 0 || editMode) {
			const spotBand = parent.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-prof-showcase-band' });
			spotBand.dataset.tint = 'indigo';
			const sec = spotBand.createDiv('bc-prof-mod');
			const head = sec.createDiv('bc-wt-sec-head');
			const headL = head.createDiv('bc-prof-sec-title-wrap');
			headL.createSpan('bc-wt-sec-bar');
			headL.createSpan({ text: spotTitle, cls: 'bc-prof-sec-title' });

			if (editMode) {
				const eRow = head.createDiv('bc-prof-inline-cfg');
				createEditorialToggle({
					parent: eRow,
					checked: cfg.showSpotlight !== false,
					onChange: async (on) => { cfg.showSpotlight = on; await onSaveAndRerender(); },
				});
				createEditorialDropdown({
					parent: eRow,
					mono: true,
					value: spotField,
					options: numericProps.map(p => ({ value: p.key, label: p.key })),
					onChange: async (v) => { cfg.spotlightField = v; await onSaveAndRerender(); },
				});
				const tIn = eRow.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mono bc-prof-cfg-in',
					placeholder: t('prof_custom_lbl_ph'),
					value: cfg.spotlightTitle ?? '',
				});
				tIn.addEventListener('change', () => {
					cfg.spotlightTitle = tIn.value.trim() || undefined;
					void onSaveAndRerender();
				});
			} else if (spotField) {
				head.createSpan({ text: spotField, cls: 'bc-mono bc-wt-sec-meta' });
			}

			if (cfg.showSpotlight !== false && ranked.length > 0) {
				const top1 = ranked[0];
				const runners = ranked.slice(1, 5);
				const pool = ranked.map(x => x.rec);
				const split = sec.createDiv('bc-prof-spot-split');

				// Left: Dramatic #1 Hero Backdrop Card
				const hero = split.createDiv('bc-prof-spot-hero bc-clickable');
				hero.onclick = () => onOpenInspector(space, pool, top1.rec.filePath);
				const topSrc = coverKey ? spaceIndex.resolveImageSrc(FormulaEngine.getRecordValue(top1.rec, coverKey, space.formulas)) : null;
				if (topSrc) {
					const bg = hero.createEl('img', { cls: 'bc-spot-bg', attr: { src: topSrc, alt: '' } });
					bg.decoding = 'async';
				}
				hero.createDiv('bc-spot-scrim');
				hero.createDiv({ text: '1', cls: 'bc-prof-spot-big1 bc-display' });
				const hFoot = hero.createDiv('bc-prof-spot-foot');
				hFoot.createDiv({ text: top1.rec.title, cls: 'bc-prof-spot-name' });
				hFoot.createDiv({ text: formatNumericFieldVal(space, spotField, top1.val), cls: 'bc-prof-spot-val bc-mono' });

				// Right: 2x2 Runner-Ups (#2 - #5)
				const rGrid = split.createDiv('bc-prof-spot-2x2');
				runners.forEach((item, idx) => {
					const mini = rGrid.createEl('button', { type: 'button', cls: 'bc-prof-spot-mini' });
					mini.onclick = () => onOpenInspector(space, pool, item.rec.filePath);
					mini.createSpan({ text: String(idx + 2), cls: 'bc-prof-spot-rnum bc-display' });
					const thumb = mini.createDiv('bc-prof-spot-thumb');
					const s = coverKey ? spaceIndex.resolveImageSrc(FormulaEngine.getRecordValue(item.rec, coverKey, space.formulas)) : null;
					if (s) thumb.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: '', src: s } });
					else thumb.createSpan({ text: item.rec.title.slice(0, 2).toUpperCase(), cls: 'bc-mono' });
					const inf = mini.createDiv('bc-prof-spot-rinf');
					inf.createDiv({ text: item.rec.title, cls: 'bc-prof-spot-rname', attr: { title: item.rec.title } });
					inf.createDiv({ text: formatNumericFieldVal(space, spotField, item.val), cls: 'bc-prof-spot-rval bc-mono' });
				});
			}
		}
	}

	// ── B & C: Full-Bleed Soft Tonal Band for 3-Col Breakdowns + Habits & Ratings ──
	const hasBreakdowns = cfg.showBreakdowns !== false || editMode;
	const dateField = space.features.diaryEndDate || space.roles.primaryDate;
	const { field: ratingKey, scale: ratingScale } = getSpaceRatingConfig(space);
	const hasHabitsRatings = (cfg.showHabitsRatings !== false && Boolean(dateField || ratingKey)) || editMode;

	if (!hasBreakdowns && !hasHabitsRatings) return;

	// ── B. 3-Column Zero-Hardcoded Dynamic Breakdowns (Neutral Matte breathing band) ──
	if (hasBreakdowns) {
		const defaultBreakdowns: string[] = [];
		if (catCandidates[0]) defaultBreakdowns.push(catCandidates[0]);
		const relDate = dateProps.find(p => /release|publish|year|date/i.test(p.key))?.key ?? dateProps[0]?.key;
		if (relDate) defaultBreakdowns.push(relDate);
		if (catCandidates[1]) defaultBreakdowns.push(catCandidates[1]);
		else if (catCandidates[2]) defaultBreakdowns.push(catCandidates[2]);

		const fields = (Array.isArray(cfg.breakdownFields) ? cfg.breakdownFields : defaultBreakdowns).slice(0, 3);
		const titles = cfg.breakdownTitles ?? [];
		const allCandidateProps = schema.filter(p => (p.kind === 'note' || p.kind === 'formula') && p.key !== coverKey);
		const visibleSlots = editMode
			? [0, 1, 2]
			: fields.map((f, idx) => (f ? idx : -1)).filter(idx => idx >= 0);

		if (visibleSlots.length > 0 || editMode) {
			const bkBand = parent.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-prof-showcase-band' });
			bkBand.dataset.tint = 'charcoal';
			const sec = bkBand.createDiv('bc-prof-mod');
			if (editMode) {
				const eHead = sec.createDiv('bc-wt-sec-head');
				const eL = eHead.createDiv('bc-prof-sec-title-wrap');
				eL.createSpan('bc-wt-sec-bar');
				eL.createSpan({ text: t('prof_sec_breakdowns'), cls: 'bc-prof-sec-title' });
				const eR = eHead.createDiv('bc-prof-inline-cfg');
				createEditorialToggle({
					parent: eR,
					checked: cfg.showBreakdowns !== false,
					onChange: async (on) => { cfg.showBreakdowns = on; await onSaveAndRerender(); },
				});
			}

			if (cfg.showBreakdowns !== false) {
				const cols = sec.createDiv('bc-prof-3col');
				const hues = ['var(--bc-hue-1)', 'var(--bc-hue-2)', 'var(--bc-hue-3)'];

				for (const i of visibleSlots) {
					const fieldKey = fields[i] ?? '';
					const colTitle = titles[i]?.trim() || fieldKey || `Column ${i + 1}`;
					const card = cols.createDiv('bc-prof-bk-card');
					const cHead = card.createDiv('bc-prof-bk-head');
					const cTitleWrap = cHead.createDiv('bc-prof-sec-title-wrap');
					const bar = cTitleWrap.createSpan('bc-wt-sec-bar');
					bar.style.setProperty('--bc-sec-c', hues[i % hues.length]);
					cTitleWrap.createSpan({ text: colTitle, cls: 'bc-prof-bk-title' });

					if (editMode) {
						const cfgRow = card.createDiv('bc-prof-inline-cfg');
						createEditorialDropdown({
							parent: cfgRow,
							mono: true,
							searchable: allCandidateProps.length > 8,
							value: fieldKey,
							options: [
								{ value: '', label: t('none') },
								...allCandidateProps.map(p => ({ value: p.key, label: p.key, meta: p.type })),
							],
							onChange: async (v) => {
								const next = [fields[0] ?? '', fields[1] ?? '', fields[2] ?? ''];
								next[i] = v;
								cfg.breakdownFields = next;
								await onSaveAndRerender();
							},
						});
						const tIn = cfgRow.createEl('input', {
							type: 'text',
							cls: 'bc-input bc-mono bc-prof-cfg-in',
							placeholder: t('prof_custom_lbl_ph'),
							value: titles[i] ?? '',
						});
						tIn.addEventListener('change', () => {
							const nextT = [...titles];
							nextT[i] = tIn.value.trim();
							cfg.breakdownTitles = nextT;
							void onSaveAndRerender();
						});
					}

					if (!fieldKey) continue;
					const desc = schema.find(p => p.key === fieldKey);
					if (desc?.type === 'date') {
						// Render Decade vertical bars for date properties!
						const decades = new Map<number, number>();
						for (const rec of records) {
							const d = extractDate(FormulaEngine.getRecordValue(rec, fieldKey, space.formulas));
							if (!d) continue;
							const dec = Math.floor(d.getUTCFullYear() / 10) * 10;
							if (dec >= 1900 && dec <= 2100) decades.set(dec, (decades.get(dec) ?? 0) + 1);
						}
						const sortedDec = [...decades.entries()].sort((a, b) => a[0] - b[0]).slice(-6);
						const maxD = Math.max(1, ...sortedDec.map(x => x[1]));
						const vBars = card.createDiv('bc-prof-dec-bars');
						for (const [dec, cnt] of sortedDec) {
							const col = vBars.createDiv('bc-prof-dec-col');
							const track = col.createDiv('bc-prof-dec-track');
							const fl = track.createDiv('bc-prof-dec-fill');
							fl.style.height = `${Math.max(10, Math.round((cnt / maxD) * 100))}%`;
							fl.style.background = cnt === maxD ? hues[i % hues.length] : 'var(--bc-s1)';
							col.createSpan({ text: `${String(dec).slice(-2)}s`, cls: 'bc-mono bc-prof-dec-lbl' });
						}
					} else {
						// Render Horizontal breakdown bars (clickable to drill into Library!)
						const dist = distribution(records, fieldKey, { topN: 5, formulas: space.formulas });
						const maxV = Math.max(1, ...dist.entries.map(e => e.value));
						for (const entry of dist.entries) {
							const row = card.createEl('button', { type: 'button', cls: 'bc-prof-bk-row' });
							row.onclick = () => onDrillToRecords(space.id, fieldKey, entry.label, false, 'is');
							row.createSpan({ text: entry.label, cls: 'bc-prof-bk-lbl', attr: { title: entry.label } });
							const tr = row.createDiv('bc-bar-track bc-prof-bk-track');
							const fl = tr.createDiv('bc-bar-fill');
							fl.style.width = `${Math.max(6, Math.round((entry.value / maxV) * 100))}%`;
							fl.style.background = hues[i % hues.length];
							row.createSpan({ text: formatLocaleNumber(entry.value), cls: 'bc-mono bc-prof-bk-cnt' });
						}
					}
				}
			}
		}
	}

	// ── C. Habits (2x2) + Ratings Spectrum Split (Ocean Teal Option A band) ──
	if (hasHabitsRatings) {
		const tonalBand = parent.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-prof-showcase-band' });
		tonalBand.dataset.tint = 'teal';
		const sec = tonalBand.createDiv('bc-prof-mod');
		if (editMode) {
			const eHead = sec.createDiv('bc-wt-sec-head');
			const eL = eHead.createDiv('bc-prof-sec-title-wrap');
			eL.createSpan('bc-wt-sec-bar');
			eL.createSpan({ text: t('prof_sec_habits_ratings'), cls: 'bc-prof-sec-title' });
			createEditorialToggle({
				parent: eHead,
				checked: cfg.showHabitsRatings !== false,
				onChange: async (on) => { cfg.showHabitsRatings = on; await onSaveAndRerender(); },
			});
		}

		if (cfg.showHabitsRatings !== false) {
			const split = sec.createDiv('bc-prof-2col');

			// Left: 2x2 Habits Grid from Space Date property
			if (dateField) {
				const daysShort = tList('days_short');
				const byDay = new Map<string, number>();
				const byWd = new Array<number>(7).fill(0);
				for (const rec of records) {
					const d = extractDate(FormulaEngine.getRecordValue(rec, dateField, space.formulas));
					if (!d) continue;
					const iso = formatDateUTC(d);
					byDay.set(iso, (byDay.get(iso) ?? 0) + 1);
					byWd[(d.getUTCDay() + 6) % 7]++;
				}
				const sortedDays = [...byDay.keys()].sort();
				let longest = 0;
				let run = 0;
				let prevMs = -1;
				for (const iso of sortedDays) {
					const ms = Date.parse(`${iso}T00:00:00Z`);
					if (prevMs >= 0 && ms - prevMs === 86_400_000) run++;
					else run = 1;
					if (run > longest) longest = run;
					prevMs = ms;
				}
				let bestIso = '—';
				let bestCnt = 0;
				for (const [iso, cnt] of byDay.entries()) {
					if (cnt > bestCnt) { bestCnt = cnt; bestIso = iso; }
				}
				const peakWdCnt = Math.max(0, ...byWd);
				const peakWdIdx = peakWdCnt > 0 ? byWd.indexOf(peakWdCnt) : -1;

				const hBox = split.createDiv('bc-prof-panel-col');
				const hHead = hBox.createDiv('bc-prof-sec-title-wrap');
				hHead.createSpan('bc-wt-sec-bar');
				hHead.createSpan({ text: t('prof_habits_title'), cls: 'bc-prof-sec-title' });
				const hGrid = hBox.createDiv('bc-prof-hab-grid');
				const addHab = (lbl: string, val: string, sub: string) => {
					const c = hGrid.createDiv('bc-prof-hab-cell');
					c.createDiv({ text: lbl, cls: 'bc-prof-hero-eyebrow bc-mono' });
					c.createDiv({ text: val, cls: 'bc-prof-hab-val' });
					c.createDiv({ text: sub, cls: 'bc-prof-hab-sub bc-mono' });
				};
				addHab(t('streak_longest'), `${longest} ${t('streak_days_unit')}`, dateField);
				addHab(t('act_kpi_best_day'), bestCnt > 0 ? String(bestCnt) : '—', bestIso);
				addHab(t('act_kpi_fav_wd'), peakWdIdx >= 0 ? daysShort[peakWdIdx] : '—', peakWdCnt > 0 ? `${peakWdCnt}` : '—');
				addHab(t('streak_active_days'), formatLocaleNumber(byDay.size), t('scope_library'));
			}

			// Right: Ratings Spectrum Card from Space Rating property
			if (ratingKey) {
				const buckets = new Array<number>(10).fill(0);
				let ratedCnt = 0;
				let ratedSum = 0;
				for (const rec of records) {
					const r = extractRecordRating(rec, space);
					if (!r) continue;
					ratedCnt++;
					ratedSum += r.raw;
					const bIdx = Math.max(0, Math.min(9, Math.round(r.stars * 2) - 1));
					buckets[bIdx]++;
				}
				const maxB = Math.max(1, ...buckets);

				const rBox = split.createDiv('bc-prof-panel-col');
				const rHead = rBox.createDiv('bc-prof-sec-title-wrap');
				rHead.createSpan('bc-wt-sec-bar is-hue-2');
				rHead.createSpan({ text: t('nav_ratings'), cls: 'bc-prof-sec-title' });

				const rCard = rBox.createDiv('bc-prof-bk-card');
				const rTop = rCard.createDiv('bc-prof-rat-top');
				const rG1 = rTop.createDiv();
				rG1.createDiv({ text: formatLocaleNumber(ratedCnt), cls: 'bc-prof-hab-val' });
				rG1.createDiv({ text: ratingKey, cls: 'bc-prof-hab-sub bc-mono' });
				const rG2 = rTop.createDiv();
				rG2.createDiv({ text: ratedCnt > 0 ? (ratedSum / ratedCnt).toFixed(2) : '—', cls: 'bc-prof-hab-val is-gold' });
				rG2.createDiv({ text: `/ ${ratingScale} · ${t('home_avg_rating')}`, cls: 'bc-prof-hab-sub bc-mono' });

				const bars = rCard.createDiv('bc-prof-dec-bars is-10');
				buckets.forEach((cnt, idx) => {
					const col = bars.createDiv('bc-prof-dec-col');
					const tr = col.createDiv('bc-prof-dec-track');
					const fl = tr.createDiv('bc-prof-dec-fill');
					fl.style.height = `${cnt > 0 ? Math.max(10, Math.round((cnt / maxB) * 100)) : 3}%`;
					fl.style.background = cnt === maxB && cnt > 0 ? 'var(--bc-hue-2)' : 'color-mix(in srgb, var(--bc-hue-2) 45%, var(--bc-surface-subtle))';
					const scaledVal = ((idx + 1) / 10) * ratingScale;
					const lbl = Number.isInteger(scaledVal) ? String(scaledVal) : scaledVal.toFixed(1);
					col.createSpan({ text: lbl, cls: 'bc-mono bc-prof-dec-lbl' });
				});
			}
		}
	}
}
