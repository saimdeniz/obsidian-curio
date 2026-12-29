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
 * Renders the Widget Studio v3 gallery picker:
 * inline search + underline category tabs with counts + spacious 2-col untruncated cards.
 */
export function renderWidgetTypePicker(params: {
	parent: HTMLElement;
	activeType: WidgetType;
	activeCategory: BuilderCategory;
	searchQuery: string;
	addonWidgets?: CurioWidgetExtension[];
	getCompatibleProperties: (type: WidgetType) => PropertyDescriptor[];
	onSelectCategory: (cat: BuilderCategory) => void;
	onSearchChange: (q: string) => void;
	onSelectType: (type: WidgetType) => void;
	onCommitType: (type: WidgetType) => void;
}): void {
	const {
		parent,
		activeType,
		activeCategory,
		searchQuery,
		addonWidgets = [],
		getCompatibleProperties,
		onSelectCategory,
		onSearchChange,
		onSelectType,
		onCommitType,
	} = params;

	const addonTypes = addonWidgets.map(w => w.id as WidgetType);
	const effectiveCat: BuilderCategory = activeCategory === 'addons' && addonTypes.length === 0 ? 'all' : activeCategory;

	const toolbar = parent.createDiv('bc-wb3-picker-toolbar');

	// Inline search bar
	const searchWrap = toolbar.createDiv('bc-wb3-search-wrap');
	createIcon(searchWrap, 'search', 14, 'bc-wb3-search-ico');
	const searchInput = searchWrap.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-wb3-search-input',
		placeholder: t('wb_search_widgets'),
		value: searchQuery,
	});
	const clearBtn = searchWrap.createEl('button', {
		type: 'button',
		cls: 'bc-wb3-search-clear',
		attr: { 'aria-label': t('dp_clear') },
	});
	createIcon(clearBtn, 'x', 12);
	clearBtn.classList.toggle('bc-hidden', !searchQuery);

	// Underline category tabs
	const catStrip = toolbar.createDiv('bc-wb3-cat-strip');
	const buildCatTab = (catKey: BuilderCategory, label: string, count: number) => {
		const tab = catStrip.createEl('button', {
			type: 'button',
			cls: 'bc-wb3-cat-tab',
		});
		tab.dataset.active = String(effectiveCat === catKey);
		tab.createSpan({ text: label });
		tab.createSpan({ text: String(count), cls: 'bc-wb3-cat-cnt bc-mono' });
		tab.onclick = () => onSelectCategory(catKey);
	};

	for (const cat of CATEGORY_TABS) {
		const count = cat.key === 'all'
			? WIDGET_TYPE_ORDER.length + addonTypes.length
			: WIDGET_CATEGORY_GROUPS[cat.key].length;
		buildCatTab(cat.key, t(cat.labelKey), count);
	}
	if (addonTypes.length > 0) {
		buildCatTab('addons', t('wb_cat_addons'), addonTypes.length);
	}

	const typeGrid = parent.createDiv('bc-wb3-type-grid');

	const drawGrid = (queryText: string) => {
		typeGrid.empty();
		const q = queryText.trim().toLowerCase();

		const pool: readonly WidgetType[] = effectiveCat === 'all'
			? [...WIDGET_TYPE_ORDER, ...addonTypes]
			: effectiveCat === 'addons'
			? addonTypes
			: WIDGET_CATEGORY_GROUPS[effectiveCat];

		const visibleTypes = q
			? pool.filter((wt) => {
				const lbl = getWidgetTypeLabel(wt).toLowerCase();
				const desc = getWidgetDescription(wt).toLowerCase();
				const badge = getWidgetTypeMeta(wt).typesBadge.toLowerCase();
				return lbl.includes(q) || desc.includes(q) || badge.includes(q);
			})
			: pool;

		if (visibleTypes.length === 0) {
			typeGrid.createDiv({ text: t('wb_no_search_match'), cls: 'bc-wb3-empty bc-mono' });
			return;
		}

		for (const wt of visibleTypes) {
			const isAddon = isAddonWidgetType(wt);
			const compatibleCount = wt === 'formula' || isAddon ? 1 : getCompatibleProperties(wt).length;
			const unavailable = isWidgetTypeUnavailable(wt, compatibleCount);
			const meta = getWidgetTypeMeta(wt);

			const btn = typeGrid.createEl('button', {
				type: 'button',
				cls: 'bc-wb3-type-card',
			});
			btn.dataset.active = String(activeType === wt);
			if (unavailable) {
				btn.addClass('is-unavailable');
				btn.setAttribute('aria-label', t('wb_no_compat_props'));
			}

			const icoBox = btn.createDiv('bc-wb3-type-ico');
			createIcon(icoBox, meta.icon, 16);

			const cardBody = btn.createDiv('bc-wb3-type-body');
			const topRow = cardBody.createDiv('bc-wb3-type-top');
			topRow.createSpan({ text: getWidgetTypeLabel(wt), cls: 'bc-wb3-type-name' });
			topRow.createSpan({ text: meta.typesBadge, cls: 'bc-wb3-type-badge bc-mono' });

			cardBody.createDiv({ text: getWidgetDescription(wt), cls: 'bc-wb3-type-desc' });
			if (unavailable) {
				cardBody.createSpan({ text: t('wb_no_compat_props'), cls: 'bc-wb-type-unavail-badge bc-mono' });
			}

			btn.onclick = () => onSelectType(wt);
			btn.ondblclick = () => onCommitType(wt);
		}
	};

	searchInput.oninput = () => {
		const v = searchInput.value;
		clearBtn.classList.toggle('bc-hidden', !v);
		onSearchChange(v);
		drawGrid(v);
	};

	clearBtn.onclick = () => {
		searchInput.value = '';
		clearBtn.classList.add('bc-hidden');
		onSearchChange('');
		drawGrid('');
		searchInput.focus();
	};

	drawGrid(searchQuery);
}

/**
 * Renders the compact Active Widget Type header card inside the Configure step.
 */
export function renderActiveWidgetTypeBar(params: {
	parent: HTMLElement;
	type: WidgetType;
	onChangeType: () => void;
}): void {
	const { parent, type, onChangeType } = params;
	const meta = getWidgetTypeMeta(type);
	const typeBar = parent.createDiv('bc-wb3-type-bar');
	const iconBox = typeBar.createDiv('bc-wb3-type-bar-icon');
	createIcon(iconBox, meta.icon, 16);

	const info = typeBar.createDiv('bc-wb3-type-bar-info');
	const infoHead = info.createDiv('bc-wb3-type-bar-head');
	infoHead.createSpan({ text: getWidgetTypeLabel(type), cls: 'bc-wb3-type-bar-name' });
	infoHead.createSpan({ text: meta.typesBadge, cls: 'bc-wb3-type-badge bc-mono' });
	info.createDiv({ text: getWidgetDescription(type), cls: 'bc-wb3-type-bar-desc' });

	const changeBtn = typeBar.createEl('button', {
		type: 'button',
		text: t('wb_change_type'),
		cls: 'bc-btn bc-wb-change-type-btn',
	});
	changeBtn.onclick = onChangeType;
}
