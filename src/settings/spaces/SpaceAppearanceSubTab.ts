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
	ShelfMaterial,
	ShelfSpineColorMode,
	ShelfSpineFinish,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	contrastInkForHex,
	isTransparentColor,
	normalizeCoverBadgeSize,
	normalizeCoverMultiValueMax,
	normalizeCoverMultiValueStyle,
	normalizeShelfSpineColorMode,
	resolveShelfCoverArtBand,
} from '../../core/CoverStudio';
import { HEX_COLOR_RE } from '../../core/utils';
import { normalizeShelfMaterial, normalizeShelfSpineFinish } from '../../views/records/ShelfRenderer';
import {
	closeAllPopovers,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
} from '../../ui/primitives';
import { createTraktRow, createTraktSectionHead } from '../SettingsRenderer';
import { renderCoverPreviewPanel, type CoverPreviewState } from './CoverPreviewPanel';
import { openCoverSlotEditorPopover } from './CoverSlotEditorDrawer';
import { renderCoverValueVisualsPanel } from './CoverValueVisualsPanel';
import { buildTypedPropertyOptions } from './SpacePropertyOptions';
import { t } from '../../i18n';

export type CoverStudioSection = 'badges' | 'visuals' | 'shelf';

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
	initialSection?: CoverStudioSection;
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
	activeSection: CoverStudioSection;
}

/** Preserves preview tab, inner section, selected slot & property across re-entries so Cover & Shelf never jumps/resets. */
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
 * Cover & Shelf Studio (Trakt Calm Editorial + 100% Genuinely Sticky Live Preview):
 * - Left: Compact 3-way pill switcher (Cover Badges | Value Visuals | Shelf & Spines) keeping every pane short
 * - Right: 100% genuinely sticky 0ms Live Preview pinned directly against `.bc-workspace`
 */
export function renderSpaceAppearanceSubTab(params: SpaceAppearanceSubTabParams): void {
	const { cardBody, app, settings, activeSpace, spaceIndex, schema, baseRecords, noteProps, mkSubLabel, onSave, initialSection } = params;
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
			previewMode: initialSection === 'shelf' ? 'books' : 'card',
			previewWidth: 'default',
			sampleCycle: 0,
			selectedSlotIdx: null,
			vvProp: studio.shelf?.stripeProperty || studio.slots?.[0]?.property || '',
			activeSection: initialSection ?? 'badges',
		};
		uiStateBySpace.set(activeSpace.id, existingUi);
	} else if (initialSection) {
		existingUi.activeSection = initialSection;
		if (initialSection === 'shelf') existingUi.previewMode = 'books';
		else if (initialSection === 'badges') existingUi.previewMode = 'card';
	}
	const uiState: AppearanceUIState = existingUi;
	if (uiState.selectedSlotIdx !== null && uiState.selectedSlotIdx >= (studio.slots?.length ?? 0)) {
		uiState.selectedSlotIdx = null;
	}

	/** Persists changes & bumps Studio dataVersion WITHOUT destroying the Settings tab DOM (0ms flicker!). */
	const saveSilently = () => {
		void onSave(false);
	};

	// ── 2-Column Studio Layout: Left = 3-Way Tabbed Controls, Right = 100% Sticky 0ms Live Preview ──
	const layout = cardBody.createDiv('bc-cs-studio-layout');
	const controlsCol = layout.createDiv('bc-cs-studio-controls');
	const previewAside = layout.createDiv('bc-cs-studio-preview');

	const { redraw: redrawPreview, setMode: setPreviewMode } = renderCoverPreviewPanel({
		parent: previewAside,
		activeSpace,
		studio,
		spaceIndex,
		baseRecords,
		propByKey,
		state: uiState,
	});

	let vvHandle: { setProperty: (propKey: string) => void } | null = null;

	// ── Compact 3-Way Inner Pill Switcher (Cover Badges | Value Visuals | Shelf & Spines) ──
	const innerNav = controlsCol.createDiv('bc-cs-inner-tabs');
	const sectionBtns = new Map<CoverStudioSection, HTMLButtonElement>();
	let badgesCountEl: HTMLSpanElement | null = null;
	const innerDefs: { id: CoverStudioSection; icon: string; label: string }[] = [
		{ id: 'badges',  icon: 'layout-grid', label: t('cs_slots_heading') },
		{ id: 'visuals', icon: 'palette',     label: t('cs_vv_heading') },
		{ id: 'shelf',   icon: 'book-open',   label: `${t('base_layout_shelf')} & ${t('cs_shelf_spine_short')}` },
	];

	const badgesPane = controlsCol.createDiv('bc-cs-section-pane');
	badgesPane.dataset.setAnchor = 'cs-badges';
	const visualsPane = controlsCol.createDiv('bc-cs-section-pane');
	visualsPane.dataset.setAnchor = 'cs-visuals';
	const shelfPane = controlsCol.createDiv('bc-cs-section-pane');
	shelfPane.dataset.setAnchor = 'cs-shelf';

	const setActiveSection = (next: CoverStudioSection, autoSyncPreview = true) => {
		uiState.activeSection = next;
		for (const [id, btn] of sectionBtns) {
			btn.dataset.active = String(id === next);
		}
		badgesPane.classList.toggle('bc-hidden', next !== 'badges');
		visualsPane.classList.toggle('bc-hidden', next !== 'visuals');
		shelfPane.classList.toggle('bc-hidden', next !== 'shelf');

		if (autoSyncPreview) {
			if (next === 'shelf') {
				setPreviewMode('books');
			} else if (next === 'badges' && (uiState.previewMode === 'books' || uiState.previewMode === 'spine')) {
				setPreviewMode('card');
			}
		}
	};

	for (const def of innerDefs) {
		const btn = innerNav.createEl('button', { type: 'button', cls: 'bc-cs-inner-tab' });
		btn.dataset.active = String(uiState.activeSection === def.id);
		createIcon(btn, def.icon, 13);
		btn.createSpan({ text: def.label });
		if (def.id === 'badges') {
			badgesCountEl = btn.createSpan({ text: String(studio.slots?.length ?? 0), cls: 'bc-cs-inner-cnt bc-mono' });
		}
		btn.onclick = () => setActiveSection(def.id, true);
		sectionBtns.set(def.id, btn);
	}

	// ── Pane 1: Cover Badges + Progress Bar ─────────────────────────────────
	createTraktSectionHead(badgesPane, t('cs_slots_heading'), t('cs_slots_desc'));
	const badgesGroup = badgesPane.createDiv('bc-trakt-group');

	// Badge Size Row
	const sizeRow = createTraktRow({
		parent: badgesGroup,
		icon: 'layout-grid',
		activeIcon: true,
		title: t('cs_badge_size'),
	});
	createEditorialSegmented<CoverBadgeSize>({
		parent: sizeRow.ctrl,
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

	// Multi-Value Display Style + Inline Max Visible (when Capsule)
	const mvRow = createTraktRow({
		parent: badgesGroup,
		icon: 'layers',
		title: t('cs_mv_style'),
		withSubpanel: true,
	});
	const mvMaxHost = mvRow.subpanel!;
	const renderMvMaxRow = () => {
		mvMaxHost.empty();
		const isCapsule = normalizeCoverMultiValueStyle(studio.multiValueStyle) === 'capsule';
		mvMaxHost.classList.toggle('bc-hidden', !isCapsule);
		if (!isCapsule) return;
		const maxRow = mvMaxHost.createDiv('bc-trakt-subrow');
		maxRow.createSpan({ text: t('cs_mv_max'), cls: 'bc-trakt-subrow-lbl' });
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
		parent: mvRow.ctrl,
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

	// 4 Corner Slots inside flat group
	const cornersWrap = badgesGroup.createDiv('bc-cs-corners-section');
	let draggedSlotIdx: number | null = null;
	const slotGrid = cornersWrap.createDiv('bc-cs-slot-grid');
	const chipOpeners = new Map<number, () => void>();

	const renderCorners = () => {
		slotGrid.empty();
		chipOpeners.clear();
		const slots = studio.slots ?? [];
		if (badgesCountEl) badgesCountEl.setText(String(slots.length));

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
				closeAllPopovers();
				uiState.selectedSlotIdx = null;
				renderCorners();
				redrawPreview();
				saveSilently();
			});

			const head = cell.createDiv('bc-cs-slot-head');
			head.createSpan({ text: t(labelKey), cls: 'bc-cs-slot-lbl bc-mono' });

			const dirBtn = head.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-cs-dir-btn bc-mono',
				attr: { 'aria-label': curDir === 'row' ? t('cs_dir_row') : t('cs_dir_col') },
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
				const chip = badgeList.createDiv('bc-cs-badge-item');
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
					draggedSlotIdx = null;
					closeAllPopovers();
					uiState.selectedSlotIdx = null;
					renderCorners();
					redrawPreview();
					saveSilently();
				});

				const grip = chip.createSpan('bc-cs-badge-grip');
				createIcon(grip, 'grip-vertical', 11);

				const icoPrev = chip.createSpan('bc-cs-badge-dot');
				chip.createSpan({ text: slot.property, cls: 'bc-cs-badge-prop bc-mono', attr: { 'aria-label': slot.property } });

				const zapBadge = chip.createSpan({
					cls: 'bc-cs-inter-dot',
					attr: { 'aria-label': t('cs_interactive_lbl') },
				});
				createIcon(zapBadge, 'zap', 10);

				const modeTag = chip.createSpan('bc-cs-mode-tag');

				const rmBtn = chip.createEl('button', {
					type: 'button',
					cls: 'bc-cs-badge-rm',
					attr: { 'aria-label': t('remove_btn') },
				});
				createIcon(rmBtn, 'x', 11);
				rmBtn.onclick = (e) => {
					e.stopPropagation();
					closeAllPopovers();
					studio.slots = slots.filter(s => s !== slot);
					uiState.selectedSlotIdx = null;
					renderCorners();
					redrawPreview();
					saveSilently();
				};

				const syncChip = () => {
					chip.classList.toggle('is-selected', uiState.selectedSlotIdx === globalIdx);
					const hasVisual = Boolean(slot.icon || slot.color);
					icoPrev.classList.toggle('bc-hidden', !hasVisual);
					if (hasVisual) {
						icoPrev.empty();
						const isTrans = isTransparentColor(slot.color);
						icoPrev.classList.toggle('is-transparent-bg', isTrans);
						if (isTrans) {
							icoPrev.dataset.transparent = 'true';
							icoPrev.setCssProps({ '--bc-brand-bg': '', '--bc-brand-ink': '' });
						} else if (slot.color && HEX_COLOR_RE.test(slot.color)) {
							delete icoPrev.dataset.transparent;
							icoPrev.setCssProps({
								'--bc-brand-bg': slot.color,
								'--bc-brand-ink': contrastInkForHex(slot.color),
							});
						} else {
							delete icoPrev.dataset.transparent;
							icoPrev.setCssProps({ '--bc-brand-bg': '', '--bc-brand-ink': '' });
						}
						createIcon(icoPrev, slot.icon || 'tag', 10);
					}
					zapBadge.classList.toggle('bc-hidden', !slot.interactive);
					modeTag.empty();
					const modeLbl = modeShortLabel(slot.mode);
					modeTag.setAttribute('aria-label', modeLbl);
					modeTag.setAttribute('aria-label', modeLbl);
					createIcon(modeTag, modeIconName(slot.mode), 11);
				};

				const openSlotPop = () => {
					const handle = openCoverSlotEditorPopover({
						host: chip,
						slot,
						slotIdx: globalIdx,
						desc: propByKey.get(slot.property),
						themeMode: settings.themeMode,
						onClose: () => {
							if (uiState.selectedSlotIdx === globalIdx) {
								uiState.selectedSlotIdx = null;
							}
							if (chip.isConnected) syncChip();
						},
						onSyncChip: syncChip,
						onRedrawPreview: redrawPreview,
						onSaveSilently: saveSilently,
						onJumpToValueVisuals: (propKey) => {
							setActiveSection('visuals', false);
							vvHandle?.setProperty(propKey);
						},
					});
					if (handle) {
						uiState.selectedSlotIdx = globalIdx;
						syncChip();
					}
				};

				chipOpeners.set(globalIdx, openSlotPop);
				chip.onclick = (e) => {
					e.stopPropagation();
					openSlotPop();
				};

				syncChip();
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
						const newIdx = studio.slots.length - 1;
						uiState.selectedSlotIdx = null;
						renderCorners();
						redrawPreview();
						saveSilently();
						window.requestAnimationFrame(() => {
							chipOpeners.get(newIdx)?.();
						});
					},
				});
			}
		}
	};
	renderCorners();

	// Dynamic 2-Property Cover Progress Bar (inside Cover Badges pane, local 0ms DOM toggle)
	createTraktSectionHead(badgesPane, t('cs_prog_heading'));
	const progGroup = badgesPane.createDiv('bc-trakt-group');
	const progRow = createTraktRow({
		parent: progGroup,
		icon: 'activity',
		activeIcon: Boolean(studio.progress?.enabled),
		title: t('cs_prog_heading'),
		desc: t('cs_prog_desc'),
		anchor: 'cs-progress',
		withSubpanel: true,
	});

	const progFieldsHost = progRow.subpanel!;
	const renderProgFields = () => {
		progFieldsHost.empty();
		const isOn = Boolean(studio.progress?.enabled);
		progFieldsHost.classList.toggle('bc-hidden', !isOn);
		progRow.iconTile.dataset.active = String(isOn);
		if (!isOn || !studio.progress) return;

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

		const lblRow = progFieldsHost.createDiv('bc-trakt-subrow');
		lblRow.createSpan({ text: t('cs_prog_show_lbl'), cls: 'bc-trakt-subrow-lbl' });
		createEditorialToggle({
			parent: lblRow,
			checked: studio.progress.showLabel !== false,
			onChange: (on) => { studio.progress!.showLabel = on; redrawPreview(); saveSilently(); },
		});
	};

	createEditorialToggle({
		parent: progRow.ctrl,
		checked: Boolean(studio.progress?.enabled),
		onChange: (on) => {
			studio.progress!.enabled = on;
			renderProgFields();
			redrawPreview();
			saveSilently();
		},
	});
	renderProgFields();

	// ── Pane 2: Property-First Value Visuals ────────────────────────────────
	createTraktSectionHead(visualsPane, t('cs_vv_heading'), t('cs_vv_desc'));
	const vvGroup = visualsPane.createDiv('bc-trakt-group bc-trakt-group-pad');
	vvHandle = renderCoverValueVisualsPanel({
		parent: vvGroup,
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

	// ── Pane 3: Shelf & Spines (Bindings + Color Mode + Material + Finish + 3-Col Toggles) ──
	createTraktSectionHead(shelfPane, t('cs_shelf_bindings_heading'), t('cs_shelf_bindings_desc'));
	const shelfGroup = shelfPane.createDiv('bc-trakt-group');

	// Shelf Property Bindings Row
	const bindRow = createTraktRow({
		parent: shelfGroup,
		icon: 'book-open',
		activeIcon: true,
		title: t('cs_shelf_bindings_heading'),
		withSubpanel: true,
	});
	const shGrid = bindRow.subpanel!.createDiv('bc-field-grid-2');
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

	// Spine Color Mode Row
	const colorModeRow = createTraktRow({
		parent: shelfGroup,
		icon: 'palette',
		title: t('cs_shelf_color_mode'),
		withSubpanel: true,
	});
	const spineColorDesc = colorModeRow.copy.createDiv('bc-trakt-row-desc');
	const spineColorPropHost = colorModeRow.subpanel!;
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
		spineColorPropHost.classList.toggle('bc-hidden', curMode !== 'palette');
		if (curMode !== 'palette') return;
		const cRow = spineColorPropHost.createDiv('bc-trakt-subrow');
		cRow.createSpan({ text: t('cs_shelf_color_prop'), cls: 'bc-trakt-subrow-lbl' });
		createEditorialDropdown({
			parent: cRow,
			align: 'right',
			minWidth: '170px',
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

	const syncBookshelfPreview = (booksOnly: boolean) => {
		if (booksOnly && uiState.previewMode !== 'books') {
			setPreviewMode('books');
		} else if (!booksOnly && uiState.previewMode === 'card') {
			setPreviewMode('books');
		} else {
			redrawPreview();
		}
	};

	createEditorialSegmented<ShelfSpineColorMode>({
		parent: colorModeRow.ctrl,
		value: normalizeShelfSpineColorMode(studio.shelf?.spineColorMode),
		options: [
			{ value: 'palette', label: t('cs_shelf_color_palette') },
			{ value: 'cover', label: t('cs_shelf_color_cover') },
			{ value: 'stripe', label: t('cs_shelf_color_stripe') },
		],
		onChange: (nextMode) => {
			if ((studio.shelf?.spineColorMode as string | undefined) === 'cover_band' && studio.shelf!.coverArtBand === undefined) {
				studio.shelf!.coverArtBand = true;
			}
			studio.shelf!.spineColorMode = nextMode === 'palette' ? undefined : nextMode;
			renderSpineColorDetails();
			redrawPreview();
			saveSilently();
		},
	});
	renderSpineColorDetails();

	// Independent Cover Art Band toggle (works cleanly with Palette, Cover, OR Top Band!)
	const coverBandRow = createTraktRow({
		parent: shelfGroup,
		icon: 'image',
		title: t('cs_shelf_color_cover_band'),
		desc: t('cs_shelf_color_desc_cover_band'),
	});
	createEditorialToggle({
		parent: coverBandRow.ctrl,
		checked: resolveShelfCoverArtBand(studio.shelf),
		onChange: (on) => {
			if ((studio.shelf?.spineColorMode as string | undefined) === 'cover_band') {
				studio.shelf!.spineColorMode = 'cover';
			}
			studio.shelf!.coverArtBand = on ? true : undefined;
			syncBookshelfPreview(false);
			saveSilently();
		},
	});

	// Bookshelf Studio: Material · Spine Finish · Aligned 3-Column Toggle Bar

	const matRow = createTraktRow({
		parent: shelfGroup,
		icon: 'layers',
		title: t('cs_shelf_material'),
	});
	createEditorialSegmented<ShelfMaterial>({
		parent: matRow.ctrl,
		value: normalizeShelfMaterial(studio.shelf?.material),
		options: [
			{ value: 'hairline', label: t('cs_shelf_mat_hairline') },
			{ value: 'walnut', label: t('cs_shelf_mat_walnut') },
			{ value: 'oak', label: t('cs_shelf_mat_oak') },
			{ value: 'slate', label: t('cs_shelf_mat_slate') },
			{ value: 'alcove', label: t('cs_shelf_mat_alcove') },
		],
		onChange: (nextMat) => {
			studio.shelf!.material = nextMat === 'hairline' ? undefined : nextMat;
			syncBookshelfPreview(false);
			saveSilently();
		},
	});

	const finRow = createTraktRow({
		parent: shelfGroup,
		icon: 'sparkles',
		title: t('cs_shelf_finish'),
	});
	createEditorialSegmented<ShelfSpineFinish>({
		parent: finRow.ctrl,
		value: normalizeShelfSpineFinish(studio.shelf?.spineFinish),
		options: [
			{ value: 'matte', label: t('cs_shelf_fin_matte') },
			{ value: 'ribbed', label: t('cs_shelf_fin_ribbed') },
			{ value: 'foil', label: t('cs_shelf_fin_foil') },
			{ value: 'linen', label: t('cs_shelf_fin_linen') },
			{ value: 'mixed', label: t('cs_shelf_fin_mixed') },
		],
		onChange: (nextFin) => {
			studio.shelf!.spineFinish = nextFin === 'matte' ? undefined : nextFin;
			syncBookshelfPreview(true);
			saveSilently();
		},
	});

	// Aligned Toggle Grid (Lean End Book | Shelf Glow | Face-Out Favorites | Horizontal Stacks | Brass Plaques | Cabinet Frame)
	const togglesHost = shelfGroup.createDiv('bc-cs-shelf-toggles-wrap');
	const togglesWrap = togglesHost.createDiv('bc-cs-shelf-toggles');
	const addShelfToggle = (
		labelKey:
			| 'cs_shelf_lean'
			| 'cs_shelf_glow'
			| 'cs_shelf_faceout'
			| 'cs_shelf_stacks'
			| 'cs_shelf_plaques'
			| 'cs_shelf_cabinet',
		checked: boolean,
		booksOnly: boolean,
		onToggle: (on: boolean) => void,
	) => {
		const row = togglesWrap.createDiv('bc-cs-shelf-toggle-row');
		row.createSpan({ text: t(labelKey), cls: 'bc-cs-global-lbl' });
		createEditorialToggle({
			parent: row,
			checked,
			onChange: (on) => {
				onToggle(on);
				syncBookshelfPreview(booksOnly);
				saveSilently();
			},
		});
	};

	addShelfToggle('cs_shelf_lean', Boolean(studio.shelf?.leanEndBook), false, (on) => {
		studio.shelf!.leanEndBook = on ? true : undefined;
	});
	addShelfToggle('cs_shelf_glow', Boolean(studio.shelf?.shelfGlow), false, (on) => {
		studio.shelf!.shelfGlow = on ? true : undefined;
	});
	addShelfToggle('cs_shelf_faceout', Boolean(studio.shelf?.faceOutFavorites), false, (on) => {
		studio.shelf!.faceOutFavorites = on ? true : undefined;
	});
	addShelfToggle('cs_shelf_stacks', Boolean(studio.shelf?.horizontalStacks), false, (on) => {
		studio.shelf!.horizontalStacks = on ? true : undefined;
	});
	addShelfToggle('cs_shelf_plaques', Boolean(studio.shelf?.brassPlaques), false, (on) => {
		studio.shelf!.brassPlaques = on ? true : undefined;
	});
	addShelfToggle('cs_shelf_cabinet', Boolean(studio.shelf?.cabinetFrame), false, (on) => {
		studio.shelf!.cabinetFrame = on ? true : undefined;
	});

	setActiveSection(uiState.activeSection, uiState.activeSection === 'shelf' && uiState.previewMode === 'card');
	redrawPreview();
}
