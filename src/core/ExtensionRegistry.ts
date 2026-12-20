import type {
	AddonUserConfig,
	CanvasBackgroundConfig,
	DrilldownFilter,
	LocaleCode,
	PropertyDescriptor,
	PropertyType,
	ResolvedThemeMode,
	SpaceConfig,
	StudioViewMode,
	TimeScope,
	VaultRecord,
	WidgetConfig,
	WidgetRuleSpec,
	WidgetSpan,
} from '../types';
import {
	attachBatchLoader,
	attachEditorialSuggester,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialSlider,
	createEditorialToggle,
	createIcon,
	renderPaginationBar,
	setButtonContent,
} from '../ui/primitives';
import type { SharedCollectionViewOptions } from '../views/records/CollectionViewHost';

export interface BeaconThemeSnapshot {
	mode: ResolvedThemeMode;
	accentHex: string;
	locale: LocaleCode;
	background: CanvasBackgroundConfig;
}

/** Shared Beacon Editorial UI kit exposed to addons via `api.ui` so addons inherit 1:1 native styling. */
export interface BeaconSharedUI {
	createDropdown: typeof createEditorialDropdown;
	createSegmented: typeof createEditorialSegmented;
	createToggle: typeof createEditorialToggle;
	createSlider: typeof createEditorialSlider;
	createPopover: typeof createAnchoredPopover;
	closePopoverForHost: typeof closePopoverForHost;
	attachSuggester: typeof attachEditorialSuggester;
	createIcon: typeof createIcon;
	setButtonContent: typeof setButtonContent;
	renderCollectionView: (opts: SharedCollectionViewOptions) => () => void;
	renderPaginationBar: typeof renderPaginationBar;
	attachBatchLoader: typeof attachBatchLoader;
	getListPaginationConfig: () => { mode: 'scroll' | 'pagination'; pageSize: number };
}

export interface BeaconAddonSettingsContext {
	container: HTMLElement;
	ui: BeaconSharedUI;
	spaces: SpaceConfig[];
	linkedSpaceIds: string[];
}

export interface BeaconAddonManifest {
	id: string;
	name: string;
	version: string;
	description: string;
	icon?: string;
	getStatusText?: () => string;
	/** Default Space matcher used before the user explicitly configures Linked Spaces in Settings -> Addons. */
	defaultMatchesSpace?: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	/** Renders addon-specific settings inside Beacon's Settings -> Addons detail card. */
	renderSettings?: (ctx: BeaconAddonSettingsContext) => (() => void) | void;
}

export interface BeaconSpaceViewContext {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	ui: BeaconSharedUI;
	params?: Record<string, string>;
	drilldownFilter?: DrilldownFilter | null;
	onClearDrilldown: () => void;
	onOpenInspector: (filePath: string, poolPaths?: string[]) => void;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenAddonSettings: (addonId?: string) => void;
	onRefreshStudio: () => void;
	/** Renders a Space's Stats Dashboard Tab inline inside the addon's own host container. */
	renderStatsTab?: (container: HTMLElement, dashboardTabId: string) => boolean;
}

export interface BeaconSpaceViewExtension {
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	icon: string;
	subtitle?: string;
	getBadge?: (space: SpaceConfig, records: VaultRecord[]) => string | null;
	matchesSpace: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	/** Optional right-aligned actions mounted inside Beacon's shared Addon Shell sub-nav bar. */
	renderHeaderActions?: (container: HTMLElement, ctx: BeaconSpaceViewContext) => (() => void) | void;
	/** Optional minimal utility icon button(s) mounted in Beacon's Top Bar right to the left of the Profile Avatar. */
	renderTopBarActions?: (container: HTMLElement, ctx: BeaconSpaceViewContext) => (() => void) | void;
	render: (ctx: BeaconSpaceViewContext) => (() => void) | void;
}

export interface BeaconAddonWidgetContext {
	container: HTMLElement;
	studioRoot?: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	config: WidgetConfig;
	year: number;
	month: number;
	timeScope: TimeScope;
	onOpenInspector?: (filePath: string) => void;
	onNavigateAddonView?: (addonViewId: string, params?: Record<string, string>) => void;
}

export interface BeaconWidgetExtension {
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	description: string;
	icon: string;
	allowedSpans: WidgetSpan[];
	defaultSpan: WidgetSpan;
	heightTier: 'compact' | 'standard';
	matchesSpace: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	render: (ctx: BeaconAddonWidgetContext) => void;
}

export interface BeaconIndexMetricExtension {
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	description: string;
	icon?: string;
	matchesSpace?: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	compute: (ctx: { space: SpaceConfig; records: VaultRecord[] }) => {
		display: string;
		sub?: string;
		accent?: boolean;
	};
	onClick?: (ctx: {
		space: SpaceConfig;
		openAddonView: (addonViewId: string, params?: Record<string, string>, drilldownFilter?: DrilldownFilter | null) => void;
	}) => void;
}

export interface BeaconInspectorSectionContext {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	record: VaultRecord;
	schema: PropertyDescriptor[];
	ui: BeaconSharedUI;
	onRecordMutated: () => void;
}

export interface BeaconInspectorExtension {
	id: string;
	addonId: string;
	addonName: string;
	/** Where to mount inside Side Inspector: 'body' (default full-width section) or 'hero' (bottom-right Hero corner badges). */
	slot?: 'body' | 'hero';
	matchesRecord: (record: VaultRecord, space: SpaceConfig) => boolean;
	render: (ctx: BeaconInspectorSectionContext) => (() => void) | void;
}

export interface BeaconRecordFieldSpec {
	key: string;
	type: PropertyType;
	label?: string;
}

/**
 * Virtual read-only record fields provided by a Beacon addon (never written to note YAML).
 * Automatically available in all built-in Beacon Widgets (Histogram, Distribution, Progress,
 * Ranking, Cross-Tab, KPI, Index Strip) and Library Filter/Sort/Group/Properties!
 */
export interface BeaconRecordFieldsExtension {
	id: string;
	addonId: string;
	addonName: string;
	fields: BeaconRecordFieldSpec[];
	matchesSpace?: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	resolve: (record: VaultRecord, space: SpaceConfig) => Record<string, unknown> | null;
}

export interface BeaconExtensionAPI {
	readonly version: number;
	readonly ui: BeaconSharedUI;
	registerAddon: (manifest: BeaconAddonManifest) => () => void;
	registerSpaceView: (ext: BeaconSpaceViewExtension) => () => void;
	registerWidgetType: (ext: BeaconWidgetExtension) => () => void;
	registerIndexMetric: (ext: BeaconIndexMetricExtension) => () => void;
	registerInspectorSection: (ext: BeaconInspectorExtension) => () => void;
	registerRecordFields: (ext: BeaconRecordFieldsExtension) => () => void;
	getTheme: () => BeaconThemeSnapshot;
	onThemeChange: (cb: (theme: BeaconThemeSnapshot) => void) => () => void;
	openAddonView: (addonViewId: string, params?: Record<string, string>, drilldownFilter?: DrilldownFilter | null) => void;
	openAddonSettings: (addonId?: string) => void;
	openStatsTab?: (spaceId: string, dashboardTabId?: string) => void;
	notifyDataChanged: () => void;
}

/**
 * 100% domain-agnostic Extension Registry powering Beacon's opt-in Addon API.
 * Enforces Beacon-owned Enable/Disable & Linked Spaces configuration centrally.
 * When zero addons are registered, every query returns empty arrays and Beacon renders zero addon chrome.
 */
class BeaconExtensionRegistry {
	private addons = new Map<string, BeaconAddonManifest>();
	private spaceViews = new Map<string, BeaconSpaceViewExtension>();
	private widgets = new Map<string, BeaconWidgetExtension>();
	private indexMetrics = new Map<string, BeaconIndexMetricExtension>();
	private inspectorSections = new Map<string, BeaconInspectorExtension>();
	private recordFields = new Map<string, BeaconRecordFieldsExtension>();
	private changeListeners = new Set<() => void>();
	private themeListeners = new Set<(theme: BeaconThemeSnapshot) => void>();

	private themeGetter: () => BeaconThemeSnapshot = () => ({
		mode: 'dark',
		accentHex: '#627CF4',
		locale: 'en',
		background: { mode: 'default', colorA: '#3A231B', colorB: '#192938', style: 'top-glow', intensity: 0.35 },
	});
	private addonConfigGetter: (addonId: string) => AddonUserConfig | undefined = () => undefined;
	private openAddonHandler: (addonViewId: string, params?: Record<string, string>, drilldownFilter?: DrilldownFilter | null) => void = () => {};
	private openAddonSettingsHandler: (addonId?: string) => void = () => {};
	private openStatsTabHandler: (spaceId: string, dashboardTabId?: string) => void = () => {};
	private collectionViewRenderer: (opts: SharedCollectionViewOptions) => () => void = () => () => {};
	private listPaginationGetter: () => { mode: 'scroll' | 'pagination'; pageSize: number } = () => ({ mode: 'scroll', pageSize: 48 });

	readonly sharedUI: BeaconSharedUI = {
		createDropdown: createEditorialDropdown,
		createSegmented: createEditorialSegmented,
		createToggle: createEditorialToggle,
		createSlider: createEditorialSlider,
		createPopover: createAnchoredPopover,
		closePopoverForHost,
		attachSuggester: attachEditorialSuggester,
		createIcon,
		setButtonContent,
		renderCollectionView: (opts) => this.collectionViewRenderer(opts),
		renderPaginationBar,
		attachBatchLoader,
		getListPaginationConfig: () => this.listPaginationGetter(),
	};

	configureHost(opts: {
		getTheme: () => BeaconThemeSnapshot;
		getAddonConfig: (addonId: string) => AddonUserConfig | undefined;
		openAddonView: (addonViewId: string, params?: Record<string, string>, drilldownFilter?: DrilldownFilter | null) => void;
		openAddonSettings: (addonId?: string) => void;
		openStatsTab?: (spaceId: string, dashboardTabId?: string) => void;
		renderCollectionView: (opts: SharedCollectionViewOptions) => () => void;
		getListPaginationConfig?: () => { mode: 'scroll' | 'pagination'; pageSize: number };
	}): void {
		this.themeGetter = opts.getTheme;
		this.addonConfigGetter = opts.getAddonConfig;
		this.openAddonHandler = opts.openAddonView;
		this.openAddonSettingsHandler = opts.openAddonSettings;
		if (opts.getListPaginationConfig) this.listPaginationGetter = opts.getListPaginationConfig;
		if (opts.openStatsTab) this.openStatsTabHandler = opts.openStatsTab;
		this.collectionViewRenderer = opts.renderCollectionView;
	}

	createPublicAPI(): BeaconExtensionAPI {
		return {
			version: 2,
			ui: this.sharedUI,
			registerAddon: (manifest) => {
				this.addons.set(manifest.id, manifest);
				this.emitChange();
				return () => {
					if (this.addons.delete(manifest.id)) this.emitChange();
				};
			},
			registerSpaceView: (ext) => {
				this.spaceViews.set(ext.id, ext);
				this.emitChange();
				return () => {
					if (this.spaceViews.delete(ext.id)) this.emitChange();
				};
			},
			registerWidgetType: (ext) => {
				this.widgets.set(ext.id, ext);
				this.emitChange();
				return () => {
					if (this.widgets.delete(ext.id)) this.emitChange();
				};
			},
			registerIndexMetric: (ext) => {
				this.indexMetrics.set(ext.id, ext);
				this.emitChange();
				return () => {
					if (this.indexMetrics.delete(ext.id)) this.emitChange();
				};
			},
			registerInspectorSection: (ext) => {
				this.inspectorSections.set(ext.id, ext);
				this.emitChange();
				return () => {
					if (this.inspectorSections.delete(ext.id)) this.emitChange();
				};
			},
			registerRecordFields: (ext) => {
				this.recordFields.set(ext.id, ext);
				this.emitChange();
				return () => {
					if (this.recordFields.delete(ext.id)) this.emitChange();
				};
			},
			getTheme: () => this.themeGetter(),
			onThemeChange: (cb) => {
				this.themeListeners.add(cb);
				return () => { this.themeListeners.delete(cb); };
			},
			openAddonView: (addonViewId, params, drilldownFilter) => this.openAddonHandler(addonViewId, params, drilldownFilter),
			openAddonSettings: (addonId) => this.openAddonSettingsHandler(addonId),
			openStatsTab: (spaceId, dashboardTabId) => this.openStatsTabHandler(spaceId, dashboardTabId),
			notifyDataChanged: () => this.emitChange(),
		};
	}

	onChange(cb: () => void): () => void {
		this.changeListeners.add(cb);
		return () => { this.changeListeners.delete(cb); };
	}

	emitChange(): void {
		for (const cb of [...this.changeListeners]) {
			try { cb(); } catch { /* isolate listener failure */ }
		}
	}

	emitThemeChange(): void {
		const snap = this.themeGetter();
		for (const cb of [...this.themeListeners]) {
			try { cb(snap); } catch { /* isolate addon theme callback */ }
		}
	}

	getAddons(): BeaconAddonManifest[] {
		return Array.from(this.addons.values());
	}

	getAddonById(id: string | null | undefined): BeaconAddonManifest | undefined {
		return id ? this.addons.get(id) : undefined;
	}

	hasAnyAddons(): boolean {
		return this.addons.size > 0 || this.spaceViews.size > 0 || this.widgets.size > 0 || this.indexMetrics.size > 0;
	}

	isAddonEnabled(addonId: string): boolean {
		const cfg = this.addonConfigGetter(addonId);
		return cfg ? cfg.enabled !== false : true;
	}

	/**
	 * Central Beacon-owned Space resolution for any addon:
	 * 1. If disabled in Beacon Settings -> Addons: returns false everywhere.
	 * 2. If user explicitly configured Linked Spaces: strictly honors linkedSpaceIds.
	 * 3. Otherwise falls back to addon's defaultMatchesSpace or extension-level matcher.
	 */
	isAddonActiveForSpace(
		addonId: string,
		space: SpaceConfig,
		records: VaultRecord[],
		fallbackMatcher?: (space: SpaceConfig, records: VaultRecord[]) => boolean,
	): boolean {
		if (!this.isAddonEnabled(addonId)) return false;
		const cfg = this.addonConfigGetter(addonId);
		if (Array.isArray(cfg?.linkedSpaceIds)) {
			return cfg.linkedSpaceIds.includes(space.id);
		}
		const manifest = this.addons.get(addonId);
		try {
			if (manifest?.defaultMatchesSpace) return manifest.defaultMatchesSpace(space, records);
			if (fallbackMatcher) return fallbackMatcher(space, records);
		} catch {
			return false;
		}
		return true;
	}

	getSpaceViewsFor(space: SpaceConfig | null, records: VaultRecord[]): BeaconSpaceViewExtension[] {
		if (!space || this.spaceViews.size === 0) return [];
		const out: BeaconSpaceViewExtension[] = [];
		for (const ext of this.spaceViews.values()) {
			if (this.isAddonActiveForSpace(ext.addonId, space, records, ext.matchesSpace)) {
				out.push(ext);
			}
		}
		return out;
	}

	/** Groups active Space Views by Addon so top-bar menus and the Addon Shell scale cleanly across many addons. */
	getAddonsWithSpaceViewsFor(
		space: SpaceConfig | null,
		records: VaultRecord[],
	): { addonId: string; addonName: string; views: BeaconSpaceViewExtension[] }[] {
		const views = this.getSpaceViewsFor(space, records);
		if (!views.length) return [];
		const byAddon = new Map<string, { addonId: string; addonName: string; views: BeaconSpaceViewExtension[] }>();
		for (const v of views) {
			const manifest = this.addons.get(v.addonId);
			let group = byAddon.get(v.addonId);
			if (!group) {
				group = {
					addonId: v.addonId,
					addonName: manifest?.name || v.addonName,
					views: [],
				};
				byAddon.set(v.addonId, group);
			}
			group.views.push(v);
		}
		return Array.from(byAddon.values());
	}

	getSpaceViewById(id: string | null | undefined): BeaconSpaceViewExtension | undefined {
		return id ? this.spaceViews.get(id) : undefined;
	}

	getWidgetsFor(space: SpaceConfig | null, records: VaultRecord[]): BeaconWidgetExtension[] {
		if (!space || this.widgets.size === 0) return [];
		const out: BeaconWidgetExtension[] = [];
		for (const ext of this.widgets.values()) {
			if (this.isAddonActiveForSpace(ext.addonId, space, records, ext.matchesSpace)) {
				out.push(ext);
			}
		}
		return out;
	}

	getWidgetById(type: string): BeaconWidgetExtension | undefined {
		const ext = this.widgets.get(type);
		if (!ext || !this.isAddonEnabled(ext.addonId)) return undefined;
		return ext;
	}

	getWidgetRule(type: string): WidgetRuleSpec | undefined {
		const ext = this.widgets.get(type);
		if (!ext) return undefined;
		return {
			type: ext.id as WidgetRuleSpec['type'],
			allowedSpans: ext.allowedSpans,
			defaultSpan: ext.defaultSpan,
			heightTier: ext.heightTier,
			compatibleTypes: ['schema'],
		};
	}

	getIndexMetricsFor(space: SpaceConfig | null, records: VaultRecord[]): BeaconIndexMetricExtension[] {
		if (!space || this.indexMetrics.size === 0) return [];
		const out: BeaconIndexMetricExtension[] = [];
		for (const ext of this.indexMetrics.values()) {
			if (this.isAddonActiveForSpace(ext.addonId, space, records, ext.matchesSpace)) {
				out.push(ext);
			}
		}
		return out;
	}

	getIndexMetricById(id: string | null | undefined): BeaconIndexMetricExtension | undefined {
		if (!id) return undefined;
		const ext = this.indexMetrics.get(id);
		if (!ext || !this.isAddonEnabled(ext.addonId)) return undefined;
		return ext;
	}

	getInspectorSectionsFor(record: VaultRecord, space: SpaceConfig, spaceRecords?: VaultRecord[]): BeaconInspectorExtension[] {
		if (this.inspectorSections.size === 0) return [];
		const out: BeaconInspectorExtension[] = [];
		for (const ext of this.inspectorSections.values()) {
			if (!this.isAddonEnabled(ext.addonId)) continue;
			const cfg = this.addonConfigGetter(ext.addonId);
			if (Array.isArray(cfg?.linkedSpaceIds) && !cfg.linkedSpaceIds.includes(space.id)) {
				continue;
			}
			const manifest = this.addons.get(ext.addonId);
			if (!Array.isArray(cfg?.linkedSpaceIds) && manifest?.defaultMatchesSpace && spaceRecords) {
				try {
					if (!manifest.defaultMatchesSpace(space, spaceRecords)) continue;
				} catch {
					continue;
				}
			}
			try {
				if (ext.matchesRecord(record, space)) out.push(ext);
			} catch { /* ignore faulty addon matcher */ }
		}
		return out;
	}

	getRecordFieldsFor(space: SpaceConfig | null, records: VaultRecord[]): BeaconRecordFieldsExtension[] {
		if (!space || this.recordFields.size === 0) return [];
		const out: BeaconRecordFieldsExtension[] = [];
		for (const ext of this.recordFields.values()) {
			if (this.isAddonActiveForSpace(ext.addonId, space, records, ext.matchesSpace)) {
				out.push(ext);
			}
		}
		return out;
	}

	isAddonFieldKey(key: string): boolean {
		for (const ext of this.recordFields.values()) {
			if (ext.fields.some(f => f.key === key)) return true;
		}
		return false;
	}

	openAddonView(addonViewId: string, params?: Record<string, string>, drilldownFilter?: DrilldownFilter | null): void {
		this.openAddonHandler(addonViewId, params, drilldownFilter);
	}

	openAddonSettings(addonId?: string): void {
		this.openAddonSettingsHandler(addonId);
	}

	clearAll(): void {
		this.addons.clear();
		this.spaceViews.clear();
		this.widgets.clear();
		this.indexMetrics.clear();
		this.inspectorSections.clear();
		this.recordFields.clear();
		this.changeListeners.clear();
		this.themeListeners.clear();
		this.addonConfigGetter = () => undefined;
	}
}

export const beaconExtensions = new BeaconExtensionRegistry();
