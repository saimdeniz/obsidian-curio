import type { App } from 'obsidian';
import {
	DEFAULT_SPACE_ICON,
	type FilterGroup,
	type FilterOperator,
	type PropertyDescriptor,
	type SpaceConfig,
	type SpaceSourceMode,
	type VaultRecord,
	type WikilinkModifierKey,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	attachEditorialSuggester,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createEditorialSegmented,
	createIcon,
	setButtonContent,
} from '../../ui/primitives';
import { countFilterRules, renderFilterGroupEditor } from '../../ui/FilterGroupEditor';
import { t } from '../../i18n';
import { createTraktRow, createTraktSectionHead, uid } from '../SettingsRenderer';
import { getVaultFolders, getVaultPropertyKeys, getVaultPropertyValues, getVaultTags } from '../VaultSuggester';
import { renderLucideIconPicker } from './CoverIconPicker';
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

/**
 * Renders the Space General sub-tab in Trakt's flat grouped row-list grammar:
 * 1) Note Source + inline Extra Source Filters
 * 2) Core Roles & Rating (Primary Date, Cover Image, Rating + Scale, Two-Way Favorite, Period Inclusion)
 * 3) Side Inspector Wikilinks
 */
export function renderSpaceGeneralSubTab(ctx: SpaceGeneralSubTabContext): void {
	const {
		cardBody, app, activeSpace, spaceIndex, schema, baseRecords,
		noteProps, livePill, rerender, onSave,
	} = ctx;

	const syncLivePill = () => {
		const nextMatched = spaceIndex.getBaseRecords(activeSpace).length;
		const nextProps = spaceIndex.getSchema(activeSpace).filter(p => p.kind === 'note').length;
		const srcSummary = activeSpace.source.mode === 'property'
			? `${activeSpace.source.propertyKey ?? ''}=${activeSpace.source.propertyValue ?? ''}`
			: (activeSpace.source.value || '—');
		livePill.setText(
			`${t('set_live_count', { notes: nextMatched, props: nextProps })} · ${activeSpace.source.mode}: ${srcSummary}`,
		);
	};

	// ── 0. Space Identity (Custom Lucide Icon) ──────────────────────────────
	createTraktSectionHead(cardBody, t('set_space_identity'));
	const identityGroup = cardBody.createDiv('bc-trakt-group');

	const currentSpaceIcon = activeSpace.icon || DEFAULT_SPACE_ICON;
	const hasCustomIcon = Boolean(activeSpace.icon && activeSpace.icon !== DEFAULT_SPACE_ICON);
	const iconRow = createTraktRow({
		parent: identityGroup,
		icon: currentSpaceIcon,
		activeIcon: true,
		title: t('set_space_icon'),
		desc: t('set_space_icon_desc'),
		anchor: 'sp-icon',
	});

	const iconCtrlPair = iconRow.ctrl.createDiv('bc-trakt-inline-pair');
	const iconBadge = iconCtrlPair.createSpan('bc-trakt-color-pill bc-mono');
	const iconBadgeIco = iconBadge.createSpan('bc-space-picker-ico');
	createIcon(iconBadgeIco, currentSpaceIcon, 13);
	iconBadge.createSpan({ text: currentSpaceIcon });

	const chooseIconBtn = iconCtrlPair.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-trakt-expand-btn',
		attr: { 'aria-label': t('set_space_icon_choose') },
	});
	setButtonContent(chooseIconBtn, 'sparkles', t('set_space_icon_choose'), 13);
	chooseIconBtn.onclick = (e) => {
		e.stopPropagation();
		const popKey = `curio-space-icon-${activeSpace.id}`;
		if (closePopoverForHost(chooseIconBtn, popKey)) return;
		const { el: pop, close } = createAnchoredPopover({
			host: chooseIconBtn,
			key: popKey,
			align: 'right',
			width: '276px',
			maxHeight: 310,
		});
		pop.addClass('bc-qa-icon-pop');
		renderLucideIconPicker({
			parent: pop,
			value: currentSpaceIcon,
			allowNone: true,
			onSelect: (icName) => {
				const nextIcon = icName.trim();
				activeSpace.icon = nextIcon && nextIcon !== DEFAULT_SPACE_ICON ? nextIcon : undefined;
				close();
				void onSave(false).then(() => rerender());
			},
		});
		const searchInput = pop.querySelector<HTMLInputElement>('input');
		if (searchInput) {
			window.requestAnimationFrame(() => {
				if (searchInput.isConnected) searchInput.focus();
			});
		}
	};

	if (hasCustomIcon) {
		const resetIconBtn = iconCtrlPair.createEl('button', {
			type: 'button',
			text: t('set_space_icon_reset'),
			cls: 'bc-btn bc-btn-ghost bc-mono bc-trakt-expand-btn',
		});
		resetIconBtn.onclick = async () => {
			activeSpace.icon = undefined;
			await onSave(false);
			rerender();
		};
	}

	// ── 1. Note Source ──────────────────────────────────────────────────────
	createTraktSectionHead(cardBody, t('set_source'));
	const srcGroup = cardBody.createDiv('bc-trakt-group');

	const srcRow = createTraktRow({
		parent: srcGroup,
		icon: 'folder',
		activeIcon: true,
		title: t('set_source'),
		anchor: 'sp-source',
		withSubpanel: true,
	});

	createEditorialSegmented<SpaceSourceMode>({
		parent: srcRow.ctrl,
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

	const srcSub = srcRow.subpanel!;
	if (activeSpace.source.mode === 'property') {
		const propPair = srcSub.createDiv('bc-field-grid-2');
		const pkInput = propPair.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono bc-w-full',
			placeholder: t('set_source_prop_key_ph'),
			value: activeSpace.source.propertyKey ?? '',
		});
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

		const pvInput = propPair.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono bc-w-full',
			placeholder: t('set_source_prop_val_ph'),
			value: activeSpace.source.propertyValue ?? '',
		});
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
		const valInput = srcSub.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono bc-w-full',
			placeholder: activeSpace.source.mode === 'folder' ? t('set_source_folder_ph') : t('set_source_tag_ph'),
			value: activeSpace.source.value,
		});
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

	// Inline Collapsible Extra Source Filters
	const extraGroup: FilterGroup = activeSpace.source.extraFilters ?? { logic: 'and', rules: [] };
	const extraCount = countFilterRules(extraGroup);
	let extraOpen = extraCount > 0;

	const extraRow = createTraktRow({
		parent: srcGroup,
		icon: 'filter',
		activeIcon: extraCount > 0,
		title: t('set_source_extra_filters'),
		withSubpanel: true,
	});

	const extraBtn = extraRow.ctrl.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-mono bc-trakt-expand-btn',
	});
	const extraLabelSpan = extraBtn.createSpan({ text: t('set_extra_filters_btn', { count: extraCount }) });
	const extraCaret = extraBtn.createSpan('bc-trakt-expand-ico');
	createIcon(extraCaret, extraOpen ? 'chevron-up' : 'chevron-down', 13);

	const extraBody = extraRow.subpanel!;
	extraBody.classList.toggle('bc-hidden', !extraOpen);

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
			extraRow.iconTile.dataset.active = String(nextCnt > 0);
			spaceIndex.invalidate(activeSpace.id);
			syncLivePill();
			await onSave(true);
		},
		onRedraw: rerender,
	});

	extraBtn.onclick = () => {
		extraOpen = !extraOpen;
		extraBody.classList.toggle('bc-hidden', !extraOpen);
		extraCaret.empty();
		createIcon(extraCaret, extraOpen ? 'chevron-up' : 'chevron-down', 13);
	};

	// ── 2. Core Roles & Rating ──────────────────────────────────────────────
	createTraktSectionHead(cardBody, t('set_core_roles_rating'), t('set_core_roles_hint'));
	const rolesGroup = cardBody.createDiv('bc-trakt-group');
	rolesGroup.dataset.setAnchor = 'sp-roles';

	const dateRoleOpts = buildTypedPropertyOptions(schema, 'date', {
		includeFileProps: true,
		currentValue: activeSpace.roles.primaryDate,
	});
	const primaryDateRow = createTraktRow({
		parent: rolesGroup,
		icon: 'calendar',
		activeIcon: Boolean(activeSpace.roles.primaryDate),
		title: t('set_role_primary_date'),
	});
	createEditorialDropdown({
		parent: primaryDateRow.ctrl,
		align: 'right',
		minWidth: '180px',
		mono: true,
		searchable: dateRoleOpts.length > 6,
		value: activeSpace.roles.primaryDate ?? '',
		options: [{ value: '', label: t('none') }, ...dateRoleOpts],
		onChange: async (v) => { activeSpace.roles.primaryDate = v || undefined; await onSave(false); rerender(); },
	});

	const coverRow = createTraktRow({
		parent: rolesGroup,
		icon: 'image',
		activeIcon: Boolean(activeSpace.roles.coverImage),
		title: t('set_role_cover'),
	});
	createEditorialDropdown({
		parent: coverRow.ctrl,
		align: 'right',
		minWidth: '180px',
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

	// Rating Property + Scale Max
	const ratingOpts = buildTypedPropertyOptions(noteProps, 'number', {
		currentValue: activeSpace.features.diaryRatingField,
	});
	const ratingRow = createTraktRow({
		parent: rolesGroup,
		icon: 'star',
		activeIcon: Boolean(activeSpace.features.diaryRatingField),
		title: t('set_diary_rating_field'),
		desc: t('set_diary_rating_scale'),
	});
	const ratingPair = ratingRow.ctrl.createDiv('bc-trakt-inline-pair');
	createEditorialDropdown({
		parent: ratingPair,
		align: 'right',
		minWidth: '150px',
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
	ratingPair.createSpan({ text: '/', cls: 'bc-mono bc-u-faint-xs' });
	const scaleInput = ratingPair.createEl('input', {
		type: 'number',
		cls: 'bc-input bc-mono bc-trakt-num-sm',
		placeholder: '10',
		value: String(activeSpace.features.diaryRatingScale ?? 10),
		attr: { 'aria-label': t('set_diary_rating_scale') },
	});
	scaleInput.min = '1';
	scaleInput.max = '1000';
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

	// Flexible YAML Favorite Property + Value Matcher
	const favCandidates = [
		...noteProps.filter(p => p.type === 'boolean'),
		...noteProps.filter(p => p.type !== 'boolean'),
	];
	const curFavProp = activeSpace.features.favoriteProperty ?? '';
	const favPropMeta = noteProps.find(p => p.key === curFavProp);

	const favRow = createTraktRow({
		parent: rolesGroup,
		icon: 'heart',
		activeIcon: Boolean(curFavProp),
		title: t('set_favorite_prop'),
	});
	const favPair = favRow.ctrl.createDiv('bc-trakt-inline-pair');

	createEditorialDropdown({
		parent: favPair,
		align: 'right',
		minWidth: '140px',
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

	const favIsSpan = favPair.createSpan({ text: t('op_is'), cls: 'bc-mono bc-s-34' });
	if (!curFavProp) favIsSpan.classList.add('bc-dim-50');

	if (curFavProp && favPropMeta?.type === 'boolean') {
		createEditorialDropdown({
			parent: favPair,
			align: 'right',
			minWidth: '92px',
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
		const favValInput = favPair.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono bc-trakt-val-in',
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
	const curRule = activeSpace.roles.periodFilter ?? { id: uid('pf'), property: '', operator: 'is' as FilterOperator, value: '' };
	const pfRow = createTraktRow({
		parent: rolesGroup,
		icon: 'filter',
		activeIcon: Boolean(curRule.property),
		title: t('set_role_period_filter'),
	});
	const pfPair = pfRow.ctrl.createDiv('bc-trakt-inline-pair');

	createEditorialDropdown({
		parent: pfPair,
		align: 'right',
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

	const isSpan = pfPair.createSpan({ text: t('op_is'), cls: 'bc-mono bc-s-34' });
	if (!curRule.property) isSpan.classList.add('bc-dim-50');

	const pfValInput = pfPair.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-trakt-val-in',
		placeholder: t('base_val_placeholder'),
		value: curRule.value,
	});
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

	// ── 3. Side Inspector Wikilinks ─────────────────────────────────────────
	createTraktSectionHead(cardBody, t('set_wikilink_default'));
	const wikiGroup = cardBody.createDiv('bc-trakt-group');
	wikiGroup.dataset.setAnchor = 'sp-wiki';

	const wlActRow = createTraktRow({
		parent: wikiGroup,
		icon: 'link',
		title: t('set_wikilink_default'),
	});
	createEditorialSegmented<'open' | 'filter'>({
		parent: wlActRow.ctrl,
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

	const wlModRow = createTraktRow({
		parent: wikiGroup,
		icon: 'keyboard',
		title: t('set_wikilink_modifier'),
	});
	createEditorialSegmented<WikilinkModifierKey>({
		parent: wlModRow.ctrl,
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
