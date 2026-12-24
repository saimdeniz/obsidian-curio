import type { App } from 'obsidian';
import type {
	FilterGroup,
	FilterOperator,
	PropertyDescriptor,
	SpaceConfig,
	SpaceSourceMode,
	VaultRecord,
	WikilinkModifierKey,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	attachEditorialSuggester,
	createEditorialDropdown,
	createEditorialSegmented,
} from '../../ui/primitives';
import { countFilterRules, renderFilterGroupEditor } from '../../ui/FilterGroupEditor';
import { t } from '../../i18n';
import { uid } from '../SettingsRenderer';
import { getVaultFolders, getVaultPropertyKeys, getVaultPropertyValues, getVaultTags } from '../VaultSuggester';
import { buildTypedPropertyOptions } from './SpacePropertyOptions';

export interface SpaceGeneralSubTabContext {
	cardBody: HTMLElement;
	app: App;
	activeSpace: SpaceConfig;
	spaceIndex: SpaceIndex;
	schema: PropertyDescriptor[];
	baseRecords: VaultRecord[];
	noteProps: PropertyDescriptor[];
	livePill: HTMLElement;
	mkSubLabel: (parent: HTMLElement, text: string) => HTMLElement;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/** Renders the General sub-tab (Note Source, Extra Source Filters, Core Roles & Rating, Period Inclusion Rule). */
export function renderSpaceGeneralSubTab(ctx: SpaceGeneralSubTabContext): void {
	const {
		cardBody, app, activeSpace, spaceIndex, schema, baseRecords,
		noteProps, livePill, mkSubLabel, rerender, onSave,
	} = ctx;

	// 1. Note Source
	const srcBlock = cardBody.createDiv('bc-set-sec-block');
	const srcLbl = srcBlock.createDiv('bc-set-sec-lbl');
	srcLbl.createSpan({ text: t('set_source') });

	const srcControls = srcBlock.createDiv();
	srcControls.classList.add('bc-s-32');

	createEditorialSegmented<SpaceSourceMode>({
		parent: srcControls,
		value: activeSpace.source.mode,
		options: [
			{ value: 'folder', label: t('set_source_folder') },
			{ value: 'tag', label: t('set_source_tag') },
			{ value: 'property', label: t('set_source_property') },
		],
		onChange: async (mode) => {
			activeSpace.source.mode = mode;
			spaceIndex.invalidate(activeSpace.id);
			await onSave(true);
			rerender();
		},
	});

	if (activeSpace.source.mode === 'property') {
		const pkInput = srcControls.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('set_source_prop_key_ph'),
			value: activeSpace.source.propertyKey ?? '',
		});
		pkInput.classList.add('bc-u-flex-grow');
		const commitKey = async (val: string) => {
			activeSpace.source.propertyKey = val.trim();
			spaceIndex.invalidate(activeSpace.id);
			await onSave(true);
			rerender();
		};
		pkInput.addEventListener('change', () => { void commitKey(pkInput.value); });
		attachEditorialSuggester({
			input: pkInput,
			cacheCandidates: true,
			getCandidates: () => getVaultPropertyKeys(app),
			onSelect: (v) => { pkInput.value = v; void commitKey(v); },
		});

		const pvInput = srcControls.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('set_source_prop_val_ph'),
			value: activeSpace.source.propertyValue ?? '',
		});
		pvInput.classList.add('bc-u-flex-grow');
		const commitVal = async (val: string) => {
			activeSpace.source.propertyValue = val.trim();
			spaceIndex.invalidate(activeSpace.id);
			await onSave(true);
			rerender();
		};
		pvInput.addEventListener('change', () => { void commitVal(pvInput.value); });
		attachEditorialSuggester({
			input: pvInput,
			cacheCandidates: true,
			getCandidates: () => getVaultPropertyValues(app, activeSpace.source.propertyKey ?? ''),
			onSelect: (v) => { pvInput.value = v; void commitVal(v); },
		});
	} else {
		const valInput = srcControls.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: activeSpace.source.mode === 'folder' ? t('set_source_folder_ph') : t('set_source_tag_ph'),
			value: activeSpace.source.value,
		});
		valInput.classList.add('bc-s-36');
		const commitSrc = async (val: string) => {
			activeSpace.source.value = val.trim();
			spaceIndex.invalidate(activeSpace.id);
			await onSave(true);
			rerender();
		};
		valInput.addEventListener('change', () => { void commitSrc(valInput.value); });
		attachEditorialSuggester({
			input: valInput,
			cacheCandidates: true,
			getCandidates: () => activeSpace.source.mode === 'folder' ? getVaultFolders(app) : getVaultTags(app),
			onSelect: (v) => { valInput.value = v; void commitSrc(v); },
		});
	}

	// Collapsible Extra Source Filters (collapsed when empty, open when active rules exist)
	const extraGroup: FilterGroup = activeSpace.source.extraFilters ?? { logic: 'and', rules: [] };
	const extraCount = countFilterRules(extraGroup);
	let extraOpen = extraCount > 0;

	const extraAcc = srcBlock.createDiv('bc-set-accordion');
	const extraBtn = extraAcc.createEl('button', { type: 'button', cls: 'bc-set-acc-head' });
	const extraLabelSpan = extraBtn.createSpan({ text: t('set_extra_filters_btn', { count: extraCount }) });
	const extraCaret = extraBtn.createSpan({ text: extraOpen ? '▾' : '▸' });

	const extraBody = extraAcc.createDiv('bc-set-acc-body');
	extraBody.style.display = extraOpen ? '' : 'none';

	renderFilterGroupEditor({
		host: extraBody,
		title: t('set_source_extra_filters'),
		group: extraGroup,
		schema,
		records: baseRecords,
		formulas: activeSpace.formulas ?? {},
		suggestionCache: new Map<string, string[]>(),
		onChanged: async () => {
			const nextCnt = countFilterRules(extraGroup);
			activeSpace.source.extraFilters = nextCnt > 0 ? extraGroup : undefined;
			extraLabelSpan.setText(t('set_extra_filters_btn', { count: nextCnt }));
			spaceIndex.invalidate(activeSpace.id);
			const nextMatched = spaceIndex.getBaseRecords(activeSpace).length;
			const nextProps = spaceIndex.getSchema(activeSpace).filter(p => p.kind === 'note').length;
			livePill.setText(t('set_live_count', { notes: nextMatched, props: nextProps }));
			await onSave(true);
		},
		onRedraw: rerender,
	});

	extraBtn.onclick = () => {
		extraOpen = !extraOpen;
		extraBody.style.display = extraOpen ? '' : 'none';
		extraCaret.setText(extraOpen ? '▾' : '▸');
	};

	cardBody.createDiv('bc-set-divider');

	// 2. Core Roles & Rating (unified across Dashboard, Library, Calendar, Inspector)
	const rolesBlock = cardBody.createDiv('bc-set-sec-block');
	const rolesLbl = rolesBlock.createDiv('bc-set-sec-lbl');
	rolesLbl.createSpan({ text: t('set_core_roles_rating') });
	rolesLbl.createSpan({ text: t('set_core_roles_hint') });

	const roleGrid = rolesBlock.createDiv('bc-field-grid-2');

	const dateRoleOpts = buildTypedPropertyOptions(schema, 'date', {
		includeFileProps: true,
		currentValue: activeSpace.roles.primaryDate,
	});
	const dateRoleCol = roleGrid.createDiv();
	mkSubLabel(dateRoleCol, t('set_role_primary_date'));
	createEditorialDropdown({
		parent: dateRoleCol,
		fullWidth: true,
		mono: true,
		searchable: dateRoleOpts.length > 6,
		value: activeSpace.roles.primaryDate ?? '',
		options: [{ value: '', label: t('none') }, ...dateRoleOpts],
		onChange: async (v) => { activeSpace.roles.primaryDate = v || undefined; await onSave(false); rerender(); },
	});

	const coverCol = roleGrid.createDiv();
	mkSubLabel(coverCol, t('set_role_cover'));
	createEditorialDropdown({
		parent: coverCol,
		fullWidth: true,
		mono: true,
		searchable: noteProps.length > 6,
		value: activeSpace.roles.coverImage ?? '',
		options: [
			{ value: '', label: t('none') },
			...noteProps.filter(p => p.type === 'text').map(p => ({ value: p.key, label: p.key, meta: `${Math.round(p.coverage * 100)}%` })),
		],
		onChange: async (v) => {
			activeSpace.roles.coverImage = v || undefined;
			const firstView = activeSpace.baseViews[0];
			if (firstView && !firstView.imageProperty) firstView.imageProperty = v;
			await onSave(false);
			rerender();
		},
	});

	// Rating Property + Scale Max moved into Core Roles (used across Inspector, History, Shelves, Dashboard)
	const ratingOpts = buildTypedPropertyOptions(noteProps, 'number', {
		currentValue: activeSpace.features.diaryRatingField,
	});

	const rFieldCol = roleGrid.createDiv();
	mkSubLabel(rFieldCol, t('set_diary_rating_field'));
	createEditorialDropdown({
		parent: rFieldCol,
		fullWidth: true,
		mono: true,
		searchable: ratingOpts.length > 6,
		value: activeSpace.features.diaryRatingField ?? '',
		options: [{ value: '', label: t('none') }, ...ratingOpts],
		onChange: async (v) => {
			activeSpace.features.diaryRatingField = v || undefined;
			if (v && !activeSpace.features.diaryRatingScale) activeSpace.features.diaryRatingScale = 10;
			await onSave(false);
			rerender();
		},
	});

	const rScaleCol = roleGrid.createDiv();
	mkSubLabel(rScaleCol, t('set_diary_rating_scale'));
	const scaleInput = rScaleCol.createEl('input', {
		type: 'number',
		cls: 'bc-input bc-mono',
		placeholder: '10',
		value: String(activeSpace.features.diaryRatingScale ?? 10),
	});
	scaleInput.min = '1';
	scaleInput.max = '1000';
	scaleInput.classList.add('bc-w-full');
	scaleInput.addEventListener('change', () => {
		const parsedScale = Number(scaleInput.value);
		activeSpace.features.diaryRatingScale = Number.isFinite(parsedScale) && parsedScale > 0 ? parsedScale : 10;
		void onSave(false);
	});

	const collectPropValueCandidates = (targetProp: string): string[] => {
		const propMeta = noteProps.find(p => p.key === targetProp);
		if (propMeta?.type === 'boolean') return ['true', 'false'];
		const uniq = new Set<string>();
		for (const rec of baseRecords) {
			const raw = rec.fields[targetProp];
			if (raw === null || raw === undefined) continue;
			if (Array.isArray(raw)) {
				for (const item of raw) {
					const s = String(item ?? '').replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
					if (s) uniq.add(s);
				}
			} else if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
				const s = String(raw).replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
				if (s) uniq.add(s);
			}
			if (uniq.size >= 80) break;
		}
		return uniq.size > 0 ? Array.from(uniq).sort((a, b) => a.localeCompare(b)) : getVaultPropertyValues(app, targetProp);
	};

	// Flexible YAML Favorite Property + Value Matcher (supports boolean true/false, text, list, number with live autocomplete!)
	const favCandidates = [
		...noteProps.filter(p => p.type === 'boolean'),
		...noteProps.filter(p => p.type !== 'boolean'),
	];
	const favBlock = rolesBlock.createDiv();
	mkSubLabel(favBlock, t('set_favorite_prop'));
	const favRow = favBlock.createDiv('bc-filter-row bc-s-33');
	const curFavProp = activeSpace.features.favoriteProperty ?? '';
	const favPropMeta = noteProps.find(p => p.key === curFavProp);

	createEditorialDropdown({
		parent: favRow,
		minWidth: '150px',
		mono: true,
		searchable: favCandidates.length > 6,
		value: curFavProp,
		options: [
			{ value: '', label: t('set_favorite_prop_none') },
			...favCandidates.map(p => ({ value: p.key, label: p.key, meta: p.type })),
		],
		onChange: async (v) => {
			activeSpace.features.favoriteProperty = v || undefined;
			const nextMeta = noteProps.find(p => p.key === v);
			activeSpace.features.favoriteValue = v ? (nextMeta?.type === 'boolean' ? 'true' : undefined) : undefined;
			spaceIndex.invalidate(activeSpace.id);
			await onSave(true);
			rerender();
		},
	});

	const favIsSpan = favRow.createSpan({ text: t('op_is'), cls: 'bc-mono bc-s-34' });
	if (!curFavProp) favIsSpan.classList.add('bc-dim-50');

	if (curFavProp && favPropMeta?.type === 'boolean') {
		createEditorialDropdown({
			parent: favRow,
			minWidth: '110px',
			mono: true,
			value: (activeSpace.features.favoriteValue?.trim().toLowerCase() === 'false') ? 'false' : 'true',
			options: [
				{ value: 'true', label: 'true' },
				{ value: 'false', label: 'false' },
			],
			onChange: async (val) => {
				activeSpace.features.favoriteValue = val;
				spaceIndex.invalidate(activeSpace.id);
				await onSave(true);
			},
		});
	} else {
		const favValInput = favRow.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono bc-u-flex-grow',
			placeholder: curFavProp ? t('base_val_placeholder') : 'true',
			value: activeSpace.features.favoriteValue ?? '',
		});
		favValInput.disabled = !curFavProp;
		if (!curFavProp) favValInput.classList.add('bc-dim-50');
		const commitFavVal = (val: string) => {
			if (!curFavProp) return;
			activeSpace.features.favoriteValue = val.trim() || undefined;
			spaceIndex.invalidate(activeSpace.id);
			void onSave(true);
		};
		favValInput.addEventListener('change', () => commitFavVal(favValInput.value));
		if (curFavProp) {
			attachEditorialSuggester({
				input: favValInput,
				cacheCandidates: true,
				getCandidates: () => collectPropValueCandidates(curFavProp),
				onSelect: (v) => {
					favValInput.value = v;
					commitFavVal(v);
				},
			});
		}
	}

	// Period Inclusion Rule
	const pfBlock = rolesBlock.createDiv();
	mkSubLabel(pfBlock, t('set_role_period_filter'));
	const pfRow = pfBlock.createDiv('bc-filter-row');
	pfRow.classList.add('bc-s-33');
	const curRule = activeSpace.roles.periodFilter ?? { id: uid('pf'), property: '', operator: 'is' as FilterOperator, value: '' };

	createEditorialDropdown({
		parent: pfRow,
		minWidth: '140px',
		mono: true,
		searchable: noteProps.length > 6,
		value: curRule.property,
		options: [{ value: '', label: t('none') }, ...noteProps.map(p => ({ value: p.key, label: p.key, meta: p.type }))],
		onChange: async (prop) => {
			activeSpace.roles.periodFilter = prop ? { ...curRule, property: prop } : undefined;
			await onSave(false);
			rerender();
		},
	});

	const isSpan = pfRow.createSpan({ text: t('op_is'), cls: 'bc-mono' });
	isSpan.classList.add('bc-s-34');

	const pfValInput = pfRow.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono',
		placeholder: t('base_val_placeholder'),
		value: curRule.value,
	});
	pfValInput.classList.add('bc-u-flex-grow');
	pfValInput.disabled = !curRule.property;
	if (!curRule.property) pfValInput.classList.add('bc-dim-50');
	const commitPfVal = (val: string) => {
		if (!curRule.property) return;
		activeSpace.roles.periodFilter = { ...curRule, value: val.trim() };
		void onSave(false);
	};
	pfValInput.addEventListener('change', () => commitPfVal(pfValInput.value));
	if (curRule.property) {
		const targetProp = curRule.property;
		attachEditorialSuggester({
			input: pfValInput,
			cacheCandidates: true,
			getCandidates: () => collectPropValueCandidates(targetProp),
			onSelect: (v) => {
				pfValInput.value = v;
				commitPfVal(v);
			},
		});
	}

	// Wikilink Click Behavior + Modifier Key (Side Inspector)
	const wlGrid = rolesBlock.createDiv('bc-field-grid-2 bc-s-37');
	const wlActCol = wlGrid.createDiv();
	mkSubLabel(wlActCol, t('set_wikilink_default'));
	createEditorialSegmented<'open' | 'filter'>({
		parent: wlActCol,
		fullWidth: true,
		value: activeSpace.wikilinkDefaultAction ?? 'open',
		options: [
			{ value: 'open', label: t('set_wikilink_open') },
			{ value: 'filter', label: t('set_wikilink_filter') },
		],
		onChange: async (mode) => {
			activeSpace.wikilinkDefaultAction = mode;
			await onSave(false);
		},
	});

	const wlModCol = wlGrid.createDiv();
	mkSubLabel(wlModCol, t('set_wikilink_modifier'));
	createEditorialSegmented<WikilinkModifierKey>({
		parent: wlModCol,
		fullWidth: true,
		value: activeSpace.wikilinkModifierKey ?? 'ctrl',
		options: [
			{ value: 'ctrl', label: 'Ctrl / Cmd' },
			{ value: 'alt', label: 'Alt' },
			{ value: 'shift', label: 'Shift' },
		],
		onChange: async (key) => {
			activeSpace.wikilinkModifierKey = key;
			await onSave(false);
		},
	});
}
