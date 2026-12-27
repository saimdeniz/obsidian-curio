/**
 * Curio Extension API v2 — Drop-in TypeScript Declaration for Third-Party Addons
 *
 * Copy this file into your Obsidian plugin's `src/` folder for full IntelliSense
 * and strict type-checking against Curio (`app.plugins.plugins['curio'].api`).
 *
 * Synced 1:1 with `src/core/ExtensionRegistry.ts` (Curio v1.1.5).
 *
 * @see ./ADDONS.md for full lifecycle, UI kit, and best-practice documentation.
 */

import type { App, TFile } from 'obsidian';

// ─── Core Domain Types ────────────────────────────────────────────────────────

export type CurioLocaleCode = 'en' | 'tr';
export type CurioResolvedThemeMode = 'dark' | 'light';
export type CurioThemeMode = 'system' | CurioResolvedThemeMode;
export type CurioBackgroundMode = 'default' | 'solid' | 'gradient';
export type CurioGradientStyle = 'top-glow' | 'diagonal' | 'radial';
export type CurioTimeScope = 'library' | 'year' | 'month';
export type CurioPropertyKind = 'note' | 'file' | 'formula' | 'addon';
export type CurioPropertyType = 'text' | 'number' | 'date' | 'list' | 'boolean';
export type CurioWidgetSpan = 3 | 4 | 5 | 6 | 7 | 8 | 12;
export type CurioWidgetHeightTier = 'compact' | 'standard';

export type CurioStudioViewMode =
	| 'home'
	| 'dashboard'
	| 'profile_stats'
	| 'records'
	| 'calendar'
	| 'diary'
	| 'notes'
	| 'tags'
	| 'collection'
	| 'ratings'
	| 'awards'
	| 'lists'
	| 'activity'
	| 'profile'
	| 'settings'
	| 'addon';

export interface CurioCanvasBackgroundConfig {
	mode: CurioBackgroundMode;
	colorA: string;
	colorB: string;
	style: CurioGradientStyle;
	intensity: number;
}

export interface CurioThemeSnapshot {
	mode: CurioResolvedThemeMode;
	accentHex: string;
	locale: CurioLocaleCode;
	background: CurioCanvasBackgroundConfig;
}

export type CurioFilterOperator =
	| 'is'
	| 'is_not'
	| 'contains'
	| 'contains_any'
	| 'contains_all'
	| 'not_contains'
	| 'not_contains_any'
	| 'not_contains_all'
	| 'gt'
	| 'gte'
	| 'lt'
	| 'lte'
	| 'empty'
	| 'not_empty'
	| 'weekday';

export interface CurioFilterRule {
	id: string;
	property: string;
	operator: CurioFilterOperator;
	value: string;
	values?: string[];
}

export type CurioDrilldownRule = CurioFilterRule;

export interface CurioFilterGroup {
	logic: 'and' | 'or';
	rules: CurioFilterRule[];
	groups?: CurioFilterGroup[];
}

export interface CurioDrilldownFilter {
	rules: CurioFilterRule[];
	label?: string;
}

export interface CurioNumberFormatConfig {
	mode: 'raw' | 'duration_min' | 'duration_sec' | 'duration_ms' | 'custom_scale';
	display?: 'h' | 'hm' | 'd' | 'm' | 's';
	divisor?: number;
	multiplier?: number;
	decimals?: number;
	unit?: string;
}

export interface CurioSpaceConfig {
	id: string;
	name: string;
	icon?: string;
	source?: {
		mode: 'folder' | 'tag' | 'property';
		value: string;
		propertyKey?: string;
		propertyValue?: string;
		extraFilters?: CurioFilterGroup;
	};
	roles?: {
		primaryDate?: string;
		rangeStartDate?: string;
		coverImage?: string;
		periodFilter?: CurioFilterRule;
	};
	formulas?: Record<string, string>;
	propertyFormats?: Record<string, CurioNumberFormatConfig>;
}

export interface CurioVaultRecord {
	filePath: string;
	basename: string;
	title: string;
	fields: Record<string, unknown>;
	fileFields?: Record<string, unknown>;
	addonFields?: Record<string, unknown>;
	prorationFactor?: number;
}

export interface CurioPropertyDescriptor {
	key: string;
	kind: CurioPropertyKind;
	type: CurioPropertyType;
	coverage: number;
	nonEmptyCount?: number;
	distinctCount?: number;
	sampleValues?: string[];
	formulaExpr?: string;
}

export interface CurioWidgetConfig {
	id: string;
	type: string;
	title: string;
	field: string;
	alternateFields?: string[];
	span: CurioWidgetSpan;
	filter?: CurioFilterGroup;
	unit?: string;
	accentColor?: string;
	drillTarget?: string;
}

// ─── Shared Collection View Host Types ────────────────────────────────────────

export interface CurioCollectionScopeOption {
	value: string;
	label: string;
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
	globalFilters?: CurioFilterGroup;
	activeViewId?: string;
	onSelectViewId: (viewId: string) => void;
	onSave: () => Promise<void>;
	onOpenInspector: (filePath: string, poolPaths: string[]) => void;
	/** Optional addon-specific scope chips on the left of the toolbar (e.g. All | On Sale | ATL). */
	scopes?: CurioCollectionScopeOption[];
	activeScope?: string;
	onScopeChange?: (scope: string) => void;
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
	/** Optional cover overlay badge/stamp on Cards layout. */
	renderCardOverlay?: (mediaEl: HTMLElement, record: CurioVaultRecord) => void;
	/** Optional addon-specific highlight state on Cards/Table rows. */
	isCardHighlighted?: (record: CurioVaultRecord) => boolean;
	/** Optional custom footer rows rendered under the card title before visibleProperties. */
	renderCardFooter?: (bodyEl: HTMLElement, record: CurioVaultRecord) => void;
	/** Optional estimated pixel height of custom card footer rows (used by the unified virtualizer). */
	cardFooterHeight?: number;
	/** Optional flag to also render the Space's native Curio Cover Studio badges onto addon cards. */
	showSpaceCoverBadges?: boolean;
	/** Optional extra table columns placed right after Title in Table layout. */
	extraTableColumns?: CurioCollectionExtraColumn[];
	/** Transient drilldown filter passed from Stats widgets or Index Strip metrics. */
	drilldownFilter?: CurioDrilldownFilter | null;
	onClearDrilldown?: () => void;
	emptyText?: string;
	/** Optional external container (e.g. Page Hero Band right slot) to mount the live inline Search input directly instead of a toolbar toggle. */
	searchHost?: HTMLElement;
}

// ─── Shared Editorial UI Primitives (SDK v2) ──────────────────────────────────

export interface CurioDropdownOption<T extends string = string> {
	value: T;
	label: string;
	meta?: string;
	icon?: string;
	mono?: boolean;
}

export interface CurioSegmentedOption<T extends string = string> {
	value: T;
	label: string;
	icon?: string;
	minWidth?: string;
}

export interface CurioPopoverOptions {
	host: HTMLElement;
	key?: string;
	align?: 'left' | 'right' | 'center';
	width?: string;
	maxHeight?: number;
	onClose?: () => void;
}

export interface CurioPopoverHandle {
	el: HTMLElement;
	close: () => void;
}

export interface CurioSuggesterOptions {
	input: HTMLInputElement;
	anchor?: HTMLElement;
	getCandidates: () => string[];
	onSelect: (value: string) => void;
	maxItems?: number;
	cacheCandidates?: boolean;
}

export interface CurioPaginationBarParams {
	parent: HTMLElement;
	currentPage: number;
	totalItems: number;
	pageSize: number;
	onPageChange: (page: number) => void;
}

export interface CurioBatchLoaderParams {
	parent: HTMLElement;
	total: number;
	batchSize: number;
	rootMargin?: string;
	onRenderBatch: (startIndex: number, endIndex: number) => void;
	registerObserver: (obs: IntersectionObserver) => void;
}

export interface CurioPageHeroBandAction {
	label: string;
	icon?: string;
	accent?: boolean;
	onClick: () => void;
}

export interface CurioPageHeroBandMetric {
	value: string;
	label: string;
	accent?: boolean;
}

export interface CurioPageHeroBandOptions {
	parent: HTMLElement;
	title: string;
	subtitle?: string;
	accentColor?: string;
	pillAction?: CurioPageHeroBandAction;
	metrics?: CurioPageHeroBandMetric[];
	renderRight?: (rightEl: HTMLElement) => void;
}

export interface CurioCompactUtilSearchOptions {
	parent: HTMLElement;
	placeholder: string;
	value: string;
	ariaLabel?: string;
	cls?: string;
	debounceMs?: number;
	onInput: (value: string) => void;
	registerCleanup?: (cleanup: () => void) => void;
}

export interface CurioCompactUtilButtonHandle {
	el: HTMLButtonElement;
	iconEl: HTMLElement;
	setIcon: (icon: string) => void;
	setTooltip: (tooltip: string, ariaLabel?: string) => void;
	setActive: (active: boolean) => void;
	setOpen: (open: boolean) => void;
	setPressed: (pressed: boolean) => void;
}

export interface CurioCompactUtilButtonOptions {
	parent: HTMLElement;
	icon: string;
	label: string;
	tooltip?: string;
	active?: boolean;
	accent?: boolean;
	pressed?: boolean;
	hasMenu?: boolean;
	cls?: string;
	onClick?: (e: MouseEvent, handle: CurioCompactUtilButtonHandle) => void;
}

export interface CurioCompactUtilMenuItem<T extends string = string> {
	value: T;
	label: string;
	icon?: string;
	meta?: string;
	active?: boolean;
	disabled?: boolean;
}

export interface CurioCompactUtilMenuOptions<T extends string = string> {
	host: HTMLElement;
	key: string;
	title?: string;
	items: readonly CurioCompactUtilMenuItem<T>[];
	selectedValue?: T;
	align?: 'left' | 'right' | 'center';
	width?: string;
	mono?: boolean;
	onSelect: (value: T) => void;
	onOpenChange?: (open: boolean) => void;
}

export interface CurioCompactUtilMenuButtonOptions<T extends string = string> {
	parent: HTMLElement;
	key: string;
	icon: string;
	label: string;
	menuTitle?: string;
	options: readonly CurioCompactUtilMenuItem<T>[] | (() => readonly CurioCompactUtilMenuItem<T>[]);
	getValue?: () => T;
	defaultValue?: T;
	accent?: boolean;
	align?: 'left' | 'right' | 'center';
	width?: string;
	mono?: boolean;
	cls?: string;
	onSelect: (value: T) => void;
}

export interface CurioCompactUtilMenuButtonHandle extends CurioCompactUtilButtonHandle {
	sync: () => void;
}

export interface CurioSharedUtilBarUI {
	createRow: (parent: HTMLElement, extraCls?: string) => HTMLElement;
	createSearch: (opts: CurioCompactUtilSearchOptions) => HTMLInputElement;
	createButton: (opts: CurioCompactUtilButtonOptions) => CurioCompactUtilButtonHandle;
	createMenuButton: <T extends string = string>(
		opts: CurioCompactUtilMenuButtonOptions<T>,
	) => CurioCompactUtilMenuButtonHandle;
	openMenu: <T extends string = string>(opts: CurioCompactUtilMenuOptions<T>) => { close: () => void } | null;
}

export interface CurioKpiStripCell {
	label: string;
	value: string;
	sub?: string;
	icon?: string;
	accentVar?: string;
	hint?: string;
	onClick?: () => void;
}

export interface CurioKpiStripOptions {
	parent: HTMLElement;
	cells: CurioKpiStripCell[];
	cls?: string;
}

export type CurioCalloutTone = 'info' | 'warn' | 'danger' | 'accent';

export interface CurioCalloutOptions {
	parent: HTMLElement;
	tone?: CurioCalloutTone;
	icon?: string;
	title: string;
	count?: number | string;
	subtitle?: string;
	cls?: string;
}

export interface CurioCalloutHandle {
	root: HTMLElement;
	body: HTMLElement;
}

export interface CurioEmptyStateOptions {
	parent: HTMLElement;
	icon?: string;
	title: string;
	description?: string;
	actionLabel?: string;
	onAction?: () => void;
}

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

/** Domain-agnostic badge/value visual override (1:1 compatible with Curio's `CoverValueStyle`). */
export interface CurioVisualStyle {
	icon?: string;
	image?: string;
	color?: string;
	hidden?: boolean;
}

export interface CurioLucideIconPickerParams {
	parent: HTMLElement;
	value: string;
	allowNone?: boolean;
	onSelect: (iconId: string) => void;
}

export interface CurioVisualStylePickerOptions {
	parent: HTMLElement;
	app?: App;
	spaceIndex?: unknown;
	mediaFolder?: string;
	themeMode?: CurioThemeMode;
	style: CurioVisualStyle;
	defaultColor?: string;
	allowTextOnly?: boolean;
	onChange: (next: CurioVisualStyle) => void;
}

export interface CurioValueVisualItem {
	key: string;
	label: string;
	count?: number;
	defaultColor?: string;
	fallbackGlyph?: (el: HTMLElement) => void;
}

export interface CurioValueVisualsEditorOptions {
	parent: HTMLElement;
	app?: App;
	spaceIndex?: unknown;
	mediaFolder?: string;
	themeMode?: CurioThemeMode;
	items: CurioValueVisualItem[];
	styles: Record<string, CurioVisualStyle>;
	allowHide?: boolean;
	allowCustomAdd?: boolean;
	allowTextOnly?: boolean;
	filterPlaceholder?: string;
	onChange: (key: string, next: CurioVisualStyle | null) => void;
	onAddCustom?: (key: string) => void;
}

export interface CurioStyledBadgeOptions {
	style?: CurioVisualStyle;
	label?: string;
	spaceIndex?: unknown;
	app?: App;
	fallbackGlyph?: (el: HTMLElement) => void;
	cls?: string;
	size?: 'xs' | 'sm' | 'md';
}

export interface CurioSharedVisualsUI {
	renderIconPicker: (params: CurioLucideIconPickerParams) => void;
	renderVisualStylePicker: (opts: CurioVisualStylePickerOptions) => void;
	renderValueVisualsEditor: (opts: CurioValueVisualsEditorOptions) => void;
	renderStyledBadge: (parent: HTMLElement, opts: CurioStyledBadgeOptions) => HTMLElement;
}

export interface CurioSharedMediaUI {
	resolveImageSrc: (raw: unknown) => string | null;
	openImageUploader: (onUploaded: (vaultPath: string) => void | Promise<void>) => void;
}

export interface CurioEditorialModalOptions {
	studioRoot: HTMLElement;
	/** Extra CSS class(es) appended to `.bc-modal-box`. */
	boxClass?: string;
	/** Optional inline `maxWidth` on `.bc-modal-box` (e.g. `'460px'`). */
	maxWidth?: string;
	/** Modal heading rendered inside `.bc-modal-head`. */
	title?: string;
	/** Optional monospace subtitle rendered beside `title` inside `.bc-modal-head`. */
	subtitle?: string;
	/** Optional font size for the title element (defaults to `'17px'`). */
	titleFontSize?: string;
	/** Optional hook to mount additional header controls inside `.bc-modal-head` before the ESC button. */
	headerExtra?: (headEl: HTMLElement) => void;
	/** Explicitly control whether `.bc-modal-head` is created. Defaults to `Boolean(title || headerExtra)`. */
	showHead?: boolean;
	/** Explicitly control whether the `ESC` close button is rendered in `.bc-modal-head`. Default: `true`. */
	showEscButton?: boolean;
	/** Accessible dialog label (defaults to `title`). */
	ariaLabel?: string;
	/** Whether mousedown directly on `.bc-modal-overlay` closes the modal. Default: `true`. */
	closeOnBackdrop?: boolean;
	/** Optional cleanup/notification callback invoked when the modal closes. */
	onClose?: () => void;
}

export interface CurioEditorialModalHandle {
	overlay: HTMLElement;
	box: HTMLElement;
	head: HTMLElement | null;
	titleEl: HTMLElement | null;
	close: () => void;
	/** Registers a cleanup callback invoked automatically when `close()` runs. */
	onDispose: (fn: () => void) => void;
	/** Returns `true` while the modal remains open. */
	isOpen: () => boolean;
}

export interface CurioVirtualListRow {
	/** Stable identity for DOM retention across scroll ticks (e.g. `hdr:2024` or `row:12`). */
	key: string;
	/** Initial estimated height in pixels (refined automatically after mount). */
	estimatedHeight: number;
	/** Optional row kind (e.g. `'card'`, `'hdr'`, `'shelf'`) so measured real height propagates to unmeasured peers. */
	heightGroup?: string;
	/** Builds the row's DOM element when it enters the visible window. */
	render: () => HTMLElement;
}

export interface CurioVirtualListOptions {
	parent: HTMLElement;
	rows: CurioVirtualListRow[];
	/** Extra pixels kept mounted above the viewport (default: 420). */
	overscanBefore?: number;
	/** Extra pixels kept mounted below the viewport (default: 680). */
	overscanAfter?: number;
	/** Optional CSS class added to the stage container. */
	stageClass?: string;
	/** Optional CSS custom properties applied to the stage BEFORE the initial synchronous render pass. */
	stageVars?: Record<string, string>;
	/** Optional scroll container override (defaults to closest `.bc-workspace, .modal-content` once connected). */
	scrollContainer?: HTMLElement | null;
}

export interface CurioVirtualListHandle {
	readonly stage: HTMLElement;
	/** Replaces the virtual row model cleanly (e.g. group collapse/expand or live column resize). */
	setRows: (nextRows: CurioVirtualListRow[], preserveScroll?: boolean) => void;
	/** Forces a range check & render pass (e.g. after tab reactivation or external height changes). */
	refresh: () => void;
	/** Disconnects listeners & timers. */
	disconnect: () => void;
}

export interface CurioVirtualPosterGridOptions<T> {
	parent: HTMLElement;
	items: readonly T[];
	/** Minimum card width in px (or live getter for slider relayout). Defaults to 142. */
	cardMinWidth?: number | (() => number);
	/** Grid gap in px (or responsive width resolver) used for column math & row height estimation (default: 16 desktop / 10 mobile). */
	gapPx?: number | ((hostWidth: number) => number);
	/** Optional custom column count resolver (overrides `cardMinWidth` when provided). */
	getColumns?: (hostWidth: number) => number;
	/** Card media aspect ratio (`height / width`, or live getter). Defaults to 1.5 (2:3 poster). */
	aspectRatio?: number | (() => number);
	/** Extra non-media vertical chrome per row (title/meta/padding, default: 58). */
	extraRowHeight?: number;
	/** Explicit row height estimate (px) or dynamic calculator `(hostWidth, cols) => px`. */
	estimateRowHeight?: number | ((hostWidth: number, cols: number) => number);
	/** Row height group key for learned-height propagation (default: `'poster-row'`). */
	heightGroup?: string;
	/** Optional CSS class added to the `.bc-virt-stage` container. */
	stageClass?: string;
	/** Optional extra CSS class(es) added alongside `bc-virt-card-row` on each row element. */
	rowClass?: string;
	/** Extra pixels kept mounted above the viewport (default: 420). */
	overscanBefore?: number;
	/** Extra pixels kept mounted below the viewport (default: 720). */
	overscanAfter?: number;
	/** Optional scroll container override (defaults to closest `.bc-workspace, .modal-content`). */
	scrollContainer?: HTMLElement | null;
	/** Stable item key used to form deterministic virtual row keys. */
	getItemKey: (item: T, index: number) => string;
	/** Renders one item; may return an HTMLElement to append or mount directly into `rowEl`. */
	renderItem: (item: T, index: number, rowEl: HTMLElement) => HTMLElement | void;
	/** Optional observer registry callback (called with a `{ disconnect() }` handle). */
	registerObserver?: (obs: { disconnect(): void }) => void;
}

export interface CurioVirtualPosterGridHandle {
	readonly stage: HTMLElement;
	/** Recomputes column count & virtual rows (e.g. after live card-size/layout changes). */
	relayout: () => void;
	/** Forces a virtual window refresh without rebuilding rows. */
	refresh: () => void;
	/** Disconnects the underlying VirtualList and ResizeObserver. */
	disconnect: () => void;
}

/** Shared Curio Editorial UI kit exposed to addons via `api.ui` so addons inherit 1:1 native styling. */
export interface CurioSharedUI {
	createDropdown: <T extends string = string>(params: {
		parent: HTMLElement;
		options: CurioDropdownOption<T>[];
		value: T;
		placeholder?: string;
		searchable?: boolean;
		align?: 'left' | 'right';
		fullWidth?: boolean;
		minWidth?: string;
		mono?: boolean;
		onChange: (value: T) => void | Promise<void>;
	}) => { wrap: HTMLElement; button: HTMLButtonElement };

	createSegmented: <T extends string = string>(params: {
		parent: HTMLElement;
		options: CurioSegmentedOption<T>[];
		value: T;
		fullWidth?: boolean;
		onChange: (value: T) => void | Promise<void>;
	}) => HTMLElement;

	createToggle: (params: {
		parent: HTMLElement;
		checked: boolean;
		ariaLabel?: string;
		onChange: (checked: boolean) => void | Promise<void>;
	}) => HTMLButtonElement;

	createSlider: (params: {
		parent: HTMLElement;
		label: string;
		value: number;
		min: number;
		max: number;
		step?: number;
		formatValue?: (val: number) => string;
		onInput?: (val: number) => void;
		onChange: (val: number) => void | Promise<void>;
	}) => HTMLElement;

	createPopover: (params: CurioPopoverOptions) => CurioPopoverHandle;
	closePopoverForHost: (host: HTMLElement, key?: string) => boolean;
	attachSuggester: (opts: CurioSuggesterOptions) => void;
	createIcon: (
		parent: HTMLElement,
		name: string,
		size?: number,
		cls?: string,
		allowMicro?: boolean,
	) => HTMLSpanElement;
	setButtonContent: (btn: HTMLElement, iconName: string, label?: string, iconSize?: number) => void;

	/** Mounts Curio's full Library-parity explorer (Saved Views, Display sliders, Sort/Group/Filter/Properties, Cards + Table). */
	renderCollectionView: (opts: CurioSharedCollectionViewOptions) => () => void;
	renderPaginationBar: (params: CurioPaginationBarParams) => void;
	/** @deprecated Prefer renderVirtualPosterGrid or createVirtualList for large datasets. */
	attachBatchLoader: (params: CurioBatchLoaderParams) => void;
	getListPaginationConfig: () => { mode: 'scroll' | 'pagination'; pageSize: number };
	renderCoverStudioOverlays: (mediaEl: HTMLElement, rec: CurioVaultRecord, space: CurioSpaceConfig) => void;

	// Curio Public Addon API v2 Tier 1
	renderPageHeroBand: (opts: CurioPageHeroBandOptions) => HTMLElement;
	utilBar: CurioSharedUtilBarUI;
	renderKpiStrip: (opts: CurioKpiStripOptions) => HTMLElement;
	renderCallout: (opts: CurioCalloutOptions) => CurioCalloutHandle;
	renderEmptyState: (opts: CurioEmptyStateOptions) => HTMLElement;
	settings: CurioSharedSettingsUI;
	visuals: CurioSharedVisualsUI;
	media: CurioSharedMediaUI;
	createModal: (opts: CurioEditorialModalOptions) => CurioEditorialModalHandle;
	createVirtualList: (opts: CurioVirtualListOptions) => CurioVirtualListHandle;
	renderVirtualPosterGrid: <T>(opts: CurioVirtualPosterGridOptions<T>) => CurioVirtualPosterGridHandle;
}

// ─── Extension Registration & Context Interfaces ──────────────────────────────

export interface CurioAddonSettingsContext {
	container: HTMLElement;
	ui: CurioSharedUI;
	spaces: CurioSpaceConfig[];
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
	defaultMatchesSpace?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	/** When true, pins this addon directly into the Space Archive Bar by default (user can override in Settings -> Addons). */
	defaultPinToArchiveBar?: boolean;
	/** Renders addon-specific settings inside Curio's Settings -> Addons detail card. */
	renderSettings?: (ctx: CurioAddonSettingsContext) => (() => void) | void;
}

/** Alias for `CurioAddonManifest`. */
export type CurioAddonRegistration = CurioAddonManifest;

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
	/** Pushes internal addon sub-navigation state into Curio's Back/Forward history stack without tearing down the pane. */
	onPushNavState?: (params: Record<string, string>) => void;
	/** Renders a Space's Stats Dashboard Tab inline inside the addon's own host container. */
	renderStatsTab?: (container: HTMLElement, dashboardTabId: string) => boolean;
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
	/** Optional right-aligned actions mounted inside Curio's shared Addon Shell sub-nav bar. */
	renderHeaderActions?: (container: HTMLElement, ctx: CurioSpaceViewContext) => (() => void) | void;
	/** Optional minimal utility icon button(s) mounted in Curio's Top Bar right to the left of the Profile Avatar. */
	renderTopBarActions?: (container: HTMLElement, ctx: CurioSpaceViewContext) => (() => void) | void;
	render: (ctx: CurioSpaceViewContext) => (() => void) | void;
}

export interface CurioAddonWidgetContext {
	container: HTMLElement;
	studioRoot?: HTMLElement;
	space: CurioSpaceConfig;
	records: CurioVaultRecord[];
	schema: CurioPropertyDescriptor[];
	config: CurioWidgetConfig;
	year: number;
	month: number;
	timeScope: CurioTimeScope;
	onOpenInspector?: (filePath: string) => void;
	onNavigateAddonView?: (addonViewId: string, params?: Record<string, string>) => void;
}

export interface CurioWidgetExtension {
	/** Must start with `addon:` (e.g. `addon:myaddon:custom-chart`). */
	id: string;
	addonId: string;
	addonName: string;
	label: string;
	description: string;
	icon: string;
	allowedSpans: CurioWidgetSpan[];
	defaultSpan: CurioWidgetSpan;
	heightTier: CurioWidgetHeightTier;
	matchesSpace: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	render: (ctx: CurioAddonWidgetContext) => void;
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

export interface CurioInspectorSectionContext {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: CurioSpaceConfig;
	record: CurioVaultRecord;
	schema: CurioPropertyDescriptor[];
	ui: CurioSharedUI;
	onRecordMutated: () => void;
}

export interface CurioInspectorExtension {
	id: string;
	addonId: string;
	addonName: string;
	/** Optional muted subtitle rendered beside `addonName` in the collapsible card header. */
	subtitle?: string;
	/** Mounting slot inside the Side Inspector: `'body'` (default full-width section) or `'hero'` (bottom-right Hero corner badges). */
	slot?: 'body' | 'hero';
	matchesRecord: (record: CurioVaultRecord, space: CurioSpaceConfig) => boolean;
	/** Optional right-side header action buttons rendered inside the collapsible card header bar. */
	renderHeaderActions?: (container: HTMLElement, ctx: CurioInspectorSectionContext) => (() => void) | void;
	render: (ctx: CurioInspectorSectionContext) => (() => void) | void;
}

export interface CurioRecordFieldSpec {
	key: string;
	type: CurioPropertyType;
	label?: string;
}

/**
 * Virtual read-only record fields provided by a Curio addon (never written to note YAML).
 * Automatically available in all built-in Curio Widgets and Library Filter/Sort/Group/Properties.
 */
export interface CurioRecordFieldsExtension {
	id: string;
	addonId: string;
	addonName: string;
	/** Recommended key prefix: `<addonId>.<fieldName>` (e.g. `myaddon.score`). Never written to YAML. */
	fields: CurioRecordFieldSpec[];
	matchesSpace?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	resolve: (record: CurioVaultRecord, space: CurioSpaceConfig) => Record<string, unknown> | null;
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

/**
 * Global Top Bar utility action provided by a Curio addon (mounted across all views when matched).
 */
export interface CurioTopBarActionExtension {
	id: string;
	addonId: string;
	addonName: string;
	matchesSpace?: (space: CurioSpaceConfig, records: CurioVaultRecord[]) => boolean;
	render: (ctx: CurioTopBarActionContext) => (() => void) | void;
}

export type CurioActiveSelectionSource =
	| 'library'
	| 'calendar'
	| 'list'
	| 'favorites'
	| 'ratings'
	| 'notes'
	| 'space';

export interface CurioActiveSelection {
	/** Human-readable description of the current view/filter, e.g. `"Games · Library (Favorites)"`. */
	label: string;
	source: CurioActiveSelectionSource;
	spaceId: string;
	spaceName: string;
	/** Currently visible / filtered `TFile`s in this Curio view. */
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
	openAddonView: (
		addonViewId: string,
		params?: Record<string, string>,
		drilldownFilter?: CurioDrilldownFilter | null,
	) => void;
	openAddonSettings: (addonId?: string) => void;
	openStatsTab?: (spaceId: string, dashboardTabId?: string) => void;
	/** Returns the `TFile` currently open inside Curio's Side Inspector (or `null` when closed). */
	getInspectedFile: () => TFile | null;
	/** Returns the `TFile`s currently visible in Curio's active Space/Library/Collection view (or `null` when closed). */
	getActiveSelection: () => CurioActiveSelection | null;
	notifyDataChanged: () => void;
}

/** Alias for `CurioExtensionAPI`. */
export type CurioPublicAPI = CurioExtensionAPI;

declare global {
	interface WindowEventMap {
		'curio:api-ready': CustomEvent<CurioExtensionAPI>;
	}
}
