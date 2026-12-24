import { type App } from 'obsidian';
import type {
	CoverBadgeSize,
	CoverCornerDirection,
	CoverMultiValueStyle,
	CoverSlotConfig,
	CoverSlotDisplayMode,
	CoverSlotPosition,
	CoverStudioConfig,
	CurioSettings,
	PropertyDescriptor,
	ShelfSpineColorMode,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	contrastInkForHex,
	normalizeCoverBadgeSize,
	normalizeCoverMultiValueMax,
	normalizeCoverMultiValueStyle,
	normalizeShelfSpineColorMode,
} from '../../core/CoverStudio';
import {
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
} from '../../ui/primitives';
import { renderCoverPreviewPanel, type CoverPreviewState } from './CoverPreviewPanel';
import { renderCoverSlotEditorDrawer } from './CoverSlotEditorDrawer';
import { renderCoverValueVisualsPanel } from './CoverValueVisualsPanel';
import { buildTypedPropertyOptions } from './SpacePropertyOptions';
import { t } from '../../i18n';

export interface SpaceAppearanceSubTabParams {
	cardBody: HTMLElement;
	app: App;
	settings: CurioSettings;
	activeSpace: SpaceConfig;
	spaceIndex: SpaceIndex;
	schema: PropertyDescriptor[];
	baseRecords: VaultRecord[];
	noteProps: PropertyDescriptor[];
	mkSubLabel: (parent: HTMLElement, text: string) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

const POSITIONS: { pos: CoverSlotPosition; labelKey: 'cs_pos_tl' | 'cs_pos_tr' | 'cs_pos_bl' | 'cs_pos_br' }[] = [
	{ pos: 'top_left', labelKey: 'cs_pos_tl' },
	{ pos: 'top_right', labelKey: 'cs_pos_tr' },
	{ pos: 'bottom_left', labelKey: 'cs_pos_bl' },
	{ pos: 'bottom_right', labelKey: 'cs_pos_br' },
];

const MAX_BADGES_PER_CORNER = 4;

interface AppearanceUIState extends CoverPreviewState {
	selectedSlotIdx: number | null;
	vvProp: string;
}

/** Preserves preview tab, selected slot & property across re-entries so Cover & Shelf never jumps/resets. */
const uiStateBySpace = new Map<string, AppearanceUIState>();

function ensureCoverStudio(space: SpaceConfig): CoverStudioConfig {
	if (!space.coverStudio) space.coverStudio = {};
	if (!space.coverStudio.slots) space.coverStudio.slots = [];
	if (!space.coverStudio.cornerLayouts) space.coverStudio.cornerLayouts = {};
	if (!space.coverStudio.valueStyles) space.coverStudio.valueStyles = {};
	if (!space.coverStudio.logoMappings) space.coverStudio.logoMappings = {};
	if (!space.coverStudio.valueColors) space.coverStudio.valueColors = {};
	if (!space.coverStudio.progress) {
		space.coverStudio.progress = { enabled: false, currentProperty: '', totalProperty: '', showLabel: true };
	}
	if (!space.coverStudio.shelf) {
		space.coverStudio.shelf = { mode: 'bookshelf', thicknessProperty: '', stripeProperty: '', showTitleOnSpine: true };
	}
	return space.coverStudio;
}

function modeShortLabel(mode: CoverSlotDisplayMode): string {
	if (mode === 'logo') return t('cs_mode_icon_logo');
	if (mode === 'icon_text') return t('cs_mode_icon_text');
	if (mode === 'text') return t('cs_mode_text');
	return t('cs_mode_auto');
}

function modeIconName(mode: CoverSlotDisplayMode): string {
	if (mode === 'logo') return 'image';
	if (mode === 'icon_text') return 'tag';
	if (mode === 'text') return 'type';
	return 'sparkles';
}

/**
 * Cover & Shelf Studio v2 (100% Zero-Hardcoded, Property-First, Stateful 0ms Live Preview):
 * 1. Draggable Cover Corner Badges + click-to-configure inline Badge Settings (CoverSlotEditorDrawer)
 * 2. Property-First Value Visuals (CoverValueVisualsPanel)
 * 3. Dynamic Cover Progress Bar (local DOM toggle, zero page reload)
 * 4. Clean Shelf Property Bindings + sticky 0ms Live Preview (CoverPreviewPanel)
 */
export function renderSpaceAppearanceSubTab(params: SpaceAppearanceSubTabParams): void {
	const { cardBody, app, settings, activeSpace, spaceIndex, schema, baseRecords, noteProps, mkSubLabel, onSave } = params;
	const studio = ensureCoverStudio(activeSpace);

	const propByKey = new Map<string, PropertyDescriptor>(schema.map(p => [p.key, p]));
	const propOptions = schema
		.filter(p => p.kind === 'note' || p.kind === 'formula')
		.map(p => ({ value: p.key, label: p.key, meta: p.type }));
	const numOptions = [
		{ value: '', label: t('none') },
		...buildTypedPropertyOptions(schema, 'number', { includeFormulas: true }),
	];

	let existingUi = uiStateBySpace.get(activeSpace.id);
	if (!existingUi) {
		existingUi = {
			previewMode: 'card',
			previewWidth: 'default',
			sampleCycle: 0,
			selectedSlotIdx: null,
			vvProp: studio.shelf?.stripeProperty || studio.slots?.[0]?.property || '',
		};
		uiStateBySpace.set(activeSpace.id, existingUi);
	}
	const uiState: AppearanceUIState = existingUi;
	if (uiState.selectedSlotIdx !== null && uiState.selectedSlotIdx >= (studio.slots?.length ?? 0)) {
		uiState.selectedSlotIdx = null;
	}

	/** Persists changes & bumps Studio dataVersion WITHOUT destroying the Settings tab DOM (0ms flicker!). */
	const saveSilently = () => {
		void onSave(false);
	};

	// ── 2-Column Studio Layout: Left = Controls, Right = Sticky 0ms Live Preview ──
	const layout = cardBody.createDiv('bc-cs-studio-layout');
	const controlsCol = layout.createDiv('bc-cs-studio-controls');
	const previewAside = layout.createDiv('bc-cs-studio-preview');

	const { redraw: redrawPreview } = renderCoverPreviewPanel({
		parent: previewAside,
		activeSpace,
		studio,
		spaceIndex,
		baseRecords,
		propByKey,
		state: uiState,
	});

	let vvHandle: { setProperty: (propKey: string) => void } | null = null;

	// ── 1. Multi-Badge Draggable Cover Corner Composer + Click-to-Configure Drawer ──
	const slotsBox = controlsCol.createDiv('bc-set-block');
	mkSubLabel(slotsBox, t('cs_slots_heading'));
	slotsBox.createDiv({ text: t('cs_slots_desc'), cls: 'bc-set-row-desc' });

	// Global Badge Size (Auto / XS / S / M / L) & Multi-Value Display Style (Capsule / 2x2 Grid / Counter +N)
	const globalBar = slotsBox.createDiv('bc-cs-global-bar');
	const sizeRow = globalBar.createDiv('bc-cs-global-row');
	sizeRow.createSpan({ text: t('cs_badge_size'), cls: 'bc-cs-global-lbl' });
	createEditorialSegmented<CoverBadgeSize>({
		parent: sizeRow,
		value: normalizeCoverBadgeSize(studio.badgeSize),
		options: [
			{ value: 'auto', label: t('cs_size_auto') },
			{ value: 'xs', label: 'XS' },
			{ value: 'sm', label: 'S' },
			{ value: 'md', label: 'M' },
			{ value: 'lg', label: 'L' },
		],
		onChange: (nextSize) => {
			studio.badgeSize = nextSize === 'auto' ? undefined : nextSize;
			redrawPreview();
			saveSilently();
		},
	});

	const mvRow = globalBar.createDiv('bc-cs-global-row');
	mvRow.createSpan({ text: t('cs_mv_style'), cls: 'bc-cs-global-lbl' });
	const mvMaxHost = globalBar.createDiv();
	const renderMvMaxRow = () => {
		mvMaxHost.empty();
		if (normalizeCoverMultiValueStyle(studio.multiValueStyle) !== 'capsule') return;
		const maxRow = mvMaxHost.createDiv('bc-cs-global-row');
		maxRow.createSpan({ text: t('cs_mv_max'), cls: 'bc-cs-global-lbl' });
		const curMax = String(normalizeCoverMultiValueMax(studio.multiValueMax));
		createEditorialSegmented<string>({
			parent: maxRow,
			value: curMax,
			options: [
				{ value: '1', label: '1' },
				{ value: '2', label: '2' },
				{ value: '3', label: '3' },
				{ value: '4', label: '4' },
				{ value: '0', label: t('cs_mv_max_all') },
			],
			onChange: (nextMax) => {
				const num = Number(nextMax);
				studio.multiValueMax = num === 3 ? undefined : num;
				redrawPreview();
				saveSilently();
			},
		});
	};
	createEditorialSegmented<CoverMultiValueStyle>({
		parent: mvRow,
		value: normalizeCoverMultiValueStyle(studio.multiValueStyle),
		options: [
			{ value: 'capsule', label: t('cs_mv_capsule') },
			{ value: 'grid', label: t('cs_mv_grid') },
			{ value: 'counter', label: t('cs_mv_counter') },
		],
		onChange: (nextStyle) => {
			studio.multiValueStyle = nextStyle === 'capsule' ? undefined : nextStyle;
			renderMvMaxRow();
			redrawPreview();
			saveSilently();
		},
	});
	renderMvMaxRow();

	let draggedSlotIdx: number | null = null;
	const slotGrid = slotsBox.createDiv('bc-cs-slot-grid');
	const slotEditorHost = slotsBox.createDiv();

	const renderSlotEditor = () => {
		slotEditorHost.empty();
		const slots = studio.slots ?? [];
		const idx = uiState.selectedSlotIdx;
		if (idx === null || !slots[idx]) return;
		const slot = slots[idx];
		renderCoverSlotEditorDrawer({
			host: slotEditorHost,
			slot,
			slotIdx: idx,
			desc: propByKey.get(slot.property),
			themeMode: settings.themeMode,
			onDone: () => {
				uiState.selectedSlotIdx = null;
				renderCorners();
				renderSlotEditor();
			},
			onRefreshCorners: renderCorners,
			onRefreshEditor: renderSlotEditor,
			onRedrawPreview: redrawPreview,
			onSaveSilently: saveSilently,
			onJumpToValueVisuals: (propKey) => vvHandle?.setProperty(propKey),
		});
	};

	const renderCorners = () => {
		slotGrid.empty();
		const slots = studio.slots ?? [];

		for (const { pos, labelKey } of POSITIONS) {
			const cornerSlots = slots
				.map((s, globalIdx) => ({ slot: s, globalIdx }))
				.filter(x => x.slot.position === pos);
			const curDir: CoverCornerDirection = studio.cornerLayouts?.[pos] ?? 'column';

			const cell = slotGrid.createDiv('bc-cs-slot-card');
			cell.addEventListener('dragover', (e) => {
				if (draggedSlotIdx === null) return;
				e.preventDefault();
				cell.classList.add('is-drag-over');
			});
			cell.addEventListener('dragleave', () => cell.classList.remove('is-drag-over'));
			cell.addEventListener('drop', (e) => {
				e.preventDefault();
				cell.classList.remove('is-drag-over');
				if (draggedSlotIdx === null) return;
				const dragged = slots[draggedSlotIdx];
				draggedSlotIdx = null;
				if (!dragged) return;
				if (dragged.position !== pos && cornerSlots.length >= MAX_BADGES_PER_CORNER) return;
				dragged.position = pos;
				renderCorners();
				redrawPreview();
				saveSilently();
			});

			const head = cell.createDiv('bc-cs-slot-head');
			head.createSpan({ text: t(labelKey), cls: 'bc-cs-slot-lbl bc-mono' });

			const dirBtn = head.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-cs-dir-btn bc-mono',
				attr: { title: curDir === 'row' ? t('cs_dir_row') : t('cs_dir_col') },
			});
			createIcon(dirBtn, curDir === 'row' ? 'arrow-right' : 'arrow-down', 11);
			dirBtn.createSpan({ text: curDir === 'row' ? t('cs_dir_row') : t('cs_dir_col') });
			dirBtn.onclick = () => {
				const nextDir: CoverCornerDirection = curDir === 'row' ? 'column' : 'row';
				studio.cornerLayouts![pos] = nextDir;
				renderCorners();
				redrawPreview();
				saveSilently();
			};

			const badgeList = cell.createDiv('bc-cs-badge-stack');
			for (const { slot, globalIdx } of cornerSlots) {
				const isSelected = uiState.selectedSlotIdx === globalIdx;
				const chip = badgeList.createDiv(`bc-cs-badge-item${isSelected ? ' is-selected' : ''}`);
				chip.draggable = true;
				chip.addEventListener('dragstart', () => {
					draggedSlotIdx = globalIdx;
					chip.classList.add('is-dragging');
				});
				chip.addEventListener('dragend', () => {
					draggedSlotIdx = null;
					chip.classList.remove('is-dragging');
				});
				chip.addEventListener('dragover', (e) => {
					if (draggedSlotIdx === null || draggedSlotIdx === globalIdx) return;
					e.preventDefault();
					e.stopPropagation();
				});
				chip.addEventListener('drop', (e) => {
					e.preventDefault();
					e.stopPropagation();
					if (draggedSlotIdx === null || draggedSlotIdx === globalIdx) return;
					const [moved] = slots.splice(draggedSlotIdx, 1);
					if (!moved) return;
					moved.position = pos;
					const targetIdx = slots.indexOf(slot);
					const insertAt = targetIdx >= 0 ? targetIdx : slots.length;
					slots.splice(insertAt, 0, moved);
					uiState.selectedSlotIdx = insertAt;
					draggedSlotIdx = null;
					renderCorners();
					renderSlotEditor();
					redrawPreview();
					saveSilently();
				});
				chip.onclick = () => {
					uiState.selectedSlotIdx = isSelected ? null : globalIdx;
					renderCorners();
					renderSlotEditor();
				};

				const grip = chip.createSpan('bc-cs-badge-grip');
				createIcon(grip, 'grip-vertical', 11);

				if (slot.icon || slot.color) {
					const icoPrev = chip.createSpan('bc-cs-badge-dot');
					if (slot.color) {
						icoPrev.style.setProperty('--bc-brand-bg', slot.color);
						icoPrev.style.setProperty('--bc-brand-ink', contrastInkForHex(slot.color));
					}
					createIcon(icoPrev, slot.icon || 'tag', 10);
				}

				chip.createSpan({ text: slot.property, cls: 'bc-cs-badge-prop bc-mono', attr: { title: slot.property } });
				if (slot.interactive) {
					const zapBadge = chip.createSpan({
						cls: 'bc-cs-inter-dot',
						attr: { title: t('cs_interactive_lbl') },
					});
					createIcon(zapBadge, 'zap', 10);
				}
				const modeTag = chip.createSpan({
					cls: 'bc-cs-mode-tag',
					attr: { title: modeShortLabel(slot.mode), 'aria-label': modeShortLabel(slot.mode) },
				});
				createIcon(modeTag, modeIconName(slot.mode), 11);

				const rmBtn = chip.createEl('button', {
					type: 'button',
					cls: 'bc-cs-badge-rm',
					attr: { 'aria-label': t('remove_btn') },
				});
				createIcon(rmBtn, 'x', 11);
				rmBtn.onclick = (e) => {
					e.stopPropagation();
					studio.slots = slots.filter(s => s !== slot);
					uiState.selectedSlotIdx = null;
					renderCorners();
					renderSlotEditor();
					redrawPreview();
					saveSilently();
				};
			}

			if (cornerSlots.length < MAX_BADGES_PER_CORNER) {
				const usedInCorner = new Set(cornerSlots.map(x => x.slot.property));
				const available = propOptions.filter(o => !usedInCorner.has(o.value));
				createEditorialDropdown({
					parent: cell,
					fullWidth: true,
					searchable: true,
					mono: true,
					value: '',
					placeholder: t('cs_add_badge'),
					options: available,
					onChange: (propKey) => {
						if (!propKey) return;
						const desc = propByKey.get(propKey);
						const isBool = desc?.type === 'boolean';
						const nextSlot: CoverSlotConfig = {
							position: pos,
							property: propKey,
							mode: isBool ? 'logo' : 'logo_or_text',
							...(isBool ? { onlyWhenTrue: true, icon: 'star' } : {}),
						};
						studio.slots = [...(studio.slots ?? []), nextSlot];
						uiState.selectedSlotIdx = studio.slots.length - 1;
						renderCorners();
						renderSlotEditor();
						redrawPreview();
						saveSilently();
					},
				});
			}
		}
	};
	renderCorners();
	renderSlotEditor();

	// ── 2. Property-First Value Visuals (Icons · Uploaded Logos · Brand Colors · Hide) ──
	const vvBox = controlsCol.createDiv('bc-set-block');
	mkSubLabel(vvBox, t('cs_vv_heading'));
	vvBox.createDiv({ text: t('cs_vv_desc'), cls: 'bc-set-row-desc' });
	vvHandle = renderCoverValueVisualsPanel({
		parent: vvBox,
		app,
		settings,
		space: activeSpace,
		studio,
		spaceIndex,
		schema,
		baseRecords,
		selectedProperty: uiState.vvProp,
		onSelectProperty: (p) => { uiState.vvProp = p; },
		onChanged: () => {
			redrawPreview();
			saveSilently();
		},
	});

	// ── 3. Dynamic 2-Property Cover Progress Bar (Local DOM toggle — zero reload!) ──
	const progBox = controlsCol.createDiv('bc-set-block');
	const progHeadRow = progBox.createDiv('bc-set-row-box');
	const progLeft = progHeadRow.createDiv();
	progLeft.createDiv({ text: t('cs_prog_heading'), cls: 'bc-set-row-title' });
	progLeft.createDiv({ text: t('cs_prog_desc'), cls: 'bc-set-row-desc' });

	const progFieldsHost = progBox.createDiv();
	const renderProgFields = () => {
		progFieldsHost.empty();
		if (!studio.progress?.enabled) return;
		const pGrid = progFieldsHost.createDiv('bc-field-grid-2');
		const curCol = pGrid.createDiv();
		mkSubLabel(curCol, t('cs_prog_current'));
		createEditorialDropdown({
			parent: curCol,
			fullWidth: true,
			searchable: true,
			mono: true,
			value: studio.progress.currentProperty,
			options: numOptions,
			onChange: (v) => { studio.progress!.currentProperty = v; redrawPreview(); saveSilently(); },
		});

		const totCol = pGrid.createDiv();
		mkSubLabel(totCol, t('cs_prog_total'));
		createEditorialDropdown({
			parent: totCol,
			fullWidth: true,
			searchable: true,
			mono: true,
			value: studio.progress.totalProperty,
			options: numOptions,
			onChange: (v) => { studio.progress!.totalProperty = v; redrawPreview(); saveSilently(); },
		});

		const lblRow = progFieldsHost.createDiv('bc-set-row-box');
		lblRow.createDiv({ text: t('cs_prog_show_lbl'), cls: 'bc-set-row-title' });
		createEditorialToggle({
			parent: lblRow,
			checked: studio.progress.showLabel !== false,
			onChange: (on) => { studio.progress!.showLabel = on; redrawPreview(); saveSilently(); },
		});
	};

	createEditorialToggle({
		parent: progHeadRow,
		checked: Boolean(studio.progress?.enabled),
		onChange: (on) => {
			studio.progress!.enabled = on;
			renderProgFields();
			redrawPreview();
			saveSilently();
		},
	});
	renderProgFields();

	// ── 4. Shelf Property Bindings (Mode switcher removed — lives per-view in Library toolbar!) ──
	const shelfBox = controlsCol.createDiv('bc-set-block');
	mkSubLabel(shelfBox, t('cs_shelf_bindings_heading'));
	shelfBox.createDiv({ text: t('cs_shelf_bindings_desc'), cls: 'bc-set-row-desc' });

	const shGrid = shelfBox.createDiv('bc-field-grid-2');
	const thCol = shGrid.createDiv();
	mkSubLabel(thCol, t('cs_shelf_thickness'));
	createEditorialDropdown({
		parent: thCol,
		fullWidth: true,
		searchable: true,
		mono: true,
		value: studio.shelf?.thicknessProperty ?? '',
		options: numOptions,
		onChange: (v) => { studio.shelf!.thicknessProperty = v || undefined; redrawPreview(); saveSilently(); },
	});

	const stCol = shGrid.createDiv();
	mkSubLabel(stCol, t('cs_shelf_stripe'));
	const stripeProps = [
		{ value: '', label: t('none') },
		...noteProps.filter(p => p.type === 'text' || p.type === 'list').map(p => ({ value: p.key, label: p.key })),
	];
	createEditorialDropdown({
		parent: stCol,
		fullWidth: true,
		searchable: true,
		mono: true,
		value: studio.shelf?.stripeProperty ?? '',
		options: stripeProps,
		onChange: (v) => { studio.shelf!.stripeProperty = v || undefined; redrawPreview(); saveSilently(); },
	});

	// Spine Color Mode (Editorial Palette | Cover Dominant Color | Top Band with subtle tone variation)
	const spineColorBar = shelfBox.createDiv('bc-cs-global-bar');
	const spineColorRow = spineColorBar.createDiv('bc-cs-global-row');
	spineColorRow.createSpan({ text: t('cs_shelf_color_mode'), cls: 'bc-cs-global-lbl' });

	const spineColorDesc = spineColorBar.createDiv('bc-set-row-desc');
	const spineColorPropHost = shelfBox.createDiv();
	const colorProps = [
		{ value: '', label: t('cs_shelf_color_prop_auto') },
		...noteProps.filter(p => p.type === 'text' || p.type === 'list').map(p => ({ value: p.key, label: p.key })),
	];

	const renderSpineColorDetails = () => {
		const curMode = normalizeShelfSpineColorMode(studio.shelf?.spineColorMode);
		spineColorDesc.setText(
			curMode === 'cover'
				? t('cs_shelf_color_desc_cover')
				: curMode === 'stripe'
					? t('cs_shelf_color_desc_stripe')
					: t('cs_shelf_color_desc_palette'),
		);
		spineColorPropHost.empty();
		if (curMode !== 'palette') return;
		mkSubLabel(spineColorPropHost, t('cs_shelf_color_prop'));
		createEditorialDropdown({
			parent: spineColorPropHost,
			fullWidth: true,
			searchable: true,
			mono: true,
			value: studio.shelf?.colorProperty ?? '',
			options: colorProps,
			onChange: (v) => {
				studio.shelf!.colorProperty = v || undefined;
				redrawPreview();
				saveSilently();
			},
		});
	};

	createEditorialSegmented<ShelfSpineColorMode>({
		parent: spineColorRow,
		value: normalizeShelfSpineColorMode(studio.shelf?.spineColorMode),
		options: [
			{ value: 'palette', label: t('cs_shelf_color_palette') },
			{ value: 'cover', label: t('cs_shelf_color_cover') },
			{ value: 'stripe', label: t('cs_shelf_color_stripe') },
		],
		onChange: (nextMode) => {
			studio.shelf!.spineColorMode = nextMode === 'palette' ? undefined : nextMode;
			renderSpineColorDetails();
			redrawPreview();
			saveSilently();
		},
	});
	renderSpineColorDetails();

	redrawPreview();
}
