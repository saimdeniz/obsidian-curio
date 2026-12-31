import type { FilterGroup, FilterRule, GroupByConfig, SortRule, TableSummaryType } from './records';
import type { IndexMetricConfig, NumberFormatConfig, WidgetConfig, WidgetSpan } from './widgets';

export type ResolvedThemeMode = 'dark' | 'light';
export type ThemeMode = 'system' | ResolvedThemeMode;
export type UiMode = 'auto' | 'desktop' | 'mobile';
export type LocaleCode = 'en' | 'tr';
export type StudioViewMode =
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
export type TimeScope = 'library' | 'year' | 'month';
export type BackgroundMode = 'default' | 'solid' | 'gradient';
export type GradientStyle = 'top-glow' | 'diagonal' | 'radial';
export type InspectorSortMode = 'note' | 'type' | 'alpha';
export type InspectorViewMode = 'studio' | 'yaml';
export type InspectorSectionStyle = 'action_bar' | 'stats_strip' | 'dates_strip' | 'tag_rows' | 'meta_grid';
export type WikilinkModifierKey = 'ctrl' | 'alt' | 'shift';

export interface InspectorSectionConfig {
	id: string;
	title: string;
	style: InspectorSectionStyle;
	fields: string[];
	collapsed?: boolean;
}
export type SeasonTheme =
	| 'default'
	| 'auto'
	| 'winter'
	| 'autumn'
	| 'spring'
	| 'summer'
	| 'sakura'
	| 'rain'
	| 'starry'
	| 'sunset'
	| 'moonlit'
	| `custom:${string}`;
export type ResolvedSeasonTheme =
	| 'default'
	| 'winter'
	| 'autumn'
	| 'spring'
	| 'summer'
	| 'sakura'
	| 'rain'
	| 'starry'
	| 'sunset'
	| 'moonlit'
	| `custom:${string}`;
export type CustomThemeParticlePreset =
	| 'none'
	| 'snow'
	| 'petals'
	| 'motes'
	| 'leaves'
	| 'sakura'
	| 'rain'
	| 'starry'
	| 'sunset'
	| 'moonlit';

export interface CustomThemeConfig {
	id: string;
	name: string;
	subtitle?: string;
	backdropPath: string; // Vault file path or https:// URL (GIF/WebP/PNG/JPG/AVIF)
	topBarMode: 'fullscreen' | 'crop' | 'separate';
	topBarPath?: string;
	topBarFocusY?: number; // 0..100, default 50
	particlePreset: CustomThemeParticlePreset;
	particleDensity?: number; // 0.4..1.8, default 1
	accentHex?: string; // Primary theme accent hex
	surfaceTintHex?: string; // Subtle atmospheric surface/scrim tint hex
	extractedSwatches?: string[]; // Up to 6 hex swatches from canvas palette analysis
}
export type SeasonDecorMode = 'particles' | 'editorial' | 'festive';
export type AtmosphereScope = 'topbar' | 'full';
export type AtmosphereIntensity = 'subtle' | 'balanced' | 'vivid';
export type CalendarLayoutMode = 'grid' | 'agenda' | 'list';
export type CalendarDimMode = 'show' | 'fade' | 'hide';
export type DiaryLayoutMode = 'ledger' | 'posters';
export type NotesSourceMode = 'heading' | 'property' | 'body';
export type ListPaginationMode = 'scroll' | 'pagination';
export type PageWidthMode = 'full' | 'centered';
export type ArchiveBannerMode = 'default' | 'profile_only' | 'hidden';
export type VisualPreset = 'studio' | 'native';
export type NotesLayoutMode = 'feed' | 'grid' | 'board';
export type TagsViewMode = 'dense' | 'cards';
export type HomeBlockType = 'ytd' | 'custom_shelf' | 'in_progress' | 'upcoming' | 'recent' | 'on_this_day' | 'last_30_days' | 'pinned_view' | 'pinned_widget' | 'widget';
export type HomeShelfRuleMode = 'date_span' | 'date_upcoming' | 'date_recent' | 'date_on_this_day' | 'property_match' | 'all';
export type HomeShelfFilterOp = 'is' | 'is_not' | 'contains' | 'not_empty';
export type BlockWidth = 'full' | 'half';

export type HomeHeroPreset = 'total' | 'logged_year' | 'in_progress' | 'avg_rating';
export type ProfileBentoPreset = 'about' | 'progress' | 'last_logged' | 'top_category';

export interface HomeHeroMetric {
	id: string;
	preset?: HomeHeroPreset;       // Built-in dynamic preset (default 4 tiles)
	metric?: IndexMetricConfig;    // Custom Stats IndexMetricConfig (Sum, Avg, %, Formula, Duration, etc.)
}

export interface ProfileBentoItem {
	id: string;
	preset?: ProfileBentoPreset;   // Built-in Profile preset (default 4 cards)
	field?: string;                // Optional property override (e.g. per-card category for top_category)
	metric?: IndexMetricConfig;    // Custom Stats IndexMetricConfig
}

export interface PosterDisplayConfig {
	cardSize: number;              // 100 – 220px
	imageFit: 'cover' | 'contain';
	aspectRatio: number;           // 0.60 – 2.00 (height / width)
}

export interface HomeBlockConfig {
	id: string;
	type: HomeBlockType;
	title?: string;
	viewId?: string;               // For pinned_view
	widgetId?: string;             // For widget (links to an entry in space.homeWidgets for unified reordering)
	ruleMode?: HomeShelfRuleMode;  // Universal shelf data rule (date_span | date_upcoming | date_recent | property_match | all)
	startDateField?: string;       // For date_span (any date property)
	endDateField?: string;         // For date_span (any date property)
	dateField?: string;            // For date_upcoming / date_recent / last_30_days
	filterProp?: string;           // For property_match (any bool/text/list/number field)
	filterOp?: HomeShelfFilterOp;  // is | is_not | contains | not_empty
	filterVal?: string;            // Expected value when filterProp is set
	sortField?: string;            // Optional sort override ('' = auto, '__title', '__mtime', or any property)
	sortDir?: 'asc' | 'desc';      // Sort direction
	limit?: number;                // 6 | 8 | 10 | 12 | 16 | 24 cards per shelf
	width?: BlockWidth;            // Full (100%) or Half (50% side-by-side)
}

export type BannerStickerViewMode = 'profile' | 'dashboard' | 'slim';

export interface BannerStickerModePlacement {
	x?: number;                    // 0..100 horizontal % along banner
	y?: number;                    // -120..120 vertical offset px from banner bottom
	height?: number;               // 48..460 sticker display height px
	flipX?: boolean;               // Optional horizontal mirror
}

export interface BannerStickerConfig {
	path: string;                  // Vault path or URL (PNG / GIF / WebP)
	enabled: boolean;
	x: number;                     // 0..100 horizontal % along banner
	y: number;                     // -120..120 vertical offset px from banner bottom
	height: number;                // 48..460 sticker display height px
	flipX?: boolean;               // Optional horizontal mirror
	views?: Partial<Record<BannerStickerViewMode, BannerStickerModePlacement>>; // Optional per-view overrides
}

export type ProfileAvatarShape = 'circle' | 'square' | 'portrait';

export interface ProfileConfig {
	displayName: string;
	bio?: string;
	avatarPath?: string;           // Vault image path or URL
	avatarShape?: ProfileAvatarShape; // 'circle' (default) | 'square' (Steam) | 'portrait' (AniList)
	avatarSize?: number;           // 70..220 hero avatar size % (default: 100; ~175% = Steam 166px, ~185% = MAL 225x310)
	avatarFocusX?: number;         // 0..100 horizontal focal point % (default: 50)
	avatarFocusY?: number;         // 0..100 vertical focal point % (default: 50)
	avatarZoom?: number;           // 100..250 avatar crop zoom % (default: 100)
	bannerPath?: string;           // Vault image path or URL
	bannerFocusY?: number;         // 0..100 vertical focal point %
	showBanner?: boolean;          // Default: true
	mediaFolder?: string;          // Vault folder for local uploads (default: Attachments/curio)
	bannerSticker?: BannerStickerConfig; // Optional MyAnimeList-inspired mascot/sticker on banners
}

export interface AmbientConfig {
	season: SeasonTheme;
	animated: boolean;
	decor?: SeasonDecorMode;
	scope?: AtmosphereScope;
	intensity?: AtmosphereIntensity;
	autoApplyAccent?: boolean;
	customThemes?: CustomThemeConfig[];
}

export interface CalendarDimRule {
	property: string;
	value: string;                 // 'true' | 'false' | exact category text
	mode: CalendarDimMode;
}

export interface CalendarPreset {
	id: string;
	name: string;
	dateField: string;
	secondaryDateField?: string;
	layout?: CalendarLayoutMode;
	showCovers?: boolean;
	hideEmptyDays?: boolean;
	dimRule?: CalendarDimRule;
	filters?: FilterGroup;
}

export interface CanvasBackgroundConfig {
	mode: BackgroundMode;
	colorA: string;
	colorB: string;
	style: GradientStyle;
	intensity: number; // 0.10 .. 0.75
}

export type SpaceSourceMode = 'folder' | 'tag' | 'property';

export interface SpaceSourceConfig {
	mode: SpaceSourceMode;
	value: string;                 // Legacy/primary value (e.g. "Work/Projects", "#journal")
	/** Optional multi-value OR sources (multiple folders, multiple tags, or multiple property values). */
	values?: string[];
	/** Optional vault folder paths excluded from this Space (applies to folder, tag, and property modes). */
	excludeFolders?: string[];
	propertyKey?: string;          // Used when mode === 'property'
	propertyValue?: string;        // Used when mode === 'property'
	extraFilters?: FilterGroup;
}

export interface SpaceFieldRoles {
	primaryDate?: string;          // Discovered date property (default for Year/Month, Calendar, Diary)
	rangeStartDate?: string;       // Optional start date property (unlocks spans, proration, Diary In Progress)
	coverImage?: string;           // Discovered cover/image property (default for Cards & Inspector)
	coverImageFallbacks?: string[]; // Ordered fallback cover properties used when coverImage is empty/missing
	bannerImage?: string;          // Optional wide banner property for Side Inspector backdrop (falls back to coverImage)
	periodFilter?: FilterRule;     // Optional inclusion filter for Year/Month scopes
}

export interface SpaceFeatures {
	calendarEnabled: boolean;      // Default: true
	diaryEnabled: boolean;         // Default: false (opt-in per Space)
	diaryShowInProgress?: boolean; // Default: true (opt-out per Space)
	diaryInProgressMode?: 'date_span' | 'property'; // Default: 'date_span' (startDate set, endDate empty)
	diaryInProgressField?: string; // Property key when diaryInProgressMode === 'property'
	diaryInProgressValue?: string; // Optional expected value (empty = any truthy/non-empty value)
	diaryStartDate?: string;       // Dedicated History start date (e.g. startDate)
	diaryEndDate?: string;         // Dedicated History completion/entry date (e.g. endDate)
	diaryDisplayFields?: string[]; // Up to 4 user-chosen metadata columns on History Ledger rows
	diaryLayout?: DiaryLayoutMode; // 'ledger' (default) | 'posters'
	diaryViews?: SavedBaseView[];  // Independent History-scoped saved views (separate from Library baseViews)
	diaryGlobalFilters?: FilterGroup; // Independent History-scoped "All views" filter group
	diaryActiveViewId?: string;    // Active History SavedBaseView ID
	collectionViews?: SavedBaseView[]; // Shared Collection-scoped saved views (Ratings, Favorites, Notes, Shelves)
	collectionGlobalFilters?: FilterGroup; // Shared Collection-scoped "All views" filter group
	ratingsActiveViewId?: string;
	favoritesActiveViewId?: string;
	notesActiveViewId?: string;
	shelvesActiveViewId?: string;
	diaryLedgerDensity?: 'cozy' | 'compact'; // Ledger row spacing density (default: 'cozy')
	diaryShowCovers?: boolean;     // Show mini poster thumbnails on Ledger rows (default: true)
	diaryRatingField?: string;     // Dynamic discovered numeric rating field (e.g. personalRating)
	diaryRatingScale?: number;     // Max rating scale (5 | 10 | 100 | custom) -> normalized to 5★
	favoriteProperty?: string;     // Optional YAML property for two-way Favorites sync
	favoriteValue?: string;        // Optional value to match (default: boolean true / truthy)
	diaryPosterStyle?: PosterDisplayConfig; // Optional Space override for Poster History cards
	notesEnabled?: boolean;        // Default: false (opt-in per Space)
	notesSourceMode?: NotesSourceMode; // 'heading' | 'property' | 'body'
	notesHeading?: string;         // Primary Markdown heading title (e.g. "Notes", "Review")
	notesHeadings?: string[];      // Optional multi-tab Markdown headings (e.g. ["Notes", "Review", "Quotes"])
	notesProperty?: string;        // Frontmatter text property when notesSourceMode === 'property'
	notesLayout?: NotesLayoutMode; // 'feed' (default) | 'grid' | 'board'
	notesPosterStyle?: PosterDisplayConfig; // Legacy optional Space override for Notes covers
	notesDisplayByLayout?: Partial<Record<NotesLayoutMode, PosterDisplayConfig>>; // Independent display settings per Notes layout
	notesShowCovers?: boolean;     // Default: true
	noteCardColors?: Record<string, string>; // Optional per-note card color map (filePath -> presetKey | #hex), never mutates note YAML
	tagsEnabled?: boolean;         // Default: true (opt-out per Space)
	tagsProperties?: string[];     // User-pinned taxonomy properties in Tags view
	tagsFieldOrder?: string[];     // User drag-reordered taxonomy property pill order in Shelves/Tags view
	tagsViewMode?: TagsViewMode;   // 'dense' (default) | 'cards'
	ratingsEnabled?: boolean;      // Default: true (Profile Ratings & Favorites tab)
	awardsEnabled?: boolean;       // Default: true (Profile Awards tab — year-based awards)
	awardsDateField?: string;      // Optional date property restricting eligible entries per award year
	awardsCategories?: string[];   // Customizable per-Space award categories
	listsEnabled?: boolean;        // Default: true (WeTrakr-style Static & Dynamic Lists)
	activityEnabled?: boolean;     // Default: true (WeTrakr-style Activity & Habits)
}

export interface SpaceListConfig {
	id: string;
	name: string;
	description?: string;
	kind: 'static' | 'dynamic';
	itemPaths?: string[];          // Ordered filePaths for static lists
	filters?: FilterGroup;         // Live filter rules for dynamic lists
	progressRule?: FilterRule;     // Zero-hardcoding completion rule (any property + operator + value)
	createdAt: number;
}

export type BaseLayoutType = 'cards' | 'table' | 'shelf';
export type CoverSlotPosition = 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
export type CoverCornerDirection = 'row' | 'column';
export type CoverSlotDisplayMode = 'logo_or_text' | 'logo' | 'icon_text' | 'text';
export type CoverSlotClickMode = 'popover' | 'cycle';
export type CoverBadgeSize = 'auto' | 'xs' | 'sm' | 'md' | 'lg';
export type CoverMultiValueStyle = 'capsule' | 'grid' | 'counter';
export type CoverLogoPackId = 'gaming' | 'streaming';
export type ShelfViewMode = 'bookshelf' | 'gameshelf_spine' | 'gameshelf_box';
export type ShelfSpineColorMode = 'palette' | 'cover' | 'stripe';
export type ShelfMaterial = 'hairline' | 'walnut' | 'oak' | 'slate' | 'alcove';
export type ShelfSpineFinish = 'matte' | 'ribbed' | 'foil' | 'linen' | 'mixed';
export type ShelfPropStand = 'none' | 'acrylic' | 'plinth' | 'brass';

export type ShelfPropAnchor =
	| { kind: 'after_record'; recordPath: string }
	| { kind: 'on_stack'; recordPath: string }
	| { kind: 'shelf_end'; groupKey?: string; rowIndex: number };

export interface ShelfPropConfig {
	id: string;
	label: string;
	/** Vault-relative image path or https:// URL (transparent PNG / WebP recommended). */
	imagePath: string;
	/** Rendered figure height in px (72..188, default 148). */
	height?: number;
	/** Collector base & 3D framing mode. */
	stand?: ShelfPropStand;
	/** Horizontally mirror the figure. */
	flipX?: boolean;
	/** Shelf ambient lighting brightness percentage (72..108, default 94). */
	brightness?: number;
	/** Deterministic shelf placement anchor (inline after a record, perched on a stack, or shelf end). */
	anchor: ShelfPropAnchor;
}

export interface CoverSlotConfig {
	position: CoverSlotPosition;
	property: string;
	mode: CoverSlotDisplayMode;
	/** Optional Lucide icon ID attached directly to this corner slot (e.g. 'heart', 'clock'). */
	icon?: string;
	/** Optional custom hex color for this slot's badge background. */
	color?: string;
	/** For boolean properties: render only when value is true (default: true). */
	onlyWhenTrue?: boolean;
	/** Opt-in: allow clicking this badge directly on covers to edit the property in frontmatter. */
	interactive?: boolean;
	/** For interactive text properties: open a picker popover (default) or 1-click cycle known values. */
	clickMode?: CoverSlotClickMode;
}

export interface CoverValueStyle {
	/** Optional Lucide icon ID (e.g. 'gamepad-2', 'check-circle'). */
	icon?: string;
	/** Optional uploaded/vault image path or URL (PNG/SVG/WebP). */
	image?: string;
	/** Optional custom hex color shared across Cover Badges & Shelf top bands. */
	color?: string;
	/** When true, hides this value from cover corner overlays. */
	hidden?: boolean;
}

export interface CoverProgressConfig {
	enabled: boolean;
	currentProperty: string;
	totalProperty: string;
	showLabel?: boolean;
}

export interface ShelfConfig {
	mode: ShelfViewMode;
	thicknessProperty?: string;       // Optional numeric property scaling Bookshelf spine width (e.g. pages)
	stripeProperty?: string;          // Optional property coloring Gameshelf top band & Bookshelf accent stripe
	spineColorMode?: ShelfSpineColorMode; // 'palette' (default editorial tones) | 'cover' (dominant cover color) | 'stripe' (brand color + subtle variation)
	coverArtBand?: boolean;           // Optional miniature cover art window near the top of each spine (compatible with any Spine Color & Top Band)
	colorProperty?: string;           // Optional property to group spine colors in 'palette' mode (empty = per-record title)
	showTitleOnSpine?: boolean;       // Default: true
	material?: ShelfMaterial;         // Physical shelf board / backdrop finish
	spineFinish?: ShelfSpineFinish;   // Bookshelf spine surface finish
	leanEndBook?: boolean;            // Tilt the last book/case on a non-full shelf
	shelfGlow?: boolean;              // Subtle ambient under-shelf illumination
	faceOutFavorites?: boolean;       // Display favorited records face-out on the shelf
	horizontalStacks?: boolean;       // Group occasional runs of 2-3 books/cases into horizontal stacks
	brassPlaques?: boolean;           // Pin grouped shelf titles directly onto the shelf board ledge
	cabinetFrame?: boolean;           // Enclose shelves in a recessed bookcase cabinet frame
	props?: ShelfPropConfig[];        // User-placed custom decorative figures / shelf props
}

export interface CoverStudioConfig {
	slots?: CoverSlotConfig[];
	cornerLayouts?: Partial<Record<CoverSlotPosition, CoverCornerDirection>>;
	/** Cover badge sizing: 'auto' scales fluidly with card width via CSS container queries, or fixed 'xs'|'sm'|'md'|'lg'. */
	badgeSize?: CoverBadgeSize;
	/** Multi-value rendering style inside a single cover slot: 'capsule' | 'grid' | 'counter'. */
	multiValueStyle?: CoverMultiValueStyle;
	/** Max visible items in 'capsule' mode before '+N' overflow (1..4, or 0 for all; default 3). */
	multiValueMax?: number;
	enabledLogoPacks?: CoverLogoPackId[];
	logoMappings?: Record<string, string>; // legacy lowercase value -> vault path / URL / pack:<id>
	valueColors?: Record<string, string>;  // legacy lowercase value -> custom hex color
	/** Property-scoped value visuals keyed by `${property.toLowerCase()}::${value.toLowerCase()}`. */
	valueStyles?: Record<string, CoverValueStyle>;
	progress?: CoverProgressConfig;
	shelf?: ShelfConfig;
}

export interface SavedBaseView {
	id: string;
	name: string;
	layout: BaseLayoutType;
	shelfMode?: ShelfViewMode;     // Optional per-view Physical Shelf mode override (falls back to space.coverStudio.shelf.mode)
	cardSize: number;              // 130 – 320px
	imageProperty: string;         // '' for none
	imageFit: 'cover' | 'contain';
	aspectRatio: number;           // 0.55 – 2.00 (height / width)
	sorts: SortRule[];
	groupBy?: GroupByConfig;
	filters: FilterGroup;          // "This view" filter scope
	visibleProperties: string[];   // Ordered visible columns / card fields
	propertiesInitialized?: boolean; // Distinguishes untouched defaults from intentional Hide All ([])
	summaries?: Record<string, TableSummaryType>;
	columnWidths?: Record<string, number>; // Optional user-resized Table column widths in px
}

export interface DashboardTabConfig {
	id: string;
	name: string;
	widgets: WidgetConfig[];
	indexStrip: IndexMetricConfig[];
	filter?: FilterGroup;          // Optional tab-scoped filter applied to all widgets & KPIs in this tab
	drillTarget?: string;          // Optional tab-level default Click-Opens view ('records'/undefined = Library, or active Addon Space View ID)
	insightProperty?: string;      // Optional Hero insight pill property key (''/undefined = Auto, '__none__' = Hidden)
}

export type ProfileHeroTimeRange = 'week' | 'month' | 'year' | 'all';

export type ProfileShelfSource = 'diary_in_progress' | 'favorites' | 'property' | 'list' | 'recent_logged';
export type ProfileShelfSort = 'default' | 'date_desc' | 'rating_desc' | 'title_asc';

export interface ProfileShelfConfig {
	id: string;
	title?: string;            // Optional custom heading (e.g. "Currently Playing", "Hall of Fame", "Up Next")
	source: ProfileShelfSource;
	property?: string;         // When source === 'property': any frontmatter/formula property
	value?: string;            // When source === 'property': matching value ('' = any non-empty)
	listId?: string;           // When source === 'list': Space list ID
	sort?: ProfileShelfSort;   // 'default' | 'date_desc' | 'rating_desc' | 'title_asc'
	accentHue?: 1 | 2 | 3 | 4 | 5;
}

export interface ProfileShowcaseConfig {
	showAllTimeHero?: boolean;          // Default: true (Full-Bleed All-Time Hero + Latest Highlights ribbon)
	heroTimeRange?: ProfileHeroTimeRange; // Active time window on Profile Hero ('week' | 'month' | 'year' | 'all')
	heroDateField?: string;             // Optional date field for Profile Hero time window (auto-falls back to diaryEndDate / primaryDate)
	heroMetricField?: string;           // Any numeric property (e.g. playTime, pages) or '' for total count
	heroMetricAgg?: 'sum' | 'avg' | 'count';
	heroMetricLabel?: string;           // Custom display label
	showSpotlight?: boolean;            // Default: true (#1 Hero + 2x2 Runner-Ups)
	spotlightField?: string;            // Any numeric property
	spotlightTitle?: string;            // Custom section title
	showBreakdowns?: boolean;           // Default: true (3-column dynamic property breakdowns)
	breakdownFields?: string[];         // Up to 3 user-selected Space properties
	breakdownTitles?: string[];         // Optional custom headings per column
	showHabitsRatings?: boolean;        // Default: true (2x2 Habits + Ratings spectrum)
}

export interface PinnedLinkConfig {
	property: string;
	label?: string;
}

export interface SpaceQuickAction {
	id: string;
	/** Registered Obsidian command ID (e.g. 'obsidian-media-db:open-media-db-search-modal-with-game'). */
	commandId: string;
	/** Optional custom label / tooltip (falls back to live Obsidian command name). */
	label?: string;
	/** Optional Lucide icon ID (e.g. 'plus', 'refresh-cw', 'lock', 'clock'). */
	icon?: string;
	/** Top Bar only: group this command inside a shared quick-actions menu button instead of pinning it as its own icon. */
	groupInMenu?: boolean;
	/** Side Inspector only: open the inspected note in a tab before executing (for third-party plugins requiring an active MarkdownView). */
	openNoteFirst?: boolean;
}

export interface SpaceQuickActionsConfig {
	/** Commands bound to Curio's Top Bar Quick Action area (rendered side-by-side by default; items with `groupInMenu` share a compact popover button). */
	topBar?: SpaceQuickAction[];
	/** Commands bound to Curio's Side Inspector Hero quick action icons (next to Add to List & History). */
	inspector?: SpaceQuickAction[];
}

export const DEFAULT_SPACE_ICON = 'layers';

export interface SpaceConfig {
	id: string;
	name: string;
	icon?: string;                 // Optional Lucide icon name (default: 'layers')
	source: SpaceSourceConfig;
	roles: SpaceFieldRoles;
	features: SpaceFeatures;
	globalFilters: FilterGroup;    // "All views" filter scope for this Space
	formulas: Record<string, string>; // Space-scoped reusable formula.* definitions
	propertyFormats?: Record<string, NumberFormatConfig>; // Space-wide read-only display formatters per property
	indexStrip: IndexMetricConfig[]; // Legacy primary strip (synced with dashboardTabs[0])
	widgets: WidgetConfig[];         // Legacy primary widgets (migrated into dashboardTabs)
	dashboardTabs?: DashboardTabConfig[]; // User-defined Dashboard sub-tabs (zero hardcoded tabs)
	activeDashboardTabId?: string;
	baseViews: SavedBaseView[];
	activeBaseViewId?: string;
	calendarDateField?: string;    // User's last selected date field in Calendar view
	secondaryDateField?: string;   // Optional secondary date layer rendered in Calendar (undefined/'' = none)
	calendarShowCovers?: boolean;
	calendarLayout?: CalendarLayoutMode;
	calendarHideEmptyDays?: boolean; // Default: false (all days 1..31 visible, toggle to hide)
	calendarSidebarCollapsed?: boolean;
	calendarMetaFields?: string[];   // Up to 2 optional metadata fields on Calendar cards/rows
	calendarDimRule?: CalendarDimRule;
	calendarFilters?: FilterGroup;
	calendarPresets?: CalendarPreset[];
	activeCalendarPresetId?: string;
	calendarPosterStyle?: PosterDisplayConfig; // Optional Space override for Calendar poster cards
	pinnedFavorites?: string[];      // Up to 6 pinned record filePaths (zero YAML required)
	homePinnedViewIds?: string[];    // Legacy SavedBaseView ids (auto-migrated into homeBlocks)
	homeShowYtd?: boolean;           // Active toggle for the Home Dashboard YTD progress strip (default: true)
	homeYtdDateField?: string;       // Optional date property override for the 12-month YTD Tempo Strip
	homeBlocks?: HomeBlockConfig[];  // User-customizable Home Dashboard poster shelves
	homeHeroMetrics?: HomeHeroMetric[]; // Optional 1–6 customizable hero KPI tiles (default: 4 built-in presets)
	homeWidgets?: WidgetConfig[];    // Full Stats Widget Engine widgets embedded on Dashboard!
	homePosterStyle?: PosterDisplayConfig; // Optional Space override for Home Dashboard shelf cards
	profileWidgets?: WidgetConfig[]; // Full Stats Widget Engine widgets embedded on Profile!
	profileBentoItems?: ProfileBentoItem[]; // Optional 1–6 customizable Profile Bento cards (default: 4 built-in presets)
	profileShowBento?: boolean;      // Legacy optional bento flag (preserved for backup compatibility)
	profileShowInProgress?: boolean; // Legacy optional flag (auto-migrated into profileShelves)
	profileShowFavorites?: boolean;  // Legacy optional flag (auto-migrated into profileShelves)
	profileShelves?: ProfileShelfConfig[]; // Zero-hardcoded customizable Profile poster shelves
	profileShowcase?: ProfileShowcaseConfig; // Zero-hardcoded WeTrakr Profile Showcase settings
	profileCategoryField?: string;   // Optional field for Profile Bento Top Category card
	pinnedLinkProperties?: (string | PinnedLinkConfig)[]; // Up to 6 user-pinned URL properties with optional custom labels
	inspectorPinnedReadouts?: string[]; // Up to 4 user-pinned formatted readout properties/formulas in SideInspector
	quickActions?: SpaceQuickActionsConfig; // Zero-hardcoded Space-level Top Bar & Side Inspector Obsidian command shortcuts
	inspectorQuickCols?: 2 | 3 | 4; // Quick Fields grid column count (default: 2)
	inspectorQuickFields?: string[]; // Custom Spotlight / Quick Fields in SideInspector v2
	inspectorHiddenFields?: string[]; // Custom Technical / Hidden Fields in SideInspector v2
	inspectorSections?: InspectorSectionConfig[]; // Customizable Studio View sections per Space (Side Inspector v3)
	inspectorHideEmpty?: boolean; // Hide empty fields while reading in Side Inspector (default: true)
	inspectorYamlGrouped?: boolean; // Group YAML Details by property type into collapsible sections (default: true)
	inspectorBackdropBlur?: number; // 0..100 Side Inspector backdrop blur % (undefined = auto: 0% for bannerImage, 100% soft for cover fallback)
	wikilinkDefaultAction?: 'open' | 'filter'; // Default click behavior on [[Wikilinks]] in SideInspector (default: 'open')
	wikilinkModifierKey?: WikilinkModifierKey; // Modifier key that invokes the opposite action (default: 'ctrl')
	coverStudio?: CoverStudioConfig; // Cover corner slots, logo packs/custom value logos, 2-prop progress bar, Shelf View config
	awardsByYear?: Record<string, Record<string, string[]>>; // year -> category -> ordered filePaths (index 0 = Winner)
	lists?: SpaceListConfig[]; // User-defined Static & Dynamic Lists with zero-hardcoding progress rules
}

export interface OverviewPinRef {
	spaceId: string;
	widgetId: string;
	spanOverride?: WidgetSpan;
}

export type OverviewBuiltinId = 'archive_mix' | 'cross_activity' | 'unified_heatmap';

export interface OverviewBuiltinCardConfig {
	id: OverviewBuiltinId;
	span: WidgetSpan;
	hidden?: boolean;
	viewMode?: 'bar' | 'donut';
}

export interface StatsOverviewConfig {
	builtins: OverviewBuiltinCardConfig[];
	dateSourceBySpace?: Record<string, string>; // '' = auto, '__none__' = exclude, or property key
}

export const DEFAULT_OVERVIEW_BUILTINS: OverviewBuiltinCardConfig[] = [
	{ id: 'archive_mix', span: 5, viewMode: 'donut' },
	{ id: 'cross_activity', span: 7 },
	{ id: 'unified_heatmap', span: 12 },
];

export interface SavedDashboardTemplate {
	id: string;
	name: string;
	widgets: WidgetConfig[];
	indexStrip: IndexMetricConfig[];
}

export interface NativePresetProfileSnapshot {
	showBanner: boolean;
	stickerEnabled?: boolean;
}

export interface AddonUserConfig {
	enabled: boolean;
	/** When undefined, Curio uses the addon's default space matcher; when set, explicitly restricts to these space IDs. */
	linkedSpaceIds?: string[];
	/** When undefined, falls back to the addon manifest's `defaultPinToArchiveBar`; when boolean, overrides pinning in the Space Archive Bar. */
	pinToArchiveBar?: boolean;
}

export interface CurioSettings {
	schemaVersion: number;
	themeMode: ThemeMode;
	uiMode?: UiMode;               // 'auto' (default) | 'desktop' | 'mobile'
	locale: LocaleCode;
	accentHex: string;             // User custom accent color (default: #C4452B editorial vermilion)
	background: CanvasBackgroundConfig;
	hideViewHeader: boolean;       // Hide Obsidian's native .view-header bar on Curio leaf
	pageWidth?: PageWidthMode;     // 'full' (edge-to-edge) | 'centered' (editorial max-width, Calendar & Banner stay full-bleed)
	archiveBannerMode?: ArchiveBannerMode; // 'default' (Profile+sub-tabs) | 'profile_only' | 'hidden'
	visualPreset?: VisualPreset;   // 'studio' (Editorial Studio default) | 'native' (Obsidian Native minimal preset)
	/** Temporary snapshot of profile banner/mascot toggles saved when entering Obsidian Native, restored on exit. */
	nativePresetSnapshot?: NativePresetProfileSnapshot;
	inspectorSortMode?: InspectorSortMode; // Side Inspector property ordering ('note' | 'type' | 'alpha')
	inspectorViewMode?: InspectorViewMode; // Side Inspector mode ('studio' | 'yaml')
	listNavigationMode?: ListPaginationMode; // 'scroll' (default) | 'pagination'
	listPageSize?: number;         // 24 | 48 | 96 | 120 (default: 48)
	spaces: SpaceConfig[];         // Starts EMPTY ([]) — zero hardcoded tabs!
	activeSpaceId: string;         // Active space.id (empty when no spaces exist)
	addonConfig?: Record<string, AddonUserConfig>; // Per-addon enabled state & linked Spaces managed by Curio
	activeView: StudioViewMode;
	activeTimeScope: TimeScope;
	activeYear: number;
	activeMonth: number;           // 1..12
	overviewPins: OverviewPinRef[];
	statsOverview?: StatsOverviewConfig;
	customTemplates?: SavedDashboardTemplate[];
	headerTabs?: StudioViewMode[];   // User-customized top bar tabs (default: home, records, calendar, dashboard)
	profileTabOrder?: StudioViewMode[]; // User-customized order for Profile Archive sub-nav bar
	profile?: ProfileConfig;
	ambient?: AmbientConfig;
}

export const DEFAULT_HEADER_TABS: StudioViewMode[] = ['home', 'records', 'calendar', 'dashboard'];

export const DEFAULT_PROFILE: ProfileConfig = {
	displayName: 'Explorer',
	bio: '',
	avatarPath: '',
	avatarFocusX: 50,
	avatarFocusY: 50,
	avatarZoom: 100,
	bannerPath: '',
	bannerFocusY: 35,
	showBanner: true,
};

export const DEFAULT_AMBIENT: AmbientConfig = {
	season: 'default',
	animated: true,
	decor: 'editorial',
	scope: 'topbar',
	intensity: 'balanced',
	autoApplyAccent: false,
};

export const DEFAULT_BACKGROUND: CanvasBackgroundConfig = {
	mode: 'default',
	colorA: '#1E1A17',
	colorB: '#131920',
	style: 'top-glow',
	intensity: 0.35,
};

export const DEFAULT_SETTINGS: CurioSettings = {
	schemaVersion: 2,
	themeMode: 'dark',
	uiMode: 'auto',
	locale: 'en',
	accentHex: '#C4452B',
	background: { ...DEFAULT_BACKGROUND },
	hideViewHeader: true,
	pageWidth: 'full',
	archiveBannerMode: 'default',
	inspectorSortMode: 'note',
	inspectorViewMode: 'studio',
	listNavigationMode: 'scroll',
	listPageSize: 48,
	spaces: [],
	activeSpaceId: '',
	activeView: 'home',
	activeTimeScope: 'year',
	activeYear: new Date().getUTCFullYear(),
	activeMonth: new Date().getUTCMonth() + 1,
	overviewPins: [],
	customTemplates: [],
	headerTabs: [...DEFAULT_HEADER_TABS],
	profile: { ...DEFAULT_PROFILE },
	ambient: { ...DEFAULT_AMBIENT },
};
