import type {
	DashboardTabConfig,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import { makeTabId } from '../../core/DashboardTabs';
import { curioExtensions } from '../../core/ExtensionRegistry';
import {
	attachListDragReorder,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createIcon,
	setButtonContent,
} from '../../ui/primitives';
import { countFilterRules, renderFilterGroupEditor } from '../../ui/FilterGroupEditor';
import { buildStatsInsightPropertyOptions } from './StatsSectionBands';
import { t } from '../../i18n';

/**
 * Renders a full-width, left-anchored Editorial Dashboard Tab Strip directly below the masthead.
 * - Zero horizontal layout shift: tabs always start at x = 0 regardless of note count width.
 * - Clean tab typography: zero inline edit/filter icons jammed between tab names.
 * - Active-tab Edit Mode tools (Filter, Rename/Delete) sit cleanly right-aligned.
 * - Live Tab Filter updates the Dashboard body in place without closing the open popover!
 */
export function renderDashboardTabBar(params: {
	parent: HTMLElement;
	space: SpaceConfig;
	tabs: DashboardTabConfig[];
	activeTab: DashboardTabConfig;
	schema: PropertyDescriptor[];
	spaceRecords: VaultRecord[];
	editMode: boolean;
	showOverviewToggle?: boolean;
	statsOverviewActive?: boolean;
	onToggleOverview?: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onFastTabSwitch?: () => void;
	onLiveBodyRefresh: () => void;
	onActiveTabChanged?: (tabId: string) => void;
}): void {
	const {
		parent,
		space,
		tabs,
		activeTab,
		schema,
		spaceRecords,
		editMode,
		showOverviewToggle,
		statsOverviewActive,
		onToggleOverview,
		onSave,
		onFastTabSwitch,
		onLiveBodyRefresh,
		onActiveTabChanged,
	} = params;

	// Quiet by default: hide tab strip in View Mode when only 1 tab exists and no Overview toggle
	if (!editMode && tabs.length <= 1 && !showOverviewToggle) return;

	const doc = parent.ownerDocument;
	const win = doc.defaultView ?? window;
	const strip = parent.createDiv('bc-dash-tab-strip bc-action-band bc-fullbleed-band bc-dash-tab-merged');
	const leftList = strip.createDiv('bc-dash-tab-list');
	let draggedTabId: string | null = null;

	if (showOverviewToggle && onToggleOverview) {
		const ovBtn = leftList.createEl('button', { type: 'button', cls: 'bc-dash-tab bc-dash-tab-ov' });
		ovBtn.dataset.active = String(Boolean(statsOverviewActive));
		createIcon(ovBtn, 'layers', 12);
		ovBtn.createSpan({ text: t('ov_tab_label') });
		ovBtn.onclick = () => {
			if (!statsOverviewActive) onToggleOverview();
		};
		leftList.createDiv('bc-dash-tab-sep');
	}

	for (const tab of tabs) {
		const isActive = !statsOverviewActive && tab.id === activeTab.id;
		const ruleCount = countFilterRules(tab.filter);

		const tabBtn = leftList.createEl('button', { type: 'button', cls: 'bc-dash-tab' });
		tabBtn.dataset.active = String(isActive);
		tabBtn.createSpan({ text: tab.name });
		if (ruleCount > 0) {
			const badge = tabBtn.createSpan({ text: String(ruleCount), cls: 'bc-dash-tab-badge bc-mono' });
			badge.title = t('dtab_filtered_hint', { count: ruleCount });
		}
		if (editMode && !statsOverviewActive && tabs.length > 1) {
			attachListDragReorder({
				el: tabBtn,
				container: leftList,
				id: tab.id,
				getDraggedId: () => draggedTabId,
				setDraggedId: (id) => { draggedTabId = id; },
				targetClass: 'bc-tab-drag-over',
				onReorder: async (fromId, toId) => {
					const fi = tabs.findIndex(x => x.id === fromId);
					const ti = tabs.findIndex(x => x.id === toId);
					if (fi > -1 && ti > -1) {
						const [moved] = tabs.splice(fi, 1);
						tabs.splice(ti, 0, moved);
						space.dashboardTabs = tabs;
						await onSave(true);
					}
				},
			});
		}
		tabBtn.onclick = async () => {
			if (isActive) return;
			space.activeDashboardTabId = tab.id;
			onActiveTabChanged?.(tab.id);
			if (onFastTabSwitch) {
				onFastTabSwitch();
			} else {
				await onSave(true);
			}
		};
	}

	if (!editMode) return;

	// Quiet "+ Tab" button right after the tab list
	const addWrap = leftList.createDiv('bc-dropdown');
	const addBtn = addWrap.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-dash-tab-add bc-mono',
	});
	setButtonContent(addBtn, 'plus', t('dtab_add'), 13);
	addBtn.onclick = (ev) => {
		ev.stopPropagation();
		if (closePopoverForHost(addWrap, 'dtab-add')) return;
		const pop = createAnchoredPopover({ host: addWrap, key: 'dtab-add', width: '240px' });
		const sec = pop.el.createDiv('bc-pop-section');
		const lbl = sec.createDiv({ text: t('dtab_new_label'), cls: 'bc-mono' });
		lbl.classList.add('bc-u-label-xs');

		const row = sec.createDiv();
		row.classList.add('bc-s-95');
		const inp = row.createEl('input', {
			type: 'text',
			cls: 'bc-input',
			placeholder: t('dtab_new_ph'),
		});
		inp.classList.add('bc-flex-1');

		const create = async () => {
			const name = inp.value.trim() || `${t('dtab_default_prefix')} ${tabs.length + 1}`;
			const created: DashboardTabConfig = {
				id: makeTabId(),
				name,
				widgets: [],
				indexStrip: [],
			};
			tabs.push(created);
			space.dashboardTabs = tabs;
			space.activeDashboardTabId = created.id;
			pop.close();
			await onSave(true);
		};

		const ok = row.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-btn-icon' });
		createIcon(ok, 'check', 14);
		ok.onclick = () => { void create(); };
		inp.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') { e.preventDefault(); void create(); }
			if (e.key === 'Escape') pop.close();
		});
		win.setTimeout(() => { if (inp.isConnected) inp.focus(); }, 15);
	};

	// Right-aligned active-tab Edit Mode tools (Filter + Rename/Delete)
	const rightTools = strip.createDiv('bc-dash-tab-tools');

	const filterWrap = rightTools.createDiv('bc-dropdown');
	const fBtn = filterWrap.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-dash-tab-tool',
		attr: { title: t('dtab_filter_title') },
	});
	const fCountEl = createSpan();
	fCountEl.className = 'bc-mono';
	const syncFilterBtn = () => {
		const cnt = countFilterRules(activeTab.filter);
		fBtn.dataset.signal = String(cnt > 0);
		fCountEl.textContent = cnt > 0 ? String(cnt) : '';
		fCountEl.style.display = cnt > 0 ? '' : 'none';
	};
	setButtonContent(fBtn, 'list-filter', t('base_filter'), 14);
	fBtn.appendChild(fCountEl);
	syncFilterBtn();

	fBtn.onclick = (ev) => {
		ev.stopPropagation();
		if (closePopoverForHost(filterWrap, 'dtab-filter')) return;
		const pop = createAnchoredPopover({ host: filterWrap, key: 'dtab-filter', align: 'right', width: '460px' });
		const suggestionCache = new Map<string, string[]>();
		if (!activeTab.filter) activeTab.filter = { logic: 'and', rules: [] };

		const draw = () => {
			pop.el.empty();
			const group = activeTab.filter!;
			renderFilterGroupEditor({
				host: pop.el,
				title: `${activeTab.name} · ${t('base_filter')} (${countFilterRules(group)})`,
				group,
				schema,
				records: spaceRecords,
				formulas: space.formulas,
				suggestionCache,
				onChanged: async () => {
					const total = countFilterRules(group);
					if (total === 0) activeTab.filter = undefined;
					syncFilterBtn();
					onLiveBodyRefresh();
					await onSave(false);
					if (!activeTab.filter) activeTab.filter = group;
				},
				onRedraw: draw,
			});
		};
		draw();
	};

	const editWrap = rightTools.createDiv('bc-dropdown');
	const editTabBtn = editWrap.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-dash-tab-tool',
		attr: { title: t('dtab_rename') },
	});
	setButtonContent(editTabBtn, 'pencil', t('dtab_edit_btn'), 13);

	editTabBtn.onclick = (ev) => {
		ev.stopPropagation();
		if (closePopoverForHost(editWrap, 'dtab-edit')) return;
		const addonViews = curioExtensions.getSpaceViewsFor(space, spaceRecords);
		const pop = createAnchoredPopover({
			host: editWrap,
			key: 'dtab-edit',
			align: 'right',
			width: '268px',
		});
		const sec = pop.el.createDiv('bc-pop-section');
		const lbl = sec.createDiv({ text: t('dtab_name_label'), cls: 'bc-mono' });
		lbl.classList.add('bc-u-label-xs');

		const row = sec.createDiv();
		row.classList.add('bc-s-95');
		const inp = row.createEl('input', { type: 'text', cls: 'bc-input', value: activeTab.name });
		inp.classList.add('bc-flex-1');

		const commit = async () => {
			const clean = inp.value.trim();
			if (clean && clean !== activeTab.name) {
				activeTab.name = clean;
				await onSave(true);
			}
			pop.close();
		};

		const ok = row.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-btn-icon' });
		createIcon(ok, 'check', 14);
		ok.onclick = () => { void commit(); };
		inp.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') { e.preventDefault(); void commit(); }
			if (e.key === 'Escape') pop.close();
		});

		const insightWrap = sec.createDiv('bc-pop-divider');
		insightWrap.classList.add('bc-s-178');
		const insightLbl = insightWrap.createDiv({ text: t('stats_hero_insight_lbl'), cls: 'bc-mono' });
		insightLbl.classList.add('bc-u-label-xs');
		createEditorialDropdown({
			parent: insightWrap,
			fullWidth: true,
			searchable: true,
			mono: true,
			value: activeTab.insightProperty ?? '',
			options: buildStatsInsightPropertyOptions(space, schema),
			onChange: (val) => {
				activeTab.insightProperty = val || undefined;
				onLiveBodyRefresh();
				void onSave(false);
			},
		});

		if (addonViews.length > 0) {
			const drillWrap = sec.createDiv('bc-pop-divider');
			drillWrap.classList.add('bc-s-178');
			const drillLbl = drillWrap.createDiv({ text: t('wb_click_opens'), cls: 'bc-mono' });
			drillLbl.classList.add('bc-u-label-xs');
			const validTabTarget = activeTab.drillTarget && addonViews.some(v => v.id === activeTab.drillTarget)
				? activeTab.drillTarget
				: 'records';
			createEditorialDropdown({
				parent: drillWrap,
				fullWidth: true,
				value: validTabTarget,
				options: [
					{ value: 'records', label: t('wb_click_opens_library') },
					...addonViews.map(v => ({
						value: v.id,
						label: `${v.addonName} · ${v.label}`,
					})),
				],
				onChange: (val) => {
					activeTab.drillTarget = val === 'records' ? undefined : val;
					onLiveBodyRefresh();
					void onSave(false);
				},
			});
		}

		if (tabs.length > 1) {
			const curIdx = tabs.findIndex(x => x.id === activeTab.id);
			const orderRow = sec.createDiv('bc-pop-divider');
			orderRow.classList.add('bc-s-179');
			orderRow.createSpan({ text: t('dtab_reorder'), cls: 'bc-mono' }).classList.add('bc-u-faint-xs');
			const mvBtns = orderRow.createDiv();
			mvBtns.classList.add('bc-s-180');

			const leftMv = mvBtns.createEl('button', { type: 'button', cls: 'bc-span-chip' });
			createIcon(leftMv, 'chevron-left', 13);
			leftMv.disabled = curIdx <= 0;
			leftMv.onclick = async () => {
				if (curIdx <= 0) return;
				const [m] = tabs.splice(curIdx, 1);
				tabs.splice(curIdx - 1, 0, m);
				space.dashboardTabs = tabs;
				pop.close();
				await onSave(true);
			};

			const rightMv = mvBtns.createEl('button', { type: 'button', cls: 'bc-span-chip' });
			createIcon(rightMv, 'chevron-right', 13);
			rightMv.disabled = curIdx < 0 || curIdx >= tabs.length - 1;
			rightMv.onclick = async () => {
				if (curIdx < 0 || curIdx >= tabs.length - 1) return;
				const [m] = tabs.splice(curIdx, 1);
				tabs.splice(curIdx + 1, 0, m);
				space.dashboardTabs = tabs;
				pop.close();
				await onSave(true);
			};

			const delWrap = sec.createDiv('bc-pop-divider');
			delWrap.classList.add('bc-s-181');
			const delBtn = delWrap.createEl('button', { type: 'button', cls: 'bc-dropdown-item bc-btn-danger bc-mono' });
			const dl = delBtn.createSpan();
			dl.classList.add('bc-s-182');
			createIcon(dl, 'trash-2', 13);
			dl.createSpan({ text: t('dtab_delete') });
			delBtn.onclick = async () => {
				space.dashboardTabs = tabs.filter(x => x.id !== activeTab.id);
				space.activeDashboardTabId = space.dashboardTabs[0]?.id;
				pop.close();
				await onSave(true);
			};
		}

		win.setTimeout(() => { if (inp.isConnected) { inp.focus(); inp.select(); } }, 15);
	};
}
