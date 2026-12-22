import { ItemView, Menu, Scope, TFile, WorkspaceLeaf, type ViewStateResult } from 'obsidian';
import type CurioPlugin from '../main';
import type { CurioSettings, DrilldownFilter, FilterOperator, SpaceConfig, StudioViewMode, TimeScope, VaultRecord } from '../types';
import { DEFAULT_AMBIENT } from '../types';
import { applyStudioTheme } from '../core/ColorEngine';
import { AmbientEngine } from '../core/AmbientEngine';
import { curioExtensions, type CurioActiveSelection } from '../core/ExtensionRegistry';
import { isEditableFocused } from '../core/utils';
import { closeAllPopovers } from '../ui/primitives';
import { CurioQuickSwitcherModal } from '../ui/QuickSwitcherModal';
import { SideInspector } from '../ui/SideInspector';
import { SettingsRenderer, type SettingsTabId } from '../settings/SettingsRenderer';
import { cleanupStudioTopBar, jumpStatsToToday, renderStudioTopBar, stepStatsPeriod } from './StudioTopBar';
import { cleanupActivityObservers } from '../widgets/ActivityWidget';
import { HomeDashboardPane } from './HomeDashboardPane';
import { DashboardPane } from './DashboardPane';
import { STATS_OVERVIEW_TAB_ID } from './dashboard/CrossSpaceOverview';
import { RecordsPane } from './RecordsPane';
import { CalendarPane } from './CalendarPane';
import { DiaryPane } from './DiaryPane';
import { NotesPane } from './NotesPane';
import { TagsPane } from './TagsPane';
import { ProfilePane } from './ProfilePane';
import { RatingsPane } from './archive/RatingsPane';
import { AwardsPane } from './archive/AwardsPane';
import { ListsPane } from './archive/ListsPane';
import { ActivityPane } from './archive/ActivityPane';
import { CollectionPane } from './archive/CollectionPane';
import { PersistentArchiveBanner } from './home/ArchiveBanner';
import { computePaneCacheKey, PaneSlotRegistry } from './studio/PaneSlotRegistry';
import {
	resolveValidStudioState,
	StudioNavigationController,
	viewSupportsEditMode,
} from './studio/StudioNavigationController';
import { t } from '../i18n';

export const VIEW_TYPE_CURIO = 'curio';

const VALID_STUDIO_VIEWS: readonly StudioViewMode[] = [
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
	private statsOverviewMode = false;
	private activeAddonViewId: string | null = null;
	private addonViewParams: Record<string, string> | undefined;
	private addonDrilldownFilter: DrilldownFilter | null = null;
	private addonCleanup: (() => void) | null = null;
	private addonHeaderCleanup: (() => void) | null = null;
	private unsubExtensions: (() => void) | null = null;
	private extRefreshTimer: number | null = null;

	private inspector: SideInspector;
	private ambientEngine: AmbientEngine | null = null;
	private recordsPane!: RecordsPane;
	private calendarPane!: CalendarPane;
	private diaryPane!: DiaryPane;
	private notesPane!: NotesPane;
	private tagsPane!: TagsPane;
	private ratingsPane!: RatingsPane;
	private awardsPane!: AwardsPane;
	private listsPane!: ListsPane;
	private activityPane!: ActivityPane;
	private collectionPane!: CollectionPane;
	private settingsRenderer!: SettingsRenderer;
	private keyHandler: ((e: KeyboardEvent) => void) | null = null;
	private mouseHandler: ((e: MouseEvent) => void) | null = null;
	private boundDoc: Document | null = null;

	constructor(leaf: WorkspaceLeaf, private plugin: CurioPlugin) {
		super(leaf);
		this.inspector = new SideInspector(this.app, plugin.spaceIndex);
		this.nav = new StudioNavigationController({
			getSettings: () => this.viewSettings,
			getDrilldownFilter: () => this.recordsPane?.getDrilldownFilter() ?? null,
			getSubState: () => {
				const v = this.viewSettings.activeView;
				if (v === 'collection') {
					return {
						collectionSub: this.collectionPane?.getSubTab() ?? 'summary',
						listId: this.listsPane?.getActiveListId() ?? null,
					};
				}
				if (v === 'awards') return { awardsYear: this.awardsPane?.getActiveYear() ?? null };
				if (v === 'dashboard') {
					return {
						dashboardTabId: this.dashboardTabId,
						statsOverviewMode: this.statsOverviewMode,
					};
				}
				if (v === 'addon') return { addonViewId: this.activeAddonViewId };
				return undefined;
			},
			applyDrilldownTarget: (target) => {
				if ('rules' in target) {
					this.recordsPane?.setDrilldownRules(target);
				} else {
					this.recordsPane?.setDrilldownFilter(
						target.field,
						target.value,
						target.isEmptyCheck ?? false,
						target.operator ?? 'is',
					);
				}
			},
			restoreDrilldownFilter: (filter) => {
				this.recordsPane?.restoreDrilldownFilter(filter);
			},
			restoreSubState: (sub) => {
				if (!sub) return;
				if (sub.collectionSub && this.collectionPane) {
					this.collectionPane.setSubTab(sub.collectionSub as import('./archive/CollectionPane').CollectionSubTab);
				}
				if (sub.listId !== undefined && this.listsPane) {
					this.listsPane.setActiveListId(sub.listId);
				}
				if (sub.awardsYear !== undefined && this.awardsPane) {
					this.awardsPane.setActiveYear(sub.awardsYear);
				}
				if (sub.dashboardTabId !== undefined) {
					this.dashboardTabId = sub.dashboardTabId;
				}
				if (sub.statsOverviewMode !== undefined) {
					this.statsOverviewMode = sub.statsOverviewMode;
				}
				if (sub.addonViewId !== undefined) {
					this.activeAddonViewId = sub.addonViewId;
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
					if (key) (this.leafNavState() as unknown as Record<string, unknown>)[key] = value;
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
			activeAddonViewId: this.activeAddonViewId,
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
			if (typeof st.activeAddonViewId === 'string' && st.activeAddonViewId) { this.activeAddonViewId = st.activeAddonViewId; applied = true; }
			if (applied && this.studioRootEl) {
				this.renderAll(false);
				this.nav.pushSnapshot();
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
		const settings = this.viewSettings;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];
		if (!space) return null;

		const toFiles = (recs: VaultRecord[]): TFile[] => {
			const seen = new Set<string>();
			const out: TFile[] = [];
			for (const r of recs) {
				if (seen.has(r.filePath)) continue;
				seen.add(r.filePath);
				const af = this.app.vault.getAbstractFileByPath(r.filePath);
				if (af instanceof TFile) out.push(af);
			}
			return out;
		};

		const view = settings.activeView;
		if (view === 'records') {
			const sel = this.recordsPane?.getActiveSelection(space);
			if (sel) {
				return {
					label: sel.label,
					source: 'library',
					spaceId: space.id,
					spaceName: space.name,
					files: toFiles(sel.records),
				};
			}
		} else if (view === 'calendar') {
			const sel = this.calendarPane?.getActiveSelection(space);
			if (sel) {
				return {
					label: sel.label,
					source: sel.source,
					spaceId: space.id,
					spaceName: space.name,
					files: toFiles(sel.records),
				};
			}
		} else if (view === 'collection') {
			const sel = this.collectionPane?.getActiveSelection(space);
			if (sel) {
				return {
					label: sel.label,
					source: sel.source,
					spaceId: space.id,
					spaceName: space.name,
					files: toFiles(sel.records),
				};
			}
		} else if (view === 'ratings') {
			const sel = this.ratingsPane?.getActiveSelection(space);
			if (sel) {
				return {
					label: sel.label,
					source: sel.source,
					spaceId: space.id,
					spaceName: space.name,
					files: toFiles(sel.records),
				};
			}
		} else if (view === 'lists') {
			const sel = this.listsPane?.getActiveSelection(space);
			if (sel) {
				return {
					label: sel.label,
					source: sel.source,
					spaceId: space.id,
					spaceName: space.name,
					files: toFiles(sel.records),
				};
			}
		} else if (view === 'notes') {
			const sel = this.notesPane?.getActiveSelection(space);
			if (sel) {
				return {
					label: sel.label,
					source: sel.source,
					spaceId: space.id,
					spaceName: space.name,
					files: toFiles(sel.records),
				};
			}
		}

		const allRecords = this.plugin.spaceIndex.getBaseRecords(space);
		return {
			label: `${space.name} · ${t('rec_view_all')}`,
			source: 'space',
			spaceId: space.id,
			spaceName: space.name,
			files: toFiles(allRecords),
		};
	}

	async onOpen(): Promise<void> {
		this.ensureShell();
		curioExtensions.setActiveSelectionProvider(this.selectionProvider);
		this.focusSelectionHandler = () => {
			curioExtensions.setActiveSelectionProvider(this.selectionProvider);
		};
		this.contentEl.addEventListener('pointerdown', this.focusSelectionHandler, true);
		this.contentEl.addEventListener('focusin', this.focusSelectionHandler, true);
		this.nav.pushSnapshot();
		this.renderAll(true);
		this.unsubExtensions?.();
		this.unsubExtensions = curioExtensions.onChange(() => {
			if (this.extRefreshTimer !== null) window.clearTimeout(this.extRefreshTimer);
			this.extRefreshTimer = window.setTimeout(() => {
				this.extRefreshTimer = null;
				if (!this.contentEl.isConnected) return;
				this.dataVersion++;
				if (this.inspector.isOpen()) {
					this.renderTopBar(resolveValidStudioState(this.viewSettings));
					this.renderWorkspaceOnly(false);
				} else {
					this.renderAll(false);
				}
			}, 50);
		});

		const doc = this.contentEl.ownerDocument ?? (typeof activeDocument !== 'undefined' ? activeDocument : document);
		this.boundDoc = doc;
		const hasOpenOverlay = () => Boolean(
			this.studioRootEl?.querySelector('.bc-modal-overlay, .bc-inspector-overlay') ||
			doc.querySelector('.modal-container'),
		);

		const focusActiveSearch = (): boolean => {
			const activeSlot = this.paneSlots.getActiveSlotElement() ?? this.workspaceEl;
			if (!activeSlot) return false;
			const searchHost = activeSlot.querySelector<HTMLElement>('[data-curio-search-host="true"]');
			if (searchHost && searchHost.offsetParent !== null) {
				searchHost.dispatchEvent(new CustomEvent('curio:focus-search'));
				return true;
			}
			const candidates = activeSlot.querySelectorAll<HTMLInputElement>(
				'input[type="search"], input[type="text"].bc-search-input, .bc-bases-search-input, .bc-cal-side-search, .bc-notes-search, .bc-rec-search, .bc-tags-search, .lr-ov-search, input[type="text"].bc-input',
			);
			for (const el of Array.from(candidates)) {
				if (el.offsetParent !== null && !el.disabled) {
					el.focus();
					el.select();
					return true;
				}
			}
			return false;
		};

		// Register native Obsidian Scope hotkeys so Ctrl+F / Cmd+F is intercepted BEFORE Obsidian's Find bar
		if (!this.scope) {
			this.scope = new Scope(this.app.scope);
		}
		this.scope.register(['Mod'], 'f', () => {
			if (hasOpenOverlay()) return true;
			return focusActiveSearch() ? false : true;
		});
		this.scope.register(['Mod'], 'k', () => {
			if (hasOpenOverlay()) return true;
			this.openQuickSwitcher();
			return false;
		});

		this.keyHandler = (e: KeyboardEvent) => {
			if (!this.contentEl.contains(doc.activeElement) && this.app.workspace.getActiveViewOfType(CurioStudioView) !== this) return;
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
				if (hasOpenOverlay()) return;
				e.preventDefault();
				e.stopPropagation();
				this.openQuickSwitcher();
				return;
			}
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
				if (hasOpenOverlay()) return;
				if (focusActiveSearch()) {
					e.preventDefault();
					e.stopPropagation();
					e.stopImmediatePropagation();
				}
				return;
			}
			if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
				if (hasOpenOverlay() || isEditableFocused(doc)) return;
				e.preventDefault();
				if (e.key === 'ArrowLeft') this.nav.goBack();
				else this.nav.goForward();
				return;
			}
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (hasOpenOverlay() || isEditableFocused(doc)) return;

			if (e.key === '/') {
				if (focusActiveSearch()) e.preventDefault();
				return;
			}

			if (!e.shiftKey && (e.key === '[' || e.key === ']')) {
				if (this.stepPeriod(e.key === ']' ? 1 : -1)) e.preventDefault();
				return;
			}

			if (!e.shiftKey && e.key === 't') {
				if (this.jumpToToday()) e.preventDefault();
				return;
			}

			if (e.key === 'e' && !e.shiftKey && viewSupportsEditMode(this.viewSettings.activeView)) {
				e.preventDefault();
				this.toggleEditMode();
			}
		};

		this.mouseHandler = (e: MouseEvent) => {
			if (e.button !== 3 && e.button !== 4) return;
			if (hasOpenOverlay()) return;
			e.preventDefault();
			if (e.button === 3) this.nav.goBack();
			else this.nav.goForward();
		};
		doc.addEventListener('keydown', this.keyHandler, true);
		this.contentEl.addEventListener('mouseup', this.mouseHandler);
	}

	async onClose(): Promise<void> {
		curioExtensions.clearActiveSelectionProvider(this.selectionProvider);
		if (this.focusSelectionHandler) {
			this.contentEl.removeEventListener('pointerdown', this.focusSelectionHandler, true);
			this.contentEl.removeEventListener('focusin', this.focusSelectionHandler, true);
			this.focusSelectionHandler = null;
		}
		closeAllPopovers();
		this.inspector.close();
		if (this.extRefreshTimer !== null) {
			window.clearTimeout(this.extRefreshTimer);
			this.extRefreshTimer = null;
		}
		this.unsubExtensions?.();
		this.unsubExtensions = null;
		this.runAddonCleanup();
		cleanupStudioTopBar(this.topbarHostEl);
		cleanupActivityObservers();
		this.ambientEngine?.destroy();
		this.ambientEngine = null;
		this.recordsPane?.destroy();
		this.calendarPane?.destroy();
		this.diaryPane?.destroy();
		this.notesPane?.destroy();
		this.tagsPane?.destroy();
		this.ratingsPane?.destroy();
		this.listsPane?.destroy();
		this.collectionPane?.destroy();
		this.paneSlots.destroy();
		this.pendingExternalRefresh = false;
		const doc = this.boundDoc ?? (typeof activeDocument !== 'undefined' ? activeDocument : document);
		if (this.keyHandler) { doc.removeEventListener('keydown', this.keyHandler, true); this.keyHandler = null; }
		if (this.mouseHandler) { this.contentEl.removeEventListener('mouseup', this.mouseHandler); this.mouseHandler = null; }
		this.boundDoc = null;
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

	applyLiveTheme(): void {
		const s = this.viewSettings;
		this.containerEl.toggleClass('bc-hide-view-header', s.hideViewHeader ?? true);
		if (this.studioRootEl) {
			this.studioRootEl.dataset.pageWidth = s.pageWidth ?? 'full';
			applyStudioTheme(this.studioRootEl, s.themeMode, s.accentHex, s.background);
			const amb = s.ambient ?? DEFAULT_AMBIENT;
			this.ambientEngine?.update(amb.season, amb.animated !== false, amb.decor ?? 'editorial');
			this.renderTopBar(resolveValidStudioState(this.viewSettings));
		}
	}

	refresh(): void {
		this.pendingExternalRefresh = false;
		this.dataVersion++;
		this.ensureShell();
		if (this.inspector.isOpen()) {
			this.renderWorkspaceOnly(true);
			return;
		}
		this.renderAll(true);
	}

	public requestExternalRefresh(): void {
		if (!this.contentEl.isConnected || this.contentEl.clientWidth === 0) {
			this.pendingExternalRefresh = true;
			return;
		}
		this.refresh();
	}

	public flushPendingRefresh(): void {
		if (this.pendingExternalRefresh && this.contentEl.isConnected && this.contentEl.clientWidth > 0) {
			this.pendingExternalRefresh = false;
			this.refresh();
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

	private runAddonHeaderCleanup(): void {
		if (this.addonHeaderCleanup) {
			try { this.addonHeaderCleanup(); } catch { /* ignore addon header teardown error */ }
			this.addonHeaderCleanup = null;
		}
		this.archiveBanner?.getAddonActionsHost()?.empty();
	}

	private runAddonCleanup(): void {
		if (this.addonCleanup) {
			try { this.addonCleanup(); } catch { /* ignore addon teardown error */ }
			this.addonCleanup = null;
		}
		this.runAddonHeaderCleanup();
	}

	private resolveActiveAddonView(activeSpace: SpaceConfig | null, container: HTMLElement) {
		if (!activeSpace || !this.studioRootEl) return null;
		const ext = curioExtensions.getSpaceViewById(this.activeAddonViewId);
		if (!ext) return null;
		const recs = this.plugin.spaceIndex.getBaseRecords(activeSpace);
		if (!curioExtensions.isAddonActiveForSpace(ext.addonId, activeSpace, recs, ext.matchesSpace)) {
			return null;
		}
		const schema = this.plugin.spaceIndex.getSchema(activeSpace);
		return {
			ext,
			ctx: {
				container,
				studioRoot: this.studioRootEl,
				space: activeSpace,
				records: recs,
				schema,
				ui: curioExtensions.sharedUI,
				params: this.addonViewParams,
				drilldownFilter: this.addonDrilldownFilter,
				onClearDrilldown: () => {
					this.addonDrilldownFilter = null;
				},
				onOpenInspector: (filePath: string, poolPaths?: string[]) => {
					let pool = recs;
					if (poolPaths?.length) {
						const recMap = new Map<string, VaultRecord>(recs.map(r => [r.filePath, r]));
						pool = poolPaths
							.map(p => recMap.get(p))
							.filter((r): r is VaultRecord => Boolean(r));
					}
					this.openInspectorForRecord(activeSpace, pool.length ? pool : recs, filePath);
				},
				onNavigateView: (v: StudioViewMode) => this.nav.navigateTo(activeSpace.id, v),
				onOpenAddonSettings: (addonId?: string) => this.openAddonSettings(addonId ?? ext.addonId),
				onRefreshStudio: () => this.refresh(),
				renderStatsTab: (targetContainer: HTMLElement, dashboardTabId: string) => {
					const s = this.viewSettings;
					const pane = new DashboardPane({
						studioRoot: this.studioRootEl ?? targetContainer,
						settings: s,
						spaceIndex: this.plugin.spaceIndex,
						editMode: false,
						statsOverviewActive: false,
						onToggleEdit: () => undefined,
						onSave: (full?: boolean) => this.plugin.saveSettings(full),
						onSwitchSpace: (spaceId) => this.nav.navigateTo(spaceId, 'addon'),
						onOpenSettings: () => this.openAddonSettings(ext.addonId),
						onDrillToRecords: (spaceId, field, value, isEmptyCheck, operator) =>
							this.nav.drillToRecords(spaceId, field, value, isEmptyCheck, operator),
						onDrillRulesToRecords: (spaceId, filter) => this.nav.drillRulesToRecords(spaceId, filter),
						onDrillToAddonView: (addonViewId, filter) => this.openAddonView(addonViewId, undefined, filter),
						onOpenInspector: (sp, rList, fp) => this.openInspectorForRecord(sp, rList, fp),
					});
					return pane.renderEmbeddedTab(targetContainer, activeSpace.id, dashboardTabId);
				},
			},
		};
	}

	/** Opens a registered Addon Space View by ID, switching to a matching Space if needed. */
	public openAddonView(
		addonViewId: string,
		params?: Record<string, string>,
		drilldownFilter?: DrilldownFilter | null,
	): void {
		const ext = curioExtensions.getSpaceViewById(addonViewId);
		if (!ext || !curioExtensions.isAddonEnabled(ext.addonId)) return;
		const s = this.viewSettings;
		let targetSpace = s.spaces.find(sp => sp.id === s.activeSpaceId) ?? null;
		if (
			!targetSpace ||
			!curioExtensions.isAddonActiveForSpace(
				ext.addonId,
				targetSpace,
				this.plugin.spaceIndex.getBaseRecords(targetSpace),
				ext.matchesSpace,
			)
		) {
			targetSpace = s.spaces.find(sp =>
				curioExtensions.isAddonActiveForSpace(
					ext.addonId,
					sp,
					this.plugin.spaceIndex.getBaseRecords(sp),
					ext.matchesSpace,
				),
			) ?? targetSpace;
		}
		if (!targetSpace) return;
		this.activeAddonViewId = addonViewId;
		this.addonViewParams = params;
		this.addonDrilldownFilter = drilldownFilter ?? null;
		this.statsOverviewMode = false;
		this.nav.navigateTo(targetSpace.id, 'addon');
	}

	/** Opens Curio Settings directly on the Addons tab (optionally pre-selecting an addon). */
	public openAddonSettings(addonId?: string): void {
		this.ensureShell();
		const hadRenderer = Boolean(this.settingsRenderer);
		if (this.settingsRenderer) {
			this.settingsRenderer.setActiveTab('addons', addonId);
		}
		this.nav.navigateTo(this.viewSettings.activeSpaceId, 'settings');
		// If settingsRenderer wasn't created until renderWorkspaceOnly ran, sync active tab now
		if (!hadRenderer && this.settingsRenderer) {
			this.settingsRenderer.setActiveTab('addons', addonId);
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
		this.recordsPane?.pickRandomRecord();
	}

	public stepActivePeriod(delta: -1 | 1): boolean {
		return this.stepPeriod(delta);
	}

	private stepPeriod(delta: -1 | 1): boolean {
		const s = this.viewSettings;
		if (s.activeView === 'calendar') {
			this.calendarPane?.stepPeriod(delta);
			return Boolean(this.calendarPane);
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
			this.calendarPane?.jumpToToday();
			return Boolean(this.calendarPane);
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
				this.diaryPane?.focusRecord(targetRec.title);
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
			return;
		}
		const { contentEl } = this;
		contentEl.empty();
		contentEl.classList.add('bc-s-159');

		const settings = this.viewSettings;
		this.containerEl.toggleClass('bc-hide-view-header', settings.hideViewHeader ?? true);

		const root = contentEl.createDiv('curio-root curio-studio');
		root.dataset.pageWidth = settings.pageWidth ?? 'full';
		this.studioRootEl = root;
		applyStudioTheme(root, settings.themeMode, settings.accentHex, settings.background);

		this.ambientEngine?.destroy();
		this.ambientEngine = new AmbientEngine(root);
		const amb = settings.ambient ?? DEFAULT_AMBIENT;
		this.ambientEngine.update(amb.season, amb.animated !== false, amb.decor ?? 'editorial');

		this.topbarHostEl = root.createDiv('bc-topbar-host');
		this.topbarHostEl.classList.add('bc-s-107');
		this.workspaceEl = root.createDiv('bc-workspace bc-scroll');
		this.workspaceEl.classList.add('bc-s-160');
		this.archiveBanner = new PersistentArchiveBanner(this.workspaceEl);
		this.paneSlots.clear();
	}

	private renderAll(forceRerenderActive: boolean): void {
		closeAllPopovers();
		this.ensureShell();
		const settings = this.viewSettings;
		const root = this.studioRootEl!;
		root.dataset.pageWidth = settings.pageWidth ?? 'full';
		applyStudioTheme(root, settings.themeMode, settings.accentHex, settings.background);
		const amb = settings.ambient ?? DEFAULT_AMBIENT;
		this.ambientEngine?.update(amb.season, amb.animated !== false, amb.decor ?? 'editorial');
		this.containerEl.toggleClass('bc-hide-view-header', settings.hideViewHeader ?? true);

		const activeSpace = resolveValidStudioState(settings);
		if (settings.activeView === 'addon') {
			const ext = curioExtensions.getSpaceViewById(this.activeAddonViewId);
			const recs = activeSpace ? this.plugin.spaceIndex.getBaseRecords(activeSpace) : [];
			const stillActive = Boolean(
				activeSpace &&
				ext &&
				curioExtensions.isAddonActiveForSpace(ext.addonId, activeSpace, recs, ext.matchesSpace),
			);
			if (!stillActive) {
				const fallbackExt = activeSpace ? curioExtensions.getSpaceViewsFor(activeSpace, recs)[0] : undefined;
				if (fallbackExt) {
					this.activeAddonViewId = fallbackExt.id;
				} else {
					settings.activeView = 'home';
					this.activeAddonViewId = null;
				}
			}
		}
		this.syncDashboardTab(activeSpace);
		curioExtensions.setActiveSelectionProvider(this.selectionProvider);
		root.dataset.edit = String(this.editMode && viewSupportsEditMode(settings.activeView));
		if (this.workspaceEl) this.workspaceEl.dataset.view = settings.activeView;

		this.renderTopBar(activeSpace);
		this.renderWorkspaceOnly(forceRerenderActive);
	}

	private ensurePersistentPanes(
		root: HTMLElement,
		openInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string, opts?: { onPickAnother?: () => void }) => void,
		drillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void,
		openSettingsTab: (tab?: SettingsTabId) => void,
	): void {
		const settings = this.viewSettings;
		const save = (full?: boolean) => this.plugin.saveSettings(full);
		const openFile = (filePath: string) => { void this.app.workspace.openLinkText(filePath, '', true); };
		const saveSettingsAndBump = async (full?: boolean) => {
			this.dataVersion++;
			await this.plugin.saveSettings(full);
		};
		const closeSettings = () => this.nav.navigateTo(settings.activeSpaceId, 'home');

		if (!this.recordsPane) {
			this.recordsPane = new RecordsPane({
				app: this.app,
				studioRoot: root,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onSave: save,
				onOpenSettings: () => this.nav.navigateTo(settings.activeSpaceId, 'settings'),
				onOpenInspector: openInspector,
			});
		} else {
			this.recordsPane.updateCallbacks({ studioRoot: root, settings, onOpenInspector: openInspector });
		}

		if (!this.calendarPane) {
			this.calendarPane = new CalendarPane({
				app: this.app,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onSave: save,
				onOpenSettings: () => this.nav.navigateTo(settings.activeSpaceId, 'settings'),
				onOpenInspector: openInspector,
				onDrillToRecords: (spaceId, field, value) => drillToRecords(spaceId, field, value, false),
			});
		} else {
			this.calendarPane.updateCallbacks({
				app: this.app,
				settings,
				onOpenInspector: openInspector,
				onDrillToRecords: (spaceId, field, value) => drillToRecords(spaceId, field, value, false),
			});
		}

		if (!this.diaryPane) {
			this.diaryPane = new DiaryPane({
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onSave: save,
				onOpenSettings: () => this.nav.navigateTo(settings.activeSpaceId, 'settings'),
				onOpenFile: openFile,
				onOpenInspector: openInspector,
			});
		} else {
			this.diaryPane.updateCallbacks({ settings, onSave: save, onOpenFile: openFile, onOpenInspector: openInspector });
		}

		if (!this.notesPane) {
			this.notesPane = new NotesPane({
				app: this.app,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onSave: save,
				onOpenSettings: () => openSettingsTab('spaces'),
				onOpenFile: (filePath, heading) => {
					const target = heading ? `${filePath}#${heading}` : filePath;
					void this.app.workspace.openLinkText(target, '', true);
				},
				onOpenInspector: openInspector,
			});
		} else {
			this.notesPane.updateCallbacks({ settings, onSave: save, onOpenInspector: openInspector });
		}

		if (!this.tagsPane) {
			this.tagsPane = new TagsPane({
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onSave: save,
				onOpenSettings: () => openSettingsTab('spaces'),
				onDrillToRecords: drillToRecords,
			});
		} else {
			this.tagsPane.updateCallbacks({ settings, onSave: save, onDrillToRecords: drillToRecords });
		}

		if (!this.ratingsPane) {
			this.ratingsPane = new RatingsPane({
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onOpenInspector: openInspector,
				onOpenSettings: () => openSettingsTab('spaces'),
			});
		} else {
			this.ratingsPane.updateCallbacks({ settings, onOpenInspector: openInspector });
		}

		const recordSubNav = () => {
			this.nav.pushSnapshot();
			this.renderTopBar(resolveValidStudioState(this.viewSettings));
		};

		if (!this.awardsPane) {
			this.awardsPane = new AwardsPane({
				studioRoot: root,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onSave: save,
				onOpenInspector: openInspector,
				onSubNavChanged: recordSubNav,
			});
		} else {
			this.awardsPane.updateCallbacks({ studioRoot: root, settings, onSave: save, onOpenInspector: openInspector, onSubNavChanged: recordSubNav });
		}

		if (!this.listsPane) {
			this.listsPane = new ListsPane({
				studioRoot: root,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onSave: save,
				onOpenInspector: openInspector,
				onSubNavChanged: recordSubNav,
			});
		} else {
			this.listsPane.updateCallbacks({ studioRoot: root, settings, onSave: save, onOpenInspector: openInspector, onSubNavChanged: recordSubNav });
		}

		if (!this.activityPane) {
			this.activityPane = new ActivityPane({
				app: this.app,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				onOpenInspector: openInspector,
			});
		} else {
			this.activityPane.updateCallbacks({ app: this.app, settings, onOpenInspector: openInspector });
		}

		if (!this.collectionPane) {
			this.collectionPane = new CollectionPane({
				app: this.app,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				ratingsPane: this.ratingsPane,
				listsPane: this.listsPane,
				notesPane: this.notesPane,
				tagsPane: this.tagsPane,
				onOpenInspector: openInspector,
				onSubNavChanged: recordSubNav,
			});
		} else {
			this.collectionPane.updateCallbacks({
				app: this.app,
				settings,
				ratingsPane: this.ratingsPane,
				listsPane: this.listsPane,
				notesPane: this.notesPane,
				tagsPane: this.tagsPane,
				onOpenInspector: openInspector,
				onSubNavChanged: recordSubNav,
			});
		}

		if (!this.settingsRenderer) {
			this.settingsRenderer = new SettingsRenderer({
				app: this.app,
				settings,
				spaceIndex: this.plugin.spaceIndex,
				isEmbeddedInStudio: true,
				onSave: saveSettingsAndBump,
				onLiveThemeChange: () => this.plugin.refreshLiveTheme(),
				onCloseSettings: closeSettings,
			});
		} else {
			this.settingsRenderer.updateCallbacks({
				settings,
				onSave: saveSettingsAndBump,
				onLiveThemeChange: () => this.plugin.refreshLiveTheme(),
				onCloseSettings: closeSettings,
			});
		}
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
			activeAddonViewId: this.activeAddonViewId,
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
				if (this.settingsRenderer) this.settingsRenderer.setActiveTab('profile');
				this.nav.navigateTo(settings.activeSpaceId, 'settings');
			},
		});

		if (settings.activeView !== 'addon') {
			this.runAddonCleanup();
		} else {
			this.runAddonHeaderCleanup();
			const actionsHost = this.archiveBanner?.getAddonActionsHost();
			if (actionsHost) {
				const resolved = this.resolveActiveAddonView(activeSpaceForBanner, actionsHost);
				if (resolved?.ext.renderHeaderActions) {
					const headerCleanup = resolved.ext.renderHeaderActions(actionsHost, resolved.ctx);
					if (typeof headerCleanup === 'function') this.addonHeaderCleanup = headerCleanup;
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
			if (tab && this.settingsRenderer) this.settingsRenderer.setActiveTab(tab);
			this.nav.navigateTo(settings.activeSpaceId, 'settings');
		};

		this.ensurePersistentPanes(root, openInspector, drillToRecords, openSettingsTab);

		const targetView = settings.activeView;
		const expectedKey = computePaneCacheKey({
			settings,
			view: targetView,
			statsOverviewMode: this.statsOverviewMode,
			editMode: this.editMode,
			dataVersion: this.dataVersion,
			spaceIndexVersion: this.plugin.spaceIndex.getVersion(),
			drilldownFilter: this.recordsPane?.getDrilldownFilter() ?? null,
			activeAddonViewId: this.activeAddonViewId,
			addonViewParams: this.addonViewParams,
			addonDrilldownFilter: this.addonDrilldownFilter,
		});

		this.paneSlots.activateAndRender({
			workspace,
			targetView,
			expectedKey,
			forceRerender: forceRerenderActive,
			preserveScroll: this.inspector.isOpen(),
			onEvict: (evicted) => {
				if (evicted === 'records') this.recordsPane?.destroy();
				else if (evicted === 'calendar') this.calendarPane?.destroy();
				else if (evicted === 'diary') this.diaryPane?.destroy();
				else if (evicted === 'notes') this.notesPane?.destroy();
				else if (evicted === 'tags') this.tagsPane?.destroy();
				else if (evicted === 'ratings') this.ratingsPane?.destroy();
				else if (evicted === 'lists') this.listsPane?.destroy();
				else if (evicted === 'collection') this.collectionPane?.destroy();
				else if (evicted === 'activity') cleanupActivityObservers();
				else if (evicted === 'addon') this.runAddonCleanup();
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
						this.collectionPane?.setSubTab('lists');
						this.listsPane?.setActiveListId(listId ?? null);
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
				this.recordsPane.render(freshEl);
				break;
			case 'calendar':
				this.calendarPane.render(freshEl);
				break;
			case 'diary':
				this.diaryPane.render(freshEl);
				break;
			case 'notes':
				this.collectionPane.setSubTab('notes');
				this.collectionPane.render(freshEl);
				break;
			case 'collection':
				this.collectionPane.render(freshEl);
				break;
			case 'tags':
				this.collectionPane.setSubTab('shelves');
				this.collectionPane.render(freshEl);
				break;
			case 'ratings':
				this.collectionPane.setSubTab('ratings');
				this.collectionPane.render(freshEl);
				break;
			case 'awards':
				this.awardsPane.render(freshEl);
				break;
			case 'lists':
				this.collectionPane.setSubTab('lists');
				this.collectionPane.render(freshEl);
				break;
			case 'activity':
				this.activityPane.render(freshEl);
				break;
			case 'settings':
				this.settingsRenderer.render(freshEl);
				break;
			case 'addon': {
				if (this.addonCleanup) {
					try { this.addonCleanup(); } catch { /* ignore addon teardown error */ }
					this.addonCleanup = null;
				}
				const activeSpace = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? null;
				const resolved = this.resolveActiveAddonView(activeSpace, freshEl);
				if (!resolved) {
					freshEl.createDiv({ text: t('addon_unavailable'), cls: 'bc-empty-state' });
					break;
				}
				const cleanup = resolved.ext.render(resolved.ctx);
				if (typeof cleanup === 'function') this.addonCleanup = cleanup;
				break;
			}
		}
	}

	private renderTopBar(activeSpace: SpaceConfig | null): void {
		if (!this.topbarHostEl) return;
		const settings = this.viewSettings;
		renderStudioTopBar({
			app: this.app,
			host: this.topbarHostEl,
			settings,
			spaceIndex: this.plugin.spaceIndex,
			activeSpace,
			editMode: this.editMode,
			statsOverviewActive: this.statsOverviewMode,
			activeAddonViewId: this.activeAddonViewId,
			canGoBack: this.nav.canGoBack(),
			canGoForward: this.nav.canGoForward(),
			onGoBack: () => { this.nav.goBack(); },
			onGoForward: () => { this.nav.goForward(); },
			onSwitchSpace: (spaceId) => {
				this.statsOverviewMode = false;
				this.recordsPane?.setDrilldownFilter('', null);
				let nextView = settings.activeView;
				if (nextView === 'addon') {
					const nextSpace = settings.spaces.find(s => s.id === spaceId) ?? null;
					const ext = curioExtensions.getSpaceViewById(this.activeAddonViewId);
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
			},
			onNavigateView: (view) => {
				if (view === 'dashboard') this.statsOverviewMode = false;
				this.nav.navigateTo(settings.activeSpaceId, view);
			},
			onOpenAddonView: (addonViewId) => {
				this.openAddonView(addonViewId);
			},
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
			},
			mountAddonTopBarActions: (utilsContainer) => {
				const resolved = this.resolveActiveAddonView(activeSpace, utilsContainer);
				if (!resolved?.ext.renderTopBarActions) return;
				return resolved.ext.renderTopBarActions(utilsContainer, resolved.ctx);
			},
		});
	}
}
