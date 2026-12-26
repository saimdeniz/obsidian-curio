import { type App, Notice, TFile } from 'obsidian';
import type { CurioSettings, CalendarDimMode, CalendarLayoutMode, PosterDisplayConfig, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import type { CurioActiveSelectionSource } from '../core/ExtensionRegistry';
import { FormulaEngine } from '../core/FormulaEngine';
import { extractDate, formatDateUTC } from '../core/DateUtils';
import { scrollElementInsideContainer } from '../core/utils';
import { closeAllPopovers, createCompactUtilButton, createEditorialSegmented } from '../ui/primitives';
import { t, tList } from '../i18n';
import { matchesDimRule, resolveSpacePosterStyle } from './calendar/CalendarHelpers';
import { openHomeDisplayPopover } from './home/HomeHelpers';
import { renderCalendarSidebar, type CalendarSidebarHandle } from './calendar/CalendarSidebar';
import {
	isWritableDateField,
	renderCalendarGridView,
	type CalendarDragBridge,
	type CalendarDragPayload,
	type CalendarSecondaryLayer,
} from './calendar/CalendarGridView';
import { renderCalendarAgendaListView } from './calendar/CalendarAgendaListView';
import { renderCalendarYearView } from './calendar/CalendarYearView';
import {
	renderCalendarMobileView,
	type CalendarMobileGridMode,
	type CalendarMobileViewHandle,
} from './calendar/CalendarMobileView';

export type CalendarViewMode = 'week' | 'month' | 'year';

export interface CalendarPaneCallbacks {
	app?: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onOpenSettings: () => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null) => void;
}

/**
 * Unified Editorial Calendar v3 Orchestrator (Trakt Parity):
 * - Locked full-height split: independent-scroll sidebar (256px <-> 54px animated slim rail)
 *   + independent-scroll right calendar canvas
 * - Grid | List (poster strips) | Agenda (dense rows + colored chips + 5★)
 * - Scroll-synced mini-calendar #miniFocusBox & collapsed rail week bars
 * - Directional month slide / layout rise / staggered entrance animations
 * - Drag-to-reschedule with YAML-safe processFrontMatter + interactive Undo Notice
 */
export class CalendarPane {
	private mode: CalendarViewMode = 'month';
	private anchorDate: Date;
	private searchQuery = '';
	private searchTimer: number | null = null;
	private scrollCleanup: (() => void) | null = null;
	private scrollRafId: number | null = null;
	private pendingRafs = new Set<number>();
	private pulseTimer: number | null = null;
	private collapseSyncTimer: number | null = null;
	private hostWin: Window | null = null;
	private destroyed = false;
	private activeDrag: CalendarDragPayload | null = null;
	private navAnim: 'prev' | 'next' | 'rise' | null = null;
	private containerEl: HTMLElement | null = null;
	private lastSelection: { spaceId: string; label: string; records: VaultRecord[] } | null = null;
	private mobileGridMode: CalendarMobileGridMode = 'week';
	private mobileViewHandle: CalendarMobileViewHandle | null = null;

	constructor(private cb: CalendarPaneCallbacks) {
		const now = new Date();
		const y = cb.settings.activeYear || now.getUTCFullYear();
		const m = cb.settings.activeMonth || (now.getUTCMonth() + 1);
		const d = (y === now.getUTCFullYear() && m === now.getUTCMonth() + 1) ? now.getUTCDate() : 1;
		this.anchorDate = new Date(Date.UTC(y, m - 1, d));
	}

	updateCallbacks(partial: Partial<CalendarPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	destroy(): void {
		this.destroyed = true;
		this.cleanupRuntime();
		this.activeDrag = null;
		this.hostWin = null;
		this.containerEl = null;
	}

	getActiveSelection(space: SpaceConfig): { records: VaultRecord[]; label: string; source: CurioActiveSelectionSource } | null {
		if (!this.lastSelection || this.lastSelection.spaceId !== space.id) return null;
		return {
			records: this.lastSelection.records,
			label: this.lastSelection.label,
			source: 'calendar',
		};
	}

	/**
	 * Public keyboard API: step the active Calendar period (week / month / year) backward or forward.
	 * Re-renders in place and keeps keyboard focus inside the Calendar canvas.
	 */
	stepPeriod(delta: -1 | 1): void {
		const container = this.liveContainer();
		if (!container) return;
		if (this.mobileViewHandle) {
			this.mobileViewHandle.stepPeriod(delta);
			return;
		}
		const y = this.anchorDate.getUTCFullYear();
		const m = this.anchorDate.getUTCMonth() + 1;
		this.navAnim = delta < 0 ? 'prev' : 'next';
		if (this.mode === 'week') {
			this.anchorDate = new Date(this.anchorDate.getTime() + delta * 7 * 86400000);
		} else if (this.mode === 'month') {
			this.anchorDate = new Date(Date.UTC(y, m - 1 + delta, 1));
		} else {
			this.anchorDate = new Date(Date.UTC(y + delta, m - 1, 1));
		}
		this.rerenderKeepingFocus(container);
	}

	/** Public keyboard API: jump to today (switching Year -> Month) and pulse today's cell. */
	jumpToToday(): void {
		const container = this.liveContainer();
		if (!container) return;
		if (this.mobileViewHandle) {
			this.mobileViewHandle.jumpToToday();
			return;
		}
		const win = this.hostWin ?? window;
		const now = new Date();
		const todayIso = formatDateUTC(now);
		const y = this.anchorDate.getUTCFullYear();
		const m = this.anchorDate.getUTCMonth() + 1;

		let samePeriod = false;
		if (this.mode === 'month') {
			samePeriod = y === now.getUTCFullYear() && m === now.getUTCMonth() + 1;
		} else if (this.mode === 'week') {
			const dayIdx = (this.anchorDate.getUTCDay() + 6) % 7;
			const monIso = formatDateUTC(new Date(this.anchorDate.getTime() - dayIdx * 86400000));
			const sunIso = formatDateUTC(new Date(this.anchorDate.getTime() + (6 - dayIdx) * 86400000));
			samePeriod = todayIso >= monIso && todayIso <= sunIso;
		}

		if (samePeriod) {
			const canvas = container.querySelector<HTMLElement>('.bc-cal-canvas') ?? container;
			this.scrollToIso(canvas, todayIso);
			return;
		}
		this.navAnim = 'rise';
		this.anchorDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
		if (this.mode === 'year') this.mode = 'month';
		this.rerenderKeepingFocus(container);
		this.scheduleRaf(() => {
			if (!container.isConnected) return;
			const nextCanvas = container.querySelector<HTMLElement>('.bc-cal-canvas') ?? container;
			this.scrollToIso(nextCanvas, todayIso);
		}, win);
	}

	private liveContainer(): HTMLElement | null {
		const c = this.containerEl;
		if (!c || this.destroyed || !c.isConnected) return null;
		return c;
	}

	/** Re-renders, then returns focus to the Calendar canvas if focus was inside the (about to be replaced) DOM. */
	private rerenderKeepingFocus(container: HTMLElement): void {
		const active = container.ownerDocument.activeElement;
		const hadFocus = Boolean(active && active !== container.ownerDocument.body && container.contains(active));
		const isTyping = active?.tagName === 'INPUT' || active?.tagName === 'TEXTAREA';
		this.rerender(container);
		if (hadFocus && !isTyping) {
			const canvas = container.querySelector<HTMLElement>('.bc-cal-canvas');
			if (canvas) {
				canvas.tabIndex = -1;
				canvas.classList.add('bc-s-171');
				canvas.focus({ preventScroll: true });
			}
		}
	}

	private scheduleRaf(cb: () => void, win?: Window): void {
		if (this.destroyed) return;
		const w = win ?? this.hostWin ?? window;
		let id = 0;
		id = w.requestAnimationFrame(() => {
			this.pendingRafs.delete(id);
			if (this.destroyed) return;
			cb();
		});
		this.pendingRafs.add(id);
	}

	private cleanupRuntime(): void {
		closeAllPopovers();
		const win = this.hostWin ?? window;
		if (this.searchTimer !== null) {
			win.clearTimeout(this.searchTimer);
			this.searchTimer = null;
		}
		if (this.scrollRafId !== null) {
			win.cancelAnimationFrame(this.scrollRafId);
			this.scrollRafId = null;
		}
		for (const id of this.pendingRafs) {
			win.cancelAnimationFrame(id);
		}
		this.pendingRafs.clear();
		if (this.pulseTimer !== null) {
			win.clearTimeout(this.pulseTimer);
			this.pulseTimer = null;
		}
		if (this.collapseSyncTimer !== null) {
			win.clearTimeout(this.collapseSyncTimer);
			this.collapseSyncTimer = null;
		}
		if (this.scrollCleanup) {
			this.scrollCleanup();
			this.scrollCleanup = null;
		}
		if (this.mobileViewHandle) {
			this.mobileViewHandle.destroy();
			this.mobileViewHandle = null;
		}
	}

	private isMobileMode(container: HTMLElement): boolean {
		const studioRoot = container.closest<HTMLElement>('.curio-studio');
		if (studioRoot?.dataset.uiMode === 'mobile') return true;
		if (container.closest('.bc-mobile-mode')) return true;
		return false;
	}

	private resolveApp(): App | null {
		return this.cb.app ?? (this.cb.spaceIndex as unknown as { app?: App }).app ?? null;
	}

	render(container: HTMLElement): void {
		this.cleanupRuntime();
		this.destroyed = false;
		const win = container.ownerDocument.defaultView ?? window;
		this.hostWin = win;
		this.containerEl = container;
		container.addClass('bc-cal-slot');
		const { settings, spaceIndex } = this.cb;

		if (!settings.spaces.length) {
			const empty = container.createDiv('bc-empty-state');
			empty.createDiv({ text: t('empty_spaces_title'), cls: 'bc-empty-title' });
			const cta = empty.createEl('button', { type: 'button', text: t('empty_spaces_cta'), cls: 'bc-btn bc-btn-accent' });
			cta.onclick = () => this.cb.onOpenSettings();
			return;
		}

		const space = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];

		const schema = spaceIndex.getSchema(space);
		const dateProps = schema.filter(p => p.type === 'date').map(p => p.key);
		const defaultDateField = space.roles.primaryDate ?? dateProps[0] ?? 'file.mtime';
		const activeDateField = space.calendarDateField ?? defaultDateField;
		const secondaryField = space.secondaryDateField && space.secondaryDateField !== activeDateField
			? space.secondaryDateField
			: '';

		const hasCoverRole = Boolean(space.roles.coverImage);
		const showCovers = space.calendarShowCovers ?? hasCoverRole;
		const layout: CalendarLayoutMode = space.calendarLayout ?? 'grid';
		const hideEmptyDays = space.calendarHideEmptyDays ?? false;
		let sidebarCollapsed = space.calendarSidebarCollapsed ?? false;

		const singleRecords = spaceIndex.getBaseRecords(space);
		const resolveActiveDateField = () => space.calendarDateField ?? defaultDateField;
		const resolveSecondaryField = () => {
			const af = resolveActiveDateField();
			return space.secondaryDateField && space.secondaryDateField !== af ? space.secondaryDateField : '';
		};
		const buildActiveIndex = (): Map<string, VaultRecord[]> =>
			this.buildDateIndex(singleRecords, space, resolveActiveDateField());

		const buildSecondaryLayer = (): CalendarSecondaryLayer | undefined => {
			const sf = resolveSecondaryField();
			return sf
				? { fieldName: sf, byIso: this.buildSecondaryIndex(singleRecords, space, resolveActiveDateField(), sf) }
				: undefined;
		};

		const studioRoot = container.closest<HTMLElement>('.curio-studio');
		const isMobile = this.isMobileMode(container);

		// Trakt.tv-Inspired Mobile Calendar (Desktop path below stays 100% untouched)
		if (isMobile) {
			this.mobileViewHandle = renderCalendarMobileView({
				container,
				studioRoot,
				space,
				spaceIndex,
				anchorDate: this.anchorDate,
				gridMode: this.mobileGridMode,
				dateProps,
				defaultDateField,
				schema,
				activeDateField,
				secondaryDateField: secondaryField,
				layout,
				searchQuery: this.searchQuery,
				showCovers,
				hasCoverRole,
				hideEmptyDays,
				buildActiveIndex,
				buildSecondaryLayer,
				onAnchorDateChange: (nextDate) => {
					this.anchorDate = nextDate;
				},
				onGridModeChange: (nextMode) => {
					this.mobileGridMode = nextMode;
				},
				onChangeLayout: async (nextLayout) => {
					space.calendarLayout = nextLayout;
					await this.cb.onSave(false);
				},
				onChangeDateField: async (prop) => {
					space.calendarDateField = prop;
					if (space.secondaryDateField === prop) space.secondaryDateField = undefined;
					await this.cb.onSave(false);
				},
				onChangeSecondaryDateField: async (val) => {
					space.secondaryDateField = val || undefined;
					await this.cb.onSave(false);
				},
				onSearchChange: (q) => {
					this.searchQuery = q;
				},
				onToggleCovers: async (show) => {
					space.calendarShowCovers = show;
					await this.cb.onSave(false);
				},
				onToggleHideEmpty: async (hide) => {
					space.calendarHideEmptyDays = hide;
					await this.cb.onSave(false);
				},
				onChangeDimRule: async (property, value, mode: CalendarDimMode) => {
					space.calendarDimRule = property ? { property, value, mode } : undefined;
					await this.cb.onSave(false);
				},
				onToggleMetaField: (field) => {
					const cur = [...(space.calendarMetaFields ?? [])];
					const idx = cur.indexOf(field);
					if (idx >= 0) cur.splice(idx, 1);
					else { if (cur.length >= 2) cur.shift(); cur.push(field); }
					space.calendarMetaFields = cur;
					void this.cb.onSave(false);
				},
				onApplyPreset: async (preset) => {
					space.calendarDateField = preset.dateField;
					space.secondaryDateField = preset.secondaryDateField && preset.secondaryDateField !== preset.dateField
						? preset.secondaryDateField
						: undefined;
					if (preset.layout) space.calendarLayout = preset.layout;
					if (preset.showCovers !== undefined) space.calendarShowCovers = preset.showCovers;
					if (preset.hideEmptyDays !== undefined) space.calendarHideEmptyDays = preset.hideEmptyDays;
					space.calendarDimRule = preset.dimRule ? { ...preset.dimRule } : undefined;
					await this.cb.onSave(false);
				},
				onSavePreset: async (name) => {
					const curActive = resolveActiveDateField();
					const curSec = resolveSecondaryField();
					const presets = [...(space.calendarPresets ?? [])];
					const existingIdx = presets.findIndex(p => p.name.toLowerCase() === name.toLowerCase());
					const entry = {
						id: existingIdx >= 0 ? presets[existingIdx].id : `cp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
						name,
						dateField: curActive,
						secondaryDateField: curSec || undefined,
						layout: space.calendarLayout ?? 'grid',
						showCovers: space.calendarShowCovers ?? hasCoverRole,
						hideEmptyDays: space.calendarHideEmptyDays ?? false,
						dimRule: space.calendarDimRule ? { ...space.calendarDimRule } : undefined,
					};
					if (existingIdx >= 0) presets[existingIdx] = entry;
					else presets.push(entry);
					space.calendarPresets = presets.slice(0, 16);
					await this.cb.onSave(false);
				},
				onDeletePreset: async (presetId) => {
					space.calendarPresets = (space.calendarPresets ?? []).filter(p => p.id !== presetId);
					if (!space.calendarPresets.length) space.calendarPresets = undefined;
					await this.cb.onSave(false);
				},
				onResetFilters: async () => {
					this.searchQuery = '';
					space.calendarDateField = defaultDateField;
					space.secondaryDateField = undefined;
					space.calendarDimRule = undefined;
					space.calendarHideEmptyDays = false;
					space.calendarShowCovers = hasCoverRole;
					space.calendarMetaFields = undefined;
					await this.cb.onSave(false);
				},
				onOpenInspector: this.cb.onOpenInspector,
				onDrillToRecords: this.cb.onDrillToRecords,
				onUpdateSelection: (records, label) => {
					this.lastSelection = { spaceId: space.id, label, records };
				},
			});
			return;
		}

		const byIso = buildActiveIndex();
		const y = this.anchorDate.getUTCFullYear();
		const m = this.anchorDate.getUTCMonth() + 1;

		const stepPeriod = (dir: -1 | 1) => this.stepPeriod(dir);
		const jumpToday = () => this.jumpToToday();

		const shell = container.createDiv(`bc-cal-shell ${sidebarCollapsed ? 'is-rail' : ''}`);
		const applyCalPosterStyle = (st: PosterDisplayConfig) => {
			shell.style.setProperty('--bc-cal-card-w', `${st.cardSize}px`);
			shell.style.setProperty('--bc-cal-aspect', `${(1 / st.aspectRatio).toFixed(4)}`);
			shell.style.setProperty('--bc-cal-fit', st.imageFit);
		};
		applyCalPosterStyle(resolveSpacePosterStyle(space, space.calendarPosterStyle));

		let sidebarHandle!: CalendarSidebarHandle;

		// 1. Locked Left Sidebar (256px <-> 54px smooth 220ms animated slim rail)
		sidebarHandle = renderCalendarSidebar({
			parent: shell,
			space,
			year: y,
			month: m,
			dateProps,
			schema,
			activeDateField,
			layout,
			viewMode: this.mode,
			searchQuery: this.searchQuery,
			showCovers,
			hasCoverRole,
			hideEmptyDays,
			collapsed: sidebarCollapsed,
			byIso,
			onCollapseToggle: () => {
				sidebarCollapsed = !sidebarCollapsed;
				space.calendarSidebarCollapsed = sidebarCollapsed;
				shell.classList.toggle('is-rail', sidebarCollapsed);
				sidebarHandle.setCollapsed(sidebarCollapsed);
				void this.cb.onSave(false);

				if (this.collapseSyncTimer !== null) win.clearTimeout(this.collapseSyncTimer);
				this.collapseSyncTimer = win.setTimeout(() => {
					this.collapseSyncTimer = null;
					if (bodyHost.isConnected) syncFocusFrame();
				}, 240);
			},
			onStepPeriod: stepPeriod,
			onJumpToday: jumpToday,
			onSelectDay: (iso) => {
				const parts = iso.split('-').map(Number);
				const clicked = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
				if (this.mode === 'year') {
					this.navAnim = 'rise';
					this.anchorDate = clicked;
					this.mode = 'month';
					this.rerender(container);
					this.scheduleRaf(() => {
						if (!container.isConnected) return;
						const nextCanvas = container.querySelector<HTMLElement>('.bc-cal-canvas') ?? container;
						this.scrollToIso(nextCanvas, iso);
					}, win);
					return;
				}
				if (this.mode === 'week') {
					const dayIdx = (this.anchorDate.getUTCDay() + 6) % 7;
					const monIso = formatDateUTC(new Date(this.anchorDate.getTime() - dayIdx * 86400000));
					const sunIso = formatDateUTC(new Date(this.anchorDate.getTime() + (6 - dayIdx) * 86400000));
					if (iso < monIso || iso > sunIso) {
						this.navAnim = iso < monIso ? 'prev' : 'next';
						this.anchorDate = clicked;
						this.rerender(container);
						this.scheduleRaf(() => {
							if (!container.isConnected) return;
							const nextCanvas = container.querySelector<HTMLElement>('.bc-cal-canvas') ?? container;
							this.scrollToIso(nextCanvas, iso);
						}, win);
						return;
					}
				}
				this.scrollToIso(bodyHost, iso);
			},
			onChangeLayout: async (nextLayout) => {
				this.navAnim = 'rise';
				space.calendarLayout = nextLayout;
				if (this.mode === 'year') this.mode = 'month';
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onChangeDateField: async (prop) => {
				this.navAnim = 'rise';
				space.calendarDateField = prop;
				await this.cb.onSave(false);
				this.rerender(container);
			},
			secondaryDateField: secondaryField,
			onChangeSecondaryDateField: async (val) => {
				this.navAnim = 'rise';
				space.secondaryDateField = val || undefined;
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onSearchChange: (q) => {
				this.searchQuery = q;
				if (this.searchTimer !== null) win.clearTimeout(this.searchTimer);
				this.searchTimer = win.setTimeout(() => {
					this.searchTimer = null;
					if (bodyHost.isConnected) {
						renderMainBody();
						this.scheduleRaf(syncFocusFrame, win);
					}
				}, 150);
			},
			onToggleCovers: async (show) => {
				this.navAnim = 'rise';
				space.calendarShowCovers = show;
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onApplyPreset: async (preset) => {
				this.navAnim = 'rise';
				space.calendarDateField = preset.dateField;
				space.secondaryDateField = preset.secondaryDateField && preset.secondaryDateField !== preset.dateField
					? preset.secondaryDateField
					: undefined;
				if (preset.layout) {
					space.calendarLayout = preset.layout;
					if (this.mode === 'year') this.mode = 'month';
				}
				if (preset.showCovers !== undefined) space.calendarShowCovers = preset.showCovers;
				if (preset.hideEmptyDays !== undefined) space.calendarHideEmptyDays = preset.hideEmptyDays;
				space.calendarDimRule = preset.dimRule ? { ...preset.dimRule } : undefined;
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onSavePreset: async (name) => {
				const presets = [...(space.calendarPresets ?? [])];
				const existingIdx = presets.findIndex(p => p.name.toLowerCase() === name.toLowerCase());
				const entry = {
					id: existingIdx >= 0 ? presets[existingIdx].id : `cp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
					name,
					dateField: activeDateField,
					secondaryDateField: secondaryField || undefined,
					layout,
					showCovers,
					hideEmptyDays,
					dimRule: space.calendarDimRule ? { ...space.calendarDimRule } : undefined,
				};
				if (existingIdx >= 0) presets[existingIdx] = entry;
				else presets.push(entry);
				space.calendarPresets = presets.slice(0, 16);
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onDeletePreset: async (presetId) => {
				space.calendarPresets = (space.calendarPresets ?? []).filter(p => p.id !== presetId);
				if (!space.calendarPresets.length) space.calendarPresets = undefined;
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onToggleHideEmpty: async (hide) => {
				this.navAnim = 'rise';
				space.calendarHideEmptyDays = hide;
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onChangeDimRule: async (property, value, mode: CalendarDimMode) => {
				space.calendarDimRule = property ? { property, value, mode } : undefined;
				await this.cb.onSave(false);
				this.rerender(container);
			},
			onToggleMetaField: (field) => {
				const cur = [...(space.calendarMetaFields ?? [])];
				const idx = cur.indexOf(field);
				if (idx >= 0) cur.splice(idx, 1);
				else { if (cur.length >= 2) cur.shift(); cur.push(field); }
				space.calendarMetaFields = cur;
				void this.cb.onSave(false);
				if (bodyHost.isConnected) {
					const savedTop = bodyHost.scrollTop;
					renderMainBody(undefined, true);
					bodyHost.scrollTop = savedTop;
					this.scheduleRaf(syncFocusFrame, win);
				}
			},
		});

		// 2. Right Independent-Scroll Main Calendar Pane
		const main = shell.createDiv('bc-cal-main');

		// Compact Top Bar: Today + (only contextual non-duplicate range/collapsed label) + Week | Month | Year
		const subbar = main.createDiv('bc-cal-subbar');
		const left = subbar.createDiv('bc-cal-subbar-left');

		const todayBtn = left.createEl('button', {
			type: 'button',
			text: t('cal_today'),
			cls: 'bc-btn bc-cal-today-btn',
		});
		todayBtn.onclick = jumpToday;

		const monthsFull = tList('months_full');
		if (this.mode === 'week') {
			const dayIdx = (this.anchorDate.getUTCDay() + 6) % 7;
			const mon = new Date(this.anchorDate.getTime() - dayIdx * 86400000);
			const sun = new Date(mon.getTime() + 6 * 86400000);
			const ms = tList('months_short');
			const wkRange = `${ms[mon.getUTCMonth()]} ${mon.getUTCDate()} – ${ms[sun.getUTCMonth()]} ${sun.getUTCDate()}, ${sun.getUTCFullYear()}`;
			left.createSpan({ text: wkRange, cls: 'bc-display bc-cal-context-title' });
		} else {
			// Shown ONLY when sidebar is collapsed into 54px rail (zero duplicate title when expanded!)
			const collapsedTitle = this.mode === 'year' ? String(y) : `${monthsFull[m - 1]} ${y}`;
			left.createSpan({ text: collapsedTitle, cls: 'bc-display bc-cal-context-title bc-cal-collapsed-only' });
		}

		const right = subbar.createDiv('bc-cal-subbar-right');
		if (this.mode !== 'year' && showCovers && layout !== 'agenda') {
			const layoutLbl = layout === 'list' ? t('cal_layout_list') : t('cal_layout_grid');
			createCompactUtilButton({
				parent: right,
				icon: 'sliders-horizontal',
				label: t('hist_display_btn'),
				tooltip: `${t('hist_display_btn')}: ${layoutLbl}`,
				active: Boolean(space.calendarPosterStyle),
				hasMenu: true,
				onClick: (_e, handle) => {
					openHomeDisplayPopover({
						host: handle.el,
						space,
						showCardSize: layout === 'list',
						getOverride: () => space.calendarPosterStyle,
						setOverride: (next) => {
							space.calendarPosterStyle = next;
							handle.setActive(Boolean(next));
						},
						onApplyLive: applyCalPosterStyle,
						onSave: () => this.cb.onSave(false),
					});
				},
			});
		}
		createEditorialSegmented<CalendarViewMode>({
			parent: right,
			value: this.mode,
			options: [
				{ value: 'week',  label: t('cal_view_week'),  minWidth: '50px' },
				{ value: 'month', label: t('cal_view_month'), minWidth: '54px' },
				{ value: 'year',  label: t('cal_view_year'),  minWidth: '46px' },
			],
			onChange: (nextMode) => {
				this.navAnim = 'rise';
				this.mode = nextMode;
				this.rerender(container);
			},
		});

		// Independent Scroll Canvas
		const bodyHost = main.createDiv('bc-cal-body-host bc-cal-canvas bc-scroll');
		const resolveRecordSpace = (): SpaceConfig => space;

		const dragBridge: CalendarDragBridge = {
			getActive: () => this.activeDrag,
			setActive: (p) => { this.activeDrag = p; },
			resolveDateField: () => activeDateField,
			onDropRecord: (payload, targetIso) => {
				void this.rescheduleRecord(container, bodyHost, payload, targetIso);
			},
		};

		const renderMainBody = (precomputedIndex?: Map<string, VaultRecord[]>, skipAnim = false) => {
			bodyHost.empty();
			const filteredIndex = precomputedIndex ?? buildActiveIndex();
			const secondaryLayer = buildSecondaryLayer();

			// Track the exact visible period records (respecting week/month/year window, search, and hide rules)
			const visibleRecs: VaultRecord[] = [];
			const seenPaths = new Set<string>();
			let periodLabel: string;
			let isoMatches: (iso: string) => boolean;
			if (this.mode === 'year') {
				const prefix = `${String(y).padStart(4, '0')}-`;
				isoMatches = (iso) => iso.startsWith(prefix);
				periodLabel = String(y);
			} else if (this.mode === 'week') {
				const dayIdx = (this.anchorDate.getUTCDay() + 6) % 7;
				const monDate = new Date(this.anchorDate.getTime() - dayIdx * 86400000);
				const sunDate = new Date(this.anchorDate.getTime() + (6 - dayIdx) * 86400000);
				const monIso = formatDateUTC(monDate);
				const sunIso = formatDateUTC(sunDate);
				isoMatches = (iso) => iso >= monIso && iso <= sunIso;
				periodLabel = `${monIso} – ${sunIso}`;
			} else {
				const prefix = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-`;
				isoMatches = (iso) => iso.startsWith(prefix);
				const monthNames = tList('months_full');
				periodLabel = `${monthNames[m - 1] ?? String(m)} ${y}`;
			}
			const collectFromIndex = (idxMap: Map<string, VaultRecord[]>) => {
				for (const [iso, recs] of idxMap.entries()) {
					if (!isoMatches(iso)) continue;
					for (const r of recs) {
						if (seenPaths.has(r.filePath)) continue;
						seenPaths.add(r.filePath);
						visibleRecs.push(r);
					}
				}
			};
			collectFromIndex(filteredIndex);
			if (secondaryLayer) collectFromIndex(secondaryLayer.byIso);
			const qTrim = this.searchQuery.trim();
			const calParts = [periodLabel, ...(qTrim ? [`"${qTrim}"`] : [])];
			this.lastSelection = {
				spaceId: space.id,
				label: `${space.name} · ${t('nav_calendar')} (${calParts.join(' · ')})`,
				records: visibleRecs,
			};

			const animKind = skipAnim ? null : this.navAnim;
			this.navAnim = null;

			const stage = bodyHost.createDiv(
				`bc-cal-stage${animKind === 'prev' ? ' anim-prev' : animKind === 'next' ? ' anim-next' : animKind === 'rise' ? ' anim-rise' : ''}`,
			);

			if (this.mode === 'year') {
				renderCalendarYearView({
					container: stage,
					space,
					year: y,
					activeDateField,
					byIso: filteredIndex,
					secondary: secondaryLayer,
					onSelectMonth: (mo, day = 1) => {
						this.navAnim = 'rise';
						this.anchorDate = new Date(Date.UTC(y, mo - 1, day));
						this.mode = 'month';
						this.rerender(container);
					},
					onDrillToRecords: this.cb.onDrillToRecords,
				});
			} else if (layout === 'grid') {
				renderCalendarGridView({
					container: stage,
					space,
					resolveRecordSpace,
					spaceIndex,
					mode: this.mode,
					anchorDate: this.anchorDate,
					activeDateField,
					showCovers,
					byIso: filteredIndex,
					secondary: secondaryLayer,
					dragBridge,
					onOpenInspector: this.cb.onOpenInspector,
					onDrillToRecords: this.cb.onDrillToRecords,
				});
			} else {
				renderCalendarAgendaListView({
					container: stage,
					space,
					spaceIndex,
					mode: this.mode,
					layout,
					anchorDate: this.anchorDate,
					activeDateField,
					showCovers,
					hideEmptyDays,
					byIso: filteredIndex,
					secondary: secondaryLayer,
					dragBridge,
					onOpenInspector: this.cb.onOpenInspector,
					onDrillToRecords: this.cb.onDrillToRecords,
				});
			}
		};

		// 3. Single rAF-throttled Passive Scroll Listener -> Mini-Calendar #miniFocusBox & Rail Week Sync
		const syncFocusFrame = () => {
			if (!bodyHost.isConnected) return;
			if (this.mode === 'year') {
				sidebarHandle.hideFocus();
				return;
			}

			const hostRect = bodyHost.getBoundingClientRect();
			const atTop = bodyHost.scrollTop <= 4;
			const atBottom = bodyHost.scrollHeight > bodyHost.clientHeight + 8 &&
				bodyHost.scrollTop + bodyHost.clientHeight >= bodyHost.scrollHeight - 4;

			if (layout === 'grid') {
				const rows = bodyHost.querySelectorAll<HTMLElement>('.bc-cal-week-row[data-week-row]');
				if (!rows.length) {
					sidebarHandle.hideFocus();
					return;
				}
				let chosen = rows[0];
				if (atBottom) {
					chosen = rows[rows.length - 1];
				} else if (!atTop) {
					const focalY = hostRect.top + Math.min(120, hostRect.height * 0.25);
					let bestDist = Infinity;
					for (const row of Array.from(rows)) {
						const r = row.getBoundingClientRect();
						if (r.top <= focalY && r.bottom >= focalY) {
							chosen = row;
							break;
						}
						const dist = Math.abs((r.top + r.bottom) * 0.5 - focalY);
						if (dist < bestDist) {
							bestDist = dist;
							chosen = row;
						}
					}
				}
				const w = Number(chosen.dataset.weekRow);
				sidebarHandle.syncFocusWeek(Number.isFinite(w) ? w : null);
			} else {
				const dayRows = bodyHost.querySelectorAll<HTMLElement>('.bc-cal-day-row[data-cal-iso]');
				if (!dayRows.length) {
					sidebarHandle.hideFocus();
					return;
				}
				let chosen = dayRows[0];
				if (atBottom) {
					chosen = dayRows[dayRows.length - 1];
				} else if (!atTop) {
					const focalY = hostRect.top + 48;
					for (const row of Array.from(dayRows)) {
						const r = row.getBoundingClientRect();
						if (r.top <= focalY) {
							chosen = row;
						} else {
							break;
						}
					}
				}
				sidebarHandle.syncFocusDay(chosen.dataset.calIso ?? null);
			}
		};

		const scheduleFocusSync = () => {
			if (this.destroyed || this.scrollRafId !== null) return;
			this.scrollRafId = win.requestAnimationFrame(() => {
				this.scrollRafId = null;
				if (!this.destroyed) syncFocusFrame();
			});
		};

		const onScroll = () => scheduleFocusSync();
		bodyHost.addEventListener('scroll', onScroll, { passive: true });

		let resizeObs: ResizeObserver | null = null;
		const RO = win.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
		if (RO) {
			resizeObs = new RO(() => scheduleFocusSync());
			resizeObs.observe(bodyHost);
		}
		this.scrollCleanup = () => {
			bodyHost.removeEventListener('scroll', onScroll);
			resizeObs?.disconnect();
		};

		renderMainBody(byIso);
		scheduleFocusSync();
	}

	private async rescheduleRecord(
		container: HTMLElement,
		bodyHost: HTMLElement,
		payload: CalendarDragPayload,
		targetIso: string,
	): Promise<void> {
		if (!isWritableDateField(payload.dateField) || payload.prevIso === targetIso) return;
		const app = this.resolveApp();
		if (!app) return;

		const abstract = app.vault.getAbstractFileByPath(payload.filePath);
		if (!(abstract instanceof TFile)) return;

		const savedScroll = bodyHost.scrollTop;
		let capturedPrevValue: unknown = payload.prevIso;

		try {
			await app.fileManager.processFrontMatter(abstract, (fm: Record<string, unknown>) => {
				if (payload.dateField in fm) {
					capturedPrevValue = fm[payload.dateField];
				}
				fm[payload.dateField] = targetIso;
			});
		} catch (err) {
			console.error('[Curio] Calendar drag-to-reschedule failed:', err);
			return;
		}

		this.cb.spaceIndex.invalidateFile(abstract);

		const doc = container.ownerDocument;
		const win = doc.defaultView ?? window;

		if (!this.destroyed && container.isConnected) {
			this.rerenderPreservingScroll(container, savedScroll);
			this.scheduleRaf(() => {
				if (container.isConnected) this.pulseIso(container, targetIso);
			}, win);
		}

		// Interactive Obsidian Notice with Undo button restoring original YAML value
		const frag = createFragment();
		const noticeRow = createDiv();
		noticeRow.className = 'bc-cal-undo-notice';

		const textEl = createSpan();
		textEl.className = 'bc-cal-undo-text';
		textEl.textContent = t('cal_moved_notice', { title: payload.title, date: targetIso });
		noticeRow.appendChild(textEl);

		const undoBtn = createEl('button');
		undoBtn.type = 'button';
		undoBtn.className = 'bc-cal-undo-btn';
		undoBtn.textContent = t('cal_undo');
		noticeRow.appendChild(undoBtn);
		frag.appendChild(noticeRow);

		const notice = new Notice(frag, 6000);
		let undone = false;

		undoBtn.onclick = async () => {
			if (undone) return;
			undone = true;
			undoBtn.disabled = true;
			try {
				await app.fileManager.processFrontMatter(abstract, (fm: Record<string, unknown>) => {
					if (capturedPrevValue === undefined) {
						fm[payload.dateField] = null;
					} else {
						fm[payload.dateField] = capturedPrevValue;
					}
				});
				this.cb.spaceIndex.invalidateFile(abstract);
				notice.hide();
				if (!this.destroyed && container.isConnected) {
					const curScroll = container.querySelector<HTMLElement>('.bc-cal-canvas')?.scrollTop ?? savedScroll;
					this.rerenderPreservingScroll(container, curScroll);
					this.scheduleRaf(() => {
						if (container.isConnected) this.pulseIso(container, payload.prevIso);
					}, win);
				}
			} catch (err) {
				console.error('[Curio] Calendar undo reschedule failed:', err);
				undone = false;
				undoBtn.disabled = false;
			}
		};
	}

	private buildDateIndex(records: VaultRecord[], space: SpaceConfig, dateField: string): Map<string, VaultRecord[]> {
		const map = new Map<string, VaultRecord[]>();
		const q = this.searchQuery.trim().toLowerCase();
		const dimRule = space.calendarDimRule;

		for (const r of records) {
			if (q && !r.title.toLowerCase().includes(q)) continue;
			if (dimRule?.mode === 'hide' && matchesDimRule(r, space, dimRule)) continue;

			const d = extractDate(FormulaEngine.getRecordValue(r, dateField, space.formulas));
			if (!d) continue;
			const iso = formatDateUTC(d);
			let arr = map.get(iso);
			if (!arr) { arr = []; map.set(iso, arr); }
			arr.push(r);
		}
		return map;
	}

	/**
	 * Secondary date layer index: same search / hide-rule filters as the primary index, keyed on `secondaryField`.
	 * A record whose secondary date falls on the exact same YYYY-MM-DD as its primary date is skipped (no duplicate).
	 * Secondary entries are display-only and are never wired to drag-to-reschedule.
	 */
	private buildSecondaryIndex(
		records: VaultRecord[],
		space: SpaceConfig,
		primaryField: string,
		secondaryField: string,
	): Map<string, VaultRecord[]> {
		const map = new Map<string, VaultRecord[]>();
		const q = this.searchQuery.trim().toLowerCase();
		const dimRule = space.calendarDimRule;

		for (const r of records) {
			if (q && !r.title.toLowerCase().includes(q)) continue;
			if (dimRule?.mode === 'hide' && matchesDimRule(r, space, dimRule)) continue;

			const sd = extractDate(FormulaEngine.getRecordValue(r, secondaryField, space.formulas));
			if (!sd) continue;
			const secIso = formatDateUTC(sd);
			const pd = extractDate(FormulaEngine.getRecordValue(r, primaryField, space.formulas));
			if (pd && formatDateUTC(pd) === secIso) continue;

			let arr = map.get(secIso);
			if (!arr) { arr = []; map.set(secIso, arr); }
			arr.push(r);
		}
		return map;
	}

	private scrollToIso(scope: HTMLElement, iso: string): void {
		const target = scope.querySelector<HTMLElement>(`[data-cal-iso="${iso}"]`);
		if (!target) return;
		const scrollHost = scope.classList.contains('bc-cal-canvas')
			? scope
			: (scope.querySelector<HTMLElement>('.bc-cal-canvas')
				?? scope.closest<HTMLElement>('.bc-cal-canvas, .bc-workspace'));
		scrollElementInsideContainer(scrollHost, target, { behavior: 'smooth', block: 'center' });
		this.applyDayPulse(target);
	}

	private pulseIso(scope: HTMLElement, iso: string): void {
		const target = scope.querySelector<HTMLElement>(`[data-cal-iso="${iso}"]`);
		if (!target) return;
		this.applyDayPulse(target);
	}

	private applyDayPulse(target: HTMLElement): void {
		if (this.destroyed || !target.isConnected) return;
		const win = target.ownerDocument.defaultView ?? this.hostWin ?? window;
		if (this.pulseTimer !== null) {
			win.clearTimeout(this.pulseTimer);
			this.pulseTimer = null;
		}
		target.classList.remove('bc-day-pulse');
		void target.offsetWidth;
		target.classList.add('bc-day-pulse');
		this.pulseTimer = win.setTimeout(() => {
			target.classList.remove('bc-day-pulse');
			this.pulseTimer = null;
		}, 950);
	}

	private rerender(container: HTMLElement): void {
		container.empty();
		this.render(container);
	}

	private rerenderPreservingScroll(container: HTMLElement, scrollTop: number): void {
		container.empty();
		this.render(container);
		const nextCanvas = container.querySelector<HTMLElement>('.bc-cal-canvas');
		if (nextCanvas) {
			nextCanvas.scrollTop = scrollTop;
		}
	}
}
