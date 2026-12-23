import type { BuiltinWidgetType, PropertyDescriptor, WidgetType } from '../../types';
import { curioExtensions, type CurioWidgetExtension } from '../../core/ExtensionRegistry';
import { getWidgetTypeLabel, isAddonWidgetType, isWidgetTypeUnavailable } from '../../widgets/WidgetRegistry';
import { createIcon } from '../primitives';
import { getWidgetTypeMeta } from '../WidgetBuilderControls';
import { t, type I18nKey } from '../../i18n';

export type BuilderCategory = 'all' | 'metrics' | 'time' | 'distribution' | 'ranking' | 'addons';

/** 15 curated Widget Builder types ('coverage' removed from builder; kept in WidgetType for legacy data.json). */
export const WIDGET_CATEGORY_GROUPS: Record<Exclude<BuilderCategory, 'all' | 'addons'>, readonly BuiltinWidgetType[]> = {
	metrics: ['metric', 'formula', 'progress'],
	time: ['activity', 'heatmap', 'last_30_days', 'streak', 'weekday'],
	distribution: ['distribution', 'score_dist', 'histogram', 'treemap', 'crosstab'],
	ranking: ['ranking', 'funnel'],
};

export const WIDGET_TYPE_ORDER: readonly BuiltinWidgetType[] = [
	...WIDGET_CATEGORY_GROUPS.metrics,
	...WIDGET_CATEGORY_GROUPS.time,
	...WIDGET_CATEGORY_GROUPS.distribution,
	...WIDGET_CATEGORY_GROUPS.ranking,
];

const CATEGORY_TABS: readonly { key: Exclude<BuilderCategory, 'addons'>; labelKey: I18nKey }[] = [
	{ key: 'all', labelKey: 'wb_cat_all' },
	{ key: 'metrics', labelKey: 'wb_cat_metrics' },
	{ key: 'time', labelKey: 'wb_cat_time' },
	{ key: 'distribution', labelKey: 'wb_cat_distribution' },
	{ key: 'ranking', labelKey: 'wb_cat_ranking' },
];

const WIDGET_DESC_KEYS: Partial<Record<BuiltinWidgetType, I18nKey>> = {
	metric: 'wb_desc_metric',
	formula: 'wb_desc_formula',
	progress: 'wb_desc_progress',
	activity: 'wb_desc_activity',
	heatmap: 'wb_desc_heatmap',
	last_30_days: 'wb_desc_last_30_days',
	weekday: 'wb_desc_weekday',
	distribution: 'wb_desc_distribution',
	score_dist: 'wb_desc_score_dist',
	histogram: 'wb_desc_histogram',
	treemap: 'wb_desc_treemap',
	ranking: 'wb_desc_ranking',
	funnel: 'wb_desc_funnel',
	streak: 'wtype_streak_desc',
	crosstab: 'wtype_crosstab_desc',
};

export function getWidgetDescription(type: WidgetType): string {
	if (isAddonWidgetType(type)) {
		return curioExtensions.getWidgetById(type)?.description ?? '';
	}
	const key = WIDGET_DESC_KEYS[type as BuiltinWidgetType];
	return key ? t(key) : getWidgetTypeMeta(type).typesBadge;
}

/**
 * Renders the categorized Widget Type Picker grid/cards inside WidgetBuilderModal.
 */
export function renderWidgetTypePicker(params: {
	parent: HTMLElement;
	activeType: WidgetType;
	activeCategory: BuilderCategory;
	hasPickedOnce: boolean;
	addonWidgets?: CurioWidgetExtension[];
	getCompatibleProperties: (type: WidgetType) => PropertyDescriptor[];
	onSelectCategory: (cat: BuilderCategory) => void;
	onBack: () => void;
	onSelectType: (type: WidgetType) => void;
}): void {
	const {
		parent,
		activeType,
		activeCategory,
		hasPickedOnce,
		addonWidgets = [],
		getCompatibleProperties,
		onSelectCategory,
		onBack,
		onSelectType,
	} = params;

	const headRow = parent.createDiv('bc-wb-picker-head');
	const heading = headRow.createSpan({ text: t('wb_type'), cls: 'bc-mono bc-wb-field-lbl' });
	heading.classList.add('bc-u-mb-0');

	if (hasPickedOnce) {
		const backBtn = headRow.createEl('button', { type: 'button', cls: 'bc-btn bc-wb-back-btn' });
		createIcon(backBtn, 'arrow-left', 13);
		backBtn.createSpan({ text: t('nav_back') });
		backBtn.onclick = onBack;
	}

	const addonTypes = addonWidgets.map(w => w.id as WidgetType);
	const effectiveCat: BuilderCategory = activeCategory === 'addons' && addonTypes.length === 0 ? 'all' : activeCategory;

	const pills = parent.createDiv('bc-wb-cat-pills');
	for (const cat of CATEGORY_TABS) {
		const count = cat.key === 'all'
			? WIDGET_TYPE_ORDER.length + addonTypes.length
			: WIDGET_CATEGORY_GROUPS[cat.key].length;
		const label = cat.key === 'all' ? `${t(cat.labelKey)} (${count})` : t(cat.labelKey);
		const pill = pills.createEl('button', {
			type: 'button',
			text: label,
			cls: 'bc-wb-cat-pill',
		});
		pill.dataset.active = String(effectiveCat === cat.key);
		pill.onclick = () => onSelectCategory(cat.key);
	}
	if (addonTypes.length > 0) {
		const addonPill = pills.createEl('button', {
			type: 'button',
			text: `${t('wb_cat_addons')} (${addonTypes.length})`,
			cls: 'bc-wb-cat-pill',
		});
		addonPill.dataset.active = String(effectiveCat === 'addons');
		addonPill.onclick = () => onSelectCategory('addons');
	}

	const visibleTypes: readonly WidgetType[] = effectiveCat === 'all'
		? [...WIDGET_TYPE_ORDER, ...addonTypes]
		: effectiveCat === 'addons'
		? addonTypes
		: WIDGET_CATEGORY_GROUPS[effectiveCat];

	const typeGrid = parent.createDiv('bc-wb-type-grid');
	for (const wt of visibleTypes) {
		const isAddon = isAddonWidgetType(wt);
		const compatibleCount = wt === 'formula' || isAddon ? 1 : getCompatibleProperties(wt).length;
		const unavailable = isWidgetTypeUnavailable(wt, compatibleCount);
		const meta = getWidgetTypeMeta(wt);

		const btn = typeGrid.createEl('button', {
			type: 'button',
			cls: 'bc-wb-type-card',
		});
		btn.dataset.active = String(activeType === wt);
		if (unavailable) {
			// Dimmed + labelled, but still clickable (the builder shows its own empty-state for the property picker).
			btn.addClass('is-unavailable');
			btn.dataset.disabled = 'true';
			btn.setAttribute('title', t('wb_no_compat_props'));
		}

		const topRow = btn.createDiv('bc-wb-type-top');
		const titleWrap = topRow.createDiv('bc-wb-type-title-wrap');
		createIcon(titleWrap, meta.icon, 14);
		titleWrap.createSpan({ text: getWidgetTypeLabel(wt), cls: 'bc-wb-type-name' });
		topRow.createSpan({ text: meta.typesBadge, cls: 'bc-wb-type-badge bc-mono' });

		btn.createDiv({ text: getWidgetDescription(wt), cls: 'bc-wb-type-desc' });
		if (unavailable) {
			btn.createSpan({ text: t('wb_no_compat_props'), cls: 'bc-wb-type-unavail-badge bc-mono' });
		}

		btn.onclick = () => onSelectType(wt);
	}
}

/**
 * Renders the compact single-row Active Widget Type header bar with a "Change Type" action.
 */
export function renderActiveWidgetTypeBar(params: {
	parent: HTMLElement;
	type: WidgetType;
	onChangeType: () => void;
}): void {
	const { parent, type, onChangeType } = params;
	const meta = getWidgetTypeMeta(type);
	const typeBar = parent.createDiv('bc-wb-type-bar');
	const iconBox = typeBar.createDiv('bc-wb-type-bar-icon');
	createIcon(iconBox, meta.icon, 15);

	const info = typeBar.createDiv('bc-wb-type-bar-info');
	const infoHead = info.createDiv('bc-wb-type-bar-head');
	infoHead.createSpan({ text: getWidgetTypeLabel(type), cls: 'bc-wb-type-bar-name' });
	infoHead.createSpan({ text: meta.typesBadge, cls: 'bc-wb-type-bar-badge bc-mono' });
	info.createDiv({ text: getWidgetDescription(type), cls: 'bc-wb-type-bar-desc' });

	const changeBtn = typeBar.createEl('button', {
		type: 'button',
		text: t('wb_change_type'),
		cls: 'bc-btn bc-wb-change-type-btn',
	});
	changeBtn.onclick = onChangeType;
}
