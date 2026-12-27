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
	ThemeMode,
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
	createCompactUtilButton,
	createCompactUtilMenuButton,
	createCompactUtilRow,
	createCompactUtilSearch,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialSlider,
	createEditorialToggle,
	createIcon,
	createVirtualList,
	openCompactUtilMenu,
	openVaultMediaUpload,
	renderCallout,
	renderEmptyState,
	renderKpiStrip,
	renderPaginationBar,
	renderStyledBadge,
	renderValueVisualsEditor,
	renderVirtualPosterGrid,
	renderVisualStylePicker,
	setButtonContent,
	type CurioVisualStyle,
	type StyledBadgeOptions,
	type ValueVisualsEditorOptions,
	type VisualStylePickerOptions,
} from '../ui/primitives';
import { createEditorialModal } from '../ui/primitives/ModalShell';
import { renderPageHeroBand } from '../ui/PageHeroBand';
import { renderLucideIconPicker } from '../settings/spaces/CoverIconPicker';
import { TFile, type App } from 'obsidian';
import type { SpaceIndex } from './SpaceIndex';
import type { SharedCollectionViewOptions } from '../views/records/CollectionViewHost';

export type { CurioVisualStyle };

export interface CurioSettingsRowOptions {
	parent: HTMLElement;
	icon: string;
	activeIcon?: boolean;
	title: string;
	desc?: string;
	anchor?: string;
	withSubpanel?: boolean;
	disabled?: boolean;
}

export interface CurioSettingsRowHandle {
	root: HTMLElement;
	row: HTMLElement;
	iconTile: HTMLElement;
	copy: HTMLElement;
	titleEl: HTMLElement;
	ctrl: HTMLElement;
	subpanel: HTMLElement | null;
}

export interface CurioSettingsSubTabsOptions<T extends string = string> {
	parent: HTMLElement;
	activeId: T;
	tabs: { id: T; label: string; count?: string }[];
	onChange: (id: T) => void;
	cls?: string;
}

export interface CurioSharedSettingsUI {
	createSectionHead: (parent: HTMLElement, title: string, desc?: string) => { head: HTMLElement; right: HTMLElement };
	createGroup: (parent: HTMLElement, opts?: { padded?: boolean; cls?: string }) => HTMLElement;
	createRow: (opts: CurioSettingsRowOptions) => CurioSettingsRowHandle;
	createSubTabs: <T extends string = string>(opts: CurioSettingsSubTabsOptions<T>) => HTMLElement;
}

export interface CurioSharedUtilBarUI {
	createRow: typeof createCompactUtilRow;
	createSearch: typeof createCompactUtilSearch;
	createButton: typeof createCompactUtilButton;
	createMenuButton: typeof createCompactUtilMenuButton;
	openMenu: typeof openCompactUtilMenu;
}

export interface CurioSharedVisualsUI {
	renderIconPicker: typeof renderLucideIconPicker;
	renderVisualStylePicker: (
		opts: Omit<VisualStylePickerOptions, 'app' | 'spaceIndex' | 'mediaFolder' | 'themeMode'> & {
			app?: App;
			spaceIndex?: SpaceIndex;
			mediaFolder?: string;
			themeMode?: ThemeMode;
		},
	) => void;
	renderValueVisualsEditor: (
		opts: Omit<ValueVisualsEditorOptions, 'app' | 'spaceIndex' | 'mediaFolder' | 'themeMode'> & {
			app?: App;
			spaceIndex?: SpaceIndex;
			mediaFolder?: string;
			themeMode?: ThemeMode;
		},
	) => void;
	renderStyledBadge: (
		parent: HTMLElement,
		opts: Omit<StyledBadgeOptions, 'app' | 'spaceIndex'> & { app?: App; spaceIndex?: SpaceIndex },
	) => HTMLElement;
}

export interface CurioSharedMediaUI {
	resolveImageSrc: (raw: unknown) => string | null;
	openImageUploader: (onUploaded: (vaultPath: string) => void | Promise<void>) => void;
}

function createAddonSettingsSectionHead(
	parent: HTMLElement,
	title: string,
	desc?: string,
): { head: HTMLElement; right: HTMLElement } {
	const head = parent.createDiv('bc-trakt-sec-head');
	const left = head.createDiv('bc-trakt-sec-head-l');
	left.createDiv({ text: title, cls: 'bc-trakt-sec-title' });
	if (desc) {
		left.createDiv({ text: desc, cls: 'bc-trakt-sec-desc' });
	}
	const right = head.createDiv('bc-trakt-sec-head-r');
	return { head, right };
}

function createAddonSettingsGroup(
	parent: HTMLElement,
	opts?: { padded?: boolean; cls?: string },
): HTMLElement {
	const classes = ['bc-trakt-group'];
	if (opts?.padded) classes.push('bc-trakt-group-pad');
	if (opts?.cls) classes.push(opts.cls);
	return parent.createDiv(classes.join(' '));
}

function createAddonSettingsRow(opts: CurioSettingsRowOptions): CurioSettingsRowHandle {
	const { parent, icon, activeIcon = false, title, desc, anchor, withSubpanel = false, disabled = false } = opts;
	const root = withSubpanel ? parent.createDiv('bc-trakt-row-wrap') : parent;
	const row = root.createDiv('bc-trakt-row');
	if (disabled) (withSubpanel ? root : row).classList.add('is-disabled');
	if (anchor) {
		(withSubpanel ? root : row).dataset.setAnchor = anchor;
	}

	const left = row.createDiv('bc-trakt-row-l');
	const iconTile = left.createSpan('bc-trakt-icon-tile');
	iconTile.dataset.active = String(activeIcon);
	createIcon(iconTile, icon, 15);

	const copy = left.createDiv('bc-trakt-row-copy');
	const titleEl = copy.createDiv({ text: title, cls: 'bc-trakt-row-title' });
	if (desc) {
		copy.createDiv({ text: desc, cls: 'bc-trakt-row-desc' });
	}

	const ctrl = row.createDiv('bc-trakt-row-ctrl');
	const subpanel = withSubpanel ? root.createDiv('bc-trakt-subpanel') : null;

	return {
		root: withSubpanel ? root : row,
		row,
		iconTile,
		copy,
		titleEl,
		ctrl,
		subpanel,
	};
}

function createAddonSettingsSubTabs<T extends string = string>(
	opts: CurioSettingsSubTabsOptions<T>,
): HTMLElement {
	const bar = opts.parent.createDiv(opts.cls ? `bc-space-utabs ${opts.cls}` : 'bc-space-utabs');
	for (const tab of opts.tabs) {
		const btn = bar.createEl('button', { type: 'button', cls: 'bc-space-utab' });
		btn.dataset.active = String(opts.activeId === tab.id);
		btn.createSpan({ text: tab.label });
		if (tab.count) {
			btn.createSpan({ text: tab.count, cls: 'bc-space-utab-cnt bc-mono' });
		}
		btn.onclick = () => {
			if (opts.activeId === tab.id) return;
			opts.onChange(tab.id);
		};
	}
	return bar;
}

export interface CurioThemeSnapshot {
	mode: ResolvedThemeMode;
	accentHex: string;
	locale: LocaleCode;
	background: CanvasBackgroundConfig;
}

/** Shared Curio Editorial UI kit exposed to addons via `api.ui` so addons inherit 1:1 native styling. */
export interface CurioSharedUI {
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
	renderCoverStudioOverlays: (mediaEl: HTMLElement, rec: VaultRecord, space: SpaceConfig) => void;
	// Curio Public Addon API v2 Tier 1
	renderPageHeroBand: typeof renderPageHeroBand;
	utilBar: CurioSharedUtilBarUI;
	renderKpiStrip: typeof renderKpiStrip;
	renderCallout: typeof renderCallout;
	renderEmptyState: typeof renderEmptyState;
	settings: CurioSharedSettingsUI;
	visuals: CurioSharedVisualsUI;
	media: CurioSharedMediaUI;
	createModal: typeof createEditorialModal;
	createVirtualList: typeof createVirtualList;
	renderVirtualPosterGrid: typeof renderVirtualPosterGrid;
}

export interface CurioAddonSettingsContext {
	container: HTMLElement;
	ui: CurioSharedUI;
	spaces: SpaceConfig[];
	linkedSpaceIds: string[];
	/** Optional Curio-provided mount callback so addons with sub-tabs can mount Curio's Linked Spaces card inside their primary sub-tab. */
	mountLinkedSpaces?: (parent: HTMLElement) => void;
}

export interface CurioAddonManifest {
	id: string;
	name: string;
	version: string;
	description: string;
	icon?: string;
	getStatusText?: () => string;
	/** Default Space matcher used before the user explicitly configures Linked Spaces in Settings -> Addons. */
	defaultMatchesSpace?: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	/** When true, pins this addon directly into the Space Archive Bar by default (user can override in Settings -> Addons). */
	defaultPinToArchiveBar?: boolean;
	/** Renders addon-specific settings inside Curio's Settings -> Addons detail card. */
	renderSettings?: (ctx: CurioAddonSettingsContext) => (() => void) | void;
}

export interface CurioSpaceViewContext {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	ui: CurioSharedUI;
	params?: Record<string, string>;
	drilldownFilter?: DrilldownFilter | null;
	onClearDrilldown: () => void;
	onOpenInspector: (filePath: string, poolPaths?: string[]) => void;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenAddonSettings: (addonId?: string) => void;
	onRefreshStudio: () => void;
	/** Pushes internal addon sub-navigation state into Curio's Back/Forward history stack without tearing down the pane. */
	onPushNavState?: (params: Record<string, string>) => void;
	/** Renders a Space's Stats Dashboard Tab inline inside the addon's own host container. */
	renderStatsTab?: (container: HTMLElement, dashboardTabId: string) => boolean;
}

export interface CurioSpaceViewExtension {
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	icon: string;
	subtitle?: string;
	getBadge?: (space: SpaceConfig, records: VaultRecord[]) => string | null;
	matchesSpace: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	/** Optional right-aligned actions mounted inside Curio's shared Addon Shell sub-nav bar. */
	renderHeaderActions?: (container: HTMLElement, ctx: CurioSpaceViewContext) => (() => void) | void;
	/** Optional minimal utility icon button(s) mounted in Curio's Top Bar right to the left of the Profile Avatar. */
	renderTopBarActions?: (container: HTMLElement, ctx: CurioSpaceViewContext) => (() => void) | void;
	render: (ctx: CurioSpaceViewContext) => (() => void) | void;
}

export interface CurioAddonWidgetContext {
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

export interface CurioWidgetExtension {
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
	render: (ctx: CurioAddonWidgetContext) => void;
}

export interface CurioIndexMetricExtension {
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

export interface CurioInspectorSectionContext {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	record: VaultRecord;
	schema: PropertyDescriptor[];
	ui: CurioSharedUI;
	onRecordMutated: () => void;
}

export interface CurioInspectorExtension {
	id: string;
	addonId: string;
	addonName: string;
	/** Optional muted subtitle rendered beside addonName in the collapsible card header (e.g. "STEAM & ITAD"). */
	subtitle?: string;
	/** Where to mount inside Side Inspector: 'body' (default full-width section) or 'hero' (bottom-right Hero corner badges). */
	slot?: 'body' | 'hero';
	matchesRecord: (record: VaultRecord, space: SpaceConfig) => boolean;
	/** Optional right-side header action buttons rendered inside the collapsible card header bar. */
	renderHeaderActions?: (container: HTMLElement, ctx: CurioInspectorSectionContext) => (() => void) | void;
	render: (ctx: CurioInspectorSectionContext) => (() => void) | void;
}

export interface CurioRecordFieldSpec {
	key: string;
	type: PropertyType;
	label?: string;
}

/**
 * Virtual read-only record fields provided by a Curio addon (never written to note YAML).
 * Automatically available in all built-in Curio Widgets (Histogram, Distribution, Progress,
 * Ranking, Cross-Tab, KPI, Index Strip) and Library Filter/Sort/Group/Properties!
 */
export interface CurioRecordFieldsExtension {
	id: string;
	addonId: string;
	addonName: string;
	fields: CurioRecordFieldSpec[];
	matchesSpace?: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	resolve: (record: VaultRecord, space: SpaceConfig) => Record<string, unknown> | null;
}

export interface CurioTopBarActionContext {
	container: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	activeView: StudioViewMode;
	ui: CurioSharedUI;
	onOpenAddonSettings: (addonId?: string) => void;
	onRefreshStudio: () => void;
}

/**
 * Global Top Bar utility action provided by a Curio addon (mounted across all views when matched).
 * Ideal for infrastructure/ingestion addons that operate on the active Space without needing a dedicated Addons tab.
 */
export interface CurioTopBarActionExtension {
	id: string;
	addonId: string;
	addonName: string;
	matchesSpace?: (space: SpaceConfig, records: VaultRecord[]) => boolean;
	render: (ctx: CurioTopBarActionContext) => (() => void) | void;
}

export type CurioActiveSelectionSource = 'library' | 'calendar' | 'list' | 'favorites' | 'ratings' | 'notes' | 'space';

export interface CurioActiveSelection {
	/** Human-readable description of the current view/filter, e.g. "Games · Library (Favorites)". */
	label: string;
	source: CurioActiveSelectionSource;
	spaceId: string;
	spaceName: string;
	/** Currently visible / filtered TFiles in this Curio view. */
	files: TFile[];
}

export interface CurioExtensionAPI {
	readonly version: number;
	readonly ui: CurioSharedUI;
	registerAddon: (manifest: CurioAddonManifest) => () => void;
	registerSpaceView: (ext: CurioSpaceViewExtension) => () => void;
	registerTopBarAction: (ext: CurioTopBarActionExtension) => () => void;
	registerWidgetType: (ext: CurioWidgetExtension) => () => void;
	registerIndexMetric: (ext: CurioIndexMetricExtension) => () => void;
	registerInspectorSection: (ext: CurioInspectorExtension) => () => void;
	registerRecordFields: (ext: CurioRecordFieldsExtension) => () => void;
	getTheme: () => CurioThemeSnapshot;
	onThemeChange: (cb: (theme: CurioThemeSnapshot) => void) => () => void;
	openAddonView: (addonViewId: string, params?: Record<string, string>, drilldownFilter?: DrilldownFilter | null) => void;
	openAddonSettings: (addonId?: string) => void;
	openStatsTab?: (spaceId: string, dashboardTabId?: string) => void;
	/** Returns the TFile currently open inside Curio's Side Inspector (or null when closed). */
	getInspectedFile: () => TFile | null;
	/** Returns the TFiles currently visible in Curio's active Space/Library/Collection view (or null when closed). */
	getActiveSelection: () => CurioActiveSelection | null;
	notifyDataChanged: () => void;
}

/**
 * 100% domain-agnostic Extension Registry powering Curio's opt-in Addon API.
 * Enforces Curio-owned Enable/Disable & Linked Spaces configuration centrally.
 * When zero addons are registered, every query returns empty arrays and Curio renders zero addon chrome.
 */
class CurioExtensionRegistry {
	private addons = new Map<string, CurioAddonManifest>();
	private spaceViews = new Map<string, CurioSpaceViewExtension>();
	private topBarActions = new Map<string, CurioTopBarActionExtension>();
	private widgets = new Map<string, CurioWidgetExtension>();
	private indexMetrics = new Map<string, CurioIndexMetricExtension>();
	private inspectorSections = new Map<string, CurioInspectorExtension>();
	private recordFields = new Map<string, CurioRecordFieldsExtension>();
	private changeListeners = new Set<(affectsRecordFields: boolean) => void>();
	private themeListeners = new Set<(theme: CurioThemeSnapshot) => void>();
	private emitScheduled = false;
	private pendingAffectsFields = false;

	private themeGetter: () => CurioThemeSnapshot = () => ({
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
	private coverOverlaysRenderer: (mediaEl: HTMLElement, rec: VaultRecord, space: SpaceConfig) => void = () => {};
	private hostApp: App | undefined = undefined;
	private hostSpaceIndex: SpaceIndex | undefined = undefined;
	private mediaFolderGetter: () => string | undefined = () => undefined;
	private inspectedFile: TFile | null = null;

	private resolveHostImageSrc(raw: unknown): string | null {
		if (this.hostSpaceIndex) return this.hostSpaceIndex.resolveImageSrc(raw);
		if (typeof raw !== 'string') return null;
		const s = raw.trim();
		if (!s) return null;
		if (/^https?:\/\//i.test(s) || /^data:image\/(png|jpe?g|webp|gif|avif);/i.test(s)) return s;
		if (!this.hostApp || /^data:/i.test(s)) return null;
		const wikiMatch = s.match(/^\[\[(.*?)(?:\]\]|\|)/);
		const target = wikiMatch ? wikiMatch[1].trim() : s;
		if (!/\.(jpg|jpeg|png|webp|gif|svg|avif)$/i.test(target)) return null;
		const file = this.hostApp.metadataCache.getFirstLinkpathDest(target, '')
			?? this.hostApp.vault.getAbstractFileByPath(target);
		return file instanceof TFile ? this.hostApp.vault.getResourcePath(file) : null;
	}

	readonly sharedUI: CurioSharedUI = {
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
		renderCoverStudioOverlays: (mediaEl, rec, space) => this.coverOverlaysRenderer(mediaEl, rec, space),
		renderPageHeroBand,
		utilBar: {
			createRow: createCompactUtilRow,
			createSearch: createCompactUtilSearch,
			createButton: createCompactUtilButton,
			createMenuButton: createCompactUtilMenuButton,
			openMenu: openCompactUtilMenu,
		},
		renderKpiStrip,
		renderCallout,
		renderEmptyState,
		settings: {
			createSectionHead: createAddonSettingsSectionHead,
			createGroup: createAddonSettingsGroup,
			createRow: createAddonSettingsRow,
			createSubTabs: createAddonSettingsSubTabs,
		},
		visuals: {
			renderIconPicker: renderLucideIconPicker,
			renderVisualStylePicker: (opts) => renderVisualStylePicker({
				...opts,
				app: opts.app ?? this.hostApp,
				spaceIndex: opts.spaceIndex ?? this.hostSpaceIndex,
				mediaFolder: opts.mediaFolder ?? this.mediaFolderGetter(),
				themeMode: opts.themeMode ?? this.themeGetter().mode,
			}),
			renderValueVisualsEditor: (opts) => renderValueVisualsEditor({
				...opts,
				app: opts.app ?? this.hostApp,
				spaceIndex: opts.spaceIndex ?? this.hostSpaceIndex,
				mediaFolder: opts.mediaFolder ?? this.mediaFolderGetter(),
				themeMode: opts.themeMode ?? this.themeGetter().mode,
			}),
			renderStyledBadge: (parent, opts) => renderStyledBadge(parent, {
				...opts,
				app: opts.app ?? this.hostApp,
				spaceIndex: opts.spaceIndex ?? this.hostSpaceIndex,
			}),
		},
		media: {
			resolveImageSrc: (raw) => this.resolveHostImageSrc(raw),
			openImageUploader: (onUploaded) => {
				if (!this.hostApp) return;
				openVaultMediaUpload({
					app: this.hostApp,
					mediaFolder: this.mediaFolderGetter(),
					prefix: 'addon-logo',
					onUploaded,
				});
			},
		},
		createModal: createEditorialModal,
		createVirtualList,
		renderVirtualPosterGrid,
	};

	configureHost(opts: {
		app?: App;
		spaceIndex?: SpaceIndex;
		getMediaFolder?: () => string | undefined;
		getTheme: () => CurioThemeSnapshot;
		getAddonConfig: (addonId: string) => AddonUserConfig | undefined;
		openAddonView: (addonViewId: string, params?: Record<string, string>, drilldownFilter?: DrilldownFilter | null) => void;
		openAddonSettings: (addonId?: string) => void;
		openStatsTab?: (spaceId: string, dashboardTabId?: string) => void;
		renderCollectionView: (opts: SharedCollectionViewOptions) => () => void;
		getListPaginationConfig?: () => { mode: 'scroll' | 'pagination'; pageSize: number };
		renderCoverStudioOverlays?: (mediaEl: HTMLElement, rec: VaultRecord, space: SpaceConfig) => void;
	}): void {
		if (opts.app !== undefined) this.hostApp = opts.app;
		if (opts.spaceIndex !== undefined) this.hostSpaceIndex = opts.spaceIndex;
		if (opts.getMediaFolder) this.mediaFolderGetter = opts.getMediaFolder;
		this.themeGetter = opts.getTheme;
		this.addonConfigGetter = opts.getAddonConfig;
		this.openAddonHandler = opts.openAddonView;
		this.openAddonSettingsHandler = opts.openAddonSettings;
		if (opts.getListPaginationConfig) this.listPaginationGetter = opts.getListPaginationConfig;
		if (opts.openStatsTab) this.openStatsTabHandler = opts.openStatsTab;
		if (opts.renderCoverStudioOverlays) this.coverOverlaysRenderer = opts.renderCoverStudioOverlays;
		this.collectionViewRenderer = opts.renderCollectionView;
	}

	createPublicAPI(): CurioExtensionAPI {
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
			registerTopBarAction: (ext) => {
				this.topBarActions.set(ext.id, ext);
				this.emitChange();
				return () => {
					if (this.topBarActions.delete(ext.id)) this.emitChange();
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
				this.emitChange(true);
				return () => {
					if (this.recordFields.delete(ext.id)) this.emitChange(true);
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
			getInspectedFile: () => this.inspectedFile,
			getActiveSelection: () => this.getActiveSelection(),
			notifyDataChanged: () => this.emitChange(true),
		};
	}

	onChange(cb: (affectsRecordFields: boolean) => void): () => void {
		this.changeListeners.add(cb);
		return () => { this.changeListeners.delete(cb); };
	}

	/** Coalesces rapid registration bursts (e.g. 14 calls at addon startup) into a single microtask notification. */
	emitChange(affectsRecordFields = false): void {
		if (affectsRecordFields) this.pendingAffectsFields = true;
		if (this.emitScheduled) return;
		this.emitScheduled = true;
		const flush = () => {
			this.emitScheduled = false;
			const fieldsDirty = this.pendingAffectsFields;
			this.pendingAffectsFields = false;
			for (const cb of [...this.changeListeners]) {
				try { cb(fieldsDirty); } catch { /* isolate listener failure */ }
			}
		};
		if (typeof queueMicrotask === 'function') queueMicrotask(flush);
		else void Promise.resolve().then(flush);
	}

	emitThemeChange(): void {
		const snap = this.themeGetter();
		for (const cb of [...this.themeListeners]) {
			try { cb(snap); } catch { /* isolate addon theme callback */ }
		}
	}

	getAddons(): CurioAddonManifest[] {
		return Array.from(this.addons.values());
	}

	getAddonById(id: string | null | undefined): CurioAddonManifest | undefined {
		return id ? this.addons.get(id) : undefined;
	}

	hasAnyAddons(): boolean {
		return this.addons.size > 0 || this.spaceViews.size > 0 || this.widgets.size > 0 || this.indexMetrics.size > 0;
	}

	isAddonEnabled(addonId: string): boolean {
		const cfg = this.addonConfigGetter(addonId);
		return cfg ? cfg.enabled !== false : true;
	}

	isAddonPinnedToArchiveBar(addonId: string): boolean {
		if (!this.isAddonEnabled(addonId)) return false;
		const cfg = this.addonConfigGetter(addonId);
		if (typeof cfg?.pinToArchiveBar === 'boolean') return cfg.pinToArchiveBar;
		return Boolean(this.addons.get(addonId)?.defaultPinToArchiveBar);
	}

	/**
	 * Central Curio-owned Space resolution for any addon:
	 * 1. If disabled in Curio Settings -> Addons: returns false everywhere.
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

	getSpaceViewsFor(space: SpaceConfig | null, records: VaultRecord[]): CurioSpaceViewExtension[] {
		if (!space || this.spaceViews.size === 0) return [];
		const out: CurioSpaceViewExtension[] = [];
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
	): { addonId: string; addonName: string; views: CurioSpaceViewExtension[] }[] {
		const views = this.getSpaceViewsFor(space, records);
		if (!views.length) return [];
		const byAddon = new Map<string, { addonId: string; addonName: string; views: CurioSpaceViewExtension[] }>();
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

	getPinnedArchiveAddonsFor(
		space: SpaceConfig | null,
		records: VaultRecord[],
	): { addonId: string; addonName: string; icon: string; views: CurioSpaceViewExtension[] }[] {
		const groups = this.getAddonsWithSpaceViewsFor(space, records);
		if (!groups.length) return [];
		const out: { addonId: string; addonName: string; icon: string; views: CurioSpaceViewExtension[] }[] = [];
		for (const grp of groups) {
			if (!this.isAddonPinnedToArchiveBar(grp.addonId)) continue;
			const manifest = this.addons.get(grp.addonId);
			out.push({
				...grp,
				icon: manifest?.icon || grp.views[0]?.icon || 'puzzle',
			});
		}
		return out;
	}

	getSpaceViewById(id: string | null | undefined): CurioSpaceViewExtension | undefined {
		return id ? this.spaceViews.get(id) : undefined;
	}

	getWidgetsFor(space: SpaceConfig | null, records: VaultRecord[]): CurioWidgetExtension[] {
		if (!space || this.widgets.size === 0) return [];
		const out: CurioWidgetExtension[] = [];
		for (const ext of this.widgets.values()) {
			if (this.isAddonActiveForSpace(ext.addonId, space, records, ext.matchesSpace)) {
				out.push(ext);
			}
		}
		return out;
	}

	getWidgetById(type: string): CurioWidgetExtension | undefined {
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

	getIndexMetricsFor(space: SpaceConfig | null, records: VaultRecord[]): CurioIndexMetricExtension[] {
		if (!space || this.indexMetrics.size === 0) return [];
		const out: CurioIndexMetricExtension[] = [];
		for (const ext of this.indexMetrics.values()) {
			if (this.isAddonActiveForSpace(ext.addonId, space, records, ext.matchesSpace)) {
				out.push(ext);
			}
		}
		return out;
	}

	getIndexMetricById(id: string | null | undefined): CurioIndexMetricExtension | undefined {
		if (!id) return undefined;
		const ext = this.indexMetrics.get(id);
		if (!ext || !this.isAddonEnabled(ext.addonId)) return undefined;
		return ext;
	}

	getInspectorSectionsFor(record: VaultRecord, space: SpaceConfig, spaceRecords?: VaultRecord[]): CurioInspectorExtension[] {
		if (this.inspectorSections.size === 0) return [];
		const out: CurioInspectorExtension[] = [];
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

	getTopBarActionsFor(space: SpaceConfig | null, records: VaultRecord[]): CurioTopBarActionExtension[] {
		if (!space || this.topBarActions.size === 0) return [];
		const out: CurioTopBarActionExtension[] = [];
		for (const ext of this.topBarActions.values()) {
			if (this.isAddonActiveForSpace(ext.addonId, space, records, ext.matchesSpace)) {
				out.push(ext);
			}
		}
		return out;
	}

	getRecordFieldsFor(space: SpaceConfig | null, records: VaultRecord[]): CurioRecordFieldsExtension[] {
		if (!space || this.recordFields.size === 0) return [];
		const out: CurioRecordFieldsExtension[] = [];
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

	private activeSelectionProvider: (() => CurioActiveSelection | null) | null = null;

	setInspectedFile(file: TFile | null): void {
		this.inspectedFile = file;
	}

	getInspectedFile(): TFile | null {
		return this.inspectedFile;
	}

	setActiveSelectionProvider(provider: (() => CurioActiveSelection | null) | null): void {
		this.activeSelectionProvider = provider;
	}

	clearActiveSelectionProvider(provider: () => CurioActiveSelection | null): void {
		if (this.activeSelectionProvider === provider) {
			this.activeSelectionProvider = null;
		}
	}

	getActiveSelection(): CurioActiveSelection | null {
		if (!this.activeSelectionProvider) return null;
		try {
			return this.activeSelectionProvider();
		} catch {
			return null;
		}
	}

	clearAll(): void {
		this.inspectedFile = null;
		this.activeSelectionProvider = null;
		this.hostApp = undefined;
		this.hostSpaceIndex = undefined;
		this.mediaFolderGetter = () => undefined;
		this.addons.clear();
		this.spaceViews.clear();
		this.topBarActions.clear();
		this.widgets.clear();
		this.indexMetrics.clear();
		this.inspectorSections.clear();
		this.recordFields.clear();
		this.changeListeners.clear();
		this.themeListeners.clear();
		this.addonConfigGetter = () => undefined;
	}
}

export const curioExtensions = new CurioExtensionRegistry();
