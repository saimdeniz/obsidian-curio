import type {
	DrilldownFilter,
	FilterGroup,
	FilterOperator,
	FilterRule,
	SpaceConfig,
	TimeScope,
} from '../types';
import { tList } from '../i18n';
import { cloneFilterGroup } from './QueryEngine';
import { hasActiveFilterGroup } from './SpaceIndex';
import { clamp } from './utils';

export interface ComposeWidgetDrilldownParams {
	space: SpaceConfig;
	timeScope: TimeScope;
	year: number;
	month: number;
	tabFilter?: FilterGroup | null;
	tabName?: string;
	widgetFilter?: FilterGroup | null;
	baseRules?: FilterRule[];
	baseGroups?: FilterGroup[];
	field?: string;
	val?: string | null;
	isEmptyCheck?: boolean;
	operator?: FilterOperator;
	label?: string;
}

/**
 * Composes a 1:1 Records drilldown filter combining every active widget context layer:
 * 1. Active period scope (`year` / `month`) + `space.roles.periodFilter`
 * 2. Active Dashboard Tab filter (cloned as subgroup preserving OR logic)
 * 3. Widget-level filter (cloned as subgroup preserving OR logic)
 * 4. Widget-specific base rules & groups (e.g. Last 30 Days window, Histogram bounds)
 * 5. Clicked slice rule (`field`, `val`, `isEmptyCheck`, `operator`)
 */
export function composeWidgetDrilldown(
	params: ComposeWidgetDrilldownParams,
): DrilldownFilter & { groups?: FilterGroup[] } {
	const {
		space,
		timeScope,
		year,
		month,
		tabFilter,
		tabName,
		widgetFilter,
		baseRules,
		baseGroups,
		field,
		val,
		isEmptyCheck,
		operator,
		label,
	} = params;

	const rules: FilterRule[] = [];
	const groups: FilterGroup[] = [];
	const labelParts: string[] = [];

	// 1 & 2. Active TimeScope (year / month) + optional periodFilter
	const primaryDate = space.roles.primaryDate?.trim();
	if (primaryDate && (timeScope === 'year' || timeScope === 'month')) {
		const yStr = String(year).padStart(4, '0');
		if (timeScope === 'year') {
			rules.push({
				id: 'drill-scope-start',
				property: primaryDate,
				operator: 'gte',
				value: `${yStr}-01-01`,
			});
			rules.push({
				id: 'drill-scope-end',
				property: primaryDate,
				operator: 'lte',
				value: `${yStr}-12-31`,
			});
			labelParts.push(String(year));
		} else {
			const clampedMonth = clamp(Math.trunc(month || 1), 1, 12);
			const mStr = String(clampedMonth).padStart(2, '0');
			const lastDay = new Date(Date.UTC(year, clampedMonth, 0)).getUTCDate();
			const dStr = String(lastDay).padStart(2, '0');
			rules.push({
				id: 'drill-scope-start',
				property: primaryDate,
				operator: 'gte',
				value: `${yStr}-${mStr}-01`,
			});
			rules.push({
				id: 'drill-scope-end',
				property: primaryDate,
				operator: 'lte',
				value: `${yStr}-${mStr}-${dStr}`,
			});
			const monthsShort = tList('months_short');
			const monthLabel = monthsShort[clampedMonth - 1];
			labelParts.push(monthLabel ? `${monthLabel} ${year}` : `${yStr}-${mStr}`);
		}

		const periodFilter = space.roles.periodFilter;
		if (periodFilter && periodFilter.property) {
			rules.push({
				...periodFilter,
				id: periodFilter.id || 'drill-period',
			});
		}
	}

	// 3. Dashboard Tab filter (cloned as subgroup to preserve internal OR logic)
	if (hasActiveFilterGroup(tabFilter)) {
		groups.push(cloneFilterGroup(tabFilter));
	}

	// 4. Widget-level filter (cloned as subgroup to preserve internal OR logic)
	if (hasActiveFilterGroup(widgetFilter)) {
		groups.push(cloneFilterGroup(widgetFilter));
	}

	// 5. Base rules and base groups (e.g. Last 30 Days window, Histogram min/max bounds)
	if (baseRules?.length) {
		for (let i = 0; i < baseRules.length; i++) {
			const r = baseRules[i];
			rules.push({
				...r,
				id: r.id || `drill-base-${i}`,
			});
		}
	}
	if (baseGroups?.length) {
		for (let i = 0; i < baseGroups.length; i++) {
			const g = baseGroups[i];
			if (hasActiveFilterGroup(g)) {
				groups.push(cloneFilterGroup(g));
			}
		}
	}

	// 6. Clicked slice rule
	const effectiveOp: FilterOperator = operator ?? 'is';
	let sliceLabel = '';
	if (field) {
		if (isEmptyCheck) {
			rules.push({ id: 'drill-slice', property: field, operator: 'empty', value: '' });
			sliceLabel = `${field}: empty`;
		} else if (effectiveOp === 'not_empty') {
			rules.push({ id: 'drill-slice', property: field, operator: 'not_empty', value: '' });
			sliceLabel = `${field}: not empty`;
		} else if (val !== null && val !== undefined) {
			rules.push({ id: 'drill-slice', property: field, operator: effectiveOp, value: val });
			sliceLabel = val !== '' ? `${field}: ${val}` : field;
		}
	}

	// 7. Concise readable label summarizing scope + tab + slice
	const cleanTabName = tabName?.trim() ?? '';
	const cleanCustomLabel = label?.trim() ?? '';
	if (cleanTabName && !cleanCustomLabel.startsWith(cleanTabName)) {
		labelParts.push(cleanTabName);
	}
	const finalSlicePart = cleanCustomLabel || sliceLabel;
	if (finalSlicePart) {
		labelParts.push(finalSlicePart);
	}

	const composedLabel = labelParts.filter(Boolean).join(' · ');

	return {
		rules,
		...(groups.length > 0 ? { groups } : {}),
		...(composedLabel ? { label: composedLabel } : {}),
	};
}
