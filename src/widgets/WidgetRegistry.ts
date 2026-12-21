import type {
	BuiltinWidgetType,
	MetricAggregation,
	PropertyDescriptor,
	PropertyType,
	WidgetRuleSpec,
	WidgetSpan,
	WidgetType,
} from '../types';
import { curioExtensions } from '../core/ExtensionRegistry';
import { t, type I18nKey } from '../i18n';

export function isAddonWidgetType(type: WidgetType): boolean {
	return type.startsWith('addon:');
}

export const WIDGET_RULES: Record<BuiltinWidgetType, WidgetRuleSpec> = {
	metric: {
		type: 'metric',
		allowedSpans: [3, 4, 6],
		defaultSpan: 4,
		heightTier: 'compact',
		compatibleTypes: ['number', 'text', 'list', 'boolean', 'date'],
	},
	formula: {
		type: 'formula',
		allowedSpans: [3, 4, 6],
		defaultSpan: 4,
		heightTier: 'compact',
		compatibleTypes: ['number'],
	},
	progress: {
		type: 'progress',
		allowedSpans: [4, 6],
		defaultSpan: 4,
		heightTier: 'compact',
		compatibleTypes: ['boolean', 'text', 'list'],
	},
	distribution: {
		type: 'distribution',
		allowedSpans: [4, 5, 6, 8, 12],
		defaultSpan: 5,
		heightTier: 'standard',
		compatibleTypes: ['text', 'list', 'boolean'],
	},
	score_dist: {
		type: 'score_dist',
		allowedSpans: [6, 8, 12],
		defaultSpan: 8,
		heightTier: 'standard',
		compatibleTypes: ['number'],
	},
	last_30_days: {
		type: 'last_30_days',
		allowedSpans: [6, 8, 12],
		defaultSpan: 12,
		heightTier: 'compact',
		compatibleTypes: ['date'],
	},
	treemap: {
		type: 'treemap',
		allowedSpans: [6, 8, 12],
		defaultSpan: 6,
		heightTier: 'standard',
		compatibleTypes: ['text', 'list', 'boolean'],
	},
	activity: {
		type: 'activity',
		allowedSpans: [6, 7, 8, 12],
		defaultSpan: 7,
		heightTier: 'standard',
		compatibleTypes: ['date'],
	},
	weekday: {
		type: 'weekday',
		allowedSpans: [4, 6, 8],
		defaultSpan: 6,
		heightTier: 'standard',
		compatibleTypes: ['date'],
	},
	histogram: {
		type: 'histogram',
		allowedSpans: [4, 6, 8],
		defaultSpan: 6,
		heightTier: 'standard',
		compatibleTypes: ['number', 'date'],
	},
	funnel: {
		type: 'funnel',
		allowedSpans: [4, 6, 8],
		defaultSpan: 4,
		heightTier: 'standard',
		compatibleTypes: ['text', 'list', 'boolean'],
	},
	heatmap: {
		type: 'heatmap',
		allowedSpans: [8, 12],
		defaultSpan: 8,
		heightTier: 'standard',
		compatibleTypes: ['date'],
	},
	coverage: {
		type: 'coverage',
		allowedSpans: [6, 8, 12],
		defaultSpan: 8,
		heightTier: 'standard',
		compatibleTypes: ['schema'],
	},
	ranking: {
		type: 'ranking',
		allowedSpans: [4, 6, 8],
		defaultSpan: 4,
		heightTier: 'standard',
		compatibleTypes: ['number', 'text', 'list'],
	},
	streak: {
		type: 'streak',
		allowedSpans: [6, 8, 12],
		defaultSpan: 6,
		heightTier: 'standard',
		compatibleTypes: ['date'],
	},
	crosstab: {
		type: 'crosstab',
		allowedSpans: [6, 8, 12],
		defaultSpan: 8,
		heightTier: 'standard',
		compatibleTypes: ['text', 'list', 'boolean', 'date'],
	},
};

export const WIDGET_TYPE_ORDER: readonly WidgetType[] = [
	'metric',
	'formula',
	'progress',
	'distribution',
	'score_dist',
	'last_30_days',
	'streak',
	'treemap',
	'activity',
	'weekday',
	'histogram',
	'funnel',
	'heatmap',
	'coverage',
	'ranking',
	'crosstab',
];

export function getWidgetRule(type: WidgetType): WidgetRuleSpec | undefined {
	if (isAddonWidgetType(type)) return curioExtensions.getWidgetRule(type);
	return WIDGET_RULES[type as BuiltinWidgetType];
}

export function getWidgetTypeLabel(type: WidgetType): string {
	if (isAddonWidgetType(type)) {
		return curioExtensions.getWidgetById(type)?.label ?? type.replace(/^addon:/, '');
	}
	return t(`wtype_${type}` as I18nKey);
}

/** Clamps a span strictly to the allowed spans for a given widget type. */
export function clampWidgetSpan(type: WidgetType, span: WidgetSpan): WidgetSpan {
	const rule = getWidgetRule(type);
	if (!rule) return span;
	if (rule.allowedSpans.includes(span)) return span;
	return rule.defaultSpan;
}

/** Returns only discovered properties compatible with `type` (enforces type safety & smart cardinality!). */
export function getCompatibleProperties(
	type: WidgetType,
	schema: PropertyDescriptor[],
): PropertyDescriptor[] {
	const rule = getWidgetRule(type);
	if (!rule || rule.compatibleTypes.includes('schema')) return [];
	const base = schema.filter(prop =>
		(rule.compatibleTypes as readonly string[]).includes(prop.type),
	);
	if (type !== 'progress') return base;

	// Option A for Progress: put boolean properties first, and filter out high-cardinality unique text/list fields (e.g. image, url, title)
	const filtered = base.filter(prop => {
		if (prop.type === 'boolean') return true;
		if (prop.kind === 'file') return false;
		if (prop.distinctCount !== undefined && prop.nonEmptyCount !== undefined) {
			if (prop.distinctCount > 25) return false;
			if (prop.nonEmptyCount >= 10 && prop.distinctCount / prop.nonEmptyCount > 0.5) return false;
		}
		return true;
	});
	const result = filtered.length > 0 ? filtered : base;
	return [...result].sort((a, b) => {
		const aBool = a.type === 'boolean' ? 0 : 1;
		const bBool = b.type === 'boolean' ? 0 : 1;
		if (aBool !== bBool) return aBool - bBool;
		return b.coverage - a.coverage || a.key.localeCompare(b.key);
	});
}

/**
 * Minimum number of compatible properties a widget type needs to be usable
 * (crosstab needs two category/date fields).
 */
export function getMinCompatibleProperties(type: WidgetType): number {
	return type === 'crosstab' ? 2 : 1;
}

/** True when the Space schema cannot support `type` (drives the picker's `.is-unavailable` state). */
export function isWidgetTypeUnavailable(type: WidgetType, compatibleCount: number): boolean {
	if (type === 'formula' || type === 'coverage' || isAddonWidgetType(type)) return false;
	return compatibleCount < getMinCompatibleProperties(type);
}

/** Returns allowed metric aggregations for a specific discovered property type. */
export function getCompatibleAggregations(propType?: PropertyType): MetricAggregation[] {
	if (!propType) return ['count', 'formula'];
	switch (propType) {
		case 'number':
			return ['sum', 'avg', 'min', 'max', 'range', 'count', 'formula'];
		case 'boolean':
			return ['percent_true', 'count'];
		case 'date':
			return ['range', 'count', 'distinct'];
		case 'list':
		case 'text':
			return ['distinct', 'count'];
	}
}
