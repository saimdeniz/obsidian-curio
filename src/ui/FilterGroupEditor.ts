import type {
	FilterGroup,
	FilterOperator,
	PropertyDescriptor,
	VaultRecord,
} from '../types';
import { FormulaEngine } from '../core/FormulaEngine';
import { getFilterRuleValues, isMultiValueOperator, isValueEmpty } from '../core/QueryEngine';
import { uid } from '../settings/SettingsRenderer';
import {
	attachEditorialSuggester,
	createEditorialDropdown,
	createEditorialSegmented,
	createIcon,
	getPropertyTypeIcon,
	openEditorialDatePicker,
} from './primitives';
import { t, type I18nKey } from '../i18n';

const LIST_TEXT_OPERATORS: readonly FilterOperator[] = [
	'is', 'is_not', 'contains', 'contains_any', 'contains_all',
	'not_contains', 'not_contains_any', 'not_contains_all', 'empty', 'not_empty',
];
const NUMERIC_DATE_OPERATORS: readonly FilterOperator[] = [
	'is', 'is_not', 'gt', 'gte', 'lt', 'lte', 'empty', 'not_empty',
];
const BOOLEAN_OPERATORS: readonly FilterOperator[] = ['is', 'is_not', 'empty', 'not_empty'];

function getOperatorsForPropertyType(type?: PropertyDescriptor['type']): readonly FilterOperator[] {
	if (type === 'boolean') return BOOLEAN_OPERATORS;
	if (type === 'number' || type === 'date') return NUMERIC_DATE_OPERATORS;
	return LIST_TEXT_OPERATORS;
}
const RELATIVE_DATE_CHIPS: readonly { token: string; key: I18nKey; isRange: boolean }[] = [
	{ token: 'today',        key: 'rel_today',      isRange: false },
	{ token: 'last_7_days',  key: 'rel_last_7',     isRange: true },
	{ token: 'last_30_days', key: 'rel_last_30',    isRange: true },
	{ token: 'this_month',   key: 'rel_this_month', isRange: true },
	{ token: 'this_year',    key: 'rel_this_year',  isRange: true },
	{ token: 'next_30_days', key: 'rel_next_30',    isRange: true },
];

/** Counts total active filter rules across a group and its nested sub-groups. */
export function countFilterRules(group?: FilterGroup): number {
	if (!group) return 0;
	let total = group.rules.length;
	if (group.groups) {
		for (const sub of group.groups) total += countFilterRules(sub);
	}
	return total;
}

function collectPropertySuggestions(
	records: VaultRecord[],
	property: string,
	formulas: Record<string, string>,
): string[] {
	const counts = new Map<string, number>();
	for (const rec of records) {
		const raw = FormulaEngine.getRecordValue(rec, property, formulas);
		if (isValueEmpty(raw)) continue;
		const items = Array.isArray(raw) ? raw : [raw];
		for (const it of items) {
			const s = String(it ?? '').trim();
			if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
		}
	}
	return [...counts.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 120)
		.map(([k]) => k);
}

/**
 * Shared Editorial Filter Group Editor (used by both Records Filter and Dashboard Tab Filter).
 * Supports typed Boolean True/False segmented control, Date Picker, live Space Autocomplete,
 * and nested AND/OR sub-groups (Obsidian Bases parity).
 */
export function renderFilterGroupEditor(params: {
	host: HTMLElement;
	title: string;
	group: FilterGroup;
	schema: PropertyDescriptor[];
	records: VaultRecord[];
	formulas: Record<string, string>;
	suggestionCache: Map<string, string[]>;
	depth?: number;
	onRemoveSelf?: () => Promise<void>;
	onChanged: () => Promise<void>;
	onRedraw: () => void;
}): void {
	const {
		host,
		title,
		group,
		schema,
		records,
		formulas,
		suggestionCache,
		depth = 0,
		onRemoveSelf,
		onChanged,
		onRedraw,
	} = params;
	const schemaMap = new Map(schema.map(p => [p.key, p]));

	const getSuggestions = (prop: string): string[] => {
		let list = suggestionCache.get(prop);
		if (!list) {
			list = collectPropertySuggestions(records, prop, formulas);
			suggestionCache.set(prop, list);
		}
		return list;
	};

	const sec = host.createDiv(depth === 0 ? 'bc-pop-section' : 'bc-filter-subgroup');
	const head = sec.createDiv();
	head.classList.add('bc-s-48');
	head.createSpan({ text: title, cls: 'bc-mono' }).style.cssText = depth === 0
		? 'font-size:12px;'
		: 'font-size:11px;color:var(--bc-ink-faint);text-transform:uppercase;';

	const headRight = head.createDiv();
	headRight.classList.add('bc-s-49');

	const logicBtn = headRight.createEl('button', {
		type: 'button',
		text: group.logic === 'and' ? t('base_match_all') : t('base_match_any'),
		cls: 'bc-span-chip',
	});
	logicBtn.dataset.active = 'true';
	logicBtn.onclick = async (e) => {
		e.stopPropagation();
		group.logic = group.logic === 'and' ? 'or' : 'and';
		await onChanged();
		onRedraw();
	};

	if (onRemoveSelf) {
		const rmGrp = headRight.createEl('button', {
			type: 'button',
			cls: 'bc-span-chip bc-btn-danger',
			attr: { title: t('remove_widget') },
		});
		createIcon(rmGrp, 'x', 13);
		rmGrp.onclick = async (e) => {
			e.stopPropagation();
			await onRemoveSelf();
		};
	}

	const hasAny = group.rules.length > 0 || (group.groups?.length ?? 0) > 0;
	if (!hasAny) {
		sec.createDiv({ text: t('base_no_filters'), cls: 'bc-mono' }).classList.add('bc-u-faint-xs');
	}

	group.rules.forEach((rule, idx) => {
		const row = sec.createDiv('bc-filter-row');
		const prefix = row.createSpan({
			text: idx === 0 ? t('base_where') : (group.logic === 'and' ? t('base_and') : t('base_or')),
			cls: 'bc-mono',
		});
		prefix.classList.add('bc-s-75');

		const propDesc = schemaMap.get(rule.property);
		const isBool = propDesc?.type === 'boolean';
		const isDate = propDesc?.type === 'date';
		const ops = getOperatorsForPropertyType(propDesc?.type);
		if (!ops.includes(rule.operator)) {
			rule.operator = 'is';
		}
		const isMultiOp = isMultiValueOperator(rule.operator);
		if (isMultiOp) row.classList.add('is-multi');

		createEditorialDropdown({
			parent: row,
			minWidth: '104px',
			mono: true,
			searchable: schema.length > 6,
			value: rule.property,
			options: schema.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
			onChange: async (prop) => {
				rule.property = prop;
				const nextDesc = schemaMap.get(prop);
				const nextOps = getOperatorsForPropertyType(nextDesc?.type);
				if (!nextOps.includes(rule.operator)) {
					rule.operator = 'is';
					rule.values = undefined;
				}
				if (nextDesc?.type === 'boolean') {
					rule.values = undefined;
					if (rule.value !== 'true' && rule.value !== 'false') rule.value = 'true';
				}
				await onChanged();
				onRedraw();
			},
		});

		createEditorialDropdown({
			parent: row,
			minWidth: '112px',
			mono: true,
			searchable: ops.length > 6,
			value: rule.operator,
			options: ops.map(op => ({ value: op, label: t(`op_${op}` as I18nKey) })),
			onChange: async (op) => {
				const wasMulti = isMultiValueOperator(rule.operator);
				const willBeMulti = isMultiValueOperator(op);
				rule.operator = op;
				if (!wasMulti && willBeMulti) {
					const seed = getFilterRuleValues(rule);
					rule.values = seed;
					rule.value = seed[0] ?? '';
				} else if (wasMulti && !willBeMulti) {
					const cur = getFilterRuleValues(rule);
					rule.value = cur[0] ?? '';
					rule.values = undefined;
				}
				await onChanged();
				onRedraw();
			},
		});

		if (rule.operator !== 'empty' && rule.operator !== 'not_empty') {
			if (isBool) {
				const curBool = rule.value.toLowerCase() === 'false' ? 'false' : 'true';
				if (rule.value !== curBool) rule.value = curBool;
				const segHost = row.createDiv();
				segHost.classList.add('bc-s-76');
				createEditorialSegmented<'true' | 'false'>({
					parent: segHost,
					fullWidth: true,
					value: curBool,
					options: [
						{ value: 'true',  label: t('filter_true') },
						{ value: 'false', label: t('filter_false') },
					],
					onChange: async (val) => { rule.value = val; await onChanged(); },
				});
			} else if (isDate) {
				const dateWrap = row.createDiv();
				dateWrap.classList.add('bc-s-77');
				const valIn = dateWrap.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mono',
					placeholder: 'YYYY-MM-DD',
					value: rule.value,
				});
				valIn.classList.add('bc-flex-1');
				valIn.addEventListener('change', () => { rule.value = valIn.value.trim(); void onChanged(); });
				const calBtn = dateWrap.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-icon' });
				createIcon(calBtn, 'calendar', 14);
				calBtn.onclick = (ev) => {
					ev.stopPropagation();
					openEditorialDatePicker({
						host: calBtn,
						value: rule.value,
						onSelect: (iso) => {
							rule.value = iso;
							valIn.value = iso;
							void onChanged();
						},
					});
				};
			} else if (isMultiOp) {
				// Obsidian Bases-style Multi-Chip Value Picker (Owned × · Family Share × · Subscription ×)
				const box = row.createDiv('bc-multi-val-box bc-flex-1');
				const valIn = box.createEl('input', {
					type: 'text',
					cls: 'bc-multi-val-in bc-mono',
					placeholder: t('base_multi_val_ph'),
				});

				if (!Array.isArray(rule.values)) {
					rule.values = getFilterRuleValues(rule);
				}

				const syncValues = (nextVals: string[]) => {
					rule.values = nextVals;
					rule.value = nextVals[0] ?? '';
					renderChips();
					void onChanged();
				};

				const addChip = (rawVal: string) => {
					const clean = rawVal.trim();
					if (!clean) return;
					const cur = rule.values ?? [];
					const exists = cur.some(v => v.toLowerCase() === clean.toLowerCase());
					valIn.value = '';
					if (exists) return;
					syncValues([...cur, clean]);
				};

				const renderChips = () => {
					box.querySelectorAll('.bc-multi-val-chip').forEach(el => el.remove());
					const vals = rule.values ?? [];
					valIn.placeholder = vals.length === 0 ? t('base_multi_val_ph') : '';
					for (const v of vals) {
						const chip = createSpan({ cls: 'bc-multi-val-chip bc-mono' });
						chip.createSpan({ text: v, cls: 'bc-multi-val-chip-txt' });
						const rm = chip.createEl('button', {
							type: 'button',
							cls: 'bc-multi-val-chip-rm',
							attr: { 'aria-label': `Remove ${v}` },
						});
						createIcon(rm, 'x', 11);
						rm.onclick = (ev) => {
							ev.stopPropagation();
							syncValues((rule.values ?? []).filter(x => x !== v));
						};
						box.insertBefore(chip, valIn);
					}
				};

				renderChips();

				box.onclick = (ev) => {
					if (ev.target === box) {
						valIn.focus();
					}
				};

				valIn.addEventListener('keydown', (ev) => {
					if (ev.key === 'Enter') {
						ev.preventDefault();
						if (valIn.value.trim()) addChip(valIn.value);
					} else if (ev.key === 'Backspace' && valIn.value === '' && (rule.values?.length ?? 0) > 0) {
						ev.preventDefault();
						syncValues((rule.values ?? []).slice(0, -1));
					}
				});

				attachEditorialSuggester({
					input: valIn,
					anchor: box,
					getCandidates: () => {
						const chosen = new Set((rule.values ?? []).map(v => v.toLowerCase()));
						return getSuggestions(rule.property).filter(c => !chosen.has(c.toLowerCase()));
					},
					onSelect: (picked) => {
						addChip(picked);
						valIn.focus();
					},
				});
			} else {
				const valIn = row.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mono',
					placeholder: t('base_val_placeholder'),
					value: rule.value,
				});
				valIn.classList.add('bc-flex-1');
				valIn.addEventListener('change', () => { rule.value = valIn.value; void onChanged(); });
				attachEditorialSuggester({
					input: valIn,
					getCandidates: () => getSuggestions(rule.property),
					onSelect: (picked) => {
						valIn.value = picked;
						rule.value = picked;
						void onChanged();
					},
				});
			}
		}

		const del = row.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-btn-icon' });
		createIcon(del, 'x', 13);
		del.onclick = async (e) => {
			e.stopPropagation();
			group.rules.splice(idx, 1);
			await onChanged();
			onRedraw();
		};

		if (isDate && rule.operator !== 'empty' && rule.operator !== 'not_empty') {
			const chipRow = sec.createDiv('bc-rel-date-chips');
			chipRow.classList.add('bc-s-78');
			const curToken = rule.value.trim().toLowerCase().replace(/^\$/, '');
			for (const chip of RELATIVE_DATE_CHIPS) {
				const btn = chipRow.createEl('button', {
					type: 'button',
					text: t(chip.key),
					cls: 'bc-span-chip bc-mono',
				});
				btn.classList.add('bc-s-79');
				btn.dataset.active = String(curToken === chip.token);
				btn.onclick = async (ev) => {
					ev.stopPropagation();
					rule.value = chip.token;
					if (chip.isRange && rule.operator !== 'is' && rule.operator !== 'is_not') {
						rule.operator = 'is';
					}
					await onChanged();
					onRedraw();
				};
			}
		}
	});

	// Nested Filter Sub-Groups (supports AND-of-ORs / OR-of-ANDs cleanly)
	if (group.groups?.length) {
		group.groups.forEach((sub, gIdx) => {
			const subLabel = group.rules.length === 0 && gIdx === 0
				? t('base_filter_group')
				: `${group.logic === 'and' ? t('base_and') : t('base_or')} · ${t('base_filter_group')}`;
			renderFilterGroupEditor({
				host: sec,
				title: subLabel,
				group: sub,
				schema,
				records,
				formulas,
				suggestionCache,
				depth: depth + 1,
				onRemoveSelf: async () => {
					group.groups?.splice(gIdx, 1);
					if (!group.groups?.length) group.groups = undefined;
					await onChanged();
					onRedraw();
				},
				onChanged,
				onRedraw,
			});
		});
	}

	const actions = sec.createDiv();
	actions.classList.add('bc-s-72');

	const add = actions.createEl('button', { type: 'button', text: t('base_add_filter'), cls: 'bc-btn bc-mono' });
	add.classList.add('bc-s-73');
	add.onclick = async (e) => {
		e.stopPropagation();
		const firstProp = schema[0];
		const initVal = firstProp?.type === 'boolean' ? 'true' : '';
		group.rules.push({
			id: uid('f'),
			property: firstProp?.key ?? 'file.name',
			operator: 'is',
			value: initVal,
		});
		await onChanged();
		onRedraw();
	};

	if (depth < 1) {
		const addGrp = actions.createEl('button', { type: 'button', text: t('base_add_filter_group'), cls: 'bc-btn bc-mono' });
		addGrp.classList.add('bc-s-80');
		addGrp.onclick = async (e) => {
			e.stopPropagation();
			if (!group.groups) group.groups = [];
			const firstProp = schema[0];
			const initVal = firstProp?.type === 'boolean' ? 'true' : '';
			group.groups.push({
				logic: group.logic === 'and' ? 'or' : 'and',
				rules: [{
					id: uid('f'),
					property: firstProp?.key ?? 'file.name',
					operator: 'is',
					value: initVal,
				}],
			});
			await onChanged();
			onRedraw();
		};
	}
}
