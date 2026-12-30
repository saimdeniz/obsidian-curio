import { Plugin, type TAbstractFile } from 'obsidian';
import './styles/index.css';
import { DEFAULT_BACKGROUND, DEFAULT_SETTINGS, type CurioSettings, type DrilldownFilter, type SpaceConfig, type VaultRecord } from './types';
import { IMAGE_EXT_RE, SpaceIndex } from './core/SpaceIndex';
import { resolveThemeMode } from './core/ColorEngine';
import { curioExtensions, type CurioExtensionAPI } from './core/ExtensionRegistry';
import { renderSharedCollectionView } from './views/records/CollectionViewHost';
import { renderCoverStudioOverlays } from './ui/CoverStudioRenderer';
import { setLocale, t } from './i18n';
import { CurioStudioView, VIEW_TYPE_CURIO } from './views/CurioStudioView';
import { STATS_OVERVIEW_TAB_ID } from './views/dashboard/CrossSpaceOverview';
import { CurioSettingTab } from './settings/CurioSettingTab';
import { CurioQuickSwitcherModal } from './ui/QuickSwitcherModal';
import { clearShelfThumbCache, invalidateShelfThumbByPath } from './core/ShelfThumbCache';
import { destroyAllPopoverListeners, destroyChartTooltip } from './ui/primitives';

export default class CurioPlugin extends Plugin {
	settings: CurioSettings = { ...DEFAULT_SETTINGS };
	spaceIndex!: SpaceIndex;
	readonly api: CurioExtensionAPI = curioExtensions.createPublicAPI();
	private refreshTimer: number | null = null;
	private saveQueue: Promise<void> = Promise.resolve();
	private lastLocalSaveAt = 0;

	async onload(): Promise<void> {
		this.spaceIndex = new SpaceIndex(this.app);
		await this.loadSettings();
		setLocale(this.settings.locale);

		curioExtensions.configureHost({
			app: this.app,
			spaceIndex: this.spaceIndex,
			getMediaFolder: () => this.settings.profile?.mediaFolder,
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
			renderCoverStudioOverlays: (mediaEl, rec, space) => renderCoverStudioOverlays(mediaEl, rec, space, this.spaceIndex),
		});

		// Invalidate SpaceIndex records (preserving hot cover imageSrcCache) only when addon virtual fields or data change
		curioExtensions.onChange((affectsRecordFields) => {
			if (affectsRecordFields) {
				this.spaceIndex.invalidateRecordsOnly();
			}
		});

		this.registerView(VIEW_TYPE_CURIO, leaf => new CurioStudioView(leaf, this));

		this.addRibbonIcon('compass', t('app_name'), () => {
			void this.openStudio();
		});

		this.addCommand({
			id: 'open-studio',
			name: t('cmd_open_studio'),
			callback: () => void this.openStudio(),
		});

		this.addCommand({
			id: 'quick-switch',
			name: t('cmd_quick_switch'),
			callback: () => {
				new CurioQuickSwitcherModal(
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
			id: 'quick-search',
			name: t('cmd_quick_search'),
			callback: async () => {
				const existing = this.getActiveCurioLeaf();
				if (existing?.view instanceof CurioStudioView) {
					this.app.workspace.setActiveLeaf(existing, { focus: true });
					existing.view.openQuickSearch();
					return;
				}
				await this.openStudio();
				const leaf = this.getActiveCurioLeaf();
				if (leaf?.view instanceof CurioStudioView) {
					leaf.view.openQuickSearch();
				}
			},
		});

		this.addCommand({
			id: 'open-home',
			name: t('cmd_open_home'),
			callback: () => void this.openStudio('home'),
		});

		this.addCommand({
			id: 'open-profile',
			name: t('cmd_open_profile'),
			callback: () => void this.openStudio('profile'),
		});

		this.addCommand({
			id: 'open-dashboard',
			name: t('cmd_open_dashboard'),
			callback: () => void this.openStudio('dashboard'),
		});

		this.addCommand({
			id: 'open-stats-overview',
			name: t('cmd_open_stats_overview'),
			callback: () => void this.openStudio('dashboard', undefined, undefined, { statsOverview: true }),
		});

		this.addCommand({
			id: 'open-records',
			name: t('cmd_open_library'),
			callback: () => void this.openStudio('records'),
		});

		this.addCommand({
			id: 'open-calendar',
			name: t('cmd_open_calendar'),
			callback: () => void this.openStudio('calendar'),
		});

		this.addCommand({
			id: 'open-diary',
			name: t('cmd_open_history'),
			callback: () => void this.openStudio('diary'),
		});

		this.addCommand({
			id: 'open-notes',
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
			id: 'open-shelves',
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
			id: 'open-settings',
			name: t('cmd_open_settings'),
			callback: () => void this.openStudio('settings'),
		});

		this.addCommand({
			id: 'toggle-edit-mode',
			name: t('cmd_toggle_edit'),
			callback: () => {
				const leaf = this.getActiveCurioLeaf();
				if (leaf?.view instanceof CurioStudioView) {
					this.app.workspace.setActiveLeaf(leaf, { focus: true });
					leaf.view.toggleEditMode();
				}
			},
		});

		this.addCommand({
			id: 'pick-random',
			name: t('cmd_pick_random'),
			callback: async () => {
				await this.openStudio('records');
				const leaf = this.getActiveCurioLeaf();
				if (leaf?.view instanceof CurioStudioView) {
					leaf.view.pickRandomRecord();
				}
			},
		});

		this.addCommand({
			id: 'jump-today',
			name: t('cmd_jump_today'),
			callback: () => {
				const leaf = this.getActiveCurioLeaf();
				if (leaf?.view instanceof CurioStudioView) {
					leaf.view.jumpToToday();
				}
			},
		});

		this.addCommand({
			id: 'period-prev',
			name: t('cmd_period_prev'),
			callback: () => {
				const leaf = this.getActiveCurioLeaf();
				if (leaf?.view instanceof CurioStudioView) {
					leaf.view.stepActivePeriod(-1);
				}
			},
		});

		this.addCommand({
			id: 'period-next',
			name: t('cmd_period_next'),
			callback: () => {
				const leaf = this.getActiveCurioLeaf();
				if (leaf?.view instanceof CurioStudioView) {
					leaf.view.stepActivePeriod(1);
				}
			},
		});

		this.addSettingTab(new CurioSettingTab(this.app, this));

		// Live cache invalidation on vault / metadata updates (incremental O(1) patch + adaptive burst debounce)
		let burstCount = 0;
		let lastBurstAt = 0;
		const scheduleFileRefresh = (
			file?: TAbstractFile,
			oldPath?: string,
			kind: 'changed' | 'create' | 'delete' | 'rename' = 'changed',
		) => {
			const status = this.spaceIndex.handleFileChange(file, oldPath, kind);
			if (status !== 'changed') return;
			const now = Date.now();
			burstCount = (now - lastBurstAt < 1600) ? burstCount + 1 : 1;
			lastBurstAt = now;
			const delayMs = burstCount >= 4 ? 2500 : 1200;
			if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
			this.refreshTimer = window.setTimeout(() => {
				this.refreshTimer = null;
				burstCount = 0;
				for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CURIO)) {
					if (leaf.view instanceof CurioStudioView) {
						leaf.view.requestExternalRefresh();
					}
				}
			}, delayMs);
		};

		this.registerEvent(this.app.workspace.on('css-change', () => {
			if (this.settings.themeMode === 'system') {
				this.refreshLiveTheme();
			}
		}));
		this.registerEvent(this.app.metadataCache.on('changed', file => scheduleFileRefresh(file, undefined, 'changed')));
		this.registerEvent(this.app.vault.on('modify', file => {
			if (!IMAGE_EXT_RE.test(file.path)) return;
			invalidateShelfThumbByPath(file.path);
			scheduleFileRefresh(file, undefined, 'changed');
		}));
		this.registerEvent(this.app.vault.on('create', file => {
			if (IMAGE_EXT_RE.test(file.path)) invalidateShelfThumbByPath(file.path);
			scheduleFileRefresh(file, undefined, 'create');
		}));
		this.registerEvent(this.app.vault.on('delete', file => {
			if (IMAGE_EXT_RE.test(file.path)) invalidateShelfThumbByPath(file.path);
			scheduleFileRefresh(file, undefined, 'delete');
		}));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			if (IMAGE_EXT_RE.test(oldPath)) invalidateShelfThumbByPath(oldPath);
			if (IMAGE_EXT_RE.test(file.path)) invalidateShelfThumbByPath(file.path);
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
			scheduleFileRefresh(file, oldPath, 'rename');
		}));

		this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
			if (leaf?.view instanceof CurioStudioView) {
				leaf.view.flushPendingRefresh();
			}
		}));

		if (typeof window !== 'undefined') {
			window.dispatchEvent(new CustomEvent('curio:api-ready', { detail: this.api }));
		}
	}

	onunload(): void {
		if (this.refreshTimer) {
			window.clearTimeout(this.refreshTimer);
			this.refreshTimer = null;
		}
		curioExtensions.clearAll();
		clearShelfThumbCache();
		destroyAllPopoverListeners();
		destroyChartTooltip();
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as Partial<CurioSettings> | null;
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
			this.lastLocalSaveAt = Date.now();
			await this.saveData(this.settings);
			this.lastLocalSaveAt = Date.now();
			setLocale(this.settings.locale);
			if (fullRefresh) {
				this.refreshOpenViews();
			}
		};
		const next = this.saveQueue.then(run, run);
		this.saveQueue = next.catch(() => undefined);
		return next;
	}

	/** Reloads data.json when synced externally (e.g. DropSync, Obsidian Sync, Syncthing, iCloud). */
	async onExternalSettingsChange(): Promise<void> {
		await this.saveQueue;
		if (Date.now() - this.lastLocalSaveAt < 800) return;
		await this.loadSettings();
		setLocale(this.settings.locale);
		this.spaceIndex.invalidate();
		this.refreshLiveTheme();
		this.refreshOpenViews();
		curioExtensions.emitChange(true);
	}

	refreshLiveTheme(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CURIO)) {
			if (leaf.view instanceof CurioStudioView) {
				leaf.view.applyLiveTheme();
			}
		}
		curioExtensions.emitThemeChange();
	}

	refreshOpenViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CURIO)) {
			if (leaf.view instanceof CurioStudioView) {
				leaf.view.refresh();
			}
		}
	}

	async openStudio(
		targetView?: CurioSettings['activeView'],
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

		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_CURIO);
		if (existing.length > 0) {
			this.app.workspace.setActiveLeaf(existing[0], { focus: true });
			if (existing[0].view instanceof CurioStudioView) {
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
		await leaf.setViewState({ type: VIEW_TYPE_CURIO, active: true });
		if (explicitStatsOverview !== undefined && leaf.view instanceof CurioStudioView) {
			leaf.view.setStatsOverviewMode(explicitStatsOverview);
		}
	}

	private getActiveCurioLeaf() {
		const active = this.app.workspace.getActiveViewOfType(CurioStudioView);
		if (active) return active.leaf;
		return this.app.workspace.getLeavesOfType(VIEW_TYPE_CURIO)[0];
	}

	async openStudioRecord(space: SpaceConfig, records: VaultRecord[], filePath: string): Promise<void> {
		await this.openStudio(undefined, space.id);
		const leaf = this.getActiveCurioLeaf();
		if (leaf?.view instanceof CurioStudioView) {
			leaf.view.openRecordInspector(space, records, filePath);
		}
	}

	async openStudioAddonView(
		addonViewId: string,
		params?: Record<string, string>,
		drilldownFilter?: DrilldownFilter | null,
	): Promise<void> {
		await this.openStudio();
		const leaf = this.getActiveCurioLeaf();
		if (leaf?.view instanceof CurioStudioView) {
			leaf.view.openAddonView(addonViewId, params, drilldownFilter);
		}
	}

	async openStudioAddonSettings(addonId?: string): Promise<void> {
		await this.openStudio();
		const leaf = this.getActiveCurioLeaf();
		if (leaf?.view instanceof CurioStudioView) {
			leaf.view.openAddonSettings(addonId);
		}
	}
}
