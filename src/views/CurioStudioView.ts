import { ItemView, Menu, TFile, WorkspaceLeaf, type ViewStateResult } from 'obsidian';
import type CurioPlugin from '../main';
import type { CurioSettings, DrilldownFilter, FilterOperator, SpaceConfig, StudioViewMode, TimeScope, VaultRecord } from '../types';
import { DEFAULT_AMBIENT } from '../types';
import { applyStudioTheme, resolveThemeMode } from '../core/ColorEngine';
import { AmbientEngine } from '../core/AmbientEngine';
import { resolveEffectiveSeason } from '../core/SeasonalDecor';
import {
	findCustomTheme,
	resolveEffectiveAccentHex,
	syncCustomThemesToRegistry,
} from '../core/themes';
import { curioExtensions, type CurioActiveSelection } from '../core/ExtensionRegistry';
import { isObsidianMobile, resolveEffectiveUiMode, type ResolvedUiMode } from '../core/UiMode';
import { closeAllPopovers, createIcon, hasOpenPopovers, onPopoversDrained } from '../ui/primitives';
import { CurioQuickSwitcherModal } from '../ui/QuickSwitcherModal';
import { SideInspector } from '../ui/SideInspector';
import type { SettingsTabId } from '../settings/SettingsRenderer';
import { cleanupStudioTopBar, jumpStatsToToday, renderStudioTopBar, stepStatsPeriod } from './StudioTopBar';
import { bindStudioShortcuts, type StudioShortcutsController } from './StudioShortcuts';
import { MobileNavDrawer } from './MobileNavDrawer';
import { cleanupActivityObservers } from '../widgets/ActivityWidget';
import { HomeDashboardPane } from './HomeDashboardPane';
import { DashboardPane } from './DashboardPane';
import { STATS_OVERVIEW_TAB_ID } from './dashboard/CrossSpaceOverview';
import { ProfilePane } from './ProfilePane';
import { PersistentArchiveBanner } from './home/ArchiveBanner';
import { AndroidBackBridge } from './studio/AndroidBackBridge';
import { computePaneCacheKey, PaneSlotRegistry } from './studio/PaneSlotRegistry';
import { computeStudioActiveSelection } from './studio/StudioActiveSelection';
import { StudioAddonHost } from './studio/StudioAddonHost';
import { ensureStudioPersistentPanes, type StudioPersistentPanes } from './studio/StudioPaneFactory';
import {
	resolveValidStudioState,
	StudioNavigationController,
	viewSupportsEditMode,
} from './studio/StudioNavigationController';
import { t } from '../i18n';

export const VIEW_TYPE_CURIO = 'curio';

export const VALID_STUDIO_VIEWS: readonly StudioViewMode[] = [
	'home', 'dashboard', 'profile_stats', 'profile', 'records', 'calendar', 'diary', 'collection', 'notes', 'tags', 'ratings', 'awards', 'lists', 'activity', 'settings', 'addon',
];
const VALID_TIME_SCOPES: readonly TimeScope[] = ['library', 'year', 'month'];

/** Per-leaf navigation state: each open Curio leaf owns an independent copy. */
interface LeafNavState {
	spaceId: string;
	view: StudioViewMode;
	timeScope: TimeScope;
	year: number;
	month: number;
}

/** Maps the CurioSettings keys that are scoped per leaf onto LeafNavState fields. */
const LEAF_SETTINGS_KEYS: Record<string, keyof LeafNavState> = {
	activeSpaceId: 'spaceId',
	activeView: 'view',
	activeTimeScope: 'timeScope',
	activeYear: 'year',
	activeMonth: 'month',
};

function assignLeafNavKey(state: LeafNavState, key: keyof LeafNavState, value: unknown): void {
	switch (key) {
		case 'spaceId':
			if (typeof value === 'string') state.spaceId = value;
			break;
		case 'view':
			if (typeof value === 'string') state.view = value as StudioViewMode;
			break;
		case 'timeScope':
			if (typeof value === 'string') state.timeScope = value as TimeScope;
			break;
		case 'year':
			if (typeof value === 'number') state.year = value;
			break;
		case 'month':
			if (typeof value === 'number') state.month = value;
			break;
	}
}

export interface StudioOpenTarget {
	spaceId?: string;
	view?: StudioViewMode;
	dashboardTabId?: string;
	statsOverview?: boolean;
	baseViewId?: string;
}

export class CurioStudioView extends ItemView {
	private leafNav: LeafNavState | null = null;
	private settingsProxy: { base: CurioSettings; proxy: CurioSettings } | null = null;
	private dashboardTabId: string | undefined;
	private editMode = false;
	private studioRootEl: HTMLElement | null = null;
	private topbarHostEl: HTMLElement | null = null;
	private workspaceEl: HTMLElement | null = null;
	private archiveBanner: PersistentArchiveBanner | null = null;
	private paneSlots = new PaneSlotRegistry();
	private nav: StudioNavigationController;
	private dataVersion = 0;
	private pendingExternalRefresh = false;
	private preserveNextScroll = false;
	private statsOverviewMode = false;
	private addonHost: StudioAddonHost;
	private unsubExtensions: (() => void) | null = null;
	private unsubPopoversDrained: (() => void) | null = null;
	private extRefreshTimer: number | null = null;
	private initialRenderRaf: number | null = null;
	private ambientReadyTimer: number | null = null;
	private ambientStartupReady = false;
	private hasRenderedOnce = false;

	private inspector: SideInspector;
	private ambientEngine: AmbientEngine | null = null;
	private effectiveUiMode: ResolvedUiMode = 'desktop';
	private mobileNavDrawer: MobileNavDrawer | null = null;
	private uiModeResizeObserver: ResizeObserver | null = null;
	private uiModeResizeRaf: number | null = null;
	private panes: StudioPersistentPanes = {};
	private shortcuts: StudioShortcutsController | null = null;
	private androidBackBridge: AndroidBackBridge | null = null;

	constructor(leaf: WorkspaceLeaf, private plugin: CurioPlugin) {
		super(leaf);
		this.inspector = new SideInspector(this.app, plugin.spaceIndex);
		this.addonHost = new StudioAddonHost({
			getSettings: () => this.viewSettings,
			getStudioRoot: () => this.studioRootEl,
			getSpaceIndex: () => this.plugin.spaceIndex,
			getAddonHeaderActionsHost: () => this.archiveBanner?.getAddonActionsHost() ?? null,
			onSave: (full?: boolean) => this.plugin.saveSettings(full),
			onNavigateTo: (spaceId, view) => this.nav.navigateTo(spaceId, view),
			onDrillToRecords: (spaceId, field, value, isEmptyCheck, operator) =>
				this.nav.drillToRecords(spaceId, field, value, isEmptyCheck, operator),
			onDrillRulesToRecords: (spaceId, filter) => this.nav.drillRulesToRecords(spaceId, filter),
			onOpenAddonView: (addonViewId, params, filter) => this.openAddonView(addonViewId, params, filter),
			onOpenAddonSettings: (addonId?: string) => this.openAddonSettings(addonId),
			onOpenInspector: (sp, rList, fp) => this.openInspectorForRecord(sp, rList, fp),
			onRefreshStudio: () => this.refresh(),
			onPushAddonNavState: (params) => {
				this.addonHost.addonViewParams = { ...params };
				this.nav.pushSnapshot();
				const activeSpace = this.viewSettings.spaces.find(s => s.id === this.viewSettings.activeSpaceId) ?? null;
				this.renderTopBar(activeSpace);
				this.androidBackBridge?.sync();
			},
		});
		this.nav = new StudioNavigationController({
			getSettings: () => this.viewSettings,
			getDrilldownFilter: () => this.panes.recordsPane?.getDrilldownFilter() ?? null,
			getSubState: () => {
				const v = this.viewSettings.activeView;
				if (v === 'collection') {
					return {
						collectionSub: this.panes.collectionPane?.getSubTab() ?? 'summary',
						listId: this.panes.listsPane?.getActiveListId() ?? null,
					};
				}
				if (v === 'awards') return { awardsYear: this.panes.awardsPane?.getActiveYear() ?? null };
				if (v === 'dashboard') {
					return {
						dashboardTabId: this.dashboardTabId,
						statsOverviewMode: this.statsOverviewMode,
					};
				}
				if (v === 'addon') {
					return {
						addonViewId: this.addonHost.activeAddonViewId,
						addonViewParams: this.addonHost.addonViewParams ? { ...this.addonHost.addonViewParams } : undefined,
					};
				}
				return undefined;
			},
			applyDrilldownTarget: (target) => {
				if ('rules' in target) {
					this.panes.recordsPane?.setDrilldownRules(target);
				} else {
					this.panes.recordsPane?.setDrilldownFilter(
						target.field,
						target.value,
						target.isEmptyCheck ?? false,
						target.operator ?? 'is',
					);
				}
			},
			restoreDrilldownFilter: (filter) => {
				this.panes.recordsPane?.restoreDrilldownFilter(filter);
			},
			restoreSubState: (sub) => {
				if (!sub) return;
				if (sub.collectionSub && this.panes.collectionPane) {
					this.panes.collectionPane.setSubTab(sub.collectionSub as import('./archive/CollectionPane').CollectionSubTab);
				}
				if (sub.listId !== undefined && this.panes.listsPane) {
					this.panes.listsPane.setActiveListId(sub.listId);
				}
				if (sub.awardsYear !== undefined && this.panes.awardsPane) {
					this.panes.awardsPane.setActiveYear(sub.awardsYear);
				}
				if (sub.dashboardTabId !== undefined) {
					this.dashboardTabId = sub.dashboardTabId;
				}
				if (sub.statsOverviewMode !== undefined) {
					this.statsOverviewMode = sub.statsOverviewMode;
				}
				if (sub.addonViewId !== undefined) {
					this.addonHost.activeAddonViewId = sub.addonViewId;
					this.addonHost.addonViewParams = sub.addonViewParams ? { ...sub.addonViewParams } : undefined;
				}
				this.dataVersion++;
			},
			onExitEditModeIfUnsupported: (view) => {
				if (!viewSupportsEditMode(view)) this.editMode = false;
			},
			onCommitNavigation: () => {
				void this.plugin.saveSettings(false);
				this.renderAll(false);
				this.persistLeafState();
				this.androidBackBridge?.sync();
			},
		});
	}

	/**
	 * Settings facade for this leaf: the per-leaf navigation keys (space, view, time scope, year, month)
	 * are served from this leaf's own state (and written through to plugin.settings as "last used"),
	 * every other key reads/writes the shared plugin settings object. This keeps two side-by-side
	 * Curio leaves fully independent without touching every pane.
	 */
	private get viewSettings(): CurioSettings {
		const base = this.plugin.settings;
		if (this.settingsProxy?.base !== base) {
			const handler: ProxyHandler<CurioSettings> = {
				get: (target, prop, receiver) => {
					const key = typeof prop === 'string' ? LEAF_SETTINGS_KEYS[prop] : undefined;
					if (key) return this.leafNavState()[key];
					return Reflect.get(target, prop, receiver) as unknown;
				},
				set: (target, prop, value) => {
					const key = typeof prop === 'string' ? LEAF_SETTINGS_KEYS[prop] : undefined;
					if (key) assignLeafNavKey(this.leafNavState(), key, value);
					return Reflect.set(target, prop, value);
				},
			};
			this.settingsProxy = { base, proxy: new Proxy(base, handler) };
		}
		return this.settingsProxy.proxy;
	}

	private leafNavState(): LeafNavState {
		if (!this.leafNav) {
			const s = this.plugin.settings;
			this.leafNav = {
				spaceId: s.activeSpaceId,
				view: s.activeView,
				timeScope: s.activeTimeScope,
				year: s.activeYear,
				month: s.activeMonth,
			};
		}
		return this.leafNav;
	}

	/** Asks Obsidian to persist the workspace layout so this leaf's state survives restarts. */
	private persistLeafState(): void {
		void this.app.workspace.requestSaveLayout();
	}

	getState(): Record<string, unknown> {
		const ls = this.leafNavState();
		return {
			...super.getState(),
			spaceId: ls.spaceId,
			view: ls.view,
			dashboardTabId: this.dashboardTabId,
			statsOverviewMode: this.statsOverviewMode,
			activeAddonViewId: this.addonHost.activeAddonViewId,
			timeScope: ls.timeScope,
			year: ls.year,
			month: ls.month,
		};
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		if (state && typeof state === 'object') {
			const st = state as Record<string, unknown>;
			const ls = this.leafNavState();
			let applied = false;
			if (typeof st.spaceId === 'string') { ls.spaceId = st.spaceId; applied = true; }
			if (typeof st.view === 'string' && (VALID_STUDIO_VIEWS as readonly string[]).includes(st.view)) {
				ls.view = st.view as StudioViewMode;
				applied = true;
			}
			if (typeof st.timeScope === 'string' && (VALID_TIME_SCOPES as readonly string[]).includes(st.timeScope)) {
				ls.timeScope = st.timeScope as TimeScope;
				applied = true;
			}
			if (typeof st.year === 'number' && Number.isInteger(st.year) && st.year > 0) { ls.year = st.year; applied = true; }
			if (typeof st.month === 'number' && Number.isInteger(st.month) && st.month >= 1 && st.month <= 12) {
				ls.month = st.month;
				applied = true;
			}
			if (typeof st.statsOverviewMode === 'boolean') { this.statsOverviewMode = st.statsOverviewMode; applied = true; }
			if (typeof st.dashboardTabId === 'string' && st.dashboardTabId) { this.dashboardTabId = st.dashboardTabId; applied = true; }
			if (typeof st.activeAddonViewId === 'string' && st.activeAddonViewId) { this.addonHost.activeAddonViewId = st.activeAddonViewId; applied = true; }
			if (applied && this.studioRootEl) {
				const wasFirst = !this.hasRenderedOnce;
				if (this.initialRenderRaf !== null) {
					window.cancelAnimationFrame(this.initialRenderRaf);
					this.initialRenderRaf = null;
				}
				this.hasRenderedOnce = true;
				this.nav.pushSnapshot();
				this.renderAll(wasFirst);
				this.androidBackBridge?.sync();
			}
		}
		await super.setState(state, result);
	}

	/** Keeps the leaf's own dashboard tab authoritative over the shared `space.activeDashboardTabId`. */
	private syncDashboardTab(space: SpaceConfig | null): void {
		if (!space) return;
		const tabs = space.dashboardTabs ?? [];
		if (this.dashboardTabId && tabs.some(tb => tb.id === this.dashboardTabId)) {
			space.activeDashboardTabId = this.dashboardTabId;
		} else {
			this.dashboardTabId = space.activeDashboardTabId;
		}
	}

	getViewType(): string { return VIEW_TYPE_CURIO; }
	getDisplayText(): string { return t('app_name'); }
	getIcon(): string { return 'compass'; }

	private readonly selectionProvider = (): CurioActiveSelection | null => this.computeActiveSelection();
	private focusSelectionHandler: (() => void) | null = null;

	private computeActiveSelection(): CurioActiveSelection | null {
		return computeStudioActiveSelection(this.app, this.viewSettings, this.plugin.spaceIndex, this.panes);
	}

	async onOpen(): Promise<void> {
		this.ensureShell();
		curioExtensions.setActiveSelectionProvider(this.selectionProvider);
		this.focusSelectionHandler = () => {
			curioExtensions.setActiveSelectionProvider(this.selectionProvider);
			this.androidBackBridge?.sync();
		};
		this.contentEl.addEventListener('pointerdown', this.focusSelectionHandler, true);
		this.contentEl.addEventListener('focusin', this.focusSelectionHandler, true);
		this.nav.pushSnapshot();

		// Defer ambient canvas animation during cold Obsidian startup until layout & plugins finish loading
		this.ambientStartupReady = Boolean(this.app.workspace.layoutReady);
		if (!this.ambientStartupReady) {
			this.app.workspace.onLayoutReady(() => {
				if (!this.contentEl.isConnected) return;
				this.ambientReadyTimer = window.setTimeout(() => {
					this.ambientReadyTimer = null;
					this.ambientStartupReady = true;
					if (!this.contentEl.isConnected || !this.studioRootEl) return;
					this.syncStudioThemeAndAmbient(this.studioRootEl, this.viewSettings, true);
				}, 350);
			});
		}

		// Coalesce onOpen() + immediate setState() during cold workspace restore into a single initial paint
		this.hasRenderedOnce = false;
		if (this.app.workspace.layoutReady) {
			this.hasRenderedOnce = true;
			this.renderAll(true);
		} else {
			this.initialRenderRaf = window.requestAnimationFrame(() => {
				this.initialRenderRaf = null;
				if (!this.contentEl.isConnected || this.hasRenderedOnce) return;
				this.hasRenderedOnce = true;
				this.renderAll(true);
			});
		}

		this.unsubExtensions?.();
		this.unsubExtensions = curioExtensions.onChange(() => {
			const runExtRefresh = () => {
				if (this.extRefreshTimer !== null) window.clearTimeout(this.extRefreshTimer);
				this.extRefreshTimer = window.setTimeout(() => {
					this.extRefreshTimer = null;
					if (!this.contentEl.isConnected) return;
					if (hasOpenPopovers(this.studioRootEl)) {
						this.pendingExternalRefresh = true;
						return;
					}
					this.dataVersion++;
					this.preserveNextScroll = true;
					try {
						if (this.inspector.isOpen()) {
							const activeSpace = resolveValidStudioState(this.viewSettings);
							this.renderTopBar(activeSpace);
							this.renderWorkspaceOnly(false);
							this.syncMobileNavDrawer(activeSpace);
						} else {
							this.renderAll(false);
						}
					} finally {
						this.preserveNextScroll = false;
					}
				}, 80);
			};

			// During cold plugin loading, defer addon-triggered re-render until layoutReady so we never thrash the DOM mid-boot
			if (!this.app.workspace.layoutReady) {
				this.app.workspace.onLayoutReady(() => {
					if (this.contentEl.isConnected) runExtRefresh();
				});
				return;
			}
			runExtRefresh();
		});

		this.shortcuts?.dispose();
		this.shortcuts = bindStudioShortcuts({
			app: this.app,
			contentEl: this.contentEl,
			getScope: () => this.scope,
			setScope: (scope) => { this.scope = scope; },
			getStudioRoot: () => this.studioRootEl,
			getActiveSearchContainer: () => this.paneSlots.getActiveSlotElement() ?? this.workspaceEl,
			isActiveView: () => this.app.workspace.getActiveViewOfType(CurioStudioView) === this,
			canToggleEditMode: () => viewSupportsEditMode(this.viewSettings.activeView),
			onOpenQuickSwitcher: () => this.openQuickSwitcher(),
			onGoBack: () => this.nav.goBack(),
			onGoForward: () => this.nav.goForward(),
			onStepPeriod: (delta) => this.stepPeriod(delta),
			onJumpToToday: () => this.jumpToToday(),
			onToggleEditMode: () => this.toggleEditMode(),
		});
		this.unsubPopoversDrained?.();
		this.unsubPopoversDrained = onPopoversDrained(() => {
			if (this.pendingExternalRefresh) this.flushPendingRefresh();
		});
	}

	async onClose(): Promise<void> {
		curioExtensions.clearActiveSelectionProvider(this.selectionProvider);
		if (this.focusSelectionHandler) {
			this.contentEl.removeEventListener('pointerdown', this.focusSelectionHandler, true);
			this.contentEl.removeEventListener('focusin', this.focusSelectionHandler, true);
			this.focusSelectionHandler = null;
		}
		this.unsubPopoversDrained?.();
		this.unsubPopoversDrained = null;
		closeAllPopovers();
		this.inspector.close(true);
		if (this.extRefreshTimer !== null) {
			window.clearTimeout(this.extRefreshTimer);
			this.extRefreshTimer = null;
		}
		if (this.initialRenderRaf !== null) {
			window.cancelAnimationFrame(this.initialRenderRaf);
			this.initialRenderRaf = null;
		}
		if (this.ambientReadyTimer !== null) {
			window.clearTimeout(this.ambientReadyTimer);
			this.ambientReadyTimer = null;
		}
		this.unsubExtensions?.();
		this.unsubExtensions = null;
		this.addonHost.cleanupAll();
		this.androidBackBridge?.destroy();
		this.androidBackBridge = null;
		this.disconnectUiModeObserver();
		this.mobileNavDrawer?.destroy();
		this.mobileNavDrawer = null;
		this.containerEl.removeClass('bc-curio-leaf', 'bc-hide-view-header');
		cleanupStudioTopBar(this.topbarHostEl);
		cleanupActivityObservers();
		this.ambientEngine?.destroy();
		this.ambientEngine = null;
		this.panes.recordsPane?.destroy();
		this.panes.calendarPane?.destroy();
		this.panes.diaryPane?.destroy();
		this.panes.notesPane?.destroy();
		this.panes.tagsPane?.destroy();
		this.panes.ratingsPane?.destroy();
		this.panes.listsPane?.destroy();
		this.panes.collectionPane?.destroy();
		this.panes.settingsRenderer?.destroy();
		this.paneSlots.destroy();
		this.pendingExternalRefresh = false;
		this.shortcuts?.dispose();
		this.shortcuts = null;
		this.contentEl.empty();
	}

	onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		if (viewSupportsEditMode(this.viewSettings.activeView)) {
			menu.addItem(item => {
				item.setTitle(this.editMode ? t('edit_done') : t('edit_layout'))
					.setIcon('pencil')
					.onClick(() => {
						this.editMode = !this.editMode;
						this.renderAll(false);
					});
			});
		}
		menu.addItem(item => {
			item.setTitle(t('nav_settings'))
				.setIcon('settings')
				.onClick(() => {
					this.nav.navigateTo(this.viewSettings.activeSpaceId, 'settings');
				});
		});
	}

	private syncStudioThemeAndAmbient(
		root: HTMLElement,
		settings: CurioSettings,
		allowAnimation: boolean,
	): void {
		const isNative = settings.visualPreset === 'native';
		root.dataset.visualPreset = isNative ? 'native' : 'studio';
		if (isNative) {
			root.dataset.mode = resolveThemeMode('system', root.ownerDocument);
			root.dataset.bgMode = 'default';
			root.dataset.customTheme = 'false';
			root.dataset.customTopbarMode = '';
			root.setCssProps({
				'--bc-accent': '',
				'--bc-accent-soft': '',
				'--bc-accent-fg': '',
				'--bc-s1': '',
				'--bc-s2': '',
				'--bc-s3': '',
				'--bc-s4': '',
				'--bc-s5': '',
				'--bc-s6': '',
				'--bc-heat-1': '',
				'--bc-heat-2': '',
				'--bc-heat-3': '',
				'--bc-heat-4': '',
				'--bc-canvas-bg': '',
				'--bc-bg': '',
				'--bc-surface': '',
				'--bc-surface-elevated': '',
				'--bc-surface-subtle': '',
				'--bc-panel-solid': '',
				'--bc-border': '',
				'--bc-custom-tint': '',
				'--bc-custom-topbar-y': '',
			});
			this.ambientEngine?.update('default', false, 'particles', 'topbar', 'balanced');
			return;
		}
		const amb = settings.ambient ?? DEFAULT_AMBIENT;
		syncCustomThemesToRegistry(this.app, amb.customThemes);
		const effectiveSeason = resolveEffectiveSeason(amb.season);
		const customTheme = findCustomTheme(settings, effectiveSeason);
		const effectiveAccent = resolveEffectiveAccentHex(settings);
		applyStudioTheme(root, settings.themeMode, effectiveAccent, settings.background);
		root.dataset.customTheme = customTheme ? 'true' : 'false';
		root.dataset.customTopbarMode = customTheme ? customTheme.topBarMode : '';
		root.setCssProps({
			'--bc-custom-tint': customTheme?.surfaceTintHex ?? '',
			'--bc-custom-topbar-y': `${customTheme?.topBarFocusY ?? 50}%`,
		});
		this.ambientEngine?.update(
			amb.season,
			allowAnimation && amb.animated !== false,
			amb.decor ?? 'editorial',
			amb.scope ?? 'topbar',
			amb.intensity ?? 'balanced',
		);
	}

	applyLiveTheme(): void {
		const s = this.viewSettings;
		this.containerEl.addClass('bc-curio-leaf');
		this.containerEl.toggleClass('bc-hide-view-header', s.hideViewHeader ?? true);
		if (this.studioRootEl) {
			this.studioRootEl.dataset.pageWidth = s.pageWidth ?? 'full';
			const uiModeChanged = this.syncUiMode(false);
			this.resetOuterScroll();
			this.syncStudioThemeAndAmbient(this.studioRootEl, s, true);
			const activeSpace = resolveValidStudioState(this.viewSettings);
			this.renderTopBar(activeSpace);
			if (uiModeChanged && this.hasRenderedOnce) {
				this.renderWorkspaceOnly(false);
			}
			this.syncMobileNavDrawer(activeSpace);
		}
	}

	private resetOuterScroll(): void {
		if (this.containerEl.scrollTop !== 0) this.containerEl.scrollTop = 0;
		if (this.contentEl.scrollTop !== 0) this.contentEl.scrollTop = 0;
		if (this.contentEl.scrollLeft !== 0) this.contentEl.scrollLeft = 0;
		if (this.studioRootEl) {
			if (this.studioRootEl.scrollTop !== 0) this.studioRootEl.scrollTop = 0;
			if (this.studioRootEl.scrollLeft !== 0) this.studioRootEl.scrollLeft = 0;
		}
	}

	private computeEffectiveUiMode(): ResolvedUiMode {
		const width = this.studioRootEl?.clientWidth ?? this.contentEl.clientWidth ?? 0;
		return resolveEffectiveUiMode(this.viewSettings.uiMode, width, isObsidianMobile());
	}

	private disconnectUiModeObserver(): void {
		if (this.uiModeResizeObserver) {
			this.uiModeResizeObserver.disconnect();
			this.uiModeResizeObserver = null;
		}
		if (this.uiModeResizeRaf !== null) {
			const win = this.studioRootEl?.ownerDocument?.defaultView ?? window;
			win.cancelAnimationFrame(this.uiModeResizeRaf);
			this.uiModeResizeRaf = null;
		}
	}

	private syncUiMode(rerenderOnChange: boolean): boolean {
		const nextMode = this.computeEffectiveUiMode();
		if (this.studioRootEl) {
			this.studioRootEl.dataset.uiMode = nextMode;
		}
		if (nextMode === this.effectiveUiMode) return false;
		this.effectiveUiMode = nextMode;
		if (nextMode === 'desktop') {
			this.mobileNavDrawer?.destroy();
			this.mobileNavDrawer = null;
		}
		if (rerenderOnChange && this.studioRootEl) {
			this.resetOuterScroll();
			if (this.hasRenderedOnce) {
				closeAllPopovers();
				const activeSpace = resolveValidStudioState(this.viewSettings);
				this.renderTopBar(activeSpace);
				this.renderWorkspaceOnly(false);
				this.syncMobileNavDrawer(activeSpace);
			}
		}
		return true;
	}

	private switchSpaceFromNav(spaceId: string): void {
		const settings = this.viewSettings;
		this.statsOverviewMode = false;
		this.panes.recordsPane?.setDrilldownFilter('', null);
		let nextView = settings.activeView;
		if (nextView === 'addon') {
			const nextSpace = settings.spaces.find(s => s.id === spaceId) ?? null;
			const ext = curioExtensions.getSpaceViewById(this.addonHost.activeAddonViewId);
			const nextRecs = nextSpace ? this.plugin.spaceIndex.getBaseRecords(nextSpace) : [];
			if (
				!nextSpace ||
				!ext ||
				!curioExtensions.isAddonActiveForSpace(ext.addonId, nextSpace, nextRecs, ext.matchesSpace)
			) {
				nextView = 'home';
			}
		}
		this.nav.navigateTo(spaceId, nextView);
	}

	private syncMobileDrawerTriggerAria(open: boolean): void {
		const btn = this.topbarHostEl?.querySelector<HTMLButtonElement>('.bc-mob-menu-btn');
		if (btn) {
			btn.setAttribute('aria-expanded', String(open));
			btn.dataset.signal = String(open);
		}
	}

	private toggleMobileDrawer(): void {
		if (this.effectiveUiMode !== 'mobile') return;
		if (!this.mobileNavDrawer) {
			this.syncMobileNavDrawer(resolveValidStudioState(this.viewSettings));
		}
		this.mobileNavDrawer?.toggle();
	}

	private syncMobileNavDrawer(activeSpace: SpaceConfig | null): void {
		if (this.effectiveUiMode !== 'mobile' || !this.studioRootEl) {
			this.mobileNavDrawer?.destroy();
			this.mobileNavDrawer = null;
			return;
		}
		if (!this.mobileNavDrawer) {
			this.mobileNavDrawer = new MobileNavDrawer(this.studioRootEl);
		}
		const settings = this.viewSettings;
		this.mobileNavDrawer.sync({
			app: this.app,
			settings,
			spaceIndex: this.plugin.spaceIndex,
			activeSpace,
			activeView: settings.activeView,
			statsOverviewActive: this.statsOverviewMode,
			activeAddonViewId: this.addonHost.activeAddonViewId,
			onSwitchSpace: (spaceId) => this.switchSpaceFromNav(spaceId),
			onNavigateView: (view) => {
				if (view === 'dashboard') this.statsOverviewMode = false;
				this.nav.navigateTo(settings.activeSpaceId, view);
			},
			onOpenStatsOverview: () => {
				this.statsOverviewMode = true;
				this.nav.navigateTo(settings.activeSpaceId, 'dashboard');
			},
			onOpenAddonView: (addonViewId) => this.openAddonView(addonViewId),
			onOpenChange: (open) => {
				this.syncMobileDrawerTriggerAria(open);
				this.androidBackBridge?.sync();
			},
		});
		this.syncMobileDrawerTriggerAria(this.mobileNavDrawer.isOpen());
	}

	private isCurioLeafActive(): boolean {
		return this.contentEl.isConnected
			&& this.app.workspace.getActiveViewOfType(CurioStudioView) === this;
	}

	refresh(preserveScroll = false): void {
		this.pendingExternalRefresh = false;
		this.dataVersion++;
		this.ensureShell();
		this.preserveNextScroll = preserveScroll;
		try {
			if (this.inspector.isOpen()) {
				this.renderWorkspaceOnly(true);
				return;
			}
			this.renderAll(true);
		} finally {
			this.preserveNextScroll = false;
		}
	}

	public requestExternalRefresh(): void {
		if (
			!this.contentEl.isConnected
			|| this.contentEl.clientWidth === 0
			|| hasOpenPopovers(this.studioRootEl)
		) {
			this.pendingExternalRefresh = true;
			return;
		}
		this.refresh(true);
	}

	public flushPendingRefresh(): void {
		this.androidBackBridge?.sync();
		if (
			this.pendingExternalRefresh
			&& this.contentEl.isConnected
			&& this.contentEl.clientWidth > 0
			&& !hasOpenPopovers(this.studioRootEl)
		) {
			this.pendingExternalRefresh = false;
			this.refresh(true);
		}
	}

	public toggleEditMode(): void {
		if (!viewSupportsEditMode(this.viewSettings.activeView)) return;
		this.editMode = !this.editMode;
		this.renderAll(false);
	}

	public setStatsOverviewMode(active: boolean, rerender = true): void {
		if (this.statsOverviewMode === active) return;
		this.statsOverviewMode = active;
		if (rerender) {
			this.renderAll(false);
		}
		this.persistLeafState();
	}

	/** Opens a registered Addon Space View by ID, switching to a matching Space if needed. */
	public openAddonView(
		addonViewId: string,
		params?: Record<string, string>,
		drilldownFilter?: DrilldownFilter | null,
	): void {
		const targetSpace = this.addonHost.resolveTargetSpace(addonViewId);
		if (!targetSpace) return;
		this.addonHost.activeAddonViewId = addonViewId;
		this.addonHost.addonViewParams = params;
		this.addonHost.addonDrilldownFilter = drilldownFilter ?? null;
		this.statsOverviewMode = false;
		this.nav.navigateTo(targetSpace.id, 'addon');
	}

	/** Opens Curio Settings directly on the Addons tab (optionally pre-selecting an addon). */
	public openAddonSettings(addonId?: string): void {
		this.ensureShell();
		const hadRenderer = Boolean(this.panes.settingsRenderer);
		if (this.panes.settingsRenderer) {
			this.panes.settingsRenderer.setActiveTab('addons', addonId);
		}
		this.nav.navigateTo(this.viewSettings.activeSpaceId, 'settings');
		// If settingsRenderer wasn't created until renderWorkspaceOnly ran, sync active tab now
		if (!hadRenderer && this.panes.settingsRenderer) {
			this.panes.settingsRenderer.setActiveTab('addons', addonId);
			this.renderWorkspaceOnly(true);
		}
	}

	/** Navigates THIS leaf (and only this leaf) to the given target. */
	public openTarget(target: StudioOpenTarget): void {
		const s = this.viewSettings;
		const spaceId = target.spaceId ?? s.activeSpaceId;
		const view = target.view ?? s.activeView;
		if (target.statsOverview !== undefined) this.statsOverviewMode = target.statsOverview;
		if (target.dashboardTabId && target.dashboardTabId !== STATS_OVERVIEW_TAB_ID) {
			this.dashboardTabId = target.dashboardTabId;
			const sp = s.spaces.find(x => x.id === spaceId);
			if (sp) sp.activeDashboardTabId = target.dashboardTabId;
		}
		if (target.baseViewId) {
			const sp = s.spaces.find(x => x.id === spaceId);
			if (sp?.baseViews.some(v => v.id === target.baseViewId)) sp.activeBaseViewId = target.baseViewId;
		}
		this.nav.navigateTo(spaceId, view);
	}

	/** Opens a random record of the active Space in the Side Inspector (switches to Library first). */
	public pickRandomRecord(): void {
		const s = this.viewSettings;
		if (!s.spaces.length) return;
		if (s.activeView !== 'records') {
			this.nav.navigateTo(s.activeSpaceId, 'records');
		}
		this.panes.recordsPane?.pickRandomRecord();
	}

	public stepActivePeriod(delta: -1 | 1): boolean {
		return this.stepPeriod(delta);
	}

	private stepPeriod(delta: -1 | 1): boolean {
		const s = this.viewSettings;
		if (s.activeView === 'calendar') {
			this.panes.calendarPane?.stepPeriod(delta);
			return Boolean(this.panes.calendarPane);
		}
		if (s.activeView === 'dashboard' && s.activeTimeScope !== 'library') {
			stepStatsPeriod(s, delta);
			this.renderAll(false);
			this.persistLeafState();
			void this.plugin.saveSettings(false);
			return true;
		}
		return false;
	}

	public jumpToToday(): boolean {
		const s = this.viewSettings;
		if (s.activeView === 'calendar') {
			this.panes.calendarPane?.jumpToToday();
			return Boolean(this.panes.calendarPane);
		}
		if (s.activeView === 'dashboard' && s.activeTimeScope !== 'library') {
			jumpStatsToToday(s);
			this.renderAll(false);
			this.persistLeafState();
			void this.plugin.saveSettings(false);
			return true;
		}
		return false;
	}

	public openRecordInspector(space: SpaceConfig, records: VaultRecord[], filePath: string): void {
		if (this.viewSettings.activeSpaceId !== space.id) {
			this.viewSettings.activeSpaceId = space.id;
			void this.plugin.saveSettings(false);
			this.renderAll(false);
		}
		this.openInspectorForRecord(space, records, filePath);
	}

	/** Opens Curio Quick Search (Spotlight modal) prioritizing this leaf's active Space. */
	public openQuickSearch(): void {
		this.openQuickSwitcher();
	}

	public openQuickSwitcher(): void {
		new CurioQuickSwitcherModal(
			this.app,
			this.viewSettings,
			(target) => {
				this.openTarget({
					spaceId: target.spaceId,
					view: target.view,
					dashboardTabId: target.dashboardTabId,
					statsOverview: target.dashboardTabId === STATS_OVERVIEW_TAB_ID,
					baseViewId: target.baseViewId,
				});
			},
			this.plugin.spaceIndex,
			(space, records, filePath) => this.openRecordInspector(space, records, filePath),
		).open();
	}

	private openInspectorForRecord(
		space: SpaceConfig,
		records: VaultRecord[],
		filePath: string,
		opts?: { onPickAnother?: () => void },
	): void {
		this.ensureShell();
		const root = this.studioRootEl!;
		const settings = this.viewSettings;
		const idx = Math.max(0, records.findIndex(r => r.filePath === filePath));
		this.inspector.open({
			studioRoot: root,
			space,
			records,
			index: idx,
			schema: this.plugin.spaceIndex.getSchema(space),
			sortMode: settings.inspectorSortMode ?? 'note',
			viewMode: settings.inspectorViewMode ?? 'studio',
			spaces: settings.spaces,
			onPickAnother: opts?.onPickAnother,
			onChangeSortMode: (mode) => {
				settings.inspectorSortMode = mode;
				void this.plugin.saveSettings(false);
			},
			onChangeViewMode: (mode) => {
				settings.inspectorViewMode = mode;
				void this.plugin.saveSettings(false);
			},
			onOpenHistory: (targetSpace, targetRec) => {
				this.panes.diaryPane?.focusRecord(targetRec.title);
				const wasSame = settings.activeSpaceId === targetSpace.id && settings.activeView === 'diary';
				this.nav.navigateTo(targetSpace.id, 'diary');
				if (wasSame) this.renderWorkspaceOnly(true);
			},
			onRecordMutated: () => {
				this.dataVersion++;
				this.renderWorkspaceOnly(true);
			},
			onSpaceUpdated: () => {
				this.dataVersion++;
				if (
					settings.activeView === 'profile' ||
					settings.activeView === 'collection' ||
					settings.activeView === 'lists' ||
					settings.activeView === 'ratings' ||
					settings.activeView === 'awards' ||
					settings.activeView === 'activity'
				) {
					this.renderWorkspaceOnly(true);
				}
				void this.plugin.saveSettings(false);
			},
			onSave: () => this.plugin.saveSettings(false),
			onDrillToRecords: (spaceId, field, value) => {
				this.inspector.close();
				this.nav.drillToRecords(spaceId, field, value, false, 'is');
			},
			onOpenWikilink: (targetFile) => this.openWikilinkTarget(targetFile),
			resolveWikilinkSpaceName: (targetFile) => this.resolveWikilinkSpaceName(targetFile),
		});
		this.androidBackBridge?.sync();
	}

	private resolveWikilinkSpaceName(targetFile: TFile): string | null {
		const cachedHit = this.plugin.spaceIndex.findNoteByPath(targetFile.path);
		if (cachedHit) {
			const cachedSpace = this.viewSettings.spaces.find(s => s.id === cachedHit.spaceId);
			if (cachedSpace) return cachedSpace.name;
		}
		for (const space of this.viewSettings.spaces) {
			if (space.source.mode !== 'folder') continue;
			const clean = (space.source.value ?? '').trim().replace(/^\/+|\/+$/g, '');
			if (!clean) return space.name;
			if (targetFile.path.startsWith(`${clean}/`) || targetFile.parent?.path === clean) {
				return space.name;
			}
		}
		return null;
	}

	private openWikilinkTarget(targetFile: TFile): void {
		const hit = this.plugin.spaceIndex.findNoteByPath(targetFile.path, this.viewSettings.spaces);
		if (hit) {
			const targetSpace = this.viewSettings.spaces.find(s => s.id === hit.spaceId);
			if (targetSpace) {
				const spaceRecords = this.plugin.spaceIndex.getBaseRecords(targetSpace);
				this.openInspectorForRecord(targetSpace, spaceRecords, hit.item.filePath);
				return;
			}
		}
		void this.app.workspace.getLeaf(false).openFile(targetFile);
	}

	private ensureShell(): void {
		if (this.studioRootEl && this.studioRootEl.isConnected && this.topbarHostEl && this.workspaceEl) {
			if (!this.ambientEngine || !this.ambientEngine.isAttachedTo(this.studioRootEl)) {
				this.ambientEngine?.destroy();
				this.ambientEngine = new AmbientEngine(this.studioRootEl);
			}
			return;
		}
		const { contentEl } = this;
		contentEl.empty();
		contentEl.classList.add('bc-s-159');

		const settings = this.viewSettings;
		this.containerEl.addClass('bc-curio-leaf');
		this.containerEl.toggleClass('bc-hide-view-header', settings.hideViewHeader ?? true);

		const root = contentEl.createDiv('curio-root curio-studio');
		root.dataset.pageWidth = settings.pageWidth ?? 'full';
		this.studioRootEl = root;
		this.effectiveUiMode = this.computeEffectiveUiMode();
		root.dataset.uiMode = this.effectiveUiMode;

		this.mobileNavDrawer?.destroy();
		this.mobileNavDrawer = null;
		this.disconnectUiModeObserver();
		const win = root.ownerDocument?.defaultView ?? window;
		const ResizeObsCtor = win.ResizeObserver
			?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
		if (ResizeObsCtor) {
			this.uiModeResizeObserver = new ResizeObsCtor(() => {
				if (this.uiModeResizeRaf !== null) return;
				this.uiModeResizeRaf = win.requestAnimationFrame(() => {
					this.uiModeResizeRaf = null;
					if (!root.isConnected) return;
					this.resetOuterScroll();
					this.syncUiMode(true);
				});
			});
			this.uiModeResizeObserver.observe(root);
		}

		if (!this.ambientEngine || !this.ambientEngine.isAttachedTo(root)) {
			this.ambientEngine?.destroy();
			this.ambientEngine = new AmbientEngine(root);
		}
		this.syncStudioThemeAndAmbient(root, settings, this.ambientStartupReady);

		this.topbarHostEl = root.createDiv('bc-topbar-host');
		this.topbarHostEl.classList.add('bc-s-107');
		this.workspaceEl = root.createDiv('bc-workspace bc-scroll');
		this.workspaceEl.classList.add('bc-s-160');
		this.archiveBanner = new PersistentArchiveBanner(this.workspaceEl);
		this.paneSlots.clear();
		this.androidBackBridge?.destroy();
		this.androidBackBridge = new AndroidBackBridge({
			studioRoot: root,
			isLeafActive: () => this.isCurioLeafActive(),
			isInspectorOpen: () => this.inspector.isOpen(),
			closeInspector: () => this.inspector.close(),
			isMobileNavDrawerOpen: () => Boolean(this.mobileNavDrawer?.isOpen()),
			closeMobileNavDrawer: () => this.mobileNavDrawer?.close(),
			canGoBack: () => this.nav.canGoBack(),
			goBack: () => this.nav.goBack(),
		});
	}

	private renderAll(forceRerenderActive: boolean): void {
		closeAllPopovers();
		this.ensureShell();
		const settings = this.viewSettings;
		const root = this.studioRootEl!;
		root.dataset.pageWidth = settings.pageWidth ?? 'full';
		this.syncUiMode(false);
		this.syncStudioThemeAndAmbient(root, settings, this.ambientStartupReady);
		this.containerEl.addClass('bc-curio-leaf');
		this.containerEl.toggleClass('bc-hide-view-header', settings.hideViewHeader ?? true);

		const activeSpace = resolveValidStudioState(settings);
		if (settings.activeView === 'addon') {
			const ext = curioExtensions.getSpaceViewById(this.addonHost.activeAddonViewId);
			const recs = activeSpace ? this.plugin.spaceIndex.getBaseRecords(activeSpace) : [];
			const stillActive = Boolean(
				activeSpace &&
				ext &&
				curioExtensions.isAddonActiveForSpace(ext.addonId, activeSpace, recs, ext.matchesSpace),
			);
			if (!stillActive) {
				const fallbackExt = activeSpace ? curioExtensions.getSpaceViewsFor(activeSpace, recs)[0] : undefined;
				if (fallbackExt) {
					this.addonHost.activeAddonViewId = fallbackExt.id;
				} else {
					settings.activeView = 'home';
					this.addonHost.activeAddonViewId = null;
				}
			}
		}
		this.syncDashboardTab(activeSpace);
		curioExtensions.setActiveSelectionProvider(this.selectionProvider);
		root.dataset.edit = String(this.editMode && viewSupportsEditMode(settings.activeView));
		if (this.workspaceEl) this.workspaceEl.dataset.view = settings.activeView;

		this.renderTopBar(activeSpace);
		this.renderWorkspaceOnly(forceRerenderActive);
		this.syncMobileNavDrawer(activeSpace);
	}

	private ensurePersistentPanes(
		root: HTMLElement,
		openInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string, opts?: { onPickAnother?: () => void }) => void,
		drillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void,
		openSettingsTab: (tab?: SettingsTabId) => void,
	): void {
		ensureStudioPersistentPanes(this.panes, {
			app: this.app,
			root,
			settings: this.viewSettings,
			spaceIndex: this.plugin.spaceIndex,
			onSave: (full?: boolean) => this.plugin.saveSettings(full),
			onSaveSettingsAndBump: async (full?: boolean) => {
				this.dataVersion++;
				await this.plugin.saveSettings(full);
			},
			onLiveThemeChange: () => this.plugin.refreshLiveTheme(),
			onNavigateTo: (spaceId, view) => this.nav.navigateTo(spaceId, view),
			onOpenInspector: openInspector,
			onDrillToRecords: drillToRecords,
			onDrillRulesToRecords: (spaceId, filter) => this.nav.drillRulesToRecords(spaceId, filter),
			onOpenSettingsTab: openSettingsTab,
			onSubNavChanged: () => {
				this.nav.pushSnapshot();
				this.renderTopBar(resolveValidStudioState(this.viewSettings));
				this.androidBackBridge?.sync();
			},
		});
	}

	private renderWorkspaceOnly(forceRerenderActive = false): void {
		if (!this.studioRootEl || !this.workspaceEl) return;
		const settings = this.viewSettings;
		const root = this.studioRootEl;
		const workspace = this.workspaceEl;

		this.syncDashboardTab(settings.spaces.find(s => s.id === settings.activeSpaceId) ?? null);
		root.dataset.edit = String(this.editMode && viewSupportsEditMode(settings.activeView));

		// Save scroll position of outgoing view BEFORE archiveBanner.sync() mutates banner height
		const outgoingScroll = workspace.scrollTop;
		const targetScroll = this.paneSlots.getSavedScroll(settings.activeView);
		this.paneSlots.saveOutgoingScroll(workspace, settings.activeView);

		const activeSpaceForBanner = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? null;
		this.archiveBanner?.sync({
			settings,
			space: activeSpaceForBanner,
			spaceIndex: this.plugin.spaceIndex,
			activeView: settings.activeView,
			activeAddonViewId: this.addonHost.activeAddonViewId,
			uiMode: this.effectiveUiMode,
			editMode: this.editMode,
			skipHeightTransition: outgoingScroll > 0 || targetScroll > 0,
			onSaveSticker: () => this.plugin.saveSettings(false),
			onReorderProfileTabs: async (nextOrder) => {
				this.plugin.settings.profileTabOrder = nextOrder;
				await this.plugin.saveSettings(false);
				this.renderWorkspaceOnly(false);
			},
			onNavigateView: (v) => this.nav.navigateTo(settings.activeSpaceId, v),
			onOpenAddonView: (addonViewId) => this.openAddonView(addonViewId),
			onOpenProfileSettings: () => {
				if (this.panes.settingsRenderer) this.panes.settingsRenderer.setActiveTab('profile');
				this.nav.navigateTo(settings.activeSpaceId, 'settings');
			},
		});

		if (settings.activeView !== 'addon') {
			this.addonHost.cleanupAll();
		} else {
			this.addonHost.cleanupHeader();
			const actionsHost = this.archiveBanner?.getAddonActionsHost();
			if (actionsHost) {
				const resolved = this.addonHost.resolveActiveAddonView(activeSpaceForBanner, actionsHost);
				if (resolved?.ext.renderHeaderActions) {
					const headerCleanup = resolved.ext.renderHeaderActions(actionsHost, resolved.ctx);
					if (typeof headerCleanup === 'function') this.addonHost.setAddonHeaderCleanup(headerCleanup);
				}
			}
		}

		const openInspector = (
			space: SpaceConfig,
			records: VaultRecord[],
			filePath: string,
			opts?: { onPickAnother?: () => void },
		) => {
			this.openInspectorForRecord(space, records, filePath, opts);
		};
		const drillToRecords = (
			spaceId: string,
			field: string,
			value: string | null,
			isEmptyCheck = false,
			operator: FilterOperator = 'is',
		) => this.nav.drillToRecords(spaceId, field, value, isEmptyCheck, operator);
		const drillRulesToRecords = (spaceId: string, filter: DrilldownFilter) => {
			this.nav.drillRulesToRecords(spaceId, filter);
		};
		const openSettingsTab = (tab?: SettingsTabId) => {
			if (this.panes.settingsRenderer) {
				if (tab) this.panes.settingsRenderer.setActiveTab(tab);
				this.panes.settingsRenderer.syncEditingSpaceToActive();
			}
			this.nav.navigateTo(settings.activeSpaceId, 'settings');
		};

		this.ensurePersistentPanes(root, openInspector, drillToRecords, openSettingsTab);

		const targetView = settings.activeView;
		const prevSlotView = this.paneSlots.getActiveView();
		const settingsSpaceSynced = targetView === 'settings'
			&& prevSlotView !== 'settings'
			&& Boolean(this.panes.settingsRenderer?.syncEditingSpaceToActive());
		const expectedKey = computePaneCacheKey({
			settings,
			view: targetView,
			statsOverviewMode: this.statsOverviewMode,
			editMode: this.editMode,
			dataVersion: this.dataVersion,
			spaceIndexVersion: this.plugin.spaceIndex.getVersion(),
			drilldownFilter: this.panes.recordsPane?.getDrilldownFilter() ?? null,
			activeAddonViewId: this.addonHost.activeAddonViewId,
			addonViewParams: this.addonHost.addonViewParams,
			addonDrilldownFilter: this.addonHost.addonDrilldownFilter,
			uiMode: this.effectiveUiMode,
		});

		this.resetOuterScroll();

		this.paneSlots.activateAndRender({
			workspace,
			targetView,
			expectedKey,
			forceRerender: forceRerenderActive || settingsSpaceSynced,
			preserveScroll: this.inspector.isOpen() || this.preserveNextScroll,
			onEvict: (evicted) => {
				if (evicted === 'records') this.panes.recordsPane?.destroy();
				else if (evicted === 'calendar') this.panes.calendarPane?.destroy();
				else if (evicted === 'diary') this.panes.diaryPane?.destroy();
				else if (evicted === 'notes') this.panes.notesPane?.destroy();
				else if (evicted === 'tags') this.panes.tagsPane?.destroy();
				else if (evicted === 'ratings') this.panes.ratingsPane?.destroy();
				else if (evicted === 'lists') this.panes.listsPane?.destroy();
				else if (evicted === 'collection') this.panes.collectionPane?.destroy();
				else if (evicted === 'settings') this.panes.settingsRenderer?.destroy();
				else if (evicted === 'activity') cleanupActivityObservers();
				else if (evicted === 'addon') this.addonHost.cleanupAll();
			},
			renderInto: (freshEl) => this.renderPaneInto(
				targetView,
				freshEl,
				root,
				openInspector,
				drillToRecords,
				drillRulesToRecords,
				openSettingsTab,
			),
		});

		this.resetOuterScroll();
	}

	private renderPaneInto(
		targetView: StudioViewMode,
		freshEl: HTMLElement,
		root: HTMLElement,
		openInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void,
		drillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void,
		drillRulesToRecords: (spaceId: string, filter: DrilldownFilter) => void,
		openSettingsTab: (tab?: SettingsTabId) => void,
	): void {
		const settings = this.viewSettings;
		const toggleEdit = (edit: boolean) => {
			this.editMode = edit;
			this.renderAll(false);
		};
		const save = (full?: boolean) => this.plugin.saveSettings(full);

		switch (targetView) {
			case 'home':
				new HomeDashboardPane({
					studioRoot: root,
					settings,
					spaceIndex: this.plugin.spaceIndex,
					editMode: this.editMode,
					onToggleEdit: toggleEdit,
					onSave: save,
					onSwitchSpace: (spaceId) => this.nav.navigateTo(spaceId, 'home'),
					onNavigateView: (v) => this.nav.navigateTo(settings.activeSpaceId, v),
					onJumpStatsPeriod: (scope, yr, mo) => {
						settings.activeTimeScope = scope;
						if (yr) settings.activeYear = yr;
						if (mo) settings.activeMonth = mo;
						this.nav.navigateTo(settings.activeSpaceId, 'dashboard');
					},
					onDrillToRecords: drillToRecords,
					onDrillRulesToRecords: drillRulesToRecords,
					onDrillToAddonView: (addonViewId, filter) => this.openAddonView(addonViewId, undefined, filter),
					onOpenInspector: openInspector,
					onOpenSettings: () => openSettingsTab('spaces'),
				}).render(freshEl);
				break;
			case 'dashboard':
			case 'profile_stats':
				new DashboardPane({
					studioRoot: root,
					settings,
					spaceIndex: this.plugin.spaceIndex,
					editMode: this.editMode,
					statsOverviewActive: this.statsOverviewMode,
					onToggleEdit: toggleEdit,
					onSave: save,
					onTimeChanged: () => {
						this.renderTopBar(settings.spaces.find(s => s.id === settings.activeSpaceId) ?? null);
						this.renderWorkspaceOnly(false);
						this.persistLeafState();
						void this.plugin.saveSettings(false);
					},
					onToggleOverview: () => {
						this.statsOverviewMode = !this.statsOverviewMode;
						this.renderAll(false);
					},
					onSwitchSpace: (spaceId) => {
						this.statsOverviewMode = false;
						this.nav.navigateTo(spaceId, 'dashboard');
					},
					onOpenSettings: () => openSettingsTab('spaces'),
					onDrillToRecords: drillToRecords,
					onDrillRulesToRecords: drillRulesToRecords,
					onDrillToAddonView: (addonViewId, filter) => this.openAddonView(addonViewId, undefined, filter),
					onOpenInspector: openInspector,
					onActiveTabChanged: (tabId) => {
						this.statsOverviewMode = false;
						this.dashboardTabId = tabId;
						this.nav.pushSnapshot();
						this.renderTopBar(resolveValidStudioState(this.viewSettings));
						this.persistLeafState();
						this.androidBackBridge?.sync();
					},
				}).render(freshEl);
				break;
			case 'profile':
				new ProfilePane({
					app: this.app,
					studioRoot: root,
					settings,
					spaceIndex: this.plugin.spaceIndex,
					editMode: this.editMode,
					onToggleEdit: toggleEdit,
					onSave: save,
					onNavigateView: (v) => this.nav.navigateTo(settings.activeSpaceId, v),
					onOpenList: (listId) => {
						this.panes.collectionPane?.setSubTab('lists');
						this.panes.listsPane?.setActiveListId(listId ?? null);
						this.nav.navigateTo(settings.activeSpaceId, 'collection');
						this.renderWorkspaceOnly(true);
					},
					onOpenProfileSettings: () => openSettingsTab('profile'),
					onOpenInspector: openInspector,
					onDrillToRecords: drillToRecords,
					onDrillRulesToRecords: drillRulesToRecords,
				}).render(freshEl);
				break;
			case 'records':
				this.panes.recordsPane?.render(freshEl);
				break;
			case 'calendar':
				this.panes.calendarPane?.render(freshEl);
				break;
			case 'diary':
				this.panes.diaryPane?.render(freshEl);
				break;
			case 'notes':
				this.panes.collectionPane?.setSubTab('notes');
				this.panes.collectionPane?.render(freshEl);
				break;
			case 'collection':
				this.panes.collectionPane?.render(freshEl);
				break;
			case 'tags':
				this.panes.collectionPane?.setSubTab('shelves');
				this.panes.collectionPane?.render(freshEl);
				break;
			case 'ratings':
				this.panes.collectionPane?.setSubTab('ratings');
				this.panes.collectionPane?.render(freshEl);
				break;
			case 'awards':
				this.panes.awardsPane?.render(freshEl);
				break;
			case 'lists':
				this.panes.collectionPane?.setSubTab('lists');
				this.panes.collectionPane?.render(freshEl);
				break;
			case 'activity':
				this.panes.activityPane?.render(freshEl);
				break;
			case 'settings':
				this.panes.settingsRenderer?.render(freshEl);
				break;
			case 'addon': {
				this.addonHost.cleanupAll();
				const activeSpace = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? null;
				const resolved = this.addonHost.resolveActiveAddonView(activeSpace, freshEl);
				if (!resolved) {
					freshEl.createDiv({ text: t('addon_unavailable'), cls: 'bc-empty-state' });
					break;
				}
				const { ext, ctx } = resolved;
				const cleanups: (() => void)[] = [];
				const cleanup = ext.render(ctx);
				if (typeof cleanup === 'function') cleanups.push(cleanup);

				if (activeSpace && curioExtensions.isAddonPinnedToArchiveBar(ext.addonId)) {
					const grp = curioExtensions
						.getAddonsWithSpaceViewsFor(activeSpace, ctx.records)
						.find(g => g.addonId === ext.addonId);
					if (grp && grp.views.length > 1) {
						const pillBar = freshEl.createDiv('bc-sub-pill-bar bc-addon-pinned-pills');
						const leftGroup = pillBar.createDiv('bc-addon-pinned-pills-l');
						for (const v of grp.views) {
							const btn = leftGroup.createEl('button', {
								type: 'button',
								cls: 'bc-sub-pill',
								attr: { 'aria-label': v.label },
							});
							btn.dataset.active = String(v.id === ext.id);
							if (v.icon) createIcon(btn, v.icon, 13);
							btn.createSpan({ text: v.label });
							btn.onclick = () => this.openAddonView(v.id);
						}
						if (ext.renderHeaderActions && !this.archiveBanner?.getAddonActionsHost()) {
							const actionsEl = pillBar.createDiv('bc-addon-pinned-pills-actions');
							const actionsCleanup = ext.renderHeaderActions(actionsEl, ctx);
							if (typeof actionsCleanup === 'function') cleanups.push(actionsCleanup);
						}
						const heroBand = freshEl.querySelector('.bc-page-band');
						if (heroBand) {
							heroBand.classList.add('has-pinned-pills-after');
							heroBand.insertAdjacentElement('afterend', pillBar);
						} else {
							(freshEl.querySelector(':scope > .bc-addon-page') ?? freshEl).prepend(pillBar);
						}
					}
				}

				if (cleanups.length > 0) {
					this.addonHost.setAddonCleanup(() => {
						for (const fn of cleanups) {
							try { fn(); } catch { /* ignore addon teardown error */ }
						}
					});
				}
				break;
			}
		}
	}

	private renderTopBar(activeSpace: SpaceConfig | null): void {
		if (!this.topbarHostEl) return;
		const settings = this.viewSettings;
		const topBarSettings = settings.visualPreset === 'native'
			? new Proxy(settings, {
				get: (target, prop, receiver) => (
					prop === 'ambient' ? DEFAULT_AMBIENT : Reflect.get(target, prop, receiver) as unknown
				),
			})
			: settings;
		renderStudioTopBar({
			app: this.app,
			host: this.topbarHostEl,
			settings: topBarSettings,
			spaceIndex: this.plugin.spaceIndex,
			activeSpace,
			editMode: this.editMode,
			statsOverviewActive: this.statsOverviewMode,
			activeAddonViewId: this.addonHost.activeAddonViewId,
			uiMode: this.effectiveUiMode,
			mobileDrawerOpen: Boolean(this.mobileNavDrawer?.isOpen()),
			canGoBack: this.nav.canGoBack(),
			canGoForward: this.nav.canGoForward(),
			onGoBack: () => { this.nav.goBack(); },
			onGoForward: () => { this.nav.goForward(); },
			onSwitchSpace: (spaceId) => this.switchSpaceFromNav(spaceId),
			onNavigateView: (view) => {
				if (view === 'dashboard') this.statsOverviewMode = false;
				this.nav.navigateTo(settings.activeSpaceId, view);
			},
			onOpenAddonView: (addonViewId) => {
				this.openAddonView(addonViewId);
			},
			onOpenQuickSwitcher: () => this.openQuickSwitcher(),
			onToggleMobileDrawer: () => this.toggleMobileDrawer(),
			onJumpStatsScope: (scope: TimeScope) => {
				if (settings.activeView !== 'dashboard') {
					this.statsOverviewMode = false;
				}
				settings.activeTimeScope = scope;
				this.nav.navigateTo(settings.activeSpaceId, 'dashboard');
			},
			onToggleStatsOverview: () => {
				this.statsOverviewMode = !this.statsOverviewMode;
				this.nav.pushSnapshot();
				this.renderAll(false);
				this.androidBackBridge?.sync();
			},
			onOpenStatsOverview: () => {
				this.statsOverviewMode = true;
				this.nav.navigateTo(settings.activeSpaceId, 'dashboard');
			},
			onTimeChanged: async () => {
				this.renderWorkspaceOnly(false);
				this.persistLeafState();
				await this.plugin.saveSettings(false);
			},
			onToggleEditMode: () => {
				this.editMode = !this.editMode;
				this.renderAll(false);
			},
			onHeaderTabsChanged: async () => {
				await this.plugin.saveSettings(false);
				this.renderTopBar(activeSpace);
				if (this.viewSettings.activeView !== 'settings') {
					this.renderWorkspaceOnly(false);
				}
			},
			mountAddonTopBarActions: (utilsContainer) => {
				const resolved = this.addonHost.resolveActiveAddonView(activeSpace, utilsContainer);
				if (!resolved?.ext.renderTopBarActions) return;
				return resolved.ext.renderTopBarActions(utilsContainer, resolved.ctx);
			},
		});
	}
}
