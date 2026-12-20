import { Plugin, type TAbstractFile } from 'obsidian';
import './styles/index.css';
import { DEFAULT_BACKGROUND, DEFAULT_SETTINGS, type BeaconSettings, type DrilldownFilter, type SpaceConfig, type VaultRecord } from './types';
import { SpaceIndex } from './core/SpaceIndex';
import { resolveThemeMode } from './core/ColorEngine';
import { beaconExtensions, type BeaconExtensionAPI } from './core/ExtensionRegistry';
import { renderSharedCollectionView } from './views/records/CollectionViewHost';
import { setLocale, t } from './i18n';
import { BeaconStudioView, VIEW_TYPE_BEACON } from './views/BeaconStudioView';
import { STATS_OVERVIEW_TAB_ID } from './views/dashboard/CrossSpaceOverview';
import { BeaconSettingTab } from './settings/BeaconSettingTab';
import { BeaconQuickSwitcherModal } from './ui/QuickSwitcherModal';
import { destroyAllPopoverListeners, destroyChartTooltip } from './ui/primitives';

export default class BeaconPlugin extends Plugin {
	settings: BeaconSettings = { ...DEFAULT_SETTINGS };
	spaceIndex!: SpaceIndex;
	readonly api: BeaconExtensionAPI = beaconExtensions.createPublicAPI();
	private refreshTimer: number | null = null;
	private saveQueue: Promise<void> = Promise.resolve();

	async onload(): Promise<void> {
		this.spaceIndex = new SpaceIndex(this.app);
		await this.loadSettings();
		setLocale(this.settings.locale);

		beaconExtensions.configureHost({
			getTheme: () => ({
				mode: resolveThemeMode(this.settings.themeMode),
				accentHex: this.settings.accentHex,
				locale: this.settings.locale,
				background: { ...DEFAULT_BACKGROUND, ...(this.settings.background ?? {}) },
			}),
			getAddonConfig: (addonId) => this.settings.addonConfig?.[addonId],
			openAddonView: (addonViewId, params, drilldownFilter) => {
				void this.openStudioAddonView(addonViewId, params, drilldownFilter);
			},
			openAddonSettings: (addonId) => {
				void this.openStudioAddonSettings(addonId);
			},
			openStatsTab: (spaceId, dashboardTabId) => {
				void this.openStudio('dashboard', spaceId, dashboardTabId);
			},
			renderCollectionView: (opts) => renderSharedCollectionView(
				{ settings: this.settings, spaceIndex: this.spaceIndex },
				opts,
			),
			getListPaginationConfig: () => ({
				mode: this.settings.listNavigationMode ?? 'scroll',
				pageSize: Math.max(12, this.settings.listPageSize ?? 48),
			}),
		});

		// Invalidate SpaceIndex whenever addons register/update virtual fields or data changes
		beaconExtensions.onChange(() => {
			this.spaceIndex.invalidate();
		});

		this.registerView(VIEW_TYPE_BEACON, leaf => new BeaconStudioView(leaf, this));

		this.addRibbonIcon('compass', t('app_name'), () => {
			void this.openStudio();
		});

		this.addCommand({
			id: 'open-beacon',
			name: t('cmd_open_studio'),
			callback: () => void this.openStudio(),
		});

		this.addCommand({
			id: 'beacon-quick-switch',
			name: t('cmd_quick_switch'),
			callback: () => {
				new BeaconQuickSwitcherModal(
					this.app,
					this.settings,
					(target) => {
						void this.openStudio(target.view, target.spaceId, target.dashboardTabId, {
							baseViewId: target.baseViewId,
						});
					},
					this.spaceIndex,
					(space, records, filePath) => {
						void this.openStudioRecord(space, records, filePath);
					},
				).open();
			},
		});

		this.addCommand({
			id: 'open-beacon-home',
			name: t('cmd_open_home'),
			callback: () => void this.openStudio('home'),
		});

		this.addCommand({
			id: 'open-beacon-profile',
			name: t('cmd_open_profile'),
			callback: () => void this.openStudio('profile'),
		});

		this.addCommand({
			id: 'open-beacon-dashboard',
			name: t('cmd_open_dashboard'),
			callback: () => void this.openStudio('dashboard'),
		});

		this.addCommand({
			id: 'open-beacon-stats-overview',
			name: t('cmd_open_stats_overview'),
			callback: () => void this.openStudio('dashboard', undefined, undefined, { statsOverview: true }),
		});

		this.addCommand({
			id: 'open-beacon-records',
			name: t('cmd_open_library'),
			callback: () => void this.openStudio('records'),
		});

		this.addCommand({
			id: 'open-beacon-calendar',
			name: t('cmd_open_calendar'),
			callback: () => void this.openStudio('calendar'),
		});

		this.addCommand({
			id: 'open-beacon-diary',
			name: t('cmd_open_history'),
			callback: () => void this.openStudio('diary'),
		});

		this.addCommand({
			id: 'open-beacon-notes',
			name: t('cmd_open_notes'),
			callback: () => {
				const activeSp = this.settings.spaces.find(s => s.id === this.settings.activeSpaceId);
				const targetSpace = activeSp?.features.notesEnabled
					? undefined
					: this.settings.spaces.find(s => s.features.notesEnabled)?.id;
				void this.openStudio('notes', targetSpace);
			},
		});

		this.addCommand({
			id: 'open-beacon-shelves',
			name: t('cmd_open_shelves'),
			callback: () => {
				const activeSp = this.settings.spaces.find(s => s.id === this.settings.activeSpaceId);
				const targetSpace = activeSp && activeSp.features.tagsEnabled !== false
					? undefined
					: this.settings.spaces.find(s => s.features.tagsEnabled !== false)?.id;
				void this.openStudio('tags', targetSpace);
			},
		});

		this.addCommand({
			id: 'open-beacon-settings',
			name: t('cmd_open_settings'),
			callback: () => void this.openStudio('settings'),
		});

		this.addCommand({
			id: 'toggle-beacon-edit-mode',
			name: t('cmd_toggle_edit'),
			callback: () => {
				const leaf = this.getActiveBeaconLeaf();
				if (leaf?.view instanceof BeaconStudioView) {
					this.app.workspace.setActiveLeaf(leaf, { focus: true });
					leaf.view.toggleEditMode();
				}
			},
		});

		this.addCommand({
			id: 'pick-beacon-random',
			name: t('cmd_pick_random'),
			callback: async () => {
				await this.openStudio('records');
				const leaf = this.getActiveBeaconLeaf();
				if (leaf?.view instanceof BeaconStudioView) {
					leaf.view.pickRandomRecord();
				}
			},
		});

		this.addCommand({
			id: 'beacon-jump-today',
			name: t('cmd_jump_today'),
			callback: () => {
				const leaf = this.getActiveBeaconLeaf();
				if (leaf?.view instanceof BeaconStudioView) {
					leaf.view.jumpToToday();
				}
			},
		});

		this.addCommand({
			id: 'beacon-period-prev',
			name: t('cmd_period_prev'),
			callback: () => {
				const leaf = this.getActiveBeaconLeaf();
				if (leaf?.view instanceof BeaconStudioView) {
					leaf.view.stepActivePeriod(-1);
				}
			},
		});

		this.addCommand({
			id: 'beacon-period-next',
			name: t('cmd_period_next'),
			callback: () => {
				const leaf = this.getActiveBeaconLeaf();
				if (leaf?.view instanceof BeaconStudioView) {
					leaf.view.stepActivePeriod(1);
				}
			},
		});

		this.addSettingTab(new BeaconSettingTab(this.app, this));

		// Live cache invalidation on vault / metadata updates (targeted & debounced refresh)
		const scheduleFileRefresh = (file?: TAbstractFile, oldPath?: string) => {
			if (!this.spaceIndex.invalidateFile(file, oldPath)) return;
			if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
			this.refreshTimer = window.setTimeout(() => {
				this.refreshTimer = null;
				for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BEACON)) {
					if (leaf.view instanceof BeaconStudioView) {
						leaf.view.requestExternalRefresh();
					}
				}
			}, 1200);
		};

		this.registerEvent(this.app.workspace.on('css-change', () => {
			if (this.settings.themeMode === 'system') {
				this.refreshLiveTheme();
			}
		}));
		this.registerEvent(this.app.metadataCache.on('changed', file => scheduleFileRefresh(file)));
		this.registerEvent(this.app.vault.on('create', file => scheduleFileRefresh(file)));
		this.registerEvent(this.app.vault.on('delete', file => scheduleFileRefresh(file)));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			let changed = false;
			for (const space of this.settings.spaces) {
				if (Array.isArray(space.pinnedFavorites) && space.pinnedFavorites.length > 0) {
					const updated = space.pinnedFavorites.map(p => (p === oldPath ? file.path : p));
					if (updated.some((p, idx) => p !== space.pinnedFavorites![idx])) {
						space.pinnedFavorites = Array.from(new Set(updated));
						changed = true;
					}
				}
				if (Array.isArray(space.lists)) {
					for (const lst of space.lists) {
						if (!Array.isArray(lst.itemPaths) || !lst.itemPaths.includes(oldPath)) continue;
						lst.itemPaths = Array.from(new Set(lst.itemPaths.map(p => (p === oldPath ? file.path : p))));
						changed = true;
					}
				}
				if (space.awardsByYear) {
					for (const yrMap of Object.values(space.awardsByYear)) {
						for (const [cat, paths] of Object.entries(yrMap)) {
							if (!Array.isArray(paths) || !paths.includes(oldPath)) continue;
							yrMap[cat] = Array.from(new Set(paths.map(p => (p === oldPath ? file.path : p))));
							changed = true;
						}
					}
				}
			}
			if (changed) {
				void this.saveSettings(false);
			}
			scheduleFileRefresh(file, oldPath);
		}));

		this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
			if (leaf?.view instanceof BeaconStudioView) {
				leaf.view.flushPendingRefresh();
			}
		}));

		if (typeof window !== 'undefined') {
			window.dispatchEvent(new CustomEvent('curio:api-ready', { detail: this.api }));
			window.dispatchEvent(new CustomEvent('beacon:api-ready', { detail: this.api }));
		}
	}

	onunload(): void {
		if (this.refreshTimer) {
			window.clearTimeout(this.refreshTimer);
			this.refreshTimer = null;
		}
		beaconExtensions.clearAll();
		destroyAllPopoverListeners();
		destroyChartTooltip();
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as Partial<BeaconSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...(loaded ?? {}),
			background: { ...DEFAULT_BACKGROUND, ...(loaded?.background ?? {}) },
			hideViewHeader: loaded?.hideViewHeader ?? true,
			spaces: Array.isArray(loaded?.spaces) ? loaded.spaces : [],
			overviewPins: Array.isArray(loaded?.overviewPins) ? loaded.overviewPins : [],
			customTemplates: Array.isArray(loaded?.customTemplates) ? loaded.customTemplates : [],
		};
	}

	saveSettings(fullRefresh = true): Promise<void> {
		const run = async (): Promise<void> => {
			await this.saveData(this.settings);
			setLocale(this.settings.locale);
			if (fullRefresh) {
				this.refreshOpenViews();
			}
		};
		const next = this.saveQueue.then(run, run);
		this.saveQueue = next.catch(() => undefined);
		return next;
	}

	refreshLiveTheme(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BEACON)) {
			if (leaf.view instanceof BeaconStudioView) {
				leaf.view.applyLiveTheme();
			}
		}
		beaconExtensions.emitThemeChange();
	}

	refreshOpenViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BEACON)) {
			if (leaf.view instanceof BeaconStudioView) {
				leaf.view.refresh();
			}
		}
	}

	async openStudio(
		targetView?: BeaconSettings['activeView'],
		targetSpaceId?: string,
		targetDashboardTabId?: string,
		options?: { statsOverview?: boolean; baseViewId?: string },
	): Promise<void> {
		let dirty = false;
		const wantStatsOverview = options?.statsOverview === true
			|| targetDashboardTabId === STATS_OVERVIEW_TAB_ID;
		const explicitStatsOverview: boolean | undefined = wantStatsOverview
			? true
			: (options?.statsOverview === false || targetView === 'dashboard' || Boolean(targetDashboardTabId))
				? false
				: undefined;

		if (targetSpaceId) {
			this.settings.activeSpaceId = targetSpaceId;
			dirty = true;
		}
		if (targetDashboardTabId && targetDashboardTabId !== STATS_OVERVIEW_TAB_ID) {
			const sp = this.settings.spaces.find(s => s.id === this.settings.activeSpaceId);
			if (sp) {
				sp.activeDashboardTabId = targetDashboardTabId;
				dirty = true;
			}
		}
		if (options?.baseViewId) {
			const sp = this.settings.spaces.find(s => s.id === this.settings.activeSpaceId);
			if (sp && sp.baseViews.some(v => v.id === options.baseViewId)) {
				sp.activeBaseViewId = options.baseViewId;
				dirty = true;
			}
		}
		if (targetView) {
			this.settings.activeView = targetView;
			dirty = true;
		}
		if (dirty) await this.saveSettings(false);

		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_BEACON);
		if (existing.length > 0) {
			this.app.workspace.setActiveLeaf(existing[0], { focus: true });
			if (existing[0].view instanceof BeaconStudioView) {
				const view = existing[0].view;
				if (targetView || targetSpaceId || targetDashboardTabId || explicitStatsOverview !== undefined || options?.baseViewId) {
					view.openTarget({
						view: targetView,
						spaceId: targetSpaceId,
						dashboardTabId: targetDashboardTabId,
						statsOverview: explicitStatsOverview,
						baseViewId: options?.baseViewId,
					});
				} else if (dirty) {
					view.refresh();
				}
			}
			return;
		}
		const leaf = this.app.workspace.getLeaf(false);
		await leaf.setViewState({ type: VIEW_TYPE_BEACON, active: true });
		if (explicitStatsOverview !== undefined && leaf.view instanceof BeaconStudioView) {
			leaf.view.setStatsOverviewMode(explicitStatsOverview);
		}
	}

	private getActiveBeaconLeaf() {
		const active = this.app.workspace.getActiveViewOfType(BeaconStudioView);
		if (active) return active.leaf;
		return this.app.workspace.getLeavesOfType(VIEW_TYPE_BEACON)[0];
	}

	async openStudioRecord(space: SpaceConfig, records: VaultRecord[], filePath: string): Promise<void> {
		await this.openStudio(undefined, space.id);
		const leaf = this.getActiveBeaconLeaf();
		if (leaf?.view instanceof BeaconStudioView) {
			leaf.view.openRecordInspector(space, records, filePath);
		}
	}

	async openStudioAddonView(
		addonViewId: string,
		params?: Record<string, string>,
		drilldownFilter?: DrilldownFilter | null,
	): Promise<void> {
		await this.openStudio();
		const leaf = this.getActiveBeaconLeaf();
		if (leaf?.view instanceof BeaconStudioView) {
			leaf.view.openAddonView(addonViewId, params, drilldownFilter);
		}
	}

	async openStudioAddonSettings(addonId?: string): Promise<void> {
		await this.openStudio();
		const leaf = this.getActiveBeaconLeaf();
		if (leaf?.view instanceof BeaconStudioView) {
			leaf.view.openAddonSettings(addonId);
		}
	}
}
