import type {
	BlockWidth,
	HomeBlockConfig,
	HomeShelfFilterOp,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
} from '../../ui/primitives';
import { t } from '../../i18n';
import { collectDistinctPropValues, getEffectiveRuleMode } from './HomeHelpers';

/**
 * Live In-Place Configure Popover for Single-Space Dashboard Blocks:
 * - Never closes when switching Date Field <-> Property Match, picking properties, or typing values!
 * - Boolean properties get a crisp True | False toggle.
 * - Text/List properties get searchable distinct values from the Space + custom text input!
 */
export function openSpaceBlockConfigurePopover(params: {
	anchor: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	block: HomeBlockConfig;
	dateProps: string[];
	onRefreshBlock: () => void;
	onSave: () => Promise<void>;
}): void {
	const { anchor, space, records, schema, block, dateProps, onRefreshBlock, onSave } = params;
	if (closePopoverForHost(anchor)) return;
	const { el: pop } = createAnchoredPopover({ host: anchor, align: 'right', width: '280px' });
	const pad = pop.createDiv();
	pad.classList.add('bc-s-205');

	const commitLive = () => {
		onRefreshBlock();
		void onSave();
	};

	// Custom Section Title (persistent across mode redraws)
	pad.createDiv({ text: t('edit_shelf_title'), cls: 'bc-cal-side-lbl bc-mono' });
	const ttlInput = pad.createEl('input', {
		type: 'text',
		cls: 'bc-input',
		placeholder: t('edit_shelf_title'),
		value: block.title ?? '',
	});
	ttlInput.classList.add('bc-w-full');
	ttlInput.addEventListener('input', () => {
		block.title = ttlInput.value.trim() || undefined;
		onRefreshBlock();
	});
	ttlInput.addEventListener('change', () => { void onSave(); });

	// Block Width: Full (100%) | Half (50% side-by-side!)
	pad.createDiv({ text: t('edit_block_width'), cls: 'bc-cal-side-lbl bc-mono' });
	createEditorialSegmented<BlockWidth>({
		parent: pad,
		fullWidth: true,
		value: block.width ?? 'full',
		options: [
			{ value: 'full', label: t('edit_width_full') },
			{ value: 'half', label: t('edit_width_half') },
		],
		onChange: (w) => { block.width = w; commitLive(); },
	});

	const dynamicHost = pad.createDiv();
	dynamicHost.classList.add('bc-s-206');

	const isUniversalShelf = block.type === 'custom_shelf' || block.type === 'in_progress' || block.type === 'upcoming' || block.type === 'recent' || block.type === 'on_this_day';

	const renderDynamicFields = () => {
		dynamicHost.empty();

		// Universal Rule-Driven Shelf Config (Zero Hardcoding — works for ANY YAML schema!)
		if (isUniversalShelf) {
			const mode = getEffectiveRuleMode(block);
			dynamicHost.createDiv({ text: t('edit_shelf_rule_mode'), cls: 'bc-cal-side-lbl bc-mono' });
			createEditorialDropdown({
				parent: dynamicHost,
				fullWidth: true,
				value: mode,
				options: [
					{ value: 'property_match', label: t('edit_rule_prop_match') },
					{ value: 'date_span',      label: t('edit_rule_date_span') },
					{ value: 'date_upcoming',    label: t('edit_rule_date_upcoming') },
					{ value: 'date_recent',      label: t('edit_rule_date_recent') },
					{ value: 'date_on_this_day', label: t('edit_rule_date_on_this_day') },
					{ value: 'all',              label: t('edit_rule_all') },
				],
				onChange: (nextMode) => {
					const m = nextMode;
					block.ruleMode = m;
					if (m === 'property_match' && !block.filterProp) {
						const propOpts = schema.filter(p => p.kind === 'note' && (p.type === 'boolean' || p.type === 'text' || p.type === 'list' || p.type === 'number'));
						const smartCand = propOpts.find(p => /status|state|playing|reading|active|progress|watching/i.test(p.key))
							?? propOpts.find(p => p.type === 'boolean')
							?? propOpts[0];
						block.filterProp = smartCand?.key ?? '';
						block.filterOp = 'is';
						if (smartCand?.type === 'boolean') {
							block.filterVal = 'true';
						} else if (smartCand) {
							const topVals = collectDistinctPropValues(records, space, smartCand.key, 1);
							block.filterVal = topVals[0]?.value ?? '';
						}
					} else if (m === 'date_span') {
						if (!block.startDateField) block.startDateField = space.features.diaryStartDate || dateProps[0];
						if (!block.endDateField) block.endDateField = space.features.diaryEndDate || dateProps[1];
					} else if (m === 'date_upcoming') {
						if (!block.dateField) block.dateField = space.calendarDateField || space.roles.primaryDate || dateProps[0];
					} else if (m === 'date_recent' || m === 'date_on_this_day') {
						if (!block.dateField) block.dateField = space.features.diaryEndDate || space.roles.primaryDate || dateProps[0];
					}
					renderDynamicFields();
					commitLive();
				},
			});

			if (mode === 'date_span' && dateProps.length > 0) {
				dynamicHost.createDiv({ text: t('edit_shelf_start_field'), cls: 'bc-cal-side-lbl bc-mono' });
				createEditorialDropdown({
					parent: dynamicHost,
					fullWidth: true,
					mono: true,
					value: block.startDateField ?? space.features.diaryStartDate ?? '',
					options: [{ value: '', label: t('none') }, ...dateProps.map(d => ({ value: d, label: d }))],
					onChange: (v) => { block.startDateField = v || undefined; commitLive(); },
				});

				dynamicHost.createDiv({ text: t('edit_shelf_end_field'), cls: 'bc-cal-side-lbl bc-mono' });
				createEditorialDropdown({
					parent: dynamicHost,
					fullWidth: true,
					mono: true,
					value: block.endDateField ?? space.features.diaryEndDate ?? '',
					options: [{ value: '', label: t('none') }, ...dateProps.map(d => ({ value: d, label: d }))],
					onChange: (v) => { block.endDateField = v || undefined; commitLive(); },
				});
			}

			if ((mode === 'date_upcoming' || mode === 'date_recent' || mode === 'date_on_this_day') && dateProps.length > 0) {
				dynamicHost.createDiv({ text: t('cal_date_field'), cls: 'bc-cal-side-lbl bc-mono' });
				const fallbackDf = mode === 'date_upcoming'
					? (space.calendarDateField || space.roles.primaryDate || '')
					: (space.features.diaryEndDate || space.roles.primaryDate || '');
				createEditorialDropdown({
					parent: dynamicHost,
					fullWidth: true,
					mono: true,
					value: block.dateField ?? fallbackDf,
					options: [{ value: '', label: t('none') }, ...dateProps.map(d => ({ value: d, label: d }))],
					onChange: (v) => { block.dateField = v || undefined; commitLive(); },
				});
			}

			if (mode === 'property_match') {
				const propOpts = schema.filter(p => p.kind === 'note' && (p.type === 'boolean' || p.type === 'text' || p.type === 'list' || p.type === 'number'));
				dynamicHost.createDiv({ text: t('edit_shelf_prop_key'), cls: 'bc-cal-side-lbl bc-mono' });
				createEditorialDropdown({
					parent: dynamicHost,
					fullWidth: true,
					searchable: propOpts.length > 8,
					mono: true,
					value: block.filterProp ?? '',
					options: propOpts.map(p => ({ value: p.key, label: p.key, meta: p.type })),
					onChange: (pKey) => {
						block.filterProp = pKey;
						const meta = propOpts.find(x => x.key === pKey);
						if (meta?.type === 'boolean') {
							block.filterOp = 'is';
							block.filterVal = 'true';
						} else {
							const topVals = collectDistinctPropValues(records, space, pKey, 1);
							block.filterVal = topVals[0]?.value ?? '';
						}
						renderDynamicFields();
						commitLive();
					},
				});

				const selectedMeta = propOpts.find(p => p.key === block.filterProp);
				const curOp: HomeShelfFilterOp = block.filterOp ?? 'is';
				if (selectedMeta?.type !== 'boolean') {
					dynamicHost.createDiv({ text: t('edit_shelf_op'), cls: 'bc-cal-side-lbl bc-mono' });
					createEditorialDropdown({
						parent: dynamicHost,
						fullWidth: true,
						mono: true,
						value: curOp,
						options: [
							{ value: 'is',        label: t('op_is') },
							{ value: 'is_not',    label: t('op_is_not') },
							{ value: 'contains',  label: t('op_contains') },
							{ value: 'not_empty', label: t('op_not_empty') },
						],
						onChange: (op) => {
							block.filterOp = op;
							renderDynamicFields();
							commitLive();
						},
					});
				}

				if (curOp !== 'not_empty') {
					dynamicHost.createDiv({ text: t('edit_shelf_prop_val'), cls: 'bc-cal-side-lbl bc-mono' });
					if (selectedMeta?.type === 'boolean') {
						const curBool: 'true' | 'false' = (block.filterVal ?? 'true').toLowerCase() === 'false' ? 'false' : 'true';
						createEditorialSegmented<'true' | 'false'>({
							parent: dynamicHost,
							fullWidth: true,
							value: curBool,
							options: [
								{ value: 'true',  label: t('edit_bool_true') },
								{ value: 'false', label: t('edit_bool_false') },
							],
							onChange: (val) => {
								block.filterVal = val;
								commitLive();
							},
						});
					} else {
						const distinct = block.filterProp
							? collectDistinctPropValues(records, space, block.filterProp, 36)
							: [];
						if (distinct.length > 0 && curOp !== 'contains') {
							createEditorialDropdown({
								parent: dynamicHost,
								fullWidth: true,
								searchable: distinct.length > 6,
								mono: true,
								value: block.filterVal ?? '',
								placeholder: t('edit_shelf_prop_val'),
								options: distinct.map(d => ({
									value: d.value,
									label: d.value,
									meta: String(d.count),
								})),
								onChange: (val) => {
									block.filterVal = val;
									commitLive();
								},
							});
						} else {
							const valInp = dynamicHost.createEl('input', {
								type: 'text',
								cls: 'bc-input bc-mono',
								placeholder: t('edit_shelf_prop_val'),
								value: block.filterVal ?? '',
							});
							valInp.classList.add('bc-w-full');
							valInp.addEventListener('input', () => {
								block.filterVal = valInp.value.trim();
								onRefreshBlock();
							});
							valInp.addEventListener('change', () => { void onSave(); });
						}
					}
				}
			}

			// Universal Sort Selector (works on every shelf!)
			const sortableProps = schema.filter(p => p.kind === 'note' && (p.type === 'number' || p.type === 'date' || p.type === 'text') && p.key !== space.roles.coverImage);
			dynamicHost.createDiv({ text: t('edit_shelf_sort'), cls: 'bc-cal-side-lbl bc-mono' });
			createEditorialDropdown({
				parent: dynamicHost,
				fullWidth: true,
				searchable: sortableProps.length > 8,
				mono: true,
				value: block.sortField ?? '',
				options: [
					{ value: '',        label: t('edit_shelf_sort_auto') },
					{ value: '__mtime', label: t('edit_shelf_sort_mtime') },
					{ value: '__title', label: t('edit_shelf_sort_title') },
					...sortableProps.map(p => ({ value: p.key, label: p.key, meta: p.type })),
				],
				onChange: (sf) => {
					block.sortField = sf || undefined;
					renderDynamicFields();
					commitLive();
				},
			});

			const defaultDir: 'asc' | 'desc' = mode === 'date_upcoming' ? 'asc' : 'desc';
			createEditorialSegmented<'desc' | 'asc'>({
				parent: dynamicHost,
				fullWidth: true,
				value: block.sortDir ?? defaultDir,
				options: [
					{ value: 'desc', label: t('edit_shelf_dir_desc') },
					{ value: 'asc',  label: t('edit_shelf_dir_asc') },
				],
				onChange: (d) => {
					block.sortDir = d;
					commitLive();
				},
			});
		}

		if (block.type === 'pinned_view' && space.baseViews.length > 0) {
			dynamicHost.createDiv({ text: t('edit_block_pinned_view'), cls: 'bc-cal-side-lbl bc-mono' });
			createEditorialDropdown({
				parent: dynamicHost,
				fullWidth: true,
				value: block.viewId ?? space.baseViews[0].id,
				options: space.baseViews.map(v => ({ value: v.id, label: v.name })),
				onChange: (v) => { block.viewId = v; commitLive(); },
			});
		}

		if (isUniversalShelf || block.type === 'pinned_view') {
			dynamicHost.createDiv({ text: t('edit_shelf_limit'), cls: 'bc-cal-side-lbl bc-mono' });
			createEditorialDropdown({
				parent: dynamicHost,
				fullWidth: true,
				mono: true,
				value: String(block.limit ?? 10),
				options: [
					{ value: '6',  label: '6' },
					{ value: '8',  label: '8' },
					{ value: '10', label: '10' },
					{ value: '12', label: '12' },
					{ value: '16', label: '16' },
					{ value: '24', label: '24' },
				],
				onChange: (v) => { block.limit = Number(v); commitLive(); },
			});
		}
	};

	renderDynamicFields();
}

/**
 * Anchored Studio Popover for configuring the Home Dashboard YTD Tempo Strip
 * (visibility toggle + date property selector) without cluttering the Edit Mode bar.
 */
export function openYtdConfigPopover(params: {
	anchor: HTMLElement;
	space: SpaceConfig;
	primaryDateKey?: string;
	dateProps: PropertyDescriptor[];
	onSaveAndRerender: () => Promise<void>;
}): void {
	const { anchor, space, primaryDateKey, dateProps, onSaveAndRerender } = params;
	if (closePopoverForHost(anchor)) return;
	const { el: pop, close } = createAnchoredPopover({ host: anchor, align: 'right', width: '256px' });
	const body = pop.createDiv('bc-ytd-pop');

	const ytdEnabled = space.homeShowYtd !== false;
	const toggleRow = body.createDiv('bc-ytd-pop-row');
	toggleRow.createSpan({ text: t('edit_block_ytd'), cls: 'bc-ytd-pop-lbl' });
	createEditorialToggle({
		parent: toggleRow,
		checked: ytdEnabled,
		onChange: async (on) => {
			space.homeShowYtd = on;
			close();
			await onSaveAndRerender();
		},
	});

	if (dateProps.length > 0) {
		const fieldWrap = body.createDiv(`bc-ytd-pop-field${ytdEnabled ? '' : ' is-disabled'}`);
		fieldWrap.createDiv({ text: t('cal_date_field'), cls: 'bc-cal-side-lbl bc-mono' });
		const autoLabel = primaryDateKey
			? t('ov_date_auto', { field: primaryDateKey })
			: t('ov_date_auto_none');
		createEditorialDropdown({
			parent: fieldWrap,
			fullWidth: true,
			mono: true,
			align: 'right',
			value: space.homeYtdDateField ?? '',
			options: [
				{ value: '', label: autoLabel },
				...dateProps.map(p => ({ value: p.key, label: p.key })),
			],
			onChange: async (val) => {
				space.homeYtdDateField = val || undefined;
				close();
				await onSaveAndRerender();
			},
		});
	}
}
