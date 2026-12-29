import type { DashboardTabConfig, SpaceConfig, WidgetConfig } from '../../types';
import { cloneFilterGroup } from '../../core/QueryEngine';
import { uid } from '../../core/utils';
import { closePopoverForHost, createAnchoredPopover, createIcon } from '../../ui/primitives';
import { t } from '../../i18n';

export function cloneWidgetConfig(config: WidgetConfig, appendCopySuffix = false): WidgetConfig {
	return {
		...config,
		id: uid('w'),
		title: appendCopySuffix ? `${config.title} (${t('base_copy_suffix')})` : config.title,
		alternateFields: config.alternateFields ? [...config.alternateFields] : undefined,
		includeValues: config.includeValues ? [...config.includeValues] : undefined,
		excludeValues: config.excludeValues ? [...config.excludeValues] : undefined,
		funnelStages: config.funnelStages ? [...config.funnelStages] : undefined,
		numberFormat: config.numberFormat ? { ...config.numberFormat } : undefined,
		filter: config.filter ? cloneFilterGroup(config.filter, true) : undefined,
	};
}

/**
 * Compact Edit Mode `⋯` popover menu on every widget card header:
 * - Duplicate widget in the current tab
 * - Copy widget directly to any other Dashboard sub-tab
 * - Move widget to any other Dashboard sub-tab
 */
export function renderWidgetActionsMenuButton(params: {
	tools: HTMLElement;
	space: SpaceConfig;
	ownerTab: DashboardTabConfig;
	config: WidgetConfig;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { tools, space, ownerTab, config, onSave } = params;

	const wrap = tools.createDiv('bc-dropdown');
	const btn = wrap.createEl('button', {
		type: 'button',
		cls: 'bc-span-chip',
		attr: { 'aria-label': t('wact_more') },
	});
	createIcon(btn, 'more-horizontal', 13);

	const popKey = `wact-${config.id}`;

	btn.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(wrap, popKey)) return;
		const pop = createAnchoredPopover({ host: wrap, key: popKey, align: 'right', width: '204px' });
		const sec = pop.el.createDiv('bc-pop-section');
		sec.classList.add('bc-s-193');

		// 1. Duplicate Widget in current tab
		const dupBtn = sec.createEl('button', { type: 'button', cls: 'bc-dropdown-item' });
		const dl = dupBtn.createSpan();
		dl.classList.add('bc-s-18');
		createIcon(dl, 'copy', 13);
		dl.createSpan({ text: t('wact_duplicate') });
		dupBtn.onclick = async () => {
			const clone = cloneWidgetConfig(config, true);
			const idx = ownerTab.widgets.findIndex(w => w.id === config.id);
			if (idx >= 0) ownerTab.widgets.splice(idx + 1, 0, clone);
			else ownerTab.widgets.push(clone);
			pop.close();
			await onSave(true);
		};

		const otherTabs = (space.dashboardTabs ?? []).filter(tb => tb.id !== ownerTab.id);
		if (otherTabs.length > 0) {
			// 2. Copy to another Dashboard sub-tab
			const copyDiv = sec.createDiv('bc-pop-divider');
			copyDiv.classList.add('bc-s-194');
			const copyLbl = copyDiv.createDiv({ text: t('wact_copy_to'), cls: 'bc-mono' });
			copyLbl.classList.add('bc-s-195');

			for (const target of otherTabs) {
				const cpBtn = copyDiv.createEl('button', { type: 'button', cls: 'bc-dropdown-item' });
				const cl = cpBtn.createSpan();
				cl.classList.add('bc-s-196');
				createIcon(cl, 'copy-plus', 13);
				const nm = cl.createSpan({ text: target.name });
				nm.classList.add('bc-u-ellipsis');
				cpBtn.onclick = async () => {
					target.widgets.push(cloneWidgetConfig(config, false));
					pop.close();
					await onSave(true);
				};
			}

			// 3. Move to another Dashboard sub-tab
			const moveDiv = sec.createDiv('bc-pop-divider');
			moveDiv.classList.add('bc-s-194');
			const moveLbl = moveDiv.createDiv({ text: t('wact_move_to'), cls: 'bc-mono' });
			moveLbl.classList.add('bc-s-195');

			for (const target of otherTabs) {
				const mvBtn = moveDiv.createEl('button', { type: 'button', cls: 'bc-dropdown-item' });
				const ml = mvBtn.createSpan();
				ml.classList.add('bc-s-196');
				createIcon(ml, 'arrow-right', 13);
				const nm = ml.createSpan({ text: target.name });
				nm.classList.add('bc-u-ellipsis');
				mvBtn.onclick = async () => {
					ownerTab.widgets = ownerTab.widgets.filter(w => w.id !== config.id);
					target.widgets.push(config);
					pop.close();
					await onSave(true);
				};
			}
		}
	};
}
