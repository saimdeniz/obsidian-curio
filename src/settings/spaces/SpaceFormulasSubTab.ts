import type { PropertyDescriptor, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { createIcon, setButtonContent } from '../../ui/primitives';
import { openFormulaModal } from '../../ui/FormulaModal';
import { t } from '../../i18n';
import { renderSpacePropertyFormats } from '../PropertyFormatsEditor';

export interface SpaceFormulasSubTabContext {
	cardBody: HTMLElement;
	studioRoot: HTMLElement;
	activeSpace: SpaceConfig;
	spaceIndex: SpaceIndex;
	schema: PropertyDescriptor[];
	baseRecords: VaultRecord[];
	noteProps: PropertyDescriptor[];
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/** Renders the Formulas & Schema sub-tab (Computed Formulas Manager, Property Formats, Live Schema Inspector). */
export function renderSpaceFormulasSubTab(ctx: SpaceFormulasSubTabContext): void {
	const { cardBody, studioRoot, activeSpace, spaceIndex, schema, baseRecords, noteProps, rerender, onSave } = ctx;

	// 1. Space Formulas Manager
	const fmBlock = cardBody.createDiv('bc-set-sec-block');
	const fmHead = fmBlock.createDiv('bc-set-sec-lbl');
	const formulaEntries = Object.entries(activeSpace.formulas ?? {});
	fmHead.createSpan({
		text: formulaEntries.length ? `${t('set_formulas_heading')} (${formulaEntries.length})` : t('set_formulas_heading'),
	});

	const addFmBtn = fmHead.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	addFmBtn.classList.add('bc-s-23');
	setButtonContent(addFmBtn, 'plus', t('base_add_formula'), 12);
	addFmBtn.onclick = () => {
		openFormulaModal({
			studioRoot,
			space: activeSpace,
			schema,
			sampleRecord: baseRecords[0],
			onSave: async (name, expr) => {
				if (!activeSpace.formulas) activeSpace.formulas = {};
				activeSpace.formulas[name] = expr;
				spaceIndex.invalidate(activeSpace.id);
				await onSave(true);
				rerender();
			},
		});
	};

	if (!formulaEntries.length) {
		const emptyFm = fmBlock.createDiv({ text: t('set_formulas_empty'), cls: 'bc-mono' });
		emptyFm.classList.add('bc-s-25');
	} else {
		const fmList = fmBlock.createDiv();
		fmList.classList.add('bc-s-26');
		for (const [fmName, fmExpr] of formulaEntries) {
			const row = fmList.createDiv('bc-set-row-box');
			const info = row.createDiv();
			info.classList.add('bc-s-27');
			const nEl = info.createDiv({ text: `formula.${fmName}`, cls: 'bc-mono' });
			nEl.classList.add('bc-s-28');
			const eEl = info.createDiv({ text: fmExpr, cls: 'bc-mono', attr: { 'aria-label': fmExpr } });
			eEl.classList.add('bc-s-29');

			const acts = row.createDiv();
			acts.classList.add('bc-s-30');

			const editBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon',
				attr: { 'aria-label': t('fm_edit_btn') },
			});
			createIcon(editBtn, 'pencil', 13);
			editBtn.onclick = () => {
				openFormulaModal({
					studioRoot,
					space: activeSpace,
					schema,
					sampleRecord: baseRecords[0],
					initialName: fmName,
					initialExpr: fmExpr,
					onSave: async (nextName, nextExpr) => {
						if (!activeSpace.formulas) activeSpace.formulas = {};
						if (nextName !== fmName) delete activeSpace.formulas[fmName];
						activeSpace.formulas[nextName] = nextExpr;
						spaceIndex.invalidate(activeSpace.id);
						await onSave(true);
						rerender();
					},
				});
			};

			const dupBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon',
				attr: { 'aria-label': t('wact_duplicate') },
			});
			createIcon(dupBtn, 'copy', 13);
			dupBtn.onclick = async () => {
				if (!activeSpace.formulas) activeSpace.formulas = {};
				let nextKey = `${fmName}_copy`;
				let n = 2;
				while (nextKey in activeSpace.formulas) nextKey = `${fmName}_copy${n++}`;
				activeSpace.formulas[nextKey] = fmExpr;
				spaceIndex.invalidate(activeSpace.id);
				await onSave(true);
				rerender();
			};

			const delFmBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-btn-icon',
				attr: { 'aria-label': t('fm_delete_btn') },
			});
			createIcon(delFmBtn, 'x', 13);
			delFmBtn.onclick = async () => {
				if (activeSpace.formulas) delete activeSpace.formulas[fmName];
				spaceIndex.invalidate(activeSpace.id);
				await onSave(true);
				rerender();
			};
		}
	}

	// 2. Number & Unit Display Formats
	renderSpacePropertyFormats({
		parent: cardBody,
		space: activeSpace,
		noteProps,
		onSave,
		rerender,
	});

	cardBody.createDiv('bc-set-divider');

	// 3. Collapsible Searchable Live Schema Inspector
	let schemaOpen = false;
	const schemaAcc = cardBody.createDiv('bc-set-accordion');
	const schemaBtn = schemaAcc.createEl('button', { type: 'button', cls: 'bc-set-acc-head' });
	const leftLbl = schemaBtn.createSpan();
	leftLbl.createSpan({ text: `${t('set_schema_acc', { count: noteProps.length })} · ` });
	const syncBadge = leftLbl.createSpan({ text: `● ${t('set_schema_auto')}` });
	syncBadge.classList.add('bc-s-24');
	const schemaCaret = schemaBtn.createSpan({ text: '▸' });

	const schemaBody = schemaAcc.createDiv('bc-set-acc-body bc-hidden');

	const searchIn = schemaBody.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono',
		placeholder: t('prop_search_ph'),
	});
	searchIn.classList.add('bc-w-full');

	const chipsWrap = schemaBody.createDiv('bc-schema-chips');
	const drawSchemaChips = (query: string) => {
		chipsWrap.empty();
		const q = query.trim().toLowerCase();
		const matched = q
			? noteProps.filter(p => p.key.toLowerCase().includes(q) || p.type.toLowerCase().includes(q))
			: noteProps;
		for (const p of matched) {
			const chip = chipsWrap.createSpan('bc-schema-chip');
			chip.createSpan({ text: p.key });
			const tp = chip.createSpan({ text: ` · ${p.type}` });
			tp.classList.add('bc-text-faint');
		}
	};
	drawSchemaChips('');
	searchIn.addEventListener('input', () => drawSchemaChips(searchIn.value));

	schemaBtn.onclick = () => {
		schemaOpen = !schemaOpen;
		schemaBody.classList.toggle('bc-hidden', !schemaOpen);
		schemaCaret.setText(schemaOpen ? '▾' : '▸');
		if (schemaOpen) searchIn.focus();
	};
}
