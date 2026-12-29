import type {
	CurioSettings,
	DrilldownFilter,
	FilterOperator,
	FilterRule,
	HomeBlockConfig,
	HomeBlockType,
	HomeShelfFilterOp,
	PosterDisplayConfig,
	SpaceConfig,
	StudioViewMode,
	VaultRecord,
	WidgetConfig,
} from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { FormulaEngine } from '../core/FormulaEngine';
import { QueryEngine } from '../core/QueryEngine';
import { extractDate, formatDateUTC } from '../core/DateUtils';
import { extractRecordRating, getSpaceRatingConfig } from '../core/RatingUtils';
import { renderWidgetGridSection } from '../widgets/WidgetGridSection';
import { openWidgetBuilderModal } from '../ui/WidgetBuilderModal';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createIcon,
} from '../ui/primitives';
import { t, tList } from '../i18n';
import { renderPosterCard, resolveSpacePosterStyle } from './calendar/CalendarHelpers';
import {
	applyHomePosterCssVars,
	blockUid,
	getEffectiveRuleMode,
	openHomeDisplayPopover,
	resolveSpaceInProgress,
	resolveSpaceUpcoming,
	resolveUniversalShelf,
	type DatedHit,
	type InProgressHit,
} from './home/HomeHelpers';
import { openSpaceBlockConfigurePopover, openYtdConfigPopover } from './home/HomeConfigPopovers';
import { renderSpaceHeroBanner, renderYtdStrip } from './home/HomeHeroBanner';

export interface HomeDashboardCallbacks {
	studioRoot: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	editMode: boolean;
	onToggleEdit: (edit: boolean) => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onSwitchSpace: (spaceId: string) => void;
	onNavigateView: (view: StudioViewMode) => void;
	onJumpStatsPeriod: (scope: 'library' | 'year' | 'month', year?: number, month?: number) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
	onDrillToAddonView?: (addonViewId: string, filter: DrilldownFilter) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onOpenSettings: () => void;
}

function syncHomeWidgetBlocks(space: SpaceConfig): void {
	const blocks = space.homeBlocks ?? [];
	const widgets = space.homeWidgets ?? [];
	const widgetIds = new Set(widgets.map(w => w.id));
	// Remove orphaned widget blocks whose widget was deleted
	const filtered = blocks.filter(b => b.type !== 'widget' || (b.widgetId && widgetIds.has(b.widgetId)));
	const linked = new Set(filtered.filter(b => b.type === 'widget' && b.widgetId).map(b => b.widgetId!));
	for (const w of widgets) {
		if (!linked.has(w.id)) {
			filtered.push({ id: blockUid(), type: 'widget', widgetId: w.id });
		}
	}
	space.homeBlocks = filtered;
}

function ensureHomeBlocks(space: SpaceConfig): HomeBlockConfig[] {
	if (space.homeBlocks) {
		// Migrate any legacy `last_30_days` homeBlock into a real Stats `WidgetConfig` in `space.homeWidgets`
		const legacyL30 = space.homeBlocks.find(b => b.type === 'last_30_days');
		if (legacyL30 && !space.homeWidgets) {
			const df = legacyL30.dateField || space.features.diaryEndDate || space.roles.primaryDate;
			if (df) {
				space.homeWidgets = [{
					id: `hw-${Date.now().toString(36)}`,
					type: 'last_30_days',
					title: legacyL30.title || t('home_last_30'),
					field: df,
					span: 12,
				}];
			}
		}
		const cleaned = space.homeBlocks.filter(b => b.type !== 'ytd' && b.type !== 'last_30_days' && b.type !== 'pinned_widget');
		if (cleaned.length !== space.homeBlocks.length) space.homeBlocks = cleaned;
		syncHomeWidgetBlocks(space);
		return space.homeBlocks;
	}
	const blocks: HomeBlockConfig[] = [];
	if (space.features.diaryStartDate && space.features.diaryEndDate) {
		blocks.push({ id: blockUid(), type: 'in_progress', limit: 10 });
	}
	if (space.features.calendarEnabled && (space.calendarDateField || space.roles.primaryDate)) {
		blocks.push({ id: blockUid(), type: 'upcoming', limit: 10 });
	}
	if (space.features.diaryEndDate || space.roles.primaryDate) {
		blocks.push({ id: blockUid(), type: 'recent', limit: 10 });
	}
	for (const vid of space.homePinnedViewIds ?? []) {
		blocks.push({ id: blockUid(), type: 'pinned_view', viewId: vid, limit: 10 });
	}
	if (blocks.length === 0) {
		blocks.push({ id: blockUid(), type: 'custom_shelf', ruleMode: 'all', sortField: '__mtime', sortDir: 'desc', limit: 10 });
	}
	space.homeBlocks = blocks;
	// Seed a real Stats Last 30 Days widget if the Space has a date field and homeWidgets hasn't been configured yet
	if (!space.homeWidgets) {
		const df = space.features.diaryEndDate || space.roles.primaryDate;
		space.homeWidgets = df
			? [{ id: `hw-${Date.now().toString(36)}`, type: 'last_30_days', title: t('home_last_30'), field: df, span: 12 }]
			: [];
	}
	syncHomeWidgetBlocks(space);
	return space.homeBlocks;
}

/**
 * Full-Bleed Customizable Home Dashboard (244px Hero + Frosted Glass KPI Ribbon):
 * - Supports BOTH single-Space mode AND True Cross-Space "All Spaces" Overview mode with full Edit Mode!
 * - Live in-place Configure popovers (never closes while editing Date Field / Property Match / Spaces)
 * - Always-accessible live Display popover (Card Size · Image Fit · Aspect Ratio) at 60fps!
 */
export class HomeDashboardPane {
	private activeStreamEl: HTMLElement | null = null;
	private activeSpaceRef: SpaceConfig | null = null;

	constructor(private cb: HomeDashboardCallbacks) {}

	/** Opens the live Card Size / Fit / Aspect Ratio popover from Edit Mode bar. */
	openDisplayPopover(host: HTMLElement): void {
		const { settings } = this.cb;
		const sp = this.activeSpaceRef ?? settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0] ?? null;
		if (!sp) return;
		openHomeDisplayPopover({
			host,
			space: sp,
			getOverride: () => sp.homePosterStyle,
			setOverride: (next: PosterDisplayConfig | undefined) => {
				sp.homePosterStyle = next;
			},
			onApplyLive: (style) => {
				if (this.activeStreamEl) applyHomePosterCssVars(this.activeStreamEl, style);
			},
			onSave: () => this.cb.onSave(false),
		});
	}

	render(container: HTMLElement): void {
		const { settings } = this.cb;
		this.activeStreamEl = null;
		this.activeSpaceRef = null;

		if (!settings.spaces.length) {
			const empty = container.createDiv('bc-empty-state');
			empty.createDiv({ text: t('empty_spaces_title'), cls: 'bc-empty-title' });
			empty.createDiv({ text: t('empty_spaces_desc'), cls: 'bc-empty-desc' });
			const cta = empty.createEl('button', { type: 'button', text: t('empty_spaces_cta'), cls: 'bc-btn bc-btn-accent' });
			cta.onclick = () => this.cb.onOpenSettings();
			return;
		}

		const space = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];
		this.activeSpaceRef = space;
		this.renderSpaceHome(container, space);
	}

	private renderSpaceHome(container: HTMLElement, space: SpaceConfig): void {
		const { settings, spaceIndex, editMode } = this.cb;
		const records = spaceIndex.getBaseRecords(space);
		const schema = spaceIndex.getSchema(space);
		const blocks = ensureHomeBlocks(space);

		const now = new Date();
		const curYear = now.getUTCFullYear();
		const todayIso = formatDateUTC(now);

		const startKey = space.features.diaryStartDate;
		const endKey = space.features.diaryEndDate;
		const primaryDateKey = endKey ?? space.roles.primaryDate;
		const ytdDateKey = space.homeYtdDateField || primaryDateKey;
		const ytdDateProps = schema.filter(p => p.type === 'date');
		const { field: ratingKey, scale: ratingScale } = getSpaceRatingConfig(space);

		let cachedInProgress: InProgressHit[] | null = resolveSpaceInProgress(space, records);
		let cachedUpcoming: { field?: string; items: DatedHit[] } | null = null;
		const inProgCount = cachedInProgress.length;
		let ytdTotal = 0;
		const ytdMonths = new Array<number>(12).fill(0);
		let ratingSum = 0;
		let ratingCount = 0;

		for (const r of records) {
			const dp = ytdDateKey ? extractDate(FormulaEngine.getRecordValue(r, ytdDateKey, space.formulas)) : null;
			if (dp && dp.getUTCFullYear() === curYear) {
				ytdMonths[dp.getUTCMonth()]++;
				ytdTotal++;
			}
			const recRating = extractRecordRating(r, space);
			if (recRating) { ratingSum += recRating.raw; ratingCount++; }
		}

		const saveAndRerender = async () => {
			await this.cb.onSave(false);
			container.empty();
			this.render(container);
		};

		// 1. Tall 300px Full-Bleed Hero Banner + Full-Width Frosted Glass 1–6 KPI Ribbon
		renderSpaceHeroBanner({
			container,
			studioRoot: this.cb.studioRoot,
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
			onSaveAndRedraw: saveAndRerender,
			onSaveSilent: () => this.cb.onSave(false),
			onNavigateView: this.cb.onNavigateView,
			onJumpStatsPeriod: this.cb.onJumpStatsPeriod,
			onDrillToRecords: this.cb.onDrillToRecords,
			onDrillRulesToRecords: this.cb.onDrillRulesToRecords,
		});

		// 2. Full-Bleed 12-Month YTD Spectrum Strip
		if (space.homeShowYtd !== false && ytdDateKey) {
			renderYtdStrip({
				container,
				spaceId: space.id,
				dateField: ytdDateKey,
				curYear,
				ytdTotal,
				ytdMonths,
				curMonthIdx: now.getUTCMonth(),
				onDrillRulesToRecords: this.cb.onDrillRulesToRecords,
				onJumpStatsPeriod: this.cb.onJumpStatsPeriod,
			});
		}

		// 3. Main Content Stream (with live customizable poster card width / aspect / fit!)
		const wrap = container.createDiv('bc-home-stream');
		this.activeStreamEl = wrap;
		applyHomePosterCssVars(wrap, resolveSpacePosterStyle(space, space.homePosterStyle));

		// Edit Mode Studio Bar (Calm elevated bar: YTD popover, Display, Reset, +Block, +Widget, Done)
		if (editMode) {
			const eBar = wrap.createDiv('bc-edit-mode-bar is-home-studio');
			const eLeft = eBar.createDiv('bc-edit-mode-left');
			const editBadge = eLeft.createDiv('bc-edit-mode-badge bc-mono');
			editBadge.createSpan('bc-edit-mode-dot');
			const editBadgeText = t('edit_mode_banner').split('—')[0].trim();
			editBadge.createSpan({ text: editBadgeText });
			eLeft.createSpan({ text: t('edit_layout'), cls: 'bc-edit-mode-hint' });

			const eRight = eBar.createDiv('bc-edit-mode-right');
			if (ytdDateKey || ytdDateProps.length > 0) {
				const ytdBtn = eRight.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-edit-bar-btn',
					attr: { 'aria-label': t('edit_block_ytd') },
				});
				if (space.homeShowYtd !== false) ytdBtn.dataset.signal = 'true';
				createIcon(ytdBtn, 'settings', 13);
				ytdBtn.createSpan({ text: 'YTD' });
				ytdBtn.onclick = () => openYtdConfigPopover({
					anchor: ytdBtn,
					space,
					primaryDateKey,
					dateProps: ytdDateProps,
					onSaveAndRerender: saveAndRerender,
				});
			}

			const dispBtn = eRight.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-edit-bar-btn',
				attr: { 'aria-label': t('hist_display_btn') },
			});
			createIcon(dispBtn, 'layout-grid', 13);
			dispBtn.createSpan({ text: t('hist_display_btn') });
			dispBtn.onclick = () => this.openDisplayPopover(dispBtn);

			if (space.homeHeroMetrics) {
				const rstHero = eRight.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-edit-bar-btn',
					attr: { 'aria-label': t('hdr_reset') },
				});
				createIcon(rstHero, 'rotate-ccw', 13);
				rstHero.onclick = async () => {
					space.homeHeroMetrics = undefined;
					await saveAndRerender();
				};
			}

			eRight.createSpan('bc-edit-mode-sep');

			const addBtn = eRight.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-edit-bar-btn',
				attr: { 'aria-label': t('edit_add_block') },
			});
			createIcon(addBtn, 'plus', 13);
			addBtn.createSpan({ text: t('edit_add_block').replace(/^\+\s*/, '') });
			addBtn.onclick = () => this.openAddBlockPopover(addBtn, space, saveAndRerender);

			const addWidgetBtn = eRight.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-edit-bar-btn',
				attr: { 'aria-label': t('add_widget') },
			});
			createIcon(addWidgetBtn, 'plus', 13);
			addWidgetBtn.createSpan({ text: t('add_widget').replace(/^\+\s*/, '') });
			addWidgetBtn.onclick = () => {
				openWidgetBuilderModal({
					studioRoot: this.cb.studioRoot,
					space,
					records,
					schema,
					year: curYear,
					month: now.getUTCMonth() + 1,
					timeScope: 'library',
					onSave: async (newWidget) => {
						space.homeWidgets = [...(space.homeWidgets ?? []), newWidget];
						space.homeBlocks = [...(space.homeBlocks ?? []), { id: blockUid(), type: 'widget', widgetId: newWidget.id }];
						await saveAndRerender();
					},
				});
			};

			const doneBtn = eRight.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-accent bc-edit-bar-btn bc-edit-done-btn',
			});
			createIcon(doneBtn, 'check', 13);
			doneBtn.createSpan({ text: t('edit_done') });
			doneBtn.onclick = () => this.cb.onToggleEdit(false);
		}

		const dateProps = schema.filter(p => p.type === 'date').map(p => p.key);

		const attachEditControls = (headRight: HTMLElement, idx: number, block: HomeBlockConfig, refreshBlock: () => void) => {
			if (!editMode) return;
			const upBtn = headRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_move_up') } });
			createIcon(upBtn, 'arrow-up', 12);
			upBtn.disabled = idx === 0;
			upBtn.onclick = async () => {
				const arr = space.homeBlocks!;
				[arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
				await saveAndRerender();
			};

			const dnBtn = headRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_move_down') } });
			createIcon(dnBtn, 'arrow-down', 12);
			dnBtn.disabled = idx === blocks.length - 1;
			dnBtn.onclick = async () => {
				const arr = space.homeBlocks!;
				[arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
				await saveAndRerender();
			};

			const cfgBtn = headRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_configure_block') } });
			createIcon(cfgBtn, 'settings', 12);
			cfgBtn.onclick = () => openSpaceBlockConfigurePopover({
				anchor: cfgBtn,
				space,
				records,
				schema,
				block,
				dateProps,
				onRefreshBlock: () => {
					if (block.type === 'in_progress') cachedInProgress = null;
					else if (block.type === 'upcoming') cachedUpcoming = null;
					refreshBlock();
				},
				onSave: () => this.cb.onSave(false),
			});

			const rmBtn = headRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_remove_block') } });
			createIcon(rmBtn, 'x', 12);
			rmBtn.onclick = async () => {
				space.homeBlocks = blocks.filter(b => b.id !== block.id);
				await saveAndRerender();
			};
		};

		const ms = tList('months_short');

		const HOME_BAND_CYCLE = ['indigo', 'charcoal', 'teal', 'charcoal', 'violet', 'charcoal'] as const;
		let bandSeq = 0;
		const nextBandTint = (preferColored = false): typeof HOME_BAND_CYCLE[number] => {
			if (preferColored && HOME_BAND_CYCLE[bandSeq % HOME_BAND_CYCLE.length] === 'charcoal') {
				bandSeq++;
			}
			const tint = HOME_BAND_CYCLE[bandSeq % HOME_BAND_CYCLE.length];
			bandSeq++;
			return tint;
		};

		const mountLiveShelf = (
			block: HomeBlockConfig,
			idx: number,
			bandTint: typeof HOME_BAND_CYCLE[number],
			compute: () => {
				title: string;
				meta?: string;
				actionLabel?: string;
				onAction?: () => void | Promise<void>;
				items: { rec: VaultRecord; badge?: string; meta?: string; showRating?: boolean }[];
			},
		) => {
			const sec = wrap.createEl('section', { cls: `bc-home-block bc-home-shelf-sec ${editMode ? 'is-editing' : ''}` });
			const syncBandShell = () => {
				const isHalf = block.width === 'half';
				sec.toggleClass('is-half', isHalf);
				sec.toggleClass('bc-stats-band', !isHalf);
				sec.toggleClass('bc-fullbleed-band', !isHalf);
				sec.toggleClass('bc-home-band', !isHalf);
				if (isHalf) delete sec.dataset.tint;
				else sec.dataset.tint = bandTint;
			};
			syncBandShell();
			const head = sec.createDiv('bc-home-sec-head');
			const titleWrap = head.createDiv('bc-home-sec-title-wrap');
			const bar = titleWrap.createSpan('bc-wt-sec-bar');
			bar.style.background = `var(--bc-hue-${(idx % 5) + 1})`;
			const titleEl = titleWrap.createEl('h2', { cls: 'bc-display bc-home-sec-title' });
			const metaEl = titleWrap.createSpan({ cls: 'bc-mono bc-home-sec-meta' });
			const right = head.createDiv('bc-home-sec-actions');
			const scrollSlot = right.createSpan('bc-home-rail-nav');
			const linkSlot = right.createSpan();
			const bodyHost = sec.createDiv();

			const draw = () => {
				syncBandShell();
				const data = compute();
				titleEl.setText(data.title);
				metaEl.setText(data.meta ?? '');
				metaEl.classList.toggle('bc-hidden', !data.meta);

				scrollSlot.empty();
				linkSlot.empty();
				if (!editMode && data.actionLabel && data.onAction) {
					const link = linkSlot.createEl('button', { type: 'button', cls: 'bc-home-sec-link bc-mono' });
					link.createSpan({ text: data.actionLabel });
					createIcon(link, 'chevron-right', 12);
					const actionFn = data.onAction;
					link.onclick = () => { void actionFn(); };
				}

				bodyHost.empty();
				if (!data.items.length) {
					if (!editMode) { sec.classList.add('bc-hidden'); return; }
					sec.classList.remove('bc-hidden');
					const emptyText = getEffectiveRuleMode(block) === 'date_on_this_day'
						? t('otd_empty')
						: t('empty_records');
					bodyHost.createDiv({ text: emptyText, cls: 'bc-fav-empty bc-mono' });
					return;
				}
				sec.classList.remove('bc-hidden');

				const limit = block.limit ?? 10;
				const rail = bodyHost.createDiv('bc-home-shelf-rail bc-scroll');
				const pool = data.items.map(x => x.rec);
				const shown = data.items.slice(0, limit);
				for (const item of shown) {
					renderPosterCard({
						parent: rail,
						record: item.rec,
						space,
						spaceIndex,
						badge: item.badge,
						metaText: item.meta,
						showRating: item.showRating,
						onClick: () => this.cb.onOpenInspector(space, pool, item.rec.filePath),
					});
				}

				if (shown.length > 3) {
					const prevBtn = scrollSlot.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-ghost bc-btn-icon',
						attr: { 'aria-label': 'Scroll left' },
					});
					createIcon(prevBtn, 'chevron-left', 13);
					prevBtn.onclick = () => rail.scrollBy({ left: -360, behavior: 'smooth' });

					const nextBtn = scrollSlot.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-ghost bc-btn-icon',
						attr: { 'aria-label': 'Scroll right' },
					});
					createIcon(nextBtn, 'chevron-right', 13);
					nextBtn.onclick = () => rail.scrollBy({ left: 360, behavior: 'smooth' });
				}
			};

			attachEditControls(right, idx, block, draw);
			draw();
		};

		const widgetById = new Map<string, WidgetConfig>((space.homeWidgets ?? []).map(w => [w.id, w]));

		for (let idx = 0; idx < blocks.length; idx++) {
			const block = blocks[idx];

			if (block.type === 'widget') {
				// Group consecutive widget blocks into one seamless Full-Bleed band with Up/Down movement!
				const startIdx = idx;
				const runWidgetIds: string[] = [];
				const runWidgets: WidgetConfig[] = [];
				while (idx < blocks.length && blocks[idx].type === 'widget') {
					const wid = blocks[idx].widgetId;
					const w = wid ? widgetById.get(wid) : undefined;
					if (w) {
						runWidgetIds.push(w.id);
						runWidgets.push(w);
					}
					idx++;
				}
				const endIdx = idx - 1;
				idx = endIdx;
				if (!runWidgets.length) continue;

				const wBand = wrap.createEl('section', { cls: `bc-stats-band bc-fullbleed-band bc-home-band bc-home-widgets-band${editMode ? ' is-editing' : ''}` });
				wBand.dataset.tint = nextBandTint(true);

				if (editMode) {
					const wBar = wBand.createDiv('bc-home-wband-bar');
					wBar.createSpan({ text: runWidgets.length === 1 ? runWidgets[0].title : `${t('nav_dashboard')} · ${runWidgets.length}`, cls: 'bc-home-wband-lbl bc-mono' });
					const wActs = wBar.createDiv('bc-home-sec-actions');
					const upBtn = wActs.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_move_up') } });
					createIcon(upBtn, 'arrow-up', 12);
					upBtn.disabled = startIdx === 0;
					upBtn.onclick = async () => {
						const arr = [...space.homeBlocks!];
						const run = arr.splice(startIdx, endIdx - startIdx + 1);
						arr.splice(startIdx - 1, 0, ...run);
						space.homeBlocks = arr;
						await saveAndRerender();
					};
					const dnBtn = wActs.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_move_down') } });
					createIcon(dnBtn, 'arrow-down', 12);
					dnBtn.disabled = endIdx >= blocks.length - 1;
					dnBtn.onclick = async () => {
						const arr = [...space.homeBlocks!];
						const run = arr.splice(startIdx, endIdx - startIdx + 1);
						arr.splice(startIdx + 1, 0, ...run);
						space.homeBlocks = arr;
						await saveAndRerender();
					};
				}

				const runSet = new Set(runWidgetIds);
				renderWidgetGridSection({
					container: wBand,
					studioRoot: this.cb.studioRoot,
					space,
					widgets: runWidgets,
					records,
					schema,
					editMode,
					year: curYear,
					month: now.getUTCMonth() + 1,
					timeScope: 'library',
					onWidgetsChanged: async (nextRunWidgets: WidgetConfig[]) => {
						const keptOthers = (space.homeWidgets ?? []).filter(w => !runSet.has(w.id));
						space.homeWidgets = [...keptOthers, ...nextRunWidgets];
						const arr = [...(space.homeBlocks ?? [])];
						const replacementBlocks: HomeBlockConfig[] = nextRunWidgets.map(w => ({
							id: blockUid(),
							type: 'widget',
							widgetId: w.id,
						}));
						arr.splice(startIdx, endIdx - startIdx + 1, ...replacementBlocks);
						space.homeBlocks = arr;
						await saveAndRerender();
					},
					onDrillToRecords: this.cb.onDrillToRecords,
					onDrillRulesToRecords: this.cb.onDrillRulesToRecords,
					onDrillToAddonView: this.cb.onDrillToAddonView,
					onOpenInspector: this.cb.onOpenInspector,
				});
				continue;
			}

			if (block.type === 'custom_shelf' || block.type === 'in_progress' || block.type === 'upcoming' || block.type === 'recent' || block.type === 'on_this_day') {
				const shelfTint = block.width === 'half' ? 'charcoal' : nextBandTint();
				mountLiveShelf(block, idx, shelfTint, () => {
					const mode = getEffectiveRuleMode(block);
					const fallbackTitle = block.type === 'in_progress'
						? t('home_shelf_in_progress')
						: block.type === 'upcoming'
						? t('home_shelf_upcoming')
						: block.type === 'recent'
						? t('home_shelf_recent')
						: block.type === 'on_this_day'
						? t('otd_title')
						: t('edit_block_custom_shelf');
					const actionLabel = mode === 'date_upcoming' && space.features.calendarEnabled
						? t('nav_calendar')
						: (mode === 'date_recent' || mode === 'date_on_this_day') && space.features.diaryEnabled
						? t('nav_diary')
						: t('nav_records');
					const onAction = async () => {
						if (mode === 'date_upcoming' && space.features.calendarEnabled) {
							if (block.dateField && block.dateField !== space.calendarDateField) {
								space.calendarDateField = block.dateField;
								await this.cb.onSave(false);
							}
							this.cb.onNavigateView('calendar');
							return;
						}
						if ((mode === 'date_recent' || mode === 'date_on_this_day') && space.features.diaryEnabled) {
							this.cb.onNavigateView('diary');
							return;
						}
						const rules: FilterRule[] = [];
						if (mode === 'property_match' && block.filterProp) {
							const op: HomeShelfFilterOp = block.filterOp ?? 'is';
							const val = (block.filterVal ?? 'true').trim();
							if (op === 'not_empty') {
								rules.push({ id: 'shelf-match', property: block.filterProp, operator: 'not_empty', value: '' });
							} else if (!val) {
								rules.push({ id: 'shelf-match', property: block.filterProp, operator: op === 'is_not' ? 'empty' : 'not_empty', value: '' });
							} else {
								rules.push({ id: 'shelf-match', property: block.filterProp, operator: op, value: val });
							}
						} else if (mode === 'date_span') {
							const sKey = block.startDateField || space.features.diaryStartDate;
							const eKey = block.endDateField || space.features.diaryEndDate;
							if (sKey) {
								rules.push({ id: 'shelf-start', property: sKey, operator: 'not_empty', value: '' });
								if (eKey) rules.push({ id: 'shelf-end', property: eKey, operator: 'empty', value: '' });
							}
						} else if (mode === 'date_upcoming') {
							const df = block.dateField || space.calendarDateField || space.roles.primaryDate;
							if (df) rules.push({ id: 'shelf-upcoming', property: df, operator: 'gte', value: todayIso });
						} else if (mode === 'date_recent') {
							const df = block.dateField || space.features.diaryEndDate || space.roles.primaryDate;
							if (df) rules.push({ id: 'shelf-recent', property: df, operator: 'not_empty', value: '' });
						}

						if (rules.length > 0 && this.cb.onDrillRulesToRecords) {
							this.cb.onDrillRulesToRecords(space.id, {
								rules,
								label: block.title || fallbackTitle,
							});
						} else {
							this.cb.onNavigateView('records');
						}
					};

					// Reuse per-render cached resolveSpaceInProgress / resolveSpaceUpcoming when config matches defaults
					if (
						block.type === 'in_progress' &&
						cachedInProgress &&
						mode === 'date_span' &&
						!block.sortField &&
						(block.sortDir ?? 'desc') === 'desc'
					) {
						const sKey = block.startDateField || space.features.diaryStartDate;
						const eKey = block.endDateField || space.features.diaryEndDate;
						const metaBase = sKey ? `${sKey}${eKey ? ` → !${eKey}` : ''}` : '';
						return {
							title: block.title || fallbackTitle,
							meta: metaBase ? `${metaBase} · ${cachedInProgress.length}` : String(cachedInProgress.length),
							actionLabel,
							onAction,
							items: cachedInProgress.map(h => ({
								rec: h.rec,
								badge: h.meta.slice(5),
								meta: h.meta,
								showRating: Boolean(ratingKey),
							})),
						};
					}

					if (
						block.type === 'upcoming' &&
						mode === 'date_upcoming' &&
						!block.sortField &&
						(block.sortDir ?? 'asc') === 'asc'
					) {
						if (!cachedUpcoming) {
							cachedUpcoming = resolveSpaceUpcoming(space, records, todayIso, block.dateField);
						}
						const metaBase = cachedUpcoming.field ?? '';
						return {
							title: block.title || fallbackTitle,
							meta: metaBase ? `${metaBase} · ${cachedUpcoming.items.length}` : String(cachedUpcoming.items.length),
							actionLabel,
							onAction,
							items: cachedUpcoming.items.map(h => ({
								rec: h.rec,
								badge: `${ms[h.date.getUTCMonth()].toUpperCase()} ${String(h.date.getUTCDate()).padStart(2, '0')}`,
								meta: h.iso,
								showRating: false,
							})),
						};
					}

					const res = resolveUniversalShelf({
						space,
						records,
						block,
						todayIso,
						monthsShort: ms,
					});
					return {
						title: block.title || fallbackTitle,
						meta: res.metaLabel,
						actionLabel,
						onAction,
						items: res.items.map(x => ({
							rec: x.rec,
							badge: x.badge,
							meta: x.meta,
							showRating: Boolean(ratingKey) && mode !== 'date_upcoming',
						})),
					};
				});
			} else if (block.type === 'pinned_view') {
				const pinnedTint = block.width === 'half' ? 'charcoal' : nextBandTint();
				mountLiveShelf(block, idx, pinnedTint, () => {
					const bv = space.baseViews.find(v => v.id === block.viewId) ?? space.baseViews[0];
					if (!bv) return { title: block.title || t('home_shelf_pinned'), items: [] };
					const filtered = QueryEngine.filterRecords(records, {
						globalFilters: space.globalFilters,
						viewFilters: bv.filters,
						formulas: space.formulas,
					});
					const sorted = bv.sorts.length ? QueryEngine.sortRecords(filtered, bv.sorts, space.formulas) : filtered;
					return {
						title: block.title || bv.name,
						meta: String(sorted.length),
						actionLabel: t('nav_records'),
						onAction: async () => {
							space.activeBaseViewId = bv.id;
							await this.cb.onSave(false);
							this.cb.onNavigateView('records');
						},
						items: sorted.map(rec => ({ rec, showRating: Boolean(ratingKey) })),
					};
				});
			}
		}
	}

	private openAddBlockPopover(
		anchor: HTMLElement,
		space: SpaceConfig,
		onDone: () => Promise<void>,
	): void {
		if (closePopoverForHost(anchor)) return;
		const { el: pop, close } = createAnchoredPopover({ host: anchor, align: 'right', width: '240px' });
		const options: { type: HomeBlockType; icon: string; label: string; repeatable?: boolean }[] = [
			{ type: 'custom_shelf',  icon: 'sparkles',       label: t('edit_block_custom_shelf'),  repeatable: true },
			{ type: 'in_progress',   icon: 'circle-dot',     label: t('edit_block_in_progress') },
			{ type: 'upcoming',      icon: 'calendar',       label: t('edit_block_upcoming') },
			{ type: 'recent',        icon: 'history',        label: t('edit_block_recent') },
			{ type: 'on_this_day',   icon: 'calendar-clock', label: t('edit_block_on_this_day'),   repeatable: true },
			{ type: 'pinned_view',   icon: 'layout-grid',    label: t('edit_block_pinned_view'),   repeatable: true },
		];

		const existingTypes = new Set((space.homeBlocks ?? []).map(b => b.type));

		for (const opt of options) {
			const alreadyAdded = !opt.repeatable && existingTypes.has(opt.type);
			const btn = pop.createEl('button', { type: 'button', cls: 'bc-flyout-item' });
			btn.disabled = alreadyAdded;
			if (alreadyAdded) btn.classList.add('bc-dim-45');
			const l = btn.createSpan('bc-flyout-item-l');
			createIcon(l, opt.icon, 13);
			l.createSpan({ text: opt.label });
			if (alreadyAdded) btn.createSpan({ text: t('edit_already_added'), cls: 'bc-mono bc-flyout-meta' });
			btn.onclick = async () => {
				if (alreadyAdded) return;
				const nb: HomeBlockConfig = { id: blockUid(), type: opt.type, limit: 10 };
				if (opt.type === 'custom_shelf') {
					nb.ruleMode = 'all';
					nb.sortField = '__mtime';
					nb.sortDir = 'desc';
				}
				if (opt.type === 'pinned_view') nb.viewId = space.baseViews[0]?.id;
				space.homeBlocks = [...(space.homeBlocks ?? []), nb];
				close();
				await onDone();
			};
		}
	}
}
