import { curioExtensions } from '../core/ExtensionRegistry';
import { t } from '../i18n';
import { createIcon } from '../ui/primitives';
import {
	renderFormulaWidget,
	renderFunnelWidget,
	renderMetricWidget,
	renderProgressWidget,
	renderRankingWidget,
	type WidgetRenderContext,
} from './MetricWidgets';
import {
	renderCoverageWidget,
	renderDistributionWidget,
	renderHistogramWidget,
	renderTreemapWidget,
} from './ChartWidgets';
import {
	renderActivityWidget,
	renderHeatmapWidget,
	renderWeekdayWidget,
} from './TimeWidgets';
import { renderCrosstabWidget } from './BivariateWidgets';
import { renderScoreDistWidget } from './ScoreWidget';
import { renderLast30Widget } from './Last30Widget';
import { renderStreakWidget } from './StreakWidget';

/**
 * Dispatches widget rendering to the appropriate pure-SVG renderer
 * and appends a quiet clickable Missing-Data footnote when applicable.
 */
export function renderWidgetBody(ctx: WidgetRenderContext, showMissingFootnote = true): void {
	const { container, config, onDrillFilter } = ctx;
	let missingCount = 0;

	if (config.type.startsWith('addon:')) {
		const ext = curioExtensions.getWidgetById(config.type);
		if (!ext) {
			container.createDiv({ text: t('addon_unavailable'), cls: 'bc-widget-empty' });
			return;
		}
		ext.render({
			container,
			studioRoot: ctx.studioRoot,
			space: ctx.space,
			records: ctx.records,
			schema: ctx.schema,
			config,
			year: ctx.year,
			month: ctx.month,
			timeScope: ctx.timeScope,
			onOpenInspector: ctx.onOpenRecord,
			onNavigateAddonView: (addonViewId, params) => curioExtensions.createPublicAPI().openAddonView(addonViewId, params),
		});
		return;
	}

	switch (config.type) {
		case 'metric':       missingCount = renderMetricWidget(ctx); break;
		case 'formula':      missingCount = renderFormulaWidget(ctx); break;
		case 'progress':     missingCount = renderProgressWidget(ctx); break;
		case 'funnel':       missingCount = renderFunnelWidget(ctx); break;
		case 'ranking':      missingCount = renderRankingWidget(ctx); break;
		case 'distribution': missingCount = renderDistributionWidget(ctx); break;
		case 'score_dist':   missingCount = renderScoreDistWidget(ctx); break;
		case 'last_30_days': missingCount = renderLast30Widget(ctx); break;
		case 'treemap':      missingCount = renderTreemapWidget(ctx); break;
		case 'histogram':    missingCount = renderHistogramWidget(ctx); break;
		case 'coverage':     missingCount = renderCoverageWidget(ctx); break;
		case 'activity':     missingCount = renderActivityWidget(ctx); break;
		case 'weekday':      missingCount = renderWeekdayWidget(ctx); break;
		case 'heatmap':      missingCount = renderHeatmapWidget(ctx); break;
		case 'streak':       missingCount = renderStreakWidget(ctx); break;
		case 'crosstab':     missingCount = renderCrosstabWidget(ctx); break;
	}

	if (
		showMissingFootnote &&
		missingCount > 0 &&
		config.field &&
		config.field !== '__schema__' &&
		config.type !== 'coverage' &&
		onDrillFilter
	) {
		const btn = createEl('button');
		btn.type = 'button';
		btn.className = 'bc-header-missing-pill bc-mono';
		btn.setAttribute('aria-label', `${t('missing_footnote', { count: missingCount, field: config.field })} · ${t('inspect_action')}`);
		btn.createSpan({ text: t('missing_compact', { count: missingCount }) });
		createIcon(btn, 'arrow-up-right', 10);
		btn.onclick = (e) => {
			e.stopPropagation();
			onDrillFilter(config.field, null, true);
		};

		if (ctx.headerMetaSlot) {
			ctx.headerMetaSlot.prepend(btn);
		} else {
			const rail = container.querySelector<HTMLElement>(':scope > .bc-widget-footer-rail')
				?? container.createDiv('bc-widget-footer-rail');
			rail.prepend(btn);
		}
	}
}
