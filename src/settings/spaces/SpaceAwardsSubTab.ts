import type { PropertyDescriptor, SpaceConfig } from '../../types';
import { createEditorialDropdown, createEditorialToggle, createIcon } from '../../ui/primitives';
import { createTraktRow, createTraktSectionHead } from '../SettingsRenderer';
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
 * Space Settings Sub-Tab: Trakt-style Minimal Editorial Awards Studio.
 * 1) Top Configuration Card: Enable toggle (gold trophy badge), Eligibility Date, Main Spotlight Award (+ live gold preview pill).
 * 2) Custom Categories Studio: Full-width responsive 2-column grid of inline-editable category cards (up to 12) + add footer bar.
 */
export function renderSpaceAwardsSubTab(params: SpaceAwardsSubTabParams): void {
	const { cardBody, activeSpace, schema, rerender, onSave } = params;
	cardBody.classList.add('bc-aw-set-host');
	cardBody.dataset.setAnchor = 'sp-awards';

	const cats = ensureAwardCategories(activeSpace);
	const isEnabled = activeSpace.features.awardsEnabled !== false;
	const currentYear = new Date().getFullYear();
	const awardDateOpts = buildTypedPropertyOptions(schema, 'date', {
		includeFileProps: true,
		currentValue: activeSpace.features.awardsDateField,
	});

	// ── 1. Top Configuration Card ───────────────────────────────────────────
	createTraktSectionHead(cardBody, t('nav_awards'));
	const configGroup = cardBody.createDiv('bc-trakt-group bc-aw-set-config');

	const enableRow = createTraktRow({
		parent: configGroup,
		icon: 'trophy',
		activeIcon: isEnabled,
		title: t('nav_awards'),
		desc: t('set_enable_awards_desc'),
		anchor: 'aw-enable',
	});
	enableRow.iconTile.classList.add('bc-aw-set-gold-tile');

	const depRows = configGroup.createDiv('bc-aw-set-dep-rows');
	depRows.dataset.disabled = String(!isEnabled);
	if (!isEnabled) depRows.setAttribute('aria-disabled', 'true');

	// Studio wrapper created early so the toggle immediately dims both sections smoothly
	const studioWrap = cardBody.createDiv('bc-aw-set-studio');
	studioWrap.dataset.disabled = String(!isEnabled);
	if (!isEnabled) studioWrap.setAttribute('aria-disabled', 'true');

	createEditorialToggle({
		parent: enableRow.ctrl,
		checked: isEnabled,
		onChange: async (on) => {
			activeSpace.features.awardsEnabled = on;
			enableRow.iconTile.dataset.active = String(on);
			depRows.dataset.disabled = String(!on);
			studioWrap.dataset.disabled = String(!on);
			await onSave(true);
			rerender();
		},
	});

	// Row 2: Eligibility Date Property
	const dateRow = createTraktRow({
		parent: depRows,
		icon: 'calendar',
		activeIcon: isEnabled && Boolean(activeSpace.features.awardsDateField || activeSpace.roles.primaryDate),
		title: t('aw_date_field'),
		desc: t('prof_hero_date_field'),
		anchor: 'aw-date',
	});
	const dateDropdown = createEditorialDropdown({
		parent: dateRow.ctrl,
		align: 'right',
		minWidth: '196px',
		mono: true,
		searchable: awardDateOpts.length > 6,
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
			dateRow.iconTile.dataset.active = String(isEnabled && Boolean(val || activeSpace.roles.primaryDate));
			await onSave(false);
		},
	});
	dateDropdown.button.disabled = !isEnabled;

	// Row 3: Main Spotlight Award (Category #0 + live subtle gold preview pill)
	const mainRow = createTraktRow({
		parent: depRows,
		icon: 'award',
		activeIcon: isEnabled,
		title: t('aw_main_spotlight'),
		desc: t('aw_best_of', { year: currentYear }),
		anchor: 'aw-spotlight',
	});
	mainRow.iconTile.classList.add('bc-aw-set-gold-tile');
	mainRow.ctrl.classList.add('bc-aw-set-spotlight-ctrl');

	const initialMain = cats[0] ?? t('aw_overall_winner');
	const mainIn = mainRow.ctrl.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-aw-set-spotlight-in',
		placeholder: t('aw_overall_winner'),
		value: initialMain,
		attr: { 'aria-label': t('aw_main_spotlight') },
	});
	mainIn.disabled = !isEnabled;

	const previewPill = mainRow.ctrl.createSpan('bc-aw-set-spotlight-pill');
	createIcon(previewPill, 'trophy', 13, 'bc-aw-set-spotlight-pill-ico');
	const previewText = previewPill.createSpan({
		text: initialMain,
		cls: 'bc-aw-set-spotlight-pill-txt',
	});

	mainIn.addEventListener('input', () => {
		previewText.setText(mainIn.value.trim() || t('aw_overall_winner'));
	});
	mainIn.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') {
			e.preventDefault();
			mainIn.blur();
		} else if (e.key === 'Escape') {
			const cur = cats[0] ?? t('aw_overall_winner');
			mainIn.value = cur;
			previewText.setText(cur);
			mainIn.blur();
		}
	});
	mainIn.addEventListener('change', () => {
		const prev = cats[0] ?? 'Overall Winner';
		const next = mainIn.value.trim() || t('aw_overall_winner');
		mainIn.value = next;
		previewText.setText(next);
		if (next === prev) return;
		migrateAwardCategoryKey(activeSpace, prev, next);
		cats[0] = next;
		void onSave(true);
	});

	// ── 2. Custom Categories Studio (up to 12, responsive 2-col grid) ───────
	const subCats = cats.slice(1);
	const subCount = subCats.length;
	const isFull = subCount >= MAX_AWARD_SUBCATEGORIES;

	const { right: secRight } = createTraktSectionHead(
		studioWrap,
		t('aw_custom_cats'),
		t('aw_your_pick_for', { cat: t('aw_best_of', { year: currentYear }) }),
	);

	const countCluster = secRight.createDiv('bc-aw-set-count-cluster');
	const meter = countCluster.createEl('progress', {
		cls: 'bc-aw-set-meter',
		attr: {
			max: String(MAX_AWARD_SUBCATEGORIES),
			value: String(Math.min(subCount, MAX_AWARD_SUBCATEGORIES)),
			'aria-label': `${subCount} / ${MAX_AWARD_SUBCATEGORIES}`,
		},
	});
	meter.dataset.full = String(isFull);

	const countPill = countCluster.createSpan({
		text: `${subCount} / ${MAX_AWARD_SUBCATEGORIES}`,
		cls: 'bc-aw-set-count-pill bc-mono',
	});
	countPill.dataset.full = String(isFull);

	const catsCard = studioWrap.createDiv('bc-trakt-group bc-aw-set-cats-card');
	const grid = catsCard.createDiv('bc-aw-set-grid');

	if (!subCats.length) {
		const empty = grid.createDiv('bc-aw-set-empty');
		createIcon(empty, 'award', 15, 'bc-aw-set-empty-ico');
		empty.createSpan({ text: t('aw_cat_name_ph'), cls: 'bc-aw-set-empty-txt' });
	}

	subCats.forEach((initialName, idx) => {
		const realIdx = idx + 1;
		let currentName = initialName;
		const card = grid.createDiv('bc-aw-set-cat-card');

		const rank = card.createSpan({
			text: `#${String(realIdx).padStart(2, '0')}`,
			cls: 'bc-aw-set-rank bc-mono',
		});
		rank.setAttribute('aria-hidden', 'true');

		const inp = card.createEl('input', {
			type: 'text',
			cls: 'bc-aw-set-cat-in',
			value: currentName,
			attr: { 'aria-label': `${t('aw_custom_cats')} #${realIdx}` },
		});
		inp.disabled = !isEnabled;

		inp.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				inp.blur();
			} else if (e.key === 'Escape') {
				inp.value = currentName;
				inp.blur();
			}
		});

		inp.addEventListener('change', () => {
			const clean = inp.value.trim();
			const isDup = cats.some(
				(c, i) => i !== realIdx && c.trim().toLowerCase() === clean.toLowerCase(),
			);
			if (!clean || clean === currentName || isDup) {
				inp.value = currentName;
				return;
			}
			migrateAwardCategoryKey(activeSpace, currentName, clean);
			cats[realIdx] = clean;
			currentName = clean;
			void onSave(true);
		});

		const acts = card.createDiv('bc-aw-set-cat-acts');

		const upBtn = acts.createEl('button', {
			type: 'button',
			cls: 'bc-aw-set-act-btn',
			attr: { 'aria-label': t('edit_move_up') },
		});
		createIcon(upBtn, 'arrow-up', 13);
		upBtn.disabled = !isEnabled || realIdx <= 1;
		upBtn.onclick = () => {
			if (!isEnabled || realIdx <= 1) return;
			[cats[realIdx - 1], cats[realIdx]] = [cats[realIdx], cats[realIdx - 1]];
			void (async () => {
				await onSave(true);
				rerender();
			})();
		};

		const dnBtn = acts.createEl('button', {
			type: 'button',
			cls: 'bc-aw-set-act-btn',
			attr: { 'aria-label': t('edit_move_down') },
		});
		createIcon(dnBtn, 'arrow-down', 13);
		dnBtn.disabled = !isEnabled || realIdx >= cats.length - 1;
		dnBtn.onclick = () => {
			if (!isEnabled || realIdx >= cats.length - 1) return;
			[cats[realIdx + 1], cats[realIdx]] = [cats[realIdx], cats[realIdx + 1]];
			void (async () => {
				await onSave(true);
				rerender();
			})();
		};

		const delBtn = acts.createEl('button', {
			type: 'button',
			cls: 'bc-aw-set-act-btn is-danger',
			attr: { 'aria-label': t('remove_btn') },
		});
		createIcon(delBtn, 'x', 13);
		delBtn.disabled = !isEnabled;
		delBtn.onclick = () => {
			if (!isEnabled) return;
			cats.splice(realIdx, 1);
			void (async () => {
				await onSave(true);
				rerender();
			})();
		};
	});

	if (!isFull) {
		const addBar = catsCard.createDiv('bc-aw-set-add-bar');
		const inWrap = addBar.createDiv('bc-aw-set-add-in-wrap');
		createIcon(inWrap, 'plus', 14, 'bc-aw-set-add-ico');

		const addIn = inWrap.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-aw-set-add-in',
			placeholder: t('aw_cat_name_ph'),
			attr: { 'aria-label': t('aw_cat_name_ph') },
		});
		addIn.disabled = !isEnabled;

		const addBtn = addBar.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-accent bc-aw-set-add-btn',
		});
		createIcon(addBtn, 'plus', 13);
		addBtn.createSpan({ text: t('add_btn') });
		addBtn.disabled = !isEnabled;

		const commitAdd = async () => {
			if (!isEnabled) return;
			const clean = addIn.value.trim();
			if (!clean) {
				addIn.focus();
				return;
			}
			const isDup = cats.some((c) => c.trim().toLowerCase() === clean.toLowerCase());
			if (isDup || cats.length > MAX_AWARD_SUBCATEGORIES) {
				addIn.select();
				return;
			}
			cats.push(clean);
			await onSave(true);
			rerender();
		};

		addBtn.onclick = () => { void commitAdd(); };
		addIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				void commitAdd();
			}
		});
	}
}
