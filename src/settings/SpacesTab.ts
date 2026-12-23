import type { App } from 'obsidian';
import type { CurioSettings, SpaceConfig } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { setButtonContent } from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';
import { cloneSpaceConfig, openSpaceWizardModal } from './spaces/SpaceWizardModal';
import { renderSpaceGeneralSubTab } from './spaces/SpaceGeneralSubTab';
import { renderSpaceModulesSubTab } from './spaces/SpaceModulesSubTab';
import { renderSpaceFormulasSubTab } from './spaces/SpaceFormulasSubTab';
import { renderSpaceAppearanceSubTab } from './spaces/SpaceAppearanceSubTab';
import { renderSpaceAwardsSubTab } from './spaces/SpaceAwardsSubTab';
import { renderSpaceQuickActionsSubTab } from './spaces/SpaceQuickActionsSubTab';

export type SpaceSubTabId = 'general' | 'modules' | 'appearance' | 'awards' | 'actions' | 'formulas';

export interface SpacesTabParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	editingSpaceId: string | null;
	activeSubTab: SpaceSubTabId;
	onSelectSubTab: (tab: SpaceSubTabId) => void;
	onSelectSpace: (id: string | null) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/**
 * Renders the Spaces Master-Detail tab (Unified Settings Studio v2):
 * Sticky left Space list + right unified Studio Card with fixed header and 3 sub-tabs
 * (General | Modules | Formulas & Schema).
 */
export function renderSpacesTab(params: SpacesTabParams): void {
	const {
		parent, app, settings, spaceIndex, editingSpaceId,
		activeSubTab, onSelectSubTab, onSelectSpace, rerender, onSave,
	} = params;

	const sec = parent.createDiv('bc-settings-section');

	// Page Header
	const head = sec.createDiv('bc-settings-head');
	const headLeft = head.createDiv('bc-settings-head-left');
	const h2 = headLeft.createDiv({ text: t('set_spaces_heading'), cls: 'bc-display' });
	h2.classList.add('bc-u-page-title');
	headLeft.createDiv({ text: t('set_spaces_sub'), cls: 'bc-settings-sub' });

	const addBtn = head.createEl('button', {
		type: 'button',
		text: t('set_new_space'),
		cls: 'bc-btn bc-btn-accent',
	});
	addBtn.classList.add('bc-s-55');
	addBtn.onclick = () => {
		const studioRoot = parent.closest<HTMLElement>('.curio-root') ?? parent.ownerDocument.body;
		openSpaceWizardModal({ studioRoot, app, settings, spaceIndex, onSelectSpace, rerender, onSave });
	};

	const layout = sec.createDiv('bc-spaces-layout');
	const listCol = layout.createDiv('bc-spaces-list');
	const editorCard = layout.createDiv('bc-set-card');

	if (!settings.spaces.length) {
		const empty = listCol.createDiv({ text: t('set_no_spaces'), cls: 'bc-mono' });
		empty.classList.add('bc-s-56');
		const hint = editorCard.createDiv({ text: t('set_select_space'), cls: 'bc-mono' });
		hint.classList.add('bc-s-57');
		return;
	}

	const activeSpace = settings.spaces.find(s => s.id === editingSpaceId) ?? settings.spaces[0];
	onSelectSpace(activeSpace.id);

	// ── Sticky Left Space List ──────────────────────────────────────────────
	for (const sp of settings.spaces) {
		const count = spaceIndex.getBaseRecords(sp).length;
		const item = listCol.createDiv('bc-space-item');
		item.dataset.active = String(sp.id === activeSpace.id);

		const left = item.createDiv();
		left.classList.add('bc-s-8');
		const nameEl = left.createDiv({ text: sp.name });
		nameEl.classList.add('bc-s-9');

		const srcSummary = sp.source.mode === 'property'
			? `${sp.source.propertyKey ?? ''}=${sp.source.propertyValue ?? ''}`
			: (sp.source.value || '—');
		const metaEl = left.createDiv({ text: `${sp.source.mode}: ${srcSummary}`, cls: 'bc-mono' });
		metaEl.classList.add('bc-s-10');

		item.createSpan({ text: formatLocaleNumber(count), cls: 'bc-space-item-cnt' });
		item.onclick = () => { onSelectSpace(sp.id); rerender(); };
	}

	// ── Right Tabbed Space Detail Card ──────────────────────────────────────
	renderSpaceDetailCard({
		editorCard,
		app,
		settings,
		activeSpace,
		spaceIndex,
		activeSubTab,
		onSelectSubTab,
		onSelectSpace,
		rerender,
		onSave,
	});
}

function renderSpaceDetailCard(params: {
	editorCard: HTMLElement;
	app: App;
	settings: CurioSettings;
	activeSpace: SpaceConfig;
	spaceIndex: SpaceIndex;
	activeSubTab: SpaceSubTabId;
	onSelectSubTab: (tab: SpaceSubTabId) => void;
	onSelectSpace: (id: string | null) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const {
		editorCard, app, settings, activeSpace, spaceIndex,
		activeSubTab, onSelectSubTab, onSelectSpace, rerender, onSave,
	} = params;

	const schema = spaceIndex.getSchema(activeSpace);
	const baseRecords = spaceIndex.getBaseRecords(activeSpace);
	const matchedCount = baseRecords.length;
	const noteProps = schema.filter(p => p.kind === 'note');
	const dateProps = schema.filter(p => p.type === 'date');
	const studioRoot = editorCard.closest<HTMLElement>('.curio-root') ?? editorCard.ownerDocument.body;

	const mkSubLabel = (parent: HTMLElement, text: string) => {
		const el = parent.createDiv({ text });
		el.classList.add('bc-s-62');
		return el;
	};

	// ── Fixed Card Header (Name + Live Pill + Clone/Delete + Sub-Tabs) ──────
	const cardHead = editorCard.createDiv('bc-set-card-head bc-set-card-head-col');

	const topRow = cardHead.createDiv();
	topRow.classList.add('bc-s-58');

	const titleWrap = topRow.createDiv();
	titleWrap.classList.add('bc-s-59');

	const nameInput = titleWrap.createEl('input', {
		type: 'text',
		cls: 'bc-input',
		placeholder: t('set_space_name_ph'),
		value: activeSpace.name,
	});
	nameInput.classList.add('bc-s-60');
	nameInput.addEventListener('change', () => {
		activeSpace.name = nameInput.value.trim() || 'Space';
		void onSave(true).then(() => rerender());
	});

	const livePill = titleWrap.createSpan({
		text: t('set_live_count', { notes: matchedCount, props: noteProps.length }),
		cls: 'bc-set-pill',
	});

	const actionRow = topRow.createDiv();
	actionRow.classList.add('bc-s-61');

	const cloneBtn = actionRow.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(cloneBtn, 'copy', t('set_clone_space'), 13);
	cloneBtn.onclick = async () => {
		const cloned = cloneSpaceConfig(activeSpace);
		const curIdx = settings.spaces.findIndex(s => s.id === activeSpace.id);
		if (curIdx >= 0) settings.spaces.splice(curIdx + 1, 0, cloned);
		else settings.spaces.push(cloned);
		onSelectSpace(cloned.id);
		spaceIndex.invalidate();
		await onSave(true);
		rerender();
	};

	const delHost = actionRow.createDiv();
	delHost.classList.add('bc-s-49');

	const renderDeleteIdle = () => {
		delHost.empty();
		const delBtn = delHost.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-danger bc-mono' });
		setButtonContent(delBtn, 'trash-2', t('set_delete_space'), 13);
		delBtn.onclick = () => renderDeleteConfirm();
	};

	const renderDeleteConfirm = () => {
		delHost.empty();
		const confirmBtn = delHost.createEl('button', {
			type: 'button',
			text: t('set_delete_confirm'),
			cls: 'bc-btn bc-btn-danger bc-mono',
		});
		confirmBtn.classList.add('bc-s-63');
		confirmBtn.onclick = async () => {
			settings.spaces = settings.spaces.filter(s => s.id !== activeSpace.id);
			settings.overviewPins = settings.overviewPins.filter(p => p.spaceId !== activeSpace.id);
			if (settings.statsOverview?.dateSourceBySpace) {
				delete settings.statsOverview.dateSourceBySpace[activeSpace.id];
			}
			if (settings.activeSpaceId === activeSpace.id) {
				settings.activeSpaceId = settings.spaces[0]?.id ?? '';
			}
			onSelectSpace(settings.spaces[0]?.id ?? null);
			spaceIndex.invalidate();
			await onSave(true);
			rerender();
		};
		const cancelBtn = delHost.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn bc-mono' });
		cancelBtn.onclick = () => renderDeleteIdle();
	};
	renderDeleteIdle();

	// 3-Tab Sub-Navigation Bar
	const activeModCount = [
		activeSpace.features.calendarEnabled,
		activeSpace.features.diaryEnabled,
		Boolean(activeSpace.features.notesEnabled),
		activeSpace.features.tagsEnabled !== false,
		activeSpace.features.ratingsEnabled !== false,
		activeSpace.features.awardsEnabled !== false,
		activeSpace.features.listsEnabled !== false,
		activeSpace.features.activityEnabled !== false,
	].filter(Boolean).length;

	const qaCount = (activeSpace.quickActions?.topBar?.length ?? 0) + (activeSpace.quickActions?.inspector?.length ?? 0);
	const subTabsBar = cardHead.createDiv('bc-set-subtabs');
	const subDefs: { id: SpaceSubTabId; label: string; count?: string }[] = [
		{ id: 'general', label: t('set_subtab_general') },
		{ id: 'modules', label: t('set_subtab_modules'), count: `${activeModCount}/8` },
		{ id: 'appearance', label: t('set_subtab_appearance') },
		{ id: 'awards', label: t('nav_awards'), count: String(activeSpace.features.awardsCategories?.length || 1) },
		{ id: 'actions', label: t('set_subtab_actions'), count: qaCount > 0 ? String(qaCount) : undefined },
		{ id: 'formulas', label: t('set_subtab_formulas'), count: String(noteProps.length) },
	];
	for (const st of subDefs) {
		const btn = subTabsBar.createEl('button', { type: 'button', cls: 'bc-set-subtab' });
		btn.dataset.active = String(activeSubTab === st.id);
		btn.createSpan({ text: st.label });
		if (st.count) {
			const c = btn.createSpan({ text: st.count });
			c.classList.add('bc-s-64');
		}
		btn.onclick = () => {
			onSelectSubTab(st.id);
			rerender();
		};
	}

	// ── Card Body ───────────────────────────────────────────────────────────
	const cardBody = editorCard.createDiv('bc-set-card-body');

	if (activeSubTab === 'general') {
		renderSpaceGeneralSubTab({
			cardBody, app, activeSpace, spaceIndex, schema, baseRecords, noteProps, dateProps, livePill, mkSubLabel, rerender, onSave,
		});
	} else if (activeSubTab === 'modules') {
		renderSpaceModulesSubTab({
			cardBody, app, activeSpace, spaceIndex, noteProps, dateProps, mkSubLabel, rerender, onSave,
		});
	} else if (activeSubTab === 'appearance') {
		renderSpaceAppearanceSubTab({
			cardBody, app, settings, activeSpace, spaceIndex, schema, baseRecords, noteProps, mkSubLabel, rerender, onSave,
		});
	} else if (activeSubTab === 'awards') {
		renderSpaceAwardsSubTab({
			cardBody, activeSpace, dateProps, mkSubLabel, rerender, onSave,
		});
	} else if (activeSubTab === 'actions') {
		renderSpaceQuickActionsSubTab({
			cardBody, app, activeSpace, mkSubLabel, rerender, onSave,
		});
	} else {
		renderSpaceFormulasSubTab({
			cardBody, studioRoot, activeSpace, spaceIndex, schema, baseRecords, noteProps, rerender, onSave,
		});
	}
}
