import type {
	CurioSettings,
	IndexMetricConfig,
	PropertyDescriptor,
	SavedDashboardTemplate,
	SpaceConfig,
	VaultRecord,
	WidgetConfig,
} from '../../types';
import { generateDashboardTemplates, type DashboardTemplate } from '../../core/TemplateEngine';
import { uid } from '../../settings/SettingsRenderer';
import { cloneWidgetConfig } from './WidgetActionsMenu';
import { createIcon, setButtonContent } from '../../ui/primitives';
import { createEditorialModal } from '../../ui/primitives/ModalShell';
import { t, type I18nKey } from '../../i18n';

export interface TemplatePayload {
	widgets: WidgetConfig[];
	indexStrip: IndexMetricConfig[];
}

/**
 * Renders the inline Starter Templates gallery on an empty Space Dashboard,
 * featuring both the user's saved custom templates and live schema-aware starter templates.
 */
export function renderEmptyTemplateGallery(params: {
	parent: HTMLElement;
	settings: CurioSettings;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	onApplyTemplate: (tpl: TemplatePayload) => Promise<void>;
	onDeleteCustomTemplate: (id: string) => Promise<void>;
	onStartBlank: () => void;
}): void {
	const { parent, settings, space, records, schema, onApplyTemplate, onDeleteCustomTemplate, onStartBlank } = params;
	const templates = generateDashboardTemplates(space, records, schema);
	const saved = settings.customTemplates ?? [];

	const wrap = parent.createDiv('bc-tpl-empty');
	const head = wrap.createDiv('bc-tpl-head');
	const headLeft = head.createDiv();
	headLeft.createDiv({ text: t('tpl_starter_heading', { space: space.name }), cls: 'bc-empty-title' });
	headLeft.createDiv({ text: t('tpl_starter_sub'), cls: 'bc-empty-desc' });

	const blankBtn = head.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(blankBtn, 'plus', t('tpl_start_blank'), 13);
	blankBtn.onclick = onStartBlank;

	if (saved.length > 0) {
		const savedSec = wrap.createDiv();
		const sLbl = savedSec.createDiv({ text: t('tpl_saved_heading'), cls: 'bc-mono bc-tpl-section-lbl' });
		sLbl.classList.add('bc-s-187');
		const savedGrid = savedSec.createDiv('bc-tpl-grid');
		for (const ct of saved) {
			renderCustomTemplateCard(savedGrid, ct, onApplyTemplate, onDeleteCustomTemplate);
		}
	}

	const grid = wrap.createDiv('bc-tpl-grid');
	for (const tpl of templates) {
		renderAutoTemplateCard(grid, tpl, onApplyTemplate);
	}
}

/**
 * Opens an Editorial modal in Edit Mode allowing the user to:
 * 1) Save their current Space Dashboard layout as a reusable Custom Template
 * 2) Apply or delete their Saved Templates
 * 3) Apply any dynamically generated schema-aware Starter Layout
 */
export function openTemplatePickerModal(params: {
	studioRoot: HTMLElement;
	settings: CurioSettings;
	space: SpaceConfig;
	activeTabName?: string;
	currentWidgets: WidgetConfig[];
	currentIndexStrip: IndexMetricConfig[];
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	onApplyTemplate: (tpl: TemplatePayload) => Promise<void>;
	onSaveCustomTemplate: (tpl: SavedDashboardTemplate) => Promise<void>;
	onDeleteCustomTemplate: (id: string) => Promise<void>;
}): void {
	const {
		studioRoot,
		settings,
		space,
		activeTabName,
		currentWidgets,
		currentIndexStrip,
		records,
		schema,
		onApplyTemplate,
		onSaveCustomTemplate,
		onDeleteCustomTemplate,
	} = params;
	const templates = generateDashboardTemplates(space, records, schema);

	const modal = createEditorialModal({
		studioRoot,
		maxWidth: '700px',
		ariaLabel: t('tpl_modal_title'),
		headerExtra: (head) => {
			const hTitle = head.createDiv();
			hTitle.classList.add('bc-s-86');
			createIcon(hTitle, 'sparkles', 16);
			hTitle.createSpan({ text: t('tpl_modal_title'), cls: 'bc-display' }).classList.add('bc-s-189');
		},
	});
	const { box, close } = modal;

	const body = box.createDiv('bc-scroll');
	body.classList.add('bc-s-188');

	const drawBody = () => {
		body.empty();

		// 1. Save Current Tab Layout as Reusable Template
		if (currentWidgets.length > 0) {
			const saveBar = body.createDiv('bc-tpl-save-bar');
			const saveLeft = saveBar.createDiv();
			saveLeft.classList.add('bc-s-191');
			saveLeft.createSpan({ text: t('tpl_save_current'), cls: 'bc-mono' }).classList.add('bc-u-label-xs');

			const formRow = saveBar.createDiv();
			formRow.classList.add('bc-s-192');
			const nameIn = formRow.createEl('input', {
				type: 'text',
				cls: 'bc-input',
				placeholder: t('tpl_save_name_ph'),
				value: activeTabName ? `${space.name} · ${activeTabName}` : `${space.name} ${t('tpl_layout_suffix')}`,
			});
			nameIn.classList.add('bc-flex-1');

			const saveBtn = formRow.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
			setButtonContent(saveBtn, 'bookmark-plus', t('tpl_save_btn'), 13);
			saveBtn.onclick = async () => {
				const name = nameIn.value.trim();
				if (!name) return;
				const snapshot: SavedDashboardTemplate = {
					id: uid('tpl'),
					name,
					widgets: currentWidgets.map(w => cloneWidgetConfig(w, false)),
					indexStrip: currentIndexStrip.map(ix => ({ ...ix, id: uid('ix') })),
				};
				await onSaveCustomTemplate(snapshot);
				drawBody();
			};
		}

		// 2. Saved Custom Templates
		const saved = settings.customTemplates ?? [];
		if (saved.length > 0) {
			const sSec = body.createDiv();
			sSec.createDiv({ text: t('tpl_saved_heading'), cls: 'bc-mono bc-tpl-section-lbl' }).classList.add('bc-s-6');
			const sGrid = sSec.createDiv('bc-tpl-grid');
			for (const ct of saved) {
				renderCustomTemplateCard(
					sGrid,
					ct,
					async (chosen) => { close(); await onApplyTemplate(chosen); },
					async (id) => { await onDeleteCustomTemplate(id); drawBody(); },
				);
			}
		}

		// 3. Auto Schema-Aware Starter Templates
		const autoSec = body.createDiv();
		const autoHead = autoSec.createDiv();
		autoHead.classList.add('bc-s-190');
		autoHead.createSpan({ text: t('tpl_auto_heading'), cls: 'bc-mono bc-tpl-section-lbl' });
		autoHead.createSpan({
			text: currentWidgets.length > 0 ? t('tpl_replace_warn') : t('tpl_starter_sub'),
			cls: 'bc-mono',
		}).classList.add('bc-u-faint-xxs');

		const grid = autoSec.createDiv('bc-tpl-grid');
		for (const tpl of templates) {
			renderAutoTemplateCard(grid, tpl, async (chosen) => {
				close();
				await onApplyTemplate(chosen);
			});
		}
	};

	drawBody();
}

function renderCustomTemplateCard(
	grid: HTMLElement,
	tpl: SavedDashboardTemplate,
	onApply: (tpl: TemplatePayload) => Promise<void>,
	onDelete: (id: string) => Promise<void>,
): void {
	const card = grid.createDiv('bc-tpl-card');

	const top = card.createDiv('bc-tpl-card-top');
	const titleWrap = top.createDiv('bc-tpl-card-title');
	createIcon(titleWrap, 'bookmark', 14);
	titleWrap.createSpan({ text: tpl.name, cls: 'bc-display' });

	const delBtn = top.createEl('button', {
		type: 'button',
		cls: 'bc-span-chip bc-btn-danger',
		attr: { 'aria-label': t('remove_widget') },
	});
	createIcon(delBtn, 'trash-2', 12);
	delBtn.onclick = (e) => { e.stopPropagation(); void onDelete(tpl.id); };

	const metaRow = card.createDiv('bc-tpl-meta');
	for (const w of tpl.widgets.filter(x => !x.isSection).slice(0, 6)) {
		const pill = metaRow.createSpan({ cls: 'bc-tpl-pill bc-mono' });
		const wLabel = t(`wtype_${w.type}` as I18nKey);
		pill.setText(w.field && w.field !== 'file.name' ? `${wLabel} · ${w.field}` : wLabel);
	}

	const foot = card.createDiv('bc-tpl-card-foot');
	foot.createSpan({
		text: t('tpl_widget_count', { count: tpl.widgets.filter(x => !x.isSection).length }),
		cls: 'bc-mono',
	}).classList.add('bc-u-faint-xs');

	const applyBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
	setButtonContent(applyBtn, 'check', t('tpl_apply'), 13);
	applyBtn.onclick = () => {
		void onApply({
			widgets: tpl.widgets.map(w => cloneWidgetConfig(w, false)),
			indexStrip: tpl.indexStrip.map(ix => ({ ...ix, id: uid('ix') })),
		});
	};
}

function renderAutoTemplateCard(
	grid: HTMLElement,
	tpl: DashboardTemplate,
	onApply: (tpl: TemplatePayload) => Promise<void>,
): void {
	const card = grid.createDiv('bc-tpl-card');
	if (tpl.recommended) card.dataset.recommended = 'true';

	const top = card.createDiv('bc-tpl-card-top');
	const titleWrap = top.createDiv('bc-tpl-card-title');
	createIcon(titleWrap, tpl.icon, 15);
	titleWrap.createSpan({ text: t(tpl.titleKey), cls: 'bc-display' });

	if (tpl.recommended) {
		top.createSpan({ text: t('tpl_recommended'), cls: 'bc-tpl-badge bc-mono' });
	}

	card.createDiv({ text: t(tpl.descKey), cls: 'bc-tpl-card-desc' });

	const metaRow = card.createDiv('bc-tpl-meta');
	for (const w of tpl.widgets) {
		const pill = metaRow.createSpan({ cls: 'bc-tpl-pill bc-mono' });
		const wLabel = t(`wtype_${w.type}` as I18nKey);
		pill.setText(w.field && w.field !== 'file.name' ? `${wLabel} · ${w.field}` : wLabel);
	}

	const foot = card.createDiv('bc-tpl-card-foot');
	foot.createSpan({
		text: t('tpl_widget_count', { count: tpl.widgets.length }),
		cls: 'bc-mono',
	}).classList.add('bc-u-faint-xs');

	const applyBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
	setButtonContent(applyBtn, 'check', t('tpl_apply'), 13);
	applyBtn.onclick = () => { void onApply(tpl); };
}
