import type { PropertyDescriptor, SpaceConfig } from '../../types';
import { createEditorialDropdown, createEditorialToggle, createIcon } from '../../ui/primitives';
import { buildTypedPropertyOptions } from './SpacePropertyOptions';
import { t } from '../../i18n';

export interface SpaceAwardsSubTabParams {
	cardBody: HTMLElement;
	activeSpace: SpaceConfig;
	schema: PropertyDescriptor[];
	mkSubLabel: (parent: HTMLElement, text: string) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

const MAX_AWARD_SUBCATEGORIES = 12;

function ensureAwardCategories(space: SpaceConfig): string[] {
	if (!Array.isArray(space.features.awardsCategories) || !space.features.awardsCategories.length) {
		space.features.awardsCategories = ['Overall Winner'];
	}
	return space.features.awardsCategories;
}

/** Renames a category across every year in `space.awardsByYear` so user picks are never lost. */
function migrateAwardCategoryKey(space: SpaceConfig, oldName: string, newName: string): void {
	if (!oldName || !newName || oldName === newName || !space.awardsByYear) return;
	for (const yrMap of Object.values(space.awardsByYear)) {
		if (!yrMap || !(oldName in yrMap)) continue;
		const existing = yrMap[oldName];
		if (!yrMap[newName]?.length) yrMap[newName] = existing;
		delete yrMap[oldName];
	}
}

/**
 * Space Settings Sub-Tab: Zero-Hardcoded Awards Studio.
 * Lets each Space define its own eligibility Date property, Main Spotlight category title
 * (e.g. Overall Winner / Book of the Year / Album of the Year), and up to 12 custom sub-categories.
 */
export function renderSpaceAwardsSubTab(params: SpaceAwardsSubTabParams): void {
	const { cardBody, activeSpace, schema, mkSubLabel, rerender, onSave } = params;
	const cats = ensureAwardCategories(activeSpace);
	const awardDateOpts = buildTypedPropertyOptions(schema, 'date', {
		includeFileProps: true,
		currentValue: activeSpace.features.awardsDateField,
	});

	// 1. Enable Toggle + Eligibility Date Property
	const genBlock = cardBody.createDiv('bc-set-block');
	const enRow = genBlock.createDiv('bc-set-row-box');
	const enLeft = enRow.createDiv();
	enLeft.createDiv({ text: t('nav_awards'), cls: 'bc-set-row-title' });
	enLeft.createDiv({ text: t('set_enable_awards_desc'), cls: 'bc-set-row-desc' });
	createEditorialToggle({
		parent: enRow,
		checked: activeSpace.features.awardsEnabled !== false,
		onChange: async (on) => {
			activeSpace.features.awardsEnabled = on;
			await onSave(true);
			rerender();
		},
	});

	const dateCol = genBlock.createDiv();
	mkSubLabel(dateCol, t('aw_date_field'));
	createEditorialDropdown({
		parent: dateCol,
		fullWidth: true,
		mono: true,
		searchable: true,
		value: activeSpace.features.awardsDateField ?? '',
		options: [
			{
				value: '',
				label: activeSpace.roles.primaryDate
					? t('ov_date_auto', { field: activeSpace.roles.primaryDate })
					: t('ov_date_auto_none'),
			},
			...awardDateOpts,
		],
		onChange: async (val) => {
			activeSpace.features.awardsDateField = val || undefined;
			await onSave(false);
		},
	});

	// 2. Main Spotlight Award Title (Category #0 — works for any domain!)
	const mainBlock = cardBody.createDiv('bc-set-block');
	mkSubLabel(mainBlock, t('aw_main_spotlight').toUpperCase());
	const mainIn = mainBlock.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-w-full',
		placeholder: t('aw_overall_winner'),
		value: cats[0] ?? t('aw_overall_winner'),
	});
	mainIn.addEventListener('change', () => {
		const prev = cats[0] ?? 'Overall Winner';
		const next = mainIn.value.trim() || t('aw_overall_winner');
		if (next === prev) return;
		migrateAwardCategoryKey(activeSpace, prev, next);
		cats[0] = next;
		void onSave(true);
	});

	// 3. Custom Sub-Categories (up to 12, rename / reorder / delete / add)
	const subBlock = cardBody.createDiv('bc-set-block');
	const subHead = subBlock.createDiv('bc-set-sec-lbl');
	subHead.createSpan({ text: t('aw_custom_cats').toUpperCase() });
	subHead.createSpan({ text: `${Math.max(0, cats.length - 1)} / ${MAX_AWARD_SUBCATEGORIES}` });

	const list = subBlock.createDiv('bc-cs-map-list');
	const subCats = cats.slice(1);
	if (!subCats.length) {
		list.createDiv({ text: t('aw_cat_name_ph'), cls: 'bc-set-row-desc' });
	}
	subCats.forEach((catName, idx) => {
		const realIdx = idx + 1;
		const row = list.createDiv('bc-cs-map-row');
		row.createSpan({ text: `#${realIdx}`, cls: 'bc-mono bc-set-row-desc' });

		const inp = row.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-u-flex-grow',
			value: catName,
		});
		inp.addEventListener('change', () => {
			const clean = inp.value.trim();
			if (!clean || clean === catName) { inp.value = catName; return; }
			migrateAwardCategoryKey(activeSpace, catName, clean);
			cats[realIdx] = clean;
			void onSave(true);
		});

		const upBtn = row.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_move_up') } });
		createIcon(upBtn, 'arrow-up', 12);
		upBtn.disabled = realIdx <= 1;
		upBtn.onclick = async () => {
			if (realIdx <= 1) return;
			[cats[realIdx - 1], cats[realIdx]] = [cats[realIdx], cats[realIdx - 1]];
			await onSave(true);
			rerender();
		};

		const dnBtn = row.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('edit_move_down') } });
		createIcon(dnBtn, 'arrow-down', 12);
		dnBtn.disabled = realIdx >= cats.length - 1;
		dnBtn.onclick = async () => {
			if (realIdx >= cats.length - 1) return;
			[cats[realIdx + 1], cats[realIdx]] = [cats[realIdx], cats[realIdx + 1]];
			await onSave(true);
			rerender();
		};

		const delBtn = row.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-btn-icon', attr: { 'aria-label': t('remove_widget') } });
		createIcon(delBtn, 'x', 12);
		delBtn.onclick = async () => {
			cats.splice(realIdx, 1);
			await onSave(true);
			rerender();
		};
	});

	if (subCats.length < MAX_AWARD_SUBCATEGORIES) {
		const addRow = subBlock.createDiv('bc-cs-map-add');
		const addIn = addRow.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-u-flex-grow',
			placeholder: t('aw_cat_name_ph'),
		});
		const addBtn = addRow.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
		createIcon(addBtn, 'plus', 12);
		addBtn.createSpan({ text: t('aw_add_cat') });
		const commitAdd = async () => {
			const clean = addIn.value.trim();
			if (!clean || cats.includes(clean) || cats.length > MAX_AWARD_SUBCATEGORIES) return;
			cats.push(clean);
			await onSave(true);
			rerender();
		};
		addBtn.onclick = () => void commitAdd();
		addIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') void commitAdd(); });
	}
}
