import type { App } from 'obsidian';
import { DEFAULT_SPACE_ICON, type CurioSettings, type DrilldownFilter, type SpaceConfig } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createIcon,
	setButtonContent,
} from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';
import { cloneSpaceConfig, openSpaceWizardModal } from './spaces/SpaceWizardModal';
import { renderSpaceGeneralSubTab } from './spaces/SpaceGeneralSubTab';
import { renderSpaceModulesSubTab } from './spaces/SpaceModulesSubTab';
import { renderSpaceFormulasSubTab } from './spaces/SpaceFormulasSubTab';
import { renderSpaceAppearanceSubTab, type CoverStudioSection } from './spaces/SpaceAppearanceSubTab';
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
	initialCoverSection?: CoverStudioSection;
	onSelectSubTab: (tab: SpaceSubTabId) => void;
	onSelectSpace: (id: string | null) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
}

function formatSpaceSource(sp: SpaceConfig): string {
	const src = sp.source.mode === 'property'
		? `${sp.source.propertyKey ?? ''}=${sp.source.propertyValue ?? ''}`
		: (sp.source.value || '—');
	return `${sp.source.mode}: ${src}`;
}

/**
 * Renders the Spaces Settings Canvas (Trakt.tv Minimal Editorial Redesign):
 * 1) Single sleek Space Context Header (searchable Space selector dropdown pill for 15+ Spaces,
 *    inline rename, + New Space, and subtle `⋯` Clone / Delete menu — zero heavy outer box!)
 * 2) ONE flat underline tab bar (General · Modules · Cover & Shelf · Awards · Quick Actions · Formulas)
 * 3) Open airy body with `overflow: visible` so Cover & Shelf's sticky Live Preview works 100%.
 */
export function renderSpacesTab(params: SpacesTabParams): void {
	const {
		parent, app, settings, spaceIndex, editingSpaceId,
		activeSubTab, initialCoverSection, onSelectSubTab, onSelectSpace, rerender, onSave, onDrillRulesToRecords,
	} = params;

	const sec = parent.createDiv('bc-settings-section');
	const studioRoot = parent.closest<HTMLElement>('.curio-root') ?? parent.ownerDocument.body;
	const openNewSpace = () => {
		openSpaceWizardModal({ studioRoot, app, settings, spaceIndex, onSelectSpace, rerender, onSave });
	};

	if (!settings.spaces.length) {
		const emptyHead = sec.createDiv('bc-space-ctx-head');
		emptyHead.createDiv({ text: t('set_spaces_heading'), cls: 'bc-display bc-u-page-title' });
		const addBtn = emptyHead.createEl('button', {
			type: 'button',
			text: t('set_new_space'),
			cls: 'bc-btn bc-btn-accent bc-space-new-btn',
		});
		addBtn.onclick = openNewSpace;

		const emptyBox = sec.createDiv('bc-trakt-group');
		const hint = emptyBox.createDiv({ text: t('set_select_space'), cls: 'bc-mono' });
		hint.classList.add('bc-s-57');
		return;
	}

	const activeSpace = settings.spaces.find(s => s.id === editingSpaceId) ?? settings.spaces[0];
	onSelectSpace(activeSpace.id);

	const schema = spaceIndex.getSchema(activeSpace);
	const baseRecords = spaceIndex.getBaseRecords(activeSpace);
	const matchedCount = baseRecords.length;
	const noteProps = schema.filter(p => p.kind === 'note');
	const srcLabel = formatSpaceSource(activeSpace);

	// ── 1. Calm Single-Row Space Context Header (NO heavy outer box!) ────────
	const ctxHead = sec.createDiv('bc-space-ctx-head');
	const ctxLeft = ctxHead.createDiv('bc-space-ctx-left');

	// Searchable Space Selector Pill
	const pickerBtn = ctxLeft.createEl('button', {
		type: 'button',
		cls: 'bc-space-picker-btn',
		attr: { 'aria-label': `${activeSpace.name} · ${srcLabel}` },
	});
	const pickerIco = pickerBtn.createSpan('bc-space-picker-ico');
	createIcon(pickerIco, activeSpace.icon || DEFAULT_SPACE_ICON, 14);
	const pickerNameSpan = pickerBtn.createSpan({ text: activeSpace.name, cls: 'bc-space-picker-name' });
	const pickerChev = pickerBtn.createSpan('bc-space-picker-chev');
	createIcon(pickerChev, 'chevron-down', 14);
	const livePill = pickerBtn.createSpan({
		text: `${t('set_live_count', { notes: matchedCount, props: noteProps.length })} · ${srcLabel}`,
		cls: 'bc-space-picker-meta bc-mono',
	});

	// Inline Rename Host (hidden until triggered via Rename button or `⋯` menu)
	const renameWrap = ctxLeft.createDiv('bc-space-rename-wrap bc-hidden');
	const renameInput = renameWrap.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-space-rename-in',
		placeholder: t('set_space_name_ph'),
		value: activeSpace.name,
	});
	const renameSaveBtn = renameWrap.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-accent bc-space-rename-ok',
		attr: { 'aria-label': t('done') },
	});
	createIcon(renameSaveBtn, 'check', 13);
	const renameCancelBtn = renameWrap.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-space-rename-cancel',
		attr: { 'aria-label': t('cancel') },
	});
	createIcon(renameCancelBtn, 'x', 13);

	const openInlineRename = () => {
		pickerBtn.classList.add('bc-hidden');
		renameWrap.classList.remove('bc-hidden');
		renameInput.value = activeSpace.name;
		renameInput.focus();
		renameInput.select();
	};

	const closeInlineRename = () => {
		renameWrap.classList.add('bc-hidden');
		pickerBtn.classList.remove('bc-hidden');
	};

	const commitInlineRename = async () => {
		const nextName = renameInput.value.trim() || 'Space';
		closeInlineRename();
		if (nextName === activeSpace.name) return;
		activeSpace.name = nextName;
		pickerNameSpan.setText(nextName);
		await onSave(true);
		rerender();
	};

	renameSaveBtn.onclick = () => { void commitInlineRename(); };
	renameCancelBtn.onclick = () => closeInlineRename();
	renameInput.addEventListener('keydown', (ev) => {
		if (ev.key === 'Enter') {
			ev.preventDefault();
			void commitInlineRename();
		} else if (ev.key === 'Escape') {
			ev.preventDefault();
			closeInlineRename();
		}
	});

	pickerBtn.onclick = (e) => {
		e.stopPropagation();
		const popKey = 'curio-space-picker';
		if (closePopoverForHost(pickerBtn, popKey)) return;
		const { el: pop, close } = createAnchoredPopover({
			host: pickerBtn,
			key: popKey,
			align: 'left',
			width: '320px',
			maxHeight: 380,
		});
		pop.addClass('bc-space-picker-pop');

		let filterVal = '';
		let searchIn: HTMLInputElement | null = null;
		if (settings.spaces.length > 3) {
			const sWrap = pop.createDiv('bc-space-pop-search');
			const sIco = sWrap.createSpan('bc-set-search-ico');
			createIcon(sIco, 'search', 12);
			searchIn = sWrap.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-space-pop-search-in',
				placeholder: t('base_search'),
			});
		}

		const listEl = pop.createDiv('bc-space-pop-list bc-scroll');
		const paintList = () => {
			listEl.empty();
			const q = filterVal.trim().toLowerCase();
			const filtered = q
				? settings.spaces.filter(sp =>
					sp.name.toLowerCase().includes(q) || formatSpaceSource(sp).toLowerCase().includes(q),
				)
				: settings.spaces;

			if (!filtered.length) {
				listEl.createDiv({ text: t('empty_records'), cls: 'bc-set-jump-empty bc-mono' });
				return;
			}

			for (const sp of filtered) {
				const cnt = spaceIndex.getBaseRecords(sp).length;
				const opt = listEl.createEl('button', { type: 'button', cls: 'bc-space-pop-item' });
				opt.dataset.active = String(sp.id === activeSpace.id);
				const optMain = opt.createDiv('bc-s-157');
				const optIco = optMain.createSpan('bc-space-picker-ico');
				createIcon(optIco, sp.icon || DEFAULT_SPACE_ICON, 13);
				const optL = optMain.createDiv('bc-space-pop-item-l');
				optL.createDiv({ text: sp.name, cls: 'bc-space-pop-name' });
				optL.createDiv({ text: formatSpaceSource(sp), cls: 'bc-space-pop-src bc-mono' });
				opt.createSpan({ text: formatLocaleNumber(cnt), cls: 'bc-space-pop-cnt bc-mono' });
				opt.onclick = () => {
					close();
					if (sp.id === activeSpace.id) return;
					onSelectSpace(sp.id);
					rerender();
				};
			}
		};

		if (searchIn) {
			searchIn.addEventListener('input', () => {
				filterVal = searchIn?.value ?? '';
				paintList();
			});
			window.requestAnimationFrame(() => { if (searchIn?.isConnected) searchIn.focus(); });
		}
		paintList();
	};

	// Right Actions: + New Space + Subtle `⋯` Menu (Rename / Clone / Delete)
	const ctxRight = ctxHead.createDiv('bc-space-ctx-right');

	const addBtn = ctxRight.createEl('button', {
		type: 'button',
		text: t('set_new_space'),
		cls: 'bc-btn bc-btn-accent bc-space-new-btn',
	});
	addBtn.onclick = openNewSpace;

	const moreBtn = ctxRight.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-space-more-btn',
		attr: { 'aria-label': t('set_clone_space') },
	});
	createIcon(moreBtn, 'more-horizontal', 15);
	moreBtn.onclick = (e) => {
		e.stopPropagation();
		const popKey = `curio-space-more-${activeSpace.id}`;
		if (closePopoverForHost(moreBtn, popKey)) return;
		const { el: pop, close } = createAnchoredPopover({
			host: moreBtn,
			key: popKey,
			align: 'right',
			width: '210px',
		});
		pop.addClass('bc-space-more-pop');

		const renameItem = pop.createEl('button', { type: 'button', cls: 'bc-space-more-item' });
		setButtonContent(renameItem, 'pencil', t('set_space_name'), 13);
		renameItem.onclick = () => {
			close();
			openInlineRename();
		};

		const cloneItem = pop.createEl('button', { type: 'button', cls: 'bc-space-more-item' });
		setButtonContent(cloneItem, 'copy', t('set_clone_space'), 13);
		cloneItem.onclick = async () => {
			close();
			const cloned = cloneSpaceConfig(activeSpace);
			const curIdx = settings.spaces.findIndex(s => s.id === activeSpace.id);
			if (curIdx >= 0) settings.spaces.splice(curIdx + 1, 0, cloned);
			else settings.spaces.push(cloned);
			onSelectSpace(cloned.id);
			spaceIndex.invalidate();
			await onSave(true);
			rerender();
		};

		pop.createDiv('bc-space-more-sep');

		const delHost = pop.createDiv('bc-space-more-del-host');
		const renderDeleteIdle = () => {
			delHost.empty();
			const delItem = delHost.createEl('button', {
				type: 'button',
				cls: 'bc-space-more-item is-danger',
			});
			setButtonContent(delItem, 'trash-2', t('set_delete_space'), 13);
			delItem.onclick = () => renderDeleteConfirm();
		};

		const renderDeleteConfirm = () => {
			delHost.empty();
			const confirmRow = delHost.createDiv('bc-space-more-confirm');
			const confirmBtn = confirmRow.createEl('button', {
				type: 'button',
				text: t('set_delete_confirm'),
				cls: 'bc-btn bc-btn-danger bc-s-63 bc-flex-1',
			});
			confirmBtn.onclick = async () => {
				close();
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
			const cancelBtn = confirmRow.createEl('button', {
				type: 'button',
				text: t('cancel'),
				cls: 'bc-btn bc-btn-ghost',
			});
			cancelBtn.onclick = () => renderDeleteIdle();
		};
		renderDeleteIdle();
	};

	// ── 2. ONE Single Flat Underline Tab Bar ─────────────────────────────────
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
	const subTabsBar = sec.createDiv('bc-space-utabs');
	const subDefs: { id: SpaceSubTabId; label: string; count?: string }[] = [
		{ id: 'general', label: t('set_subtab_general') },
		{ id: 'modules', label: t('set_subtab_modules'), count: `${activeModCount}/8` },
		{ id: 'appearance', label: t('set_subtab_appearance') },
		{ id: 'awards', label: t('nav_awards'), count: String(activeSpace.features.awardsCategories?.length || 1) },
		{ id: 'actions', label: t('set_subtab_actions'), count: qaCount > 0 ? String(qaCount) : undefined },
		{ id: 'formulas', label: t('set_subtab_formulas'), count: String(noteProps.length) },
	];
	for (const st of subDefs) {
		const btn = subTabsBar.createEl('button', { type: 'button', cls: 'bc-space-utab' });
		btn.dataset.active = String(activeSubTab === st.id);
		btn.createSpan({ text: st.label });
		if (st.count) {
			btn.createSpan({ text: st.count, cls: 'bc-space-utab-cnt bc-mono' });
		}
		btn.onclick = () => {
			if (activeSubTab === st.id) return;
			onSelectSubTab(st.id);
			rerender();
		};
	}

	const mkSubLabel = (containerEl: HTMLElement, text: string) => {
		const el = containerEl.createDiv({ text });
		el.classList.add('bc-s-62');
		return el;
	};

	// ── 3. Open Airy Sub-Tab Body (overflow: visible for 100% Sticky Preview!) ──
	const tabBody = sec.createDiv('bc-space-tab-body');

	if (activeSubTab === 'general') {
		renderSpaceGeneralSubTab({
			cardBody: tabBody, app, activeSpace, spaceIndex, schema, baseRecords, noteProps, livePill, mkSubLabel, rerender, onSave, onDrillRulesToRecords,
		});
	} else if (activeSubTab === 'modules') {
		renderSpaceModulesSubTab({
			cardBody: tabBody, app, activeSpace, spaceIndex, schema, noteProps, mkSubLabel, rerender, onSave,
		});
	} else if (activeSubTab === 'appearance') {
		renderSpaceAppearanceSubTab({
			cardBody: tabBody, app, settings, activeSpace, spaceIndex, schema, baseRecords, noteProps, mkSubLabel, rerender, onSave, initialSection: initialCoverSection,
		});
	} else {
		// Unowned sub-tabs (Awards, Quick Actions, Formulas) sit inside a single calm flat surface
		const flatHost = tabBody.createDiv('bc-trakt-group bc-trakt-group-pad');
		if (activeSubTab === 'awards') {
			renderSpaceAwardsSubTab({
				cardBody: flatHost, activeSpace, schema, mkSubLabel, rerender, onSave,
			});
		} else if (activeSubTab === 'actions') {
			renderSpaceQuickActionsSubTab({
				cardBody: flatHost, app, activeSpace, mkSubLabel, rerender, onSave,
			});
		} else {
			renderSpaceFormulasSubTab({
				cardBody: flatHost, studioRoot, activeSpace, spaceIndex, schema, baseRecords, noteProps, rerender, onSave,
			});
		}
	}
}
