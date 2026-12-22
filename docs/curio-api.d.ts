/**
 * Curio Extension API v2 — Drop-in TypeScript Declaration for Third-Party Addons
 *
 * Copy this file into your Obsidian plugin's `src/` folder for full IntelliSense
 * and strict type-checking against Curio (`app.plugins.plugins['curio'].api`).
 *
 * @see ./ADDONS.md for full lifecycle, UI kit, and best-practice documentation.
 */

import type { TFile } from 'obsidian';

export type CurioLocaleCode = 'en' | 'tr';
export type CurioThemeMode = 'dark' | 'light';
export type CurioPropertyType = 'text' | 'number' | 'date' | 'boolean' | 'list';
export type CurioStudioViewMode =
	| 'home'
	| 'dashboard'
	| 'profile'
	| 'records'
	| 'calendar'
	| 'diary'
	| 'notes'
	| 'tags'
	| 'settings'
	| 'addon';

export interface CurioSpaceConfig {
	id: string;
	name: string;
	source?: {
		mode: 'folder' | 'tag' | 'property';
		value: string;
		propertyKey?: string;
		propertyValue?: string;
	};
	roles?: {
		primaryDate?: string;
		rangeStartDate?: string;
		coverImage?: string;
		rating?: string;
	};
	propertyFormats?: Record<string, {
		mode: 'raw' | 'duration_min' | 'duration_sec' | 'duration_ms' | 'custom_scale';
		display?: 'h' | 'hm' | 'd' | 'm' | 's';
		unit?: string;
	}>;
}

export interface CurioVaultRecord {
	filePath: string;
	basename: string;
	title: string;
	fields: Record<string, unknown>;
}

export interface CurioPropertyDescriptor {
	key: string;
	type: CurioPropertyType;
	kind: 'note' | 'file' | 'formula' | 'addon';
	coverage?: number;
}

export interface CurioDrilldownRule {
	id: string;
	property: string;
	operator:
		| 'is'
		| 'is_not'
		| 'contains'
		| 'not_contains'
		| 'empty'
		| 'not_empty'
		| 'gt'
		| 'gte'
		| 'lt'
		| 'lte'
		| 'before'
		| 'after';
	value: string;
}

export interface CurioDrilldownFilter {
	rules: CurioDrilldownRule[];
	label?: string;
}

export interface CurioThemeSnapshot {
	mode: CurioThemeMode;
	accentHex: string;
	locale: CurioLocaleCode;
}

export interface CurioCollectionExtraSort {
	id: string;
	label: string;
	compare: (a: CurioVaultRecord, b: CurioVaultRecord) => number;
}

export interface CurioCollectionExtraColumn {
	id: string;
	label: string;
	numeric?: boolean;
	render: (td: HTMLElement, record: CurioVaultRecord) => void;
}

export interface CurioSharedCollectionViewOptions {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: CurioSpaceConfig;
	records: CurioVaultRecord[];
	schema: CurioPropertyDescriptor[];
	/** Persistent SavedBaseView[] owned by your addon's plugin settings. */
	savedViews: unknown[];
	/** Optional persistent "All views" FilterGroup owned by this addon view (isolated from Space Library's globalFilters). */
	globalFilters?: unknown;
	activeViewId?: string;
	onSelectViewId: (viewId: string) => void;
	onSave: () => Promise<void>;
	onOpenInspector: (filePath: string, poolPaths: string[]) => void;
	/** Optional pre-filter executed after Saved Views and drilldown filters. */
	filterVisible?: (records: CurioVaultRecord[]) => CurioVaultRecord[];
	extraSorts?: CurioCollectionExtraSort[];
	activeExtraSortId?: string;
	onExtraSortChange?: (id: string) => void;
	/** Optional summary suffix appended next to the result count (e.g. " · $420.00"). */
	extraMetaText?: (visible: CurioVaultRecord[]) => string;
	/** Optional right-toolbar buttons mounted before Sort / Group / Filter / Properties. */
	renderToolbarActions?: (rightEl: HTMLElement, triggerRefresh: () => void) => void;
	/**
	 * Mounted ONCE below the toolbar (never torn down during filter/sort/drag updates).
	 * Optionally returns an updater invoked whenever the visible record set changes.
	 */
	mountBelowToolbar?: (
		hostEl: HTMLElement,
		triggerRefresh: () => void,
	) => ((visible: CurioVaultRecord[]) => void) | void;
	renderCardOverlay?: (mediaEl: HTMLElement, record: CurioVaultRecord) => void;
	isCardHighlighted?: (record: CurioVaultRecord) => boolean;
	renderCardFooter?: (bodyEl: HTMLElement, record: CurioVaultRecord) => void;
	extraTableColumns?: CurioCollectionExtraColumn[];
	/** Transient drilldown filter passed from Stats widgets or Index Strip metrics. */
	drilldownFilter?: CurioDrilldownFilter | null;
	onClearDrilldown?: () => void;
	emptyText?: string;
}

export interface CurioSharedUI {
	createDropdown: <T extends string = string>(opts: {
		parent: HTMLElement;
		value: T;
		options: { value: T; label: string; meta?: string }[];
		onChange: (val: T) => void;
		fullWidth?: boolean;
		mono?: boolean;
		searchable?: boolean;
		align?: 'left' | 'right';
		placeholder?: string;
	}) => { wrap: HTMLElement; button: HTMLButtonElement };

	createSegmented: <T extends string = string>(opts: {
		parent: HTMLElement;
		value: T;
		options: { value: T; label: string; icon?: string }[];
		onChange: (val: T) => void;
		fullWidth?: boolean;
	}) => HTMLElement;

	createToggle: (opts: {
		parent: HTMLElement;
		checked: boolean;
		onChange: (checked: boolean) => void;
		ariaLabel?: string;
	}) => HTMLElement;

	createSlider: (opts: {
		parent: HTMLElement;
		label: string;
		value: number;
		min: number;
		max: number;
		step?: number;
		formatValue?: (val: number) => string;
		onInput?: (val: number) => void;
		onChange: (val: number) => void;
	}) => HTMLElement;

	createIcon: (parent: HTMLElement, name: string, size?: number, cls?: string) => HTMLElement;
	setButtonContent: (btn: HTMLElement, icon: string, label: string, size?: number) => void;
	attachSuggester: (opts: {
		input: HTMLInputElement;
		anchor?: HTMLElement;
		getCandidates: () => string[];
		onSelect: (value: string) => void;
		maxItems?: number;
		cacheCandidates?: boolean;
	}) => void;

	/** Mounts Curio's full Library-parity explorer (Saved Views, Display sliders, Sort/Group/Filter/Properties, Cards + Table). */
	renderCollectionView: (opts: CurioSharedCollectionViewOptions) => () => void;
}

export interface CurioAddonSettingsContext {
	container: HTMLElement;
	ui: CurioSharedUI;
	spaces: CurioSpaceConfig[];
	linkedSpaceIds: string[];
}

export interface CurioAddonManifest {
	id: string;
	name: string;
	version: string;
	description: string;
	icon?: string;
	getStatusText?: () => string;
	/** Default matcher used until the user explicitly assigns Linked Spaces in Curio Settings -> Addons. */
	defaultMatchesSpace?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	/** Renders addon settings inside Curio's Settings -> Addons detail panel. */
	renderSettings?: (ctx: CurioAddonSettingsContext) => (() => void) | void;
}

export interface CurioSpaceViewContext {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: CurioSpaceConfig;
	records: CurioVaultRecord[];
	schema: CurioPropertyDescriptor[];
	ui: CurioSharedUI;
	params?: Record<string, string>;
	drilldownFilter?: CurioDrilldownFilter | null;
	onClearDrilldown: () => void;
	onOpenInspector: (filePath: string, poolPaths?: string[]) => void;
	onNavigateView: (view: CurioStudioViewMode) => void;
	onOpenAddonSettings: (addonId?: string) => void;
	onRefreshStudio: () => void;
}

export interface CurioSpaceViewExtension {
	/** Globally unique ID, recommended format: `<addonId>:<viewKey>` (e.g. `myaddon:tracker`). */
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	icon: string;
	subtitle?: string;
	getBadge?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => string | null;
	matchesSpace: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	/** Optional right-aligned controls rendered inside Curio's shared Addon Shell sub-nav bar. */
	renderHeaderActions?: (container: HTMLElement, ctx: CurioSpaceViewContext) => (() => void) | void;
	/** Optional minimal icon-only action button(s) mounted in Curio's Top Bar left of the Profile Avatar. */
	renderTopBarActions?: (container: HTMLElement, ctx: CurioSpaceViewContext) => (() => void) | void;
	render: (ctx: CurioSpaceViewContext) => (() => void) | void;
}

export interface CurioTopBarActionContext {
	container: HTMLElement;
	space: CurioSpaceConfig;
	records: CurioVaultRecord[];
	activeView: CurioStudioViewMode;
	ui: CurioSharedUI;
	onOpenAddonSettings: (addonId?: string) => void;
	onRefreshStudio: () => void;
}

export interface CurioTopBarActionExtension {
	id: string;
	addonId: string;
	addonName: string;
	matchesSpace?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	render: (ctx: CurioTopBarActionContext) => (() => void) | void;
}

export interface CurioRecordFieldsExtension {
	id: string;
	addonId: string;
	addonName: string;
	/** Recommended key prefix: `<addonId>.<fieldName>` (e.g. `myaddon.score`). Never written to YAML. */
	fields: { key: string; type: CurioPropertyType; label?: string }[];
	matchesSpace?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	resolve: (record: CurioVaultRecord, space: CurioSpaceConfig) => Record<string, unknown> | null;
}

export interface CurioIndexMetricExtension {
	/** Must start with `addon:` (e.g. `addon:myaddon:active-count`). */
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	description: string;
	icon?: string;
	matchesSpace?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	compute: (ctx: { space: CurioSpaceConfig; records: CurioVaultRecord[] }) => {
		display: string;
		sub?: string;
		accent?: boolean;
	};
	onClick?: (ctx: {
		space: CurioSpaceConfig;
		openAddonView: (
			addonViewId: string,
			params?: Record<string, string>,
			drilldownFilter?: CurioDrilldownFilter | null,
		) => void;
	}) => void;
}

export interface CurioInspectorExtension {
	id: string;
	addonId: string;
	addonName: string;
	/** Mounting slot inside the Side Inspector. `'body'` (default) renders a full section; `'hero'` mounts compact icon badges at the bottom-right corner of the Hero header. */
	slot?: 'body' | 'hero';
	matchesRecord: (record: CurioVaultRecord, space: CurioSpaceConfig) => boolean;
	render: (ctx: {
		container: HTMLElement;
		studioRoot: HTMLElement;
		space: CurioSpaceConfig;
		record: CurioVaultRecord;
		schema: CurioPropertyDescriptor[];
		ui: CurioSharedUI;
		onRecordMutated: () => void;
	}) => (() => void) | void;
}

export interface CurioWidgetExtension {
	/** Must start with `addon:` (e.g. `addon:myaddon:custom-chart`). */
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	description: string;
	icon: string;
	allowedSpans: (3 | 4 | 5 | 6 | 7 | 8 | 12)[];
	defaultSpan: 3 | 4 | 5 | 6 | 7 | 8 | 12;
	heightTier: 'compact' | 'standard';
	matchesSpace: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	render: (ctx: {
		container: HTMLElement;
		studioRoot?: HTMLElement;
		space: CurioSpaceConfig;
		records: CurioVaultRecord[];
		schema: CurioPropertyDescriptor[];
		year: number;
		month: number;
		timeScope: 'library' | 'year' | 'month';
		onOpenInspector?: (filePath: string) => void;
		onNavigateAddonView?: (addonViewId: string, params?: Record<string, string>) => void;
	}) => void;
}

export type CurioActiveSelectionSource = 'library' | 'calendar' | 'list' | 'favorites' | 'ratings' | 'notes' | 'space';

export interface CurioActiveSelection {
	label: string;
	source: CurioActiveSelectionSource;
	spaceId: string;
	spaceName: string;
	files: TFile[];
}

export interface CurioExtensionAPI {
	readonly version: number;
	readonly ui: CurioSharedUI;
	registerAddon: (manifest: CurioAddonManifest) => () => void;
	registerSpaceView: (ext: CurioSpaceViewExtension) => () => void;
	registerTopBarAction: (ext: CurioTopBarActionExtension) => () => void;
	registerRecordFields: (ext: CurioRecordFieldsExtension) => () => void;
	registerIndexMetric: (ext: CurioIndexMetricExtension) => () => void;
	registerInspectorSection: (ext: CurioInspectorExtension) => () => void;
	registerWidgetType: (ext: CurioWidgetExtension) => () => void;
	getTheme: () => CurioThemeSnapshot;
	onThemeChange: (cb: (theme: CurioThemeSnapshot) => void) => () => void;
	openAddonView: (
		addonViewId: string,
		params?: Record<string, string>,
		drilldownFilter?: CurioDrilldownFilter | null,
	) => void;
	openAddonSettings: (addonId?: string) => void;
	getInspectedFile: () => TFile | null;
	getActiveSelection: () => CurioActiveSelection | null;
	notifyDataChanged: () => void;
}

declare global {
	interface WindowEventMap {
		'curio:api-ready': CustomEvent<CurioExtensionAPI>;
	}
}
