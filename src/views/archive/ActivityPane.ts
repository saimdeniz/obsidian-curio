import { TFile, type App } from 'obsidian';
import type { CurioSettings, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { extractDate, formatDateUTC } from '../../core/DateUtils';
import { extractRecordRating, getSpaceRatingConfig } from '../../core/RatingUtils';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import { hasHeadingContentInCache } from '../../core/NotesExtractor';
import { renderPageHeroBand } from '../../ui/PageHeroBand';
import {
	bindChartTooltip,
	createCompactUtilMenuButton,
	createCompactUtilRow,
	createIcon,
} from '../../ui/primitives';
import { formatLocaleNumber, t, tList } from '../../i18n';

export interface ActivityPaneCallbacks {
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
}

type ActivityFilter = 'all' | 'logged' | 'rated' | 'favorites' | 'lists' | 'notes';
type ActivityKind = 'logged' | 'rated' | 'favorite' | 'list' | 'note';

interface ActivityDrill {
	kind: 'day' | 'month' | 'weekday';
	value: string | number;
	label: string;
}

interface ActivityEvent {
	rec: VaultRecord;
	date: Date;
	iso: string;
	kind: ActivityKind;
	ratingRaw?: number;
	listName?: string;
}

const FILTER_HUE: Record<ActivityFilter, string> = {
	all:       'var(--bc-hue-1)',
	logged:    'var(--bc-hue-1)',
	rated:     'var(--bc-hue-2)',
	favorites: 'var(--bc-hue-5)',
	lists:     'var(--bc-hue-4)',
	notes:     'var(--bc-hue-3)',
};

function getFileMtimeDate(app: App, rec: VaultRecord): Date | null {
	const raw = rec.fileFields['file.mtime'];
	if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return new Date(raw);
	const d = extractDate(raw);
	if (d) return d;
	const af = app.vault.getAbstractFileByPath(rec.filePath);
	if (af instanceof TFile && af.stat.mtime > 0) return new Date(af.stat.mtime);
	return null;
}

function hasRecordNotesFast(app: App, space: SpaceConfig, rec: VaultRecord): boolean {
	const mode = space.features.notesSourceMode ?? 'heading';
	if (mode === 'property') {
		const prop = (space.features.notesProperty ?? '').trim();
		if (!prop) return false;
		const raw = rec.fields[prop];
		return typeof raw === 'string' ? raw.trim().length > 0 : raw !== null && raw !== undefined && raw !== '';
	}
	const af = app.vault.getAbstractFileByPath(rec.filePath);
	if (!(af instanceof TFile)) return false;
	const cache = app.metadataCache.getFileCache(af);
	if (!cache) return false;
	if (mode === 'body') {
		return Boolean(cache.sections?.some(s => s.type !== 'yaml' && s.type !== 'thematicBreak'));
	}
	const targets = Array.from(new Set(
		[space.features.notesHeading || 'Notes', ...(space.features.notesHeadings ?? [])]
			.map(h => h.trim())
			.filter(Boolean),
	));
	if (!targets.length) return false;
	return targets.some(h => hasHeadingContentInCache(cache, h, af.stat.size));
}

/**
 * WeTrakr-Inspired Interactive Activity Pane (Images 4 & 5):
 * - Zero-hardcoded: builds true per-category event streams from the Space's configured
 *   Date field (Logged), Rating property (Ratings), Favorites, Lists, and Notes (with file.mtime fallback).
 * - Single-row 6-pill bar; each tab dynamically switches the entire page's accent hue (Indigo, Gold, Rose, Sky, Emerald).
 * - Clickable KPI cards, 12x31 matrix cells & month labels filter `Recent Activity` live with clearable chip.
 */
export class ActivityPane {
	private year = new Date().getUTCFullYear();
	private filter: ActivityFilter = 'all';
	private drill: ActivityDrill | null = null;
	private dateFieldOverride = '';
	private lastSpaceId = '';
	private streamCache: {
		key: string;
		recordsRef: VaultRecord[];
		loggedStream: ActivityEvent[];
		ratedStream: ActivityEvent[];
		favStream: ActivityEvent[];
		listStream: ActivityEvent[];
		noteStream: ActivityEvent[];
	} | null = null;

	constructor(private cb: ActivityPaneCallbacks) {}

	public updateCallbacks(partial: Partial<ActivityPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public render(container: HTMLElement): void {
		const { app, settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId);
		if (!space) return;

		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			this.dateFieldOverride = '';
			this.drill = null;
		}

		const records = spaceIndex.getBaseRecords(space);
		const recByPath = new Map<string, VaultRecord>(records.map(r => [r.filePath, r]));
		const schema = spaceIndex.getSchema(space);
		const dateProps = schema.filter(p => p.type === 'date');
		const defaultDateField = space.features.diaryEndDate || space.roles.primaryDate || dateProps[0]?.key || '';
		const dateField = this.dateFieldOverride || defaultDateField;
		const monthsShort = tList('months_short');
		const monthsFull = tList('months_full');
		const daysShort = tList('days_short');

		// ── Build Dedicated True Event Streams (Cached per space/records/dateField so pill & year clicks are instant!) ──
		const listsSig = (space.lists ?? []).map(l => `${l.id}:${l.kind}:${l.itemPaths?.length ?? 0}`).join(',');
		const favsSig = `${space.features.favoriteProperty ?? ''}:${space.features.favoriteValue ?? ''}:${space.pinnedFavorites?.length ?? 0}`;
		const notesSig = `${space.features.notesSourceMode ?? 'heading'}:${space.features.notesHeading ?? ''}:${(space.features.notesHeadings ?? []).join(',')}:${space.features.notesProperty ?? ''}`;
		const ratingCfg = getSpaceRatingConfig(space);
		const cacheKey = `${space.id}|${dateField}|${ratingCfg.field ?? ''}:${ratingCfg.scale}|${listsSig}|${favsSig}|${notesSig}`;

		let loggedStream: ActivityEvent[];
		let ratedStream: ActivityEvent[];
		let favStream: ActivityEvent[];
		let listStream: ActivityEvent[];
		let noteStream: ActivityEvent[];

		if (this.streamCache && this.streamCache.key === cacheKey && this.streamCache.recordsRef === records) {
			({ loggedStream, ratedStream, favStream, listStream, noteStream } = this.streamCache);
		} else {
			loggedStream = [];
			ratedStream = [];
			favStream = [];
			listStream = [];
			noteStream = [];

			for (const rec of records) {
				const fieldDate = dateField ? extractDate(FormulaEngine.getRecordValue(rec, dateField, space.formulas)) : null;
				const mtimeDate = getFileMtimeDate(app, rec);
				const rating = extractRecordRating(rec, space);
				const fav = isRecordFavorite(space, rec);

				if (fieldDate) {
					loggedStream.push({
						rec,
						date: fieldDate,
						iso: formatDateUTC(fieldDate),
						kind: 'logged',
						ratingRaw: rating?.raw,
					});
				}

				if (rating) {
					const d = fieldDate ?? mtimeDate;
					if (d) {
						ratedStream.push({
							rec,
							date: d,
							iso: formatDateUTC(d),
							kind: 'rated',
							ratingRaw: rating.raw,
						});
					}
				}

				if (fav) {
					const d = fieldDate ?? mtimeDate;
					if (d) {
						favStream.push({
							rec,
							date: d,
							iso: formatDateUTC(d),
							kind: 'favorite',
							ratingRaw: rating?.raw,
						});
					}
				}

				if (hasRecordNotesFast(app, space, rec) && mtimeDate) {
					noteStream.push({
						rec,
						date: mtimeDate,
						iso: formatDateUTC(mtimeDate),
						kind: 'note',
						ratingRaw: rating?.raw,
					});
				}
			}

			// Lists stream: curated Static List items (avoids exploding Dynamic query lists onto one day)
			const seenListItem = new Set<string>();
			for (const lst of space.lists ?? []) {
				if (lst.kind !== 'static') continue;
				const listFallbackDate = lst.createdAt ? new Date(lst.createdAt) : null;
				const members: VaultRecord[] = (lst.itemPaths ?? [])
					.map(p => recByPath.get(p))
					.filter((r): r is VaultRecord => Boolean(r));

				for (const rec of members) {
					const dedupeKey = `${lst.id}::${rec.filePath}`;
					if (seenListItem.has(dedupeKey)) continue;
					seenListItem.add(dedupeKey);
					const fieldDate = dateField ? extractDate(FormulaEngine.getRecordValue(rec, dateField, space.formulas)) : null;
					const d = fieldDate ?? listFallbackDate ?? getFileMtimeDate(app, rec);
					if (!d) continue;
					listStream.push({
						rec,
						date: d,
						iso: formatDateUTC(d),
						kind: 'list',
						listName: lst.name,
					});
				}
			}

			this.streamCache = {
				key: cacheKey,
				recordsRef: records,
				loggedStream,
				ratedStream,
				favStream,
				listStream,
				noteStream,
			};
		}

		const selectStream = (): ActivityEvent[] => {
			switch (this.filter) {
				case 'logged': return loggedStream;
				case 'rated': return ratedStream;
				case 'favorites': return favStream;
				case 'lists': return listStream;
				case 'notes': return noteStream;
				case 'all':
				default: {
					// Merge all genuine streams, prioritizing distinct activity types
					return [...loggedStream, ...ratedStream, ...favStream, ...noteStream, ...listStream];
				}
			}
		};

		const activeStream = selectStream();
		const yrEvents = activeStream
			.filter(e => e.date.getUTCFullYear() === this.year)
			.sort((a, b) => b.date.getTime() - a.date.getTime() || a.rec.title.localeCompare(b.rec.title));

		const prevYrCount = activeStream.filter(e => e.date.getUTCFullYear() === this.year - 1).length;

		const rerender = () => {
			container.empty();
			this.render(container);
		};

		const toggleDrill = (next: ActivityDrill) => {
			if (this.drill && this.drill.kind === next.kind && this.drill.value === next.value) {
				this.drill = null;
			} else {
				this.drill = next;
			}
			rerender();
		};

		const activeHue = FILTER_HUE[this.filter];
		const wrap = container.createDiv('bc-arch-page bc-act-page');
		wrap.style.setProperty('--bc-act-hue', activeHue);

		const filterTitleMap: Record<ActivityFilter, string> = {
			all:       t('act_kpi_events'),
			logged:    t('act_f_logged'),
			rated:     t('nav_ratings'),
			favorites: t('prof_favorites'),
			lists:     t('nav_lists'),
			notes:     t('nav_notes'),
		};

		// ── Hero Band with Oversized `< YYYY >` Switcher ──
		renderPageHeroBand({
			parent: wrap,
			title: t('nav_activity'),
			subtitle: this.filter === 'all' || this.filter === 'logged'
				? (dateField || space.name)
				: `${filterTitleMap[this.filter]} · ${dateField || 'file.mtime'}`,
			accentColor: activeHue,
			renderRight: (r) => {
				const controls = r.createDiv('bc-act-hero-controls');
				if (dateProps.length > 1) {
					const utilRow = createCompactUtilRow(controls, 'is-inline');
					createCompactUtilMenuButton({
						parent: utilRow,
						key: 'act-date-field',
						icon: 'calendar',
						label: t('aw_date_field'),
						menuTitle: t('aw_date_field'),
						width: '216px',
						mono: true,
						options: dateProps.map(p => ({ value: p.key, label: p.key })),
						getValue: () => dateField,
						defaultValue: defaultDateField,
						onSelect: (next) => {
							this.dateFieldOverride = next;
							this.drill = null;
							rerender();
						},
					});
				}
				const yrWrap = controls.createDiv('bc-act-yr-big');
				const prevBtn = yrWrap.createEl('button', { type: 'button', cls: 'bc-act-yr-step', attr: { 'aria-label': t('cmd_period_prev') } });
				createIcon(prevBtn, 'chevron-left', 14);
				prevBtn.onclick = () => { this.year--; this.drill = null; rerender(); };
				yrWrap.createSpan({ text: String(this.year), cls: 'bc-act-yr-num' });
				const nextBtn = yrWrap.createEl('button', { type: 'button', cls: 'bc-act-yr-step', attr: { 'aria-label': t('cmd_period_next') } });
				createIcon(nextBtn, 'chevron-right', 14);
				nextBtn.onclick = () => { this.year++; this.drill = null; rerender(); };
			},
		});

		// ── Unified Layer 4 Left-Aligned Colored Sub-Pill Bar (Identical to Collection!) ──
		const fBar = wrap.createDiv('bc-sub-pill-bar bc-col-pills-below');
		const filters: { id: ActivityFilter; label: string; icon: string }[] = [
			{ id: 'all',       label: t('rec_view_all'),   icon: 'sparkles' },
			{ id: 'logged',    label: t('act_f_logged'),   icon: 'check-circle-2' },
			{ id: 'rated',     label: t('nav_ratings'),    icon: 'star' },
			{ id: 'favorites', label: t('prof_favorites'), icon: 'heart' },
			{ id: 'lists',     label: t('nav_lists'),      icon: 'list-checks' },
			{ id: 'notes',     label: t('nav_notes'),      icon: 'notebook-pen' },
		];
		for (const f of filters) {
			const b = fBar.createEl('button', { type: 'button', cls: 'bc-sub-pill' });
			b.dataset.active = String(this.filter === f.id);
			b.style.setProperty('--bc-pill-c', FILTER_HUE[f.id]);
			createIcon(b, f.icon, 13);
			b.createSpan({ text: f.label });
			b.onclick = () => {
				this.filter = f.id;
				this.drill = null;
				rerender();
			};
		}

		// ── Compute Stats, Matrix & Streaks ──
		const byDay = new Map<string, number>();
		const byMonth = new Array<number>(12).fill(0);
		const byWeekday = new Array<number>(7).fill(0);
		const matrix: number[][] = Array.from({ length: 12 }, () => new Array<number>(31).fill(0));
		let ratedInYr = 0;
		let ratedSumInYr = 0;

		for (const ev of yrEvents) {
			byDay.set(ev.iso, (byDay.get(ev.iso) ?? 0) + 1);
			const m = ev.date.getUTCMonth();
			const dayIdx = ev.date.getUTCDate() - 1;
			byMonth[m]++;
			matrix[m][dayIdx]++;
			byWeekday[(ev.date.getUTCDay() + 6) % 7]++;
			if (ev.ratingRaw !== undefined) { ratedInYr++; ratedSumInYr += ev.ratingRaw; }
		}

		const activeDaysCount = byDay.size;
		const activeMonthsCount = byMonth.filter(c => c > 0).length;
		let bestDayIso = '—';
		let bestDayCnt = 0;
		for (const [iso, cnt] of byDay.entries()) {
			if (cnt > bestDayCnt) { bestDayCnt = cnt; bestDayIso = iso; }
		}
		const peakMoCnt = Math.max(0, ...byMonth);
		const peakMoIdx = peakMoCnt > 0 ? byMonth.indexOf(peakMoCnt) : -1;
		const peakWdCnt = Math.max(0, ...byWeekday);
		const peakWdIdx = peakWdCnt > 0 ? byWeekday.indexOf(peakWdCnt) : -1;

		const now = new Date();
		const isCurYear = this.year === now.getUTCFullYear();
		const dailyAvgActive = activeDaysCount > 0 ? (yrEvents.length / activeDaysCount).toFixed(1) : '0';
		const yoyPct = prevYrCount > 0 ? Math.round(((yrEvents.length - prevYrCount) / prevYrCount) * 100) : null;

		const sortedDays = [...byDay.keys()].sort();
		let longestStreak = 0;
		let curRun = 0;
		let prevDayMs = -1;
		for (const iso of sortedDays) {
			const ms = Date.parse(`${iso}T00:00:00Z`);
			if (prevDayMs >= 0 && ms - prevDayMs === 86_400_000) curRun++;
			else curRun = 1;
			if (curRun > longestStreak) longestStreak = curRun;
			prevDayMs = ms;
		}
		const todayIso = formatDateUTC(now);
		const yestIso = formatDateUTC(new Date(now.getTime() - 86_400_000));
		const allDaysSet = new Set<string>(activeStream.map(ev => ev.iso));
		let currentStreak = 0;
		if (isCurYear && (allDaysSet.has(todayIso) || allDaysSet.has(yestIso))) {
			let cursor = allDaysSet.has(todayIso) ? Date.parse(`${todayIso}T00:00:00Z`) : Date.parse(`${yestIso}T00:00:00Z`);
			while (allDaysSet.has(formatDateUTC(new Date(cursor)))) {
				currentStreak++;
				cursor -= 86_400_000;
			}
		} else if (!isCurYear && sortedDays.length > 0) {
			// For past years, report the final trailing streak of that year
			let cursor = Date.parse(`${sortedDays[sortedDays.length - 1]}T00:00:00Z`);
			while (byDay.has(formatDateUTC(new Date(cursor)))) {
				currentStreak++;
				cursor -= 86_400_000;
			}
		}

		const feedEvents = this.drill
			? yrEvents.filter(ev => {
				if (this.drill!.kind === 'day') return ev.iso === this.drill!.value;
				if (this.drill!.kind === 'month') return ev.date.getUTCMonth() === this.drill!.value;
				return ((ev.date.getUTCDay() + 6) % 7) === this.drill!.value;
			})
			: yrEvents;

		// ── Row 1: Spacious 40/60 Split ──
		const row1 = wrap.createDiv('bc-act-top-split');
		const statGrid = row1.createDiv('bc-act-stat-grid');

		const addStat = (
			lbl: string,
			val: string,
			sub: string,
			opts?: { span2?: boolean; positive?: boolean; active?: boolean; onClick?: () => void },
		) => {
			const cls = `bc-act-stat-box${opts?.span2 ? ' is-span2' : ''}${opts?.onClick ? ' is-clickable' : ''}${opts?.active ? ' is-active' : ''}`;
			const box = opts?.onClick
				? statGrid.createEl('button', { type: 'button', cls })
				: statGrid.createDiv(cls);
			box.createDiv({ text: lbl, cls: 'bc-act-stat-lbl' });
			const valEl = box.createDiv({ text: val, cls: 'bc-act-stat-val' });
			if (opts?.positive === true) valEl.addClass('is-pos');
			else if (opts?.positive === false) valEl.addClass('is-neg');
			box.createDiv({ text: sub, cls: 'bc-act-stat-sub bc-mono' });
			if (opts?.onClick) box.onclick = opts.onClick;
		};

		addStat(
			filterTitleMap[this.filter],
			formatLocaleNumber(yrEvents.length),
			this.filter === 'all'
				? `${formatLocaleNumber(loggedStream.filter(e => e.date.getUTCFullYear() === this.year).length)} ${t('act_f_logged').toLowerCase()} · ${formatLocaleNumber(ratedStream.filter(e => e.date.getUTCFullYear() === this.year).length)} ${t('act_f_rated').toLowerCase()}`
				: (ratedInYr > 0 && this.filter === 'rated' ? `${t('home_avg_rating')}: ${(ratedSumInYr / ratedInYr).toFixed(2)}` : `${formatLocaleNumber(activeDaysCount)} ${t('streak_days_unit')}`),
			{
				onClick: () => { this.drill = null; rerender(); },
			},
		);
		addStat(
			`vs ${this.year - 1}`,
			yoyPct === null ? '—' : `${yoyPct >= 0 ? '+' : ''}${yoyPct}%`,
			`${formatLocaleNumber(yrEvents.length)} vs ${formatLocaleNumber(prevYrCount)}`,
			{
				positive: yoyPct === null ? undefined : yoyPct >= 0,
				onClick: prevYrCount > 0 ? () => { this.year--; this.drill = null; rerender(); } : undefined,
			},
		);
		addStat(t('act_kpi_daily'), dailyAvgActive, t('act_kpi_per_active_day'));
		addStat(
			t('act_kpi_best_day'),
			bestDayCnt > 0 ? String(bestDayCnt) : '—',
			bestDayIso,
			{
				active: this.drill?.kind === 'day' && this.drill.value === bestDayIso,
				onClick: bestDayCnt > 0 ? () => toggleDrill({ kind: 'day', value: bestDayIso, label: bestDayIso }) : undefined,
			},
		);
		addStat(
			t('act_kpi_busiest_mo'),
			peakMoIdx >= 0 ? monthsFull[peakMoIdx] : '—',
			peakMoCnt > 0 ? `${peakMoCnt} · ${Math.round((peakMoCnt / Math.max(1, yrEvents.length)) * 100)}%` : '—',
			{
				active: this.drill?.kind === 'month' && this.drill.value === peakMoIdx,
				onClick: peakMoIdx >= 0 ? () => toggleDrill({ kind: 'month', value: peakMoIdx, label: monthsFull[peakMoIdx] }) : undefined,
			},
		);
		addStat(
			t('act_kpi_fav_wd'),
			peakWdIdx >= 0 ? daysShort[peakWdIdx] : '—',
			peakWdCnt > 0 ? `${Math.round((peakWdCnt / Math.max(1, yrEvents.length)) * 100)}% · ${peakWdCnt}` : '—',
			{
				active: this.drill?.kind === 'weekday' && this.drill.value === peakWdIdx,
				onClick: peakWdIdx >= 0 ? () => toggleDrill({ kind: 'weekday', value: peakWdIdx, label: daysShort[peakWdIdx] }) : undefined,
			},
		);

		// Right: Breathable Single-Line `Your recent activity` Feed
		const feedCard = row1.createDiv('bc-act-feed-card');
		const feedHead = feedCard.createDiv('bc-act-card-head');
		const feedHeadL = feedHead.createDiv('bc-act-feed-head-l');
		feedHeadL.createSpan({ text: t('act_recent_title'), cls: 'bc-act-feed-heading' });
		if (this.drill) {
			const chip = feedHeadL.createEl('button', { type: 'button', cls: 'bc-act-drill-chip bc-mono' });
			chip.createSpan({ text: this.drill.label });
			createIcon(chip, 'x', 11);
			chip.onclick = () => { this.drill = null; rerender(); };
		}
		feedHead.createSpan({ text: formatLocaleNumber(feedEvents.length), cls: 'bc-mono bc-act-card-cnt' });
		const feedList = feedCard.createDiv('bc-act-feed-list bc-scroll');
		const poolRecs = feedEvents.map(e => e.rec);

		if (!feedEvents.length) {
			feedList.createDiv({ text: t('empty_records'), cls: 'bc-act-feed-empty bc-mono' });
		} else {
			for (const ev of feedEvents.slice(0, 80)) {
				const row = feedList.createEl('button', { type: 'button', cls: 'bc-act-feed-line' });
				row.onclick = () => this.cb.onOpenInspector(space, poolRecs, ev.rec.filePath);

				const left = row.createDiv('bc-act-feed-line-l');
				const verb = ev.kind === 'favorite'
					? t('act_verb_fav')
					: ev.kind === 'rated'
					? t('act_verb_rated')
					: ev.kind === 'note'
					? t('nav_notes')
					: ev.kind === 'list'
					? (ev.listName || t('nav_lists'))
					: t('act_verb_logged');
				left.createSpan({ text: `${verb} `, cls: 'bc-act-feed-verb' });
				left.createSpan({ text: ev.rec.title, cls: 'bc-act-feed-name' });
				if (ev.kind === 'rated' && ev.ratingRaw !== undefined) {
					left.createSpan({ text: String(ev.ratingRaw), cls: 'bc-act-score-pill bc-mono' });
				}

				const right = row.createDiv('bc-act-feed-line-r bc-mono');
				const dStr = `${String(ev.date.getUTCDate()).padStart(2, '0')} ${monthsShort[ev.date.getUTCMonth()]}`;
				right.createSpan({ text: dStr });
				const icoWrap = right.createSpan(`bc-act-kind-ico is-${ev.kind}`);
				const icoName = ev.kind === 'favorite'
					? 'heart'
					: ev.kind === 'rated'
					? 'star'
					: ev.kind === 'note'
					? 'notebook-pen'
					: ev.kind === 'list'
					? 'list-checks'
					: 'check-circle-2';
				createIcon(icoWrap, icoName, 12);
			}
		}

		// ── Row 2: Cumulative Curve + Interactive 12x31 Calendar Matrix (Tinted to Active Tab!) ──
		const row2 = wrap.createDiv('bc-act-row2');

		const cumCard = row2.createDiv('bc-act-panel');
		const cumHead = cumCard.createDiv('bc-act-card-head');
		const cumTitle = this.filter === 'all'
			? t('act_cum_title', { year: this.year })
			: `${filterTitleMap[this.filter]} · ${this.year}`;
		cumHead.createSpan({ text: cumTitle, cls: 'bc-act-feed-heading' });
		cumHead.createSpan({ text: isCurYear ? t('act_up_to_today') : String(this.year), cls: 'bc-mono bc-act-card-cnt' });

		const cumVals: number[] = [];
		let running = 0;
		for (let m = 0; m < 12; m++) {
			running += byMonth[m];
			cumVals.push(running);
		}
		const maxCum = Math.max(1, running);
		const svgW = 480;
		const svgH = 148;
		const padX = 12;
		const padY = 14;
		const stepX = (svgW - padX * 2) / 11;
		const coords = cumVals.map((v, idx) => ({
			x: Math.round(padX + idx * stepX),
			y: Math.round(svgH - padY - (v / maxCum) * (svgH - padY * 2)),
		}));
		const pts = coords.map(c => `${c.x},${c.y}`);
		const areaD = `M ${padX},${svgH - padY} L ${pts.join(' L ')} L ${padX + 11 * stepX},${svgH - padY} Z`;
		const lineD = `M ${pts.join(' L ')}`;

		const svgWrap = cumCard.createDiv('bc-act-svg-wrap');
		const svg = svgWrap.createSvg('svg', {
			cls: 'bc-act-cum-svg',
			attr: { viewBox: `0 0 ${svgW} ${svgH}`, preserveAspectRatio: 'none' },
		});
		svg.createSvg('path', { cls: 'bc-act-cum-area', attr: { d: areaD } });
		svg.createSvg('path', { cls: 'bc-act-cum-line', attr: { d: lineD } });
		const lastPt = coords[coords.length - 1];
		if (lastPt) {
			svg.createSvg('circle', { cls: 'bc-act-cum-dot', attr: { cx: String(lastPt.x), cy: String(lastPt.y), r: '4' } });
		}

		const cumLabels = cumCard.createDiv('bc-act-mo-axis bc-mono');
		for (let m = 0; m < 12; m++) {
			const mBtn = cumLabels.createEl('button', {
				type: 'button',
				text: monthsShort[m],
				cls: `bc-act-mo-btn${this.drill?.kind === 'month' && this.drill.value === m ? ' is-active' : ''}`,
			});
			if (byMonth[m] > 0) {
				mBtn.onclick = () => toggleDrill({ kind: 'month', value: m, label: monthsFull[m] });
			} else {
				mBtn.disabled = true;
			}
		}

		// Interactive 12x31 Calendar Matrix tinted to active tab hue
		const matCard = row2.createDiv('bc-act-panel');
		const matHead = matCard.createDiv('bc-act-card-head');
		matHead.createSpan({ text: String(this.year), cls: 'bc-act-feed-heading' });
		const legend = matHead.createDiv('bc-u-flex-row-tight bc-mono');
		legend.createSpan({ text: t('heat_less') });
		for (let lvl = 0; lvl <= 4; lvl++) {
			const sw = legend.createSpan('bc-diary-hm-leg-sq bc-act-leg-sq');
			sw.dataset.lvl = String(lvl);
		}
		legend.createSpan({ text: t('heat_more') });

		const matGrid = matCard.createDiv('bc-act-matrix');
		const maxCell = Math.max(1, ...matrix.flat());
		for (let m = 0; m < 12; m++) {
			const mRow = matGrid.createDiv('bc-act-mat-row');
			const mLbl = mRow.createEl('button', {
				type: 'button',
				text: monthsShort[m],
				cls: `bc-act-mat-lbl bc-mono${this.drill?.kind === 'month' && this.drill.value === m ? ' is-active' : ''}`,
			});
			if (byMonth[m] > 0) mLbl.onclick = () => toggleDrill({ kind: 'month', value: m, label: monthsFull[m] });
			else mLbl.disabled = true;

			const daysInMo = new Date(Date.UTC(this.year, m + 1, 0)).getUTCDate();
			const cells = mRow.createDiv('bc-act-mat-cells');
			for (let d = 0; d < 31; d++) {
				const cell = cells.createDiv('bc-act-mat-cell');
				if (d >= daysInMo) {
					cell.dataset.empty = 'true';
					continue;
				}
				const iso = `${this.year}-${String(m + 1).padStart(2, '0')}-${String(d + 1).padStart(2, '0')}`;
				const c = matrix[m][d];
				const lvl = c === 0 ? 0 : c >= maxCell ? 4 : Math.max(1, Math.ceil((c / maxCell) * 3));
				cell.dataset.lvl = String(lvl);
				if (iso === todayIso) cell.classList.add('is-today');
				if (this.drill?.kind === 'day' && this.drill.value === iso) cell.classList.add('is-selected');
				if (c > 0) {
					cell.classList.add('is-clickable');
					cell.onclick = () => toggleDrill({ kind: 'day', value: iso, label: iso });
				}
				bindChartTooltip(cell, {
					title: iso,
					value: `${formatLocaleNumber(c)} ${c === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many')}`,
				});
			}
		}

		// ── Row 3: 5 Centered Icon-Topped Habits Cards ──
		wrap.createDiv({ text: t('act_habits_heading', { year: this.year }), cls: 'bc-mono bc-arch-lbl' });
		const habits = wrap.createDiv('bc-act-habits');
		const habitCards: { icon: string; lbl: string; val: string; sub: string; onClick?: () => void }[] = [
			{ icon: 'flame',    lbl: t('streak_current'),    val: `${currentStreak} ${t('streak_days_unit')}`, sub: currentStreak > 0 ? t('act_hab_active') : t('streak_no_active') },
			{ icon: 'trophy',   lbl: t('streak_longest'),    val: `${longestStreak} ${t('streak_days_unit')}`, sub: String(this.year) },
			{
				icon: 'target',
				lbl: t('act_kpi_best_day'),
				val: `${bestDayCnt}`,
				sub: bestDayIso,
				onClick: bestDayCnt > 0 ? () => toggleDrill({ kind: 'day', value: bestDayIso, label: bestDayIso }) : undefined,
			},
			{ icon: 'calendar', lbl: t('streak_active_days'), val: `${activeDaysCount} ${t('streak_days_unit')}`, sub: `${dailyAvgActive} ${t('act_kpi_per_active_day')}` },
			{ icon: 'sparkles', lbl: t('act_hab_active_mo'), val: `${activeMonthsCount} / 12`, sub: String(this.year) },
		];
		for (const h of habitCards) {
			const c = h.onClick
				? habits.createEl('button', { type: 'button', cls: 'bc-act-habit-card is-centered is-clickable' })
				: habits.createDiv('bc-act-habit-card is-centered');
			createIcon(c, h.icon, 18, 'bc-act-habit-ico');
			c.createDiv({ text: h.val, cls: 'bc-act-habit-val' });
			c.createDiv({ text: h.lbl, cls: 'bc-rat-kpi-lbl bc-mono' });
			c.createDiv({ text: h.sub, cls: 'bc-rat-kpi-sub bc-mono' });
			if (h.onClick) c.onclick = h.onClick;
		}
	}
}
