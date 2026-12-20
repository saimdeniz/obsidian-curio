import type { FilterGroup, PropertyType } from './records';

// ─── Widget Types & Fixed Layout Constraints ──────────────────────────────────

export type BuiltinWidgetType =
	| 'metric'
	| 'formula'
	| 'progress'
	| 'distribution'
	| 'score_dist'
	| 'last_30_days'
	| 'treemap'
	| 'activity'
	| 'weekday'
	| 'histogram'
	| 'funnel'
	| 'heatmap'
	| 'coverage'
	| 'ranking'
	| 'streak'
	| 'crosstab';

export type AddonWidgetType = `addon:${string}`;
export type WidgetType = BuiltinWidgetType | AddonWidgetType;

export type WidgetSpan = 3 | 4 | 5 | 6 | 7 | 8 | 12;
export type WidgetHeightTier = 'compact' | 'standard';

export type MetricAggregation =
	| 'count'
	| 'distinct'
	| 'sum'
	| 'avg'
	| 'min'
	| 'max'
	| 'range'
	| 'percent_true'
	| 'formula';

export type DistributionChartStyle = 'donut' | 'bar-horizontal' | 'bar-vertical' | 'pills' | 'spotlight' | 'gauge';
export type StatsSectionTint = 'charcoal' | 'indigo' | 'teal' | 'violet' | 'amber' | 'rose';
export type ActivityResolution = 'monthly' | 'weekly' | 'yearly';
export type ActivityChartStyle = 'bar' | 'area';
export type ActivityMeasureMode = 'count' | 'avg' | 'sum';

export type NumberFormatMode = 'raw' | 'duration_min' | 'duration_sec' | 'duration_ms' | 'custom_scale';
export type DurationDisplayStyle = 'h' | 'hm' | 'd' | 'm' | 's';

export interface NumberFormatConfig {
	mode: NumberFormatMode;
	display?: DurationDisplayStyle; // For duration_* modes ('h', 'hm', 'd', 'm', 's')
	divisor?: number;               // For custom_scale (e.g. 60, 1000, 1024)
	multiplier?: number;            // For custom_scale (e.g. 0.621)
	decimals?: number;              // 0..2
	unit?: string;                  // Suffix (e.g. 'h', 'km', 'GB', '$')
}

export interface WidgetRuleSpec {
	type: WidgetType;
	allowedSpans: readonly WidgetSpan[];
	defaultSpan: WidgetSpan;
	heightTier: WidgetHeightTier;
	compatibleTypes: readonly (PropertyType | 'schema')[];
}

export interface WidgetConfig {
	id: string;
	type: WidgetType;
	title: string;
	field: string;                         // Note property, file.* property, formula.*, or '__schema__'
	alternateFields?: string[];            // Optional extra compatible fields for in-widget tab switching (e.g. releaseDate · startDate · endDate)
	span: WidgetSpan;
	isSection?: boolean;                   // True for Full-Bleed Colored Stats Section dividers
	sectionTint?: StatsSectionTint;        // Full-bleed band tint ('charcoal' | 'indigo' | 'teal' | 'violet' | 'amber' | 'rose')
	sectionColor?: string;                 // Optional custom hex color for full-bleed atmospheric halo glow ('none' = neutral)
	sectionSubtitle?: string;              // Optional section description under title
	filter?: FilterGroup;                  // Optional widget-level filter
	// Metric / Formula options
	aggregation?: MetricAggregation;
	formulaExpr?: string;
	unit?: string;
	goalTarget?: number;
	goalPeriod?: 'auto' | 'year' | 'month';
	showComparison?: boolean;              // Optional previous-period delta ("+14% vs 2025")
	numberFormat?: NumberFormatConfig;     // Optional per-widget numeric scale/duration display override
	// Distribution / Treemap / Ranking options
	chartStyle?: DistributionChartStyle;
	weightField?: string;                  // Optional numeric/formula field for Treemap/Heatmap weight
	topN?: number;
	sortAscending?: boolean;
	includeValues?: string[];              // Whitelist: tally ONLY these specific values in categorical charts
	excludeValues?: string[];              // Blacklist: exclude noisy umbrella tokens (e.g. 'game') from categorical charts
	// Activity / Weekday options
	resolution?: ActivityResolution;
	activityStyle?: ActivityChartStyle;
	activityMeasure?: ActivityMeasureMode;
	activityMeasureField?: string;
	stackByField?: string;
	// Histogram / Date Span options
	rangeStartField?: string;
	spreadDateRange?: boolean;
	trimOutliers?: boolean;                // Clamp skewed upper tail at P95 into an overflow '+' bucket
	bucketCount?: number;
	// Funnel / Progress options
	funnelStages?: string[];               // Ordered category values for stage funnel
	targetValue?: string;                  // Target value for progress completion %
	// Universal optional bottom KPI summary strip & custom 16M accent color
	showSummary?: boolean;                 // Explicit override; defaults ON for score_dist / histogram / activity / progress / streak
	accentColor?: string;                  // Optional per-widget hex accent color (inherits Studio accent when unset)
	// Cross-tab options
	secondaryField?: string;               // Column category/year for crosstab
	// Optional drilldown view override ('records' / omitted = Library, or an active Addon Space View ID)
	drillTarget?: string;
}

export interface IndexMetricConfig {
	id: string;
	label: string;
	field: string;
	aggregation: MetricAggregation;
	formulaExpr?: string;
	unit?: string;
	showComparison?: boolean;
	/** Optional opt-in addon index metric ID (e.g. `addon:myaddon:active-count`). */
	addonMetricId?: string;
}
