import type {
	CurioSettings,
	DashboardTabConfig,
	DrilldownFilter,
	FilterOperator,
	PropertyDescriptor,
	SavedDashboardTemplate,
	SpaceConfig,
	VaultRecord,
	WidgetConfig,
} from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { QueryEngine } from '../core/QueryEngine';
import { composeWidgetDrilldown } from '../core/DrilldownComposer';
import { ensureDashboardTabs, findWidgetInSpace, findWidgetTabInSpace, getActiveDashboardTab } from '../core/DashboardTabs';
import { uid } from '../core/utils';
import { countFilterRules } from '../ui/FilterGroupEditor';
import { clampWidgetSpan } from '../widgets/WidgetRegistry';
import { renderIndexStrip } from '../widgets/IndexStrip';
import { openWidgetBuilderModal } from '../ui/WidgetBuilderModal';
import { renderWidgetCard } from '../ui/primitives/WidgetCardChrome';
import { renderDashboardTabBar } from './dashboard/DashboardTabBar';
import { cloneWidgetConfig, renderWidgetActionsMenuButton } from './dashboard/WidgetActionsMenu';
import { openTemplatePickerModal, renderEmptyTemplateGallery, type TemplatePayload } from './dashboard/TemplatePicker';
import {
	applyStatsBandColor,
	autoBandWidgets,
	computeBalancedDisplaySpans,
	createStatsUnifiedHeader,
	groupWidgetsBySections,
	openCreateSectionPopover,
	renderStatsHeroBand,
	renderStatsOverviewHeroBand,
	renderStatsSectionHeader,
	syncStatsUnifiedHeaderFlush,
} from './dashboard/StatsSectionBands';
import {
	openOverviewDateSourcesPopover,
	renderCrossSpaceOverviewPanels,
} from './dashboard/CrossSpaceOverview';
import { closePopoverForHost, createAnchoredPopover, createIcon, setButtonContent } from '../ui/primitives';
import { renderPageHeroBand } from '../ui/PageHeroBand';
import { FormulaEngine } from '../core/FormulaEngine';
import { extractDate } from '../core/DateUtils';
import { t, tList } from '../i18n';

export interface DashboardPaneCallbacks {
	studioRoot: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	editMode: boolean;
	statsOverviewActive: boolean;
	onToggleEdit: (edit: boolean) => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onTimeChanged?: () => void;
	onToggleOverview?: () => void;
	onSwitchSpace?: (spaceId: string) => void;
	onOpenSettings: () => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
	onDrillToAddonView?: (addonViewId: string, filter: DrilldownFilter) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onActiveTabChanged?: (tabId: string) => void;
}

export class DashboardPane {
	private draggedWidgetId: string | null = null;
	private recordMapCache = new WeakMap<VaultRecord[], Map<string, VaultRecord>>();

	constructor(private cb: DashboardPaneCallbacks) {}

	render(container: HTMLElement): void {
		const { settings, spaceIndex } = this.cb;

		// 0 Spaces onboarding empty state (zero hardcoded tabs!)
		if (!settings.spaces.length) {
			const empty = container.createDiv('bc-empty-state');
			empty.createDiv({ text: t('empty_spaces_title'), cls: 'bc-empty-title' });
			empty.createDiv({ text: t('empty_spaces_desc'), cls: 'bc-empty-desc' });
			const cta = empty.createEl('button', {
				type: 'button',
				text: t('empty_spaces_cta'),
				cls: 'bc-btn bc-btn-accent',
			});
			cta.classList.add('bc-s-82');
			cta.onclick = () => this.cb.onOpenSettings();
			return;
		}

		const space = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];
		const hadNoTabs = !Array.isArray(space.dashboardTabs) || !space.dashboardTabs.length;
		const tabs = ensureDashboardTabs(space, t('dtab_default_name'));
		const isOverviewMode = settings.spaces.length > 1 && this.cb.statsOverviewActive;
		if (hadNoTabs && space.widgets.some(w => w.isSection)) {
			void this.cb.onSave(false);
		}

		if (isOverviewMode) {
			this.renderStatsOverview(container);
			return;
		}

		const activeTab = getActiveDashboardTab(space, t('dtab_default_name'));

		const spaceRecords = spaceIndex.getScopedRecords(
			space,
			settings.activeTimeScope,
			settings.activeYear,
			settings.activeMonth,
		);
		const schema = spaceIndex.getSchema(space);

		const computeTabRecords = () => countFilterRules(activeTab.filter) > 0
			? QueryEngine.filterRecords(spaceRecords, { viewFilters: activeTab.filter, formulas: space.formulas })
			: spaceRecords;

		const computePreviousPeriod = (): { records?: VaultRecord[]; label?: string } => {
			if (settings.activeTimeScope === 'library') return {};
			const needsComparison = activeTab.indexStrip.some(ix => ix.showComparison)
				|| activeTab.widgets.some(w => w.showComparison);
			if (!needsComparison) return {};

			let prevYear = settings.activeYear;
			let prevMonth = settings.activeMonth;
			let label: string;
			if (settings.activeTimeScope === 'year') {
				prevYear = settings.activeYear - 1;
				label = String(prevYear);
			} else {
				if (settings.activeMonth === 1) { prevMonth = 12; prevYear--; }
				else prevMonth--;
				label = tList('months_short')[prevMonth - 1];
			}
			const rawPrev = spaceIndex.getScopedRecords(space, settings.activeTimeScope, prevYear, prevMonth);
			const scopedPrev = countFilterRules(activeTab.filter) > 0
				? QueryEngine.filterRecords(rawPrev, { viewFilters: activeTab.filter, formulas: space.formulas })
				: rawPrev;
			return { records: scopedPrev, label };
		};

		let records = computeTabRecords();

		// ── Unified Editorial Hero Band (Stats) ───────────────────────────────
		let subRight!: HTMLElement;
		const heroBand = renderPageHeroBand({
			parent: container,
			title: t('nav_dashboard'),
			subtitle: t('notes_count', { count: records.length }),
			renderRight: (r) => {
				subRight = r.createDiv('bc-subbar-right');
			},
		});
		const heroSubEl = heroBand.querySelector<HTMLElement>('.bc-page-band-sub');

		const applyTemplate = async (tpl: TemplatePayload) => {
			activeTab.widgets = tpl.widgets.map(w => cloneWidgetConfig(w, false));
			if (tpl.indexStrip.length && !activeTab.indexStrip.length) {
				activeTab.indexStrip = tpl.indexStrip.map(ix => ({ ...ix, id: uid('ix') }));
			}
			await this.cb.onSave(true);
		};

		const saveCustomTemplate = async (tpl: SavedDashboardTemplate) => {
			if (!settings.customTemplates) settings.customTemplates = [];
			settings.customTemplates.unshift(tpl);
			await this.cb.onSave(false);
		};

		const deleteCustomTemplate = async (id: string) => {
			settings.customTemplates = (settings.customTemplates ?? []).filter(x => x.id !== id);
			await this.cb.onSave(false);
		};
		if (this.cb.editMode) {
			const tplBtn = subRight.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			setButtonContent(tplBtn, 'sparkles', t('tpl_btn'), 14);
			tplBtn.onclick = () => {
				openTemplatePickerModal({
					studioRoot: this.cb.studioRoot,
					settings,
					space,
					activeTabName: activeTab.name,
					currentWidgets: activeTab.widgets,
					currentIndexStrip: activeTab.indexStrip,
					records,
					schema,
					onApplyTemplate: applyTemplate,
					onSaveCustomTemplate: saveCustomTemplate,
					onDeleteCustomTemplate: deleteCustomTemplate,
				});
			};

			const addSecBtn = subRight.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			setButtonContent(addSecBtn, 'layers', t('sec_add_btn'), 13);
			addSecBtn.onclick = (e) => {
				e.stopPropagation();
				const existingSecCount = activeTab.widgets.filter(w => w.isSection).length;
				const suggestedCycle = ['indigo', 'charcoal', 'teal', 'charcoal', 'violet'] as const;
				const suggestedTint = suggestedCycle[existingSecCount % suggestedCycle.length];
				openCreateSectionPopover({
					host: addSecBtn,
					suggestedTint,
					onCreate: async ({ title, subtitle, tint, color }) => {
						activeTab.widgets.push({
							id: uid('sec'),
							type: 'metric',
							title,
							sectionSubtitle: subtitle,
							field: '',
							span: 12,
							isSection: true,
							sectionTint: tint,
							sectionColor: color,
						});
						await this.cb.onSave(true);
					},
				});
			};

			const addBtn = subRight.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-accent',
			});
			setButtonContent(addBtn, 'plus', t('add_widget').replace(/^\+\s*/, ''), 15);
			addBtn.onclick = () => {
				openWidgetBuilderModal({
					studioRoot: this.cb.studioRoot,
					space,
					records,
					schema,
					year: settings.activeYear,
					month: settings.activeMonth,
					timeScope: settings.activeTimeScope,
					tabDrillTarget: activeTab.drillTarget,
					onSave: async (cfg) => {
						activeTab.widgets.push(cfg);
						await this.cb.onSave(true);
					},
				});
			};

			const doneBtn = subRight.createEl('button', {
				type: 'button',
				text: t('edit_done'),
				cls: 'bc-btn',
			});
			doneBtn.onclick = () => this.cb.onToggleEdit(false);
		} else {
			if (settings.activeTimeScope !== 'library') {
				const boundDate = space.roles.primaryDate || space.roles.rangeStartDate;
				const dateProps = schema.filter(p => p.type === 'date');
				const openDateRolePopover = (anchor: HTMLElement) => {
					if (!dateProps.length) {
						this.cb.onOpenSettings();
						return;
					}
					if (closePopoverForHost(anchor, 'date-role-switch')) return;
					const { el: pop, close } = createAnchoredPopover({
						host: anchor,
						key: 'date-role-switch',
						align: 'right',
						width: '256px',
					});
					pop.addClass('bc-date-role-pop');
					const head = pop.createDiv('bc-hdr-pop-head');
					head.createDiv({ text: t('date_role_switch_title'), cls: 'bc-hdr-pop-title' });

					const allBase = spaceIndex.getBaseRecords(space);
					const countUndated = (fieldKey: string): number => {
						let missing = 0;
						for (const rec of allBase) {
							const raw = FormulaEngine.getRecordValue(rec, fieldKey, space.formulas);
							if (!extractDate(raw)) missing++;
						}
						return missing;
					};

					const list = pop.createDiv('bc-hdr-pop-list');
					for (const dp of dateProps) {
						const active = dp.key === boundDate;
						const row = list.createEl('button', { type: 'button', cls: 'bc-hdr-pop-row' });
						row.dataset.active = String(active);
						const l = row.createSpan('bc-flyout-item-l');
						createIcon(l, 'calendar', 13);
						l.createSpan({ text: dp.key });
						const undatedN = countUndated(dp.key);
						row.createSpan({
							text: t('date_role_undated', { n: undatedN }),
							cls: 'bc-mono bc-flyout-meta',
						});
						row.onclick = async () => {
							if (active) { close(); return; }
							space.roles.primaryDate = dp.key;
							close();
							await this.cb.onSave(true);
						};
					}

					if (boundDate) {
						const undatedCount = countUndated(boundDate);
						const foot = pop.createDiv('bc-hdr-pop-foot');
						if (undatedCount > 0) {
							const drillBtn = foot.createEl('button', {
								type: 'button',
								text: `${t('date_role_view_undated')} (${undatedCount})`,
								cls: 'bc-btn bc-btn-ghost bc-mono',
							});
							drillBtn.classList.add('bc-w-full');
							drillBtn.onclick = () => {
								close();
								this.cb.onDrillToRecords(space.id, boundDate, null, true);
							};
						}
					}
				};

				if (boundDate) {
					const badge = subRight.createEl('button', {
						type: 'button',
						text: t('scope_filtered_by', { field: boundDate }),
						cls: 'bc-subbar-date-btn bc-mono',
						attr: { title: t('date_role_switch_title') },
					});
					badge.onclick = (e) => { e.stopPropagation(); openDateRolePopover(badge); };
				} else {
					const warn = subRight.createEl('button', {
						type: 'button',
						text: t('scope_no_date_cta'),
						cls: 'bc-subbar-date-warn bc-mono',
						attr: { title: t('scope_no_date_tip') },
					});
					warn.onclick = (e) => { e.stopPropagation(); openDateRolePopover(warn); };
				}
			}
			const srcSummary = space.source.mode === 'property'
				? `${space.source.propertyKey ?? ''}=${space.source.propertyValue ?? ''}`
				: (space.source.value || space.source.mode);
			subRight.createSpan({ text: srcSummary, cls: 'bc-subbar-meta' });
		}

		// Unified Stats Header Panel: shares one tonal surface for tabs + period/metrics hero,
		// while keeping tabsHost mounted so live Tab Filter changes update in place without closing popovers.
		const { headerEl, tabsHost, heroHost } = createStatsUnifiedHeader(container);
		const bodyHost = container.createDiv('bc-stats-body');

		const renderTabBody = () => {
			records = computeTabRecords();
			const prevPeriod = computePreviousPeriod();
			heroSubEl?.setText(t('notes_count', { count: records.length }));
			heroHost.empty();
			bodyHost.empty();

			// ── Centered WeTrakr Stats Hero Band (Period Picker Popover + Customizable Insight Pill) ──
			renderStatsHeroBand({
				parent: heroHost,
				settings,
				spaceIndex,
				space,
				tab: activeTab,
				records,
				schema,
				editMode: this.cb.editMode,
				onTimeChanged: this.cb.onTimeChanged,
				onInsightChanged: renderTabBody,
				onSave: this.cb.onSave,
			});

			// ── Optional Broadsheet Index Strip inside Seamless Atmospheric Indigo Band ──
			const showKpiBand = activeTab.indexStrip.length > 0 || this.cb.editMode;
			if (showKpiBand) {
				const kpiBand = bodyHost.createEl('section', { cls: 'bc-stats-kpi-band bc-fullbleed-band' });
				kpiBand.dataset.tint = 'indigo';
				renderIndexStrip({
					parent: kpiBand,
					studioRoot: this.cb.studioRoot,
					space,
					items: activeTab.indexStrip,
					records,
					previousRecords: prevPeriod.records,
					previousPeriodLabel: prevPeriod.label,
					schema,
					editMode: this.cb.editMode,
					onSave: () => this.cb.onSave(true),
					onInspectMetric: (ix) => this.inspectIndexMetric(space, activeTab, ix),
				});
			}

			// ── 12-Col Broadsheet Ruled Grid ──────────────────────────────────
			if (!activeTab.widgets.length) {
				renderEmptyTemplateGallery({
					parent: bodyHost,
					settings,
					space,
					records,
					schema,
					onApplyTemplate: applyTemplate,
					onDeleteCustomTemplate: async (id) => {
						await deleteCustomTemplate(id);
						await this.cb.onSave(true);
					},
					onStartBlank: () => {
						openWidgetBuilderModal({
							studioRoot: this.cb.studioRoot,
							space,
							records,
							schema,
							year: settings.activeYear,
							month: settings.activeMonth,
							timeScope: settings.activeTimeScope,
							onSave: async (cfg) => {
								activeTab.widgets.push(cfg);
								await this.cb.onSave(true);
							},
						});
					},
				});
				syncStatsUnifiedHeaderFlush(headerEl);
				return;
			}

			const hasSections = activeTab.widgets.some(w => w.isSection);
			const groups = hasSections
				? groupWidgetsBySections(activeTab.widgets)
				: autoBandWidgets(activeTab.widgets);
			const sectionsHost = bodyHost.createDiv('bc-stats-bands');
			for (const grp of groups) {
				const band = sectionsHost.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band' });
				applyStatsBandColor(band, grp.section, grp.autoTint ?? 'charcoal');
				if (grp.section) {
					renderStatsSectionHeader({
						band,
						section: grp.section,
						tab: activeTab,
						editMode: this.cb.editMode,
						themeMode: settings.themeMode,
						onSave: this.cb.onSave,
					});
				}
				if (grp.widgets.length > 0) {
					const balancedSpans = computeBalancedDisplaySpans(grp.widgets, this.cb.editMode);
					const grid = band.createDiv('bc-grid');
					for (const w of grp.widgets) {
						this.renderWidgetCell(grid, space, activeTab, w, records, schema, false, prevPeriod.records, prevPeriod.label);
						const dispSpan = balancedSpans.get(w.id);
						const cellEl = grid.lastElementChild as HTMLElement | null;
						if (dispSpan && cellEl) {
							cellEl.classList.remove(`bc-span-${w.span}`);
							cellEl.classList.add(`bc-span-${dispSpan}`);
						}
					}
				} else if (this.cb.editMode && grp.section) {
					band.createDiv({ text: t('sec_empty_hint'), cls: 'bc-stats-band-empty bc-mono' });
				}
			}
			syncStatsUnifiedHeaderFlush(headerEl);
		};

		// ── Seamless Unified Stats Tab Strip (`Overview | Main | Sales`) ───
		renderDashboardTabBar({
			parent: tabsHost,
			space,
			tabs,
			activeTab,
			schema,
			spaceRecords,
			editMode: this.cb.editMode,
			showOverviewToggle: settings.spaces.length > 1,
			statsOverviewActive: false,
			onToggleOverview: this.cb.onToggleOverview,
			onSave: this.cb.onSave,
			onFastTabSwitch: this.cb.onTimeChanged,
			onLiveBodyRefresh: renderTabBody,
			onActiveTabChanged: this.cb.onActiveTabChanged,
		});

		renderTabBody();
	}

	/**
	 * Renders a specific Dashboard Tab inline inside an external host (e.g. an Addon's Stats sub-tab)
	 * without leaving the Addon shell.
	 */
	public renderEmbeddedTab(container: HTMLElement, spaceId: string, tabId: string): boolean {
		const { settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === spaceId);
		if (!space) return false;
		const tabs = ensureDashboardTabs(space, t('dtab_default_name'));
		const tab = tabs.find(tb => tb.id === tabId) ?? tabs[0];
		if (!tab) return false;

		const spaceRecords = spaceIndex.getScopedRecords(
			space,
			settings.activeTimeScope,
			settings.activeYear,
			settings.activeMonth,
		);
		const schema = spaceIndex.getSchema(space);
		const records = countFilterRules(tab.filter) > 0
			? QueryEngine.filterRecords(spaceRecords, { viewFilters: tab.filter, formulas: space.formulas })
			: spaceRecords;

		container.empty();
		const wrap = container.createDiv('bc-stats-embed-wrap');
		renderPageHeroBand({
			parent: wrap,
			title: tab.name,
			subtitle: t('notes_count', { count: records.length }),
			accentColor: 'var(--bc-hue-1)',
		});

		if (tab.indexStrip.length > 0) {
			const kpiBand = wrap.createEl('section', { cls: 'bc-stats-kpi-band bc-fullbleed-band' });
			kpiBand.dataset.tint = 'indigo';
			renderIndexStrip({
				parent: kpiBand,
				studioRoot: this.cb.studioRoot,
				space,
				items: tab.indexStrip,
				records,
				schema,
				editMode: false,
				onSave: () => this.cb.onSave(true),
				onInspectMetric: (ix) => this.inspectIndexMetric(space, tab, ix),
			});
		}

		const hasSections = tab.widgets.some(w => w.isSection);
		const groups = hasSections ? groupWidgetsBySections(tab.widgets) : autoBandWidgets(tab.widgets);
		const sectionsHost = wrap.createDiv('bc-stats-bands');
		for (const grp of groups) {
			const band = sectionsHost.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band' });
			applyStatsBandColor(band, grp.section, grp.autoTint ?? 'charcoal');
			if (grp.section) {
				renderStatsSectionHeader({
					band,
					section: grp.section,
					tab,
					editMode: false,
					themeMode: settings.themeMode,
					onSave: this.cb.onSave,
				});
			}
			if (grp.widgets.length > 0) {
				const balancedSpans = computeBalancedDisplaySpans(grp.widgets, false);
				const grid = band.createDiv('bc-grid');
				for (const w of grp.widgets) {
					this.renderWidgetCell(grid, space, tab, w, records, schema, false);
					const dispSpan = balancedSpans.get(w.id);
					const cellEl = grid.lastElementChild as HTMLElement | null;
					if (dispSpan && cellEl) {
						cellEl.classList.remove(`bc-span-${w.span}`);
						cellEl.classList.add(`bc-span-${dispSpan}`);
					}
				}
			}
		}
		return true;
	}

	private inspectIndexMetric(
		space: SpaceConfig,
		tab: DashboardTabConfig,
		ix: { field: string; aggregation: string },
	): void {
		const { settings } = this.cb;
		const isPercentTrue = ix.aggregation === 'percent_true' && Boolean(ix.field);
		const isFieldFiltered = Boolean(ix.field && ix.field !== 'file.name' && ix.aggregation !== 'formula');
		if (this.cb.onDrillRulesToRecords) {
			const composed = composeWidgetDrilldown({
				space,
				timeScope: settings.activeTimeScope,
				year: settings.activeYear,
				month: settings.activeMonth,
				tabFilter: tab.filter,
				tabName: tab.name,
				field: isPercentTrue || isFieldFiltered ? ix.field : '',
				val: isPercentTrue ? 'true' : (isFieldFiltered ? '' : null),
				operator: isPercentTrue ? 'is' : 'not_empty',
			});
			if (composed.rules.length > 0 || (composed.groups?.length ?? 0) > 0) {
				if (tab.drillTarget && tab.drillTarget !== 'records' && this.cb.onDrillToAddonView) {
					this.cb.onDrillToAddonView(tab.drillTarget, composed);
				} else {
					this.cb.onDrillRulesToRecords(space.id, composed);
				}
				return;
			}
		}
		if (isPercentTrue) this.cb.onDrillToRecords(space.id, ix.field, 'true', false, 'is');
		else if (isFieldFiltered) this.cb.onDrillToRecords(space.id, ix.field, '', false, 'not_empty');
		else this.cb.onDrillToRecords(space.id, '', null);
	}

	private renderStatsOverview(container: HTMLElement): void {
		const { settings, spaceIndex } = this.cb;
		const targetYear = settings.activeYear || new Date().getUTCFullYear();
		const targetMonth = settings.activeMonth || (new Date().getUTCMonth() + 1);

		let subRight!: HTMLElement;
		renderPageHeroBand({
			parent: container,
			title: t('ov_tab_label'),
			subtitle: t('ov_tab_sub', { count: settings.spaces.length }),
			renderRight: (r) => {
				subRight = r.createDiv('bc-subbar-right');
			},
		});
		const redrawOverview = () => {
			container.empty();
			this.renderStatsOverview(container);
		};

		const srcBtn = subRight.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
		setButtonContent(srcBtn, 'sliders-horizontal', t('ov_date_sources'), 13);
		srcBtn.onclick = () => openOverviewDateSourcesPopover({
			host: srcBtn,
			settings,
			spaceIndex,
			onSave: this.cb.onSave,
			onRedraw: redrawOverview,
		});

		if (this.cb.editMode) {
			const doneBtn = subRight.createEl('button', {
				type: 'button',
				text: t('edit_done'),
				cls: 'bc-btn',
			});
			doneBtn.onclick = () => this.cb.onToggleEdit(false);
		}

		// Unified Stats Header Panel: `Overview | Main | Sales` tabs + Cross-Space Period & Summary Metrics
		const { headerEl, tabsHost, heroHost } = createStatsUnifiedHeader(container, true);
		const activeSpace = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];
		if (activeSpace) {
			const tabs = ensureDashboardTabs(activeSpace, t('dtab_default_name'));
			const activeTab = getActiveDashboardTab(activeSpace, t('dtab_default_name'));
			renderDashboardTabBar({
				parent: tabsHost,
				space: activeSpace,
				tabs,
				activeTab,
				schema: spaceIndex.getSchema(activeSpace),
				spaceRecords: [],
				editMode: false,
				showOverviewToggle: true,
				statsOverviewActive: true,
				onToggleOverview: this.cb.onToggleOverview,
				onSave: this.cb.onSave,
				onFastTabSwitch: this.cb.onTimeChanged,
				onLiveBodyRefresh: redrawOverview,
				onActiveTabChanged: this.cb.onActiveTabChanged,
			});
		}

		renderStatsOverviewHeroBand({
			parent: heroHost,
			settings,
			spaceIndex,
			onTimeChanged: this.cb.onTimeChanged,
			onSave: this.cb.onSave,
		});

		// 3 Native Curio-Styled Cross-Space Comparative Analytics Panels synced with All Time | Year | Month
		renderCrossSpaceOverviewPanels({
			container,
			settings,
			spaceIndex,
			editMode: this.cb.editMode,
			timeScope: settings.activeTimeScope,
			targetYear,
			targetMonth,
			onChangeYear: (yr) => {
				settings.activeYear = yr;
				if (this.cb.onTimeChanged) {
					this.cb.onTimeChanged();
				} else {
					void this.cb.onSave(true);
				}
			},
			onSwitchSpace: (spaceId) => {
				if (this.cb.onSwitchSpace) {
					this.cb.onSwitchSpace(spaceId);
				} else {
					settings.activeSpaceId = spaceId;
					void this.cb.onSave(true);
				}
			},
			onSave: this.cb.onSave,
			onRedraw: redrawOverview,
		});
		syncStatsUnifiedHeaderFlush(headerEl);

		// Resolve valid pinned widgets from any Space
		const validPins = settings.overviewPins
			.map(pin => {
				const sp = settings.spaces.find(s => s.id === pin.spaceId);
				const w = sp ? findWidgetInSpace(sp, pin.widgetId) : undefined;
				return sp && w ? { pin, space: sp, widget: w } : null;
			})
			.filter((x): x is NonNullable<typeof x> => x !== null);

		if (!validPins.length) {
			const empty = container.createDiv('bc-empty-state bc-overview-pins-empty');
			empty.createDiv({ text: t('empty_overview_title'), cls: 'bc-empty-title' });
			empty.createDiv({ text: t('empty_overview_desc'), cls: 'bc-empty-desc' });
			return;
		}

		const grid = container.createDiv('bc-grid bc-stats-body-grid');
		const scopedRecordsBySpace = new Map<string, VaultRecord[]>();
		const schemaBySpace = new Map<string, PropertyDescriptor[]>();
		for (const { pin, space: pinSpace, widget } of validPins) {
			let recs = scopedRecordsBySpace.get(pinSpace.id);
			if (!recs) {
				recs = spaceIndex.getScopedRecords(
					pinSpace,
					settings.activeTimeScope,
					settings.activeYear,
					settings.activeMonth,
				);
				scopedRecordsBySpace.set(pinSpace.id, recs);
			}
			let sc = schemaBySpace.get(pinSpace.id);
			if (!sc) {
				sc = spaceIndex.getSchema(pinSpace);
				schemaBySpace.set(pinSpace.id, sc);
			}
			const effectiveWidget: WidgetConfig = pin.spanOverride
				? { ...widget, span: clampWidgetSpan(widget.type, pin.spanOverride) }
				: widget;
			this.renderWidgetCell(grid, pinSpace, null, effectiveWidget, recs, sc, true);
		}
	}

	private renderWidgetCell(
		grid: HTMLElement,
		space: SpaceConfig,
		ownerTab: DashboardTabConfig | null,
		config: WidgetConfig,
		spaceRecords: VaultRecord[],
		schema: PropertyDescriptor[],
		isOverviewPin: boolean,
		previousRecords?: VaultRecord[],
		previousPeriodLabel?: string,
	): void {
		const { settings, editMode } = this.cb;
		const tabFilter = ownerTab?.filter && countFilterRules(ownerTab.filter) > 0
			? ownerTab.filter
			: null;
		const tabDrillTarget = ownerTab?.drillTarget
			?? (isOverviewPin ? findWidgetTabInSpace(space, config.id)?.drillTarget : undefined);

		renderWidgetCard({
			grid,
			studioRoot: this.cb.studioRoot,
			space,
			config,
			records: spaceRecords,
			schema,
			year: settings.activeYear,
			month: settings.activeMonth,
			timeScope: settings.activeTimeScope,
			editMode,
			title: isOverviewPin ? `${space.name} · ${config.title}` : undefined,
			previousRecords,
			previousPeriodLabel,
			tabFilter,
			tabName: tabFilter ? ownerTab?.name : undefined,
			tabDrillTarget,
			resolveCover: (fp) => {
				const coverKey = space.roles.coverImage;
				if (!coverKey) return null;
				let byPath = this.recordMapCache.get(spaceRecords);
				if (!byPath) {
					byPath = new Map<string, VaultRecord>(spaceRecords.map(r => [r.filePath, r]));
					this.recordMapCache.set(spaceRecords, byPath);
				}
				const rec = byPath.get(fp);
				if (!rec) return null;
				const raw = FormulaEngine.getRecordValue(rec, coverKey, space.formulas);
				return raw ? this.cb.spaceIndex.resolveImageSrc(raw) : null;
			},
			dragReorder: {
				getDraggedId: () => this.draggedWidgetId,
				setDraggedId: (id) => { this.draggedWidgetId = id; },
				onReorder: async (fromId, toId) => {
					if (isOverviewPin) {
						const pins = settings.overviewPins;
						const fi = pins.findIndex(p => p.widgetId === fromId);
						const ti = pins.findIndex(p => p.widgetId === toId);
						if (fi > -1 && ti > -1) {
							const [moved] = pins.splice(fi, 1);
							pins.splice(ti, 0, moved);
							await this.cb.onSave(true);
						}
					} else if (ownerTab) {
						const list = ownerTab.widgets;
						const fi = list.findIndex(w => w.id === fromId);
						const ti = list.findIndex(w => w.id === toId);
						if (fi > -1 && ti > -1) {
							const [moved] = list.splice(fi, 1);
							list.splice(ti, 0, moved);
							await this.cb.onSave(true);
						}
					}
				},
			},
			onSpanChange: async (sp) => {
				if (isOverviewPin) {
					const ref = settings.overviewPins.find(p => p.widgetId === config.id);
					if (ref) ref.spanOverride = sp;
				} else {
					config.span = sp;
				}
				await this.cb.onSave(true);
			},
			onEdit: isOverviewPin ? undefined : () => {
				openWidgetBuilderModal({
					studioRoot: this.cb.studioRoot,
					space,
					records: spaceRecords,
					schema,
					year: settings.activeYear,
					month: settings.activeMonth,
					timeScope: settings.activeTimeScope,
					editing: config,
					tabDrillTarget: ownerTab?.drillTarget,
					onSave: async (updated) => {
						const list = ownerTab ? ownerTab.widgets : space.widgets;
						const idx = list.findIndex(w => w.id === updated.id);
						if (idx > -1) list[idx] = updated;
						await this.cb.onSave(true);
					},
				});
			},
			renderExtraEditTools: (tools) => {
				const isPinned = settings.overviewPins.some(p => p.widgetId === config.id);
				const pinBtn = tools.createEl('button', {
					type: 'button',
					cls: 'bc-span-chip',
					attr: { title: isPinned ? t('unpin_widget') : t('pin_widget') },
				});
				createIcon(pinBtn, isPinned ? 'pin' : 'pin-off', 12);
				pinBtn.dataset.active = String(isPinned);
				pinBtn.onclick = async (e) => {
					e.stopPropagation();
					if (isPinned) {
						settings.overviewPins = settings.overviewPins.filter(p => p.widgetId !== config.id);
					} else {
						settings.overviewPins.push({ spaceId: space.id, widgetId: config.id });
					}
					await this.cb.onSave(true);
				};

				if (!isOverviewPin && ownerTab) {
					renderWidgetActionsMenuButton({
						tools,
						space,
						ownerTab,
						config,
						onSave: this.cb.onSave,
					});
				}
			},
			onDelete: isOverviewPin ? undefined : async () => {
				if (ownerTab) {
					ownerTab.widgets = ownerTab.widgets.filter(w => w.id !== config.id);
				} else {
					space.widgets = space.widgets.filter(w => w.id !== config.id);
				}
				settings.overviewPins = settings.overviewPins.filter(p => p.widgetId !== config.id);
				await this.cb.onSave(true);
			},
			onDrillToRecords: this.cb.onDrillToRecords,
			onDrillRulesToRecords: this.cb.onDrillRulesToRecords,
			onDrillToAddonView: this.cb.onDrillToAddonView,
			onOpenInspector: this.cb.onOpenInspector,
			onUpdateConfig: () => this.cb.onSave(true),
		});
	}
}
