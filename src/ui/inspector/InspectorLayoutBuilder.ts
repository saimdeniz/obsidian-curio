import type {
	InspectorSectionConfig,
	InspectorSectionStyle,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import {
	attachListDragReorder,
	closePopoverForHost,
	createEditorialDropdown,
	createIcon,
	openPropertyPickerPopover,
} from '../primitives';
import { buildDefaultInspectorSections } from './InspectorLayoutDefaults';
import { t } from '../../i18n';

export interface InspectorLayoutBuilderParams {
	parent: HTMLElement;
	space: SpaceConfig;
	schema: PropertyDescriptor[];
	valuePool: Map<string, string[]>;
	rec: VaultRecord;
	onPersist: () => void;
	onDone: () => void;
}

const STYLE_OPTIONS: () => { value: InspectorSectionStyle; label: string }[] = () => [
	{ value: 'action_bar', label: t('insp_style_action_bar') },
	{ value: 'stats_strip', label: t('insp_style_stats_strip') },
	{ value: 'dates_strip', label: t('insp_style_dates_strip') },
	{ value: 'tag_rows', label: t('insp_style_tag_rows') },
	{ value: 'meta_grid', label: t('insp_style_meta_grid') },
];

/**
 * Inline Space-scoped Studio Layout Builder inside Side Inspector:
 * Drag-reorder sections, rename titles, pick section style, assign any property/formula, add/delete/reset.
 */
export function renderInspectorLayoutBuilder(params: InspectorLayoutBuilderParams): void {
	const { parent, space, schema, valuePool, rec, onPersist, onDone } = params;

	const ensureMutable = (): InspectorSectionConfig[] => {
		if (!Array.isArray(space.inspectorSections) || space.inspectorSections.length === 0) {
			space.inspectorSections = buildDefaultInspectorSections(space, schema, valuePool, rec).map(s => ({
				...s,
				fields: [...s.fields],
			}));
		}
		return space.inspectorSections;
	};

	const sections = ensureMutable();
	const allCandidates = schema
		.filter(p => p.kind === 'note' || p.kind === 'formula')
		.map(p => ({ key: p.key, label: p.key, type: p.type }));
	for (const k of Object.keys(rec.fields)) {
		if (!allCandidates.some(c => c.key === k)) {
			allCandidates.push({ key: k, label: k, type: 'text' });
		}
	}

	const panel = parent.createDiv('bc-insp-builder');
	const head = panel.createDiv('bc-insp-builder-head');
	head.createSpan({ text: `${t('insp_layout_builder')} · ${space.name}`, cls: 'bc-mono bc-insp-builder-title' });
	const doneBtn = head.createEl('button', {
		type: 'button',
		text: t('edit_done'),
		cls: 'bc-btn bc-btn-accent bc-insp-builder-done',
	});
	doneBtn.onclick = onDone;

	const list = panel.createDiv('bc-insp-builder-list');
	let draggedId: string | null = null;
	const styleOpts = STYLE_OPTIONS();

	const drawRows = () => {
		list.empty();
		for (const sec of sections) {
			const row = list.createDiv('bc-insp-builder-row');

			const topLine = row.createDiv('bc-insp-builder-top');
			createIcon(topLine, 'grip-vertical', 12, 'bc-drag-grip');

			const nameIn = topLine.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-insp-builder-name',
				value: sec.title,
			});
			nameIn.addEventListener('change', () => {
				sec.title = nameIn.value.trim() || t('insp_details');
				onPersist();
			});

			const delBtn = topLine.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-insp-builder-del',
				attr: { 'aria-label': t('remove_widget') },
			});
			createIcon(delBtn, 'trash-2', 12);
			delBtn.onclick = () => {
				const idx = sections.findIndex(x => x.id === sec.id);
				if (idx >= 0) sections.splice(idx, 1);
				onPersist();
				drawRows();
			};

			const botLine = row.createDiv('bc-insp-builder-bot');
			const styleHost = botLine.createDiv('bc-insp-builder-style');
			createEditorialDropdown<InspectorSectionStyle>({
				parent: styleHost,
				fullWidth: true,
				mono: true,
				value: sec.style,
				options: styleOpts,
				onChange: (nextStyle) => {
					sec.style = nextStyle;
					onPersist();
				},
			});

			const pickBtn = botLine.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-mono bc-insp-builder-fields',
				text: t('insp_builder_fields_n', { n: sec.fields.length }),
			});
			pickBtn.onclick = (e) => {
				e.stopPropagation();
				const popKey = `insp-sec-fields-${sec.id}`;
				if (closePopoverForHost(pickBtn, popKey)) return;
				openPropertyPickerPopover({
					host: pickBtn,
					key: popKey,
					title: sec.title,
					align: 'right',
					width: '264px',
					maxSelected: 24,
					items: () => allCandidates,
					getSelected: () => sec.fields,
					onToggle: (key, checked) => {
						if (checked) {
							if (!sec.fields.includes(key)) sec.fields.push(key);
						} else {
							sec.fields = sec.fields.filter(k => k !== key);
						}
						pickBtn.setText(t('insp_builder_fields_n', { n: sec.fields.length }));
						onPersist();
					},
					onReset: () => {
						sec.fields = [];
						pickBtn.setText(t('insp_builder_fields_n', { n: 0 }));
						onPersist();
					},
					isResetDisabled: () => sec.fields.length === 0,
				});
			};

			if (sections.length > 1) {
				attachListDragReorder({
					el: row,
					container: list,
					id: sec.id,
					getDraggedId: () => draggedId,
					setDraggedId: (id) => { draggedId = id; },
					onReorder: (fromId, toId) => {
						const fi = sections.findIndex(x => x.id === fromId);
						const ti = sections.findIndex(x => x.id === toId);
						if (fi < 0 || ti < 0 || fi === ti) return;
						const [moved] = sections.splice(fi, 1);
						sections.splice(ti, 0, moved);
						onPersist();
						drawRows();
					},
				});
			}
		}
	};

	drawRows();

	const foot = panel.createDiv('bc-insp-builder-foot');
	const addBtn = foot.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono',
	});
	createIcon(addBtn, 'plus', 12);
	addBtn.createSpan({ text: t('insp_builder_add_sec') });
	addBtn.onclick = () => {
		sections.push({
			id: `sec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
			title: t('insp_details'),
			style: 'meta_grid',
			fields: [],
		});
		onPersist();
		drawRows();
	};

	const resetBtn = foot.createEl('button', {
		type: 'button',
		text: t('hdr_reset'),
		cls: 'bc-btn bc-btn-ghost bc-mono',
	});
	resetBtn.onclick = () => {
		space.inspectorSections = undefined;
		onPersist();
		onDone();
	};
}
