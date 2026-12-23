import { type App } from 'obsidian';
import type {
	CoverBadgeSize,
	CoverMultiValueStyle,
	CurioSettings,
	CoverCornerDirection,
	CoverSlotClickMode,
	CoverSlotConfig,
	CoverSlotDisplayMode,
	CoverSlotPosition,
	CoverStudioConfig,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	contrastInkForHex,
	normalizeCoverBadgeSize,
	normalizeCoverMultiValueMax,
	normalizeCoverMultiValueStyle,
	resolveStripeBrand,
} from '../../core/CoverStudio';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { isWritableFrontmatterKey } from '../../core/utils';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialColorPicker,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
} from '../../ui/primitives';
import { renderLucideIconPicker } from './CoverIconPicker';
import { renderCoverValueVisualsPanel } from './CoverValueVisualsPanel';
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

type PreviewMode = 'card' | 'box' | 'spine';
type PreviewCardWidth = 'compact' | 'default' | 'wide';

interface AppearanceUIState {
	previewMode: PreviewMode;
	previewWidth: PreviewCardWidth;
	sampleCycle: number;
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

function firstValStr(raw: unknown): string {
	if (raw === null || raw === undefined) return '';
	const v: unknown = Array.isArray(raw) ? raw[0] : raw;
	if (typeof v === 'string') return v.replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	return '';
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
 * 1. Draggable Cover Corner Badges + click-to-configure inline Badge Settings (Lucide icons, Boolean rules, 4 modes)
 * 2. Property-First Value Visuals (real vault values per property -> Lucide icon, PNG/SVG upload, 2D color, Hide)
 * 3. Dynamic Cover Progress Bar (local DOM toggle, zero page reload)
 * 4. Clean Shelf Property Bindings (no redundant Books/Spines/Boxes mode switcher — already in Library view config!)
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
		...schema.filter(p => (p.kind === 'note' || p.kind === 'formula') && p.type === 'number').map(p => ({ value: p.key, label: p.key })),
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

	/** Resolves realistic non-empty sample values from the Space's notes so Live Preview always illustrates every active badge. */
	const samplePoolForProp = (prop: string): string[] => {
		const seen: string[] = [];
		const seenSet = new Set<string>();
		const styledHits: string[] = [];
		const propPrefix = `${prop.trim().toLowerCase()}::`;

		const pushVal = (s: string) => {
			const clean = s.trim();
			const low = clean.toLowerCase();
			if (!clean || seenSet.has(low)) return;
			seenSet.add(low);
			seen.push(clean);
		};

		for (const rec of baseRecords.slice(0, 180)) {
			const raw = rec.fields[prop];
			const items = Array.isArray(raw) ? raw : [raw];
			for (const it of items) {
				const s = firstValStr(it);
				if (!s) continue;
				const low = s.toLowerCase();
				const hasStyle = Boolean(
					studio.valueStyles?.[`${propPrefix}${low}`]
					|| studio.logoMappings?.[low]
					|| studio.valueColors?.[low],
				);
				if (hasStyle && !styledHits.includes(s)) styledHits.push(s);
				pushVal(s);
			}
			if (seen.length >= 16) break;
		}
		for (const fullK of Object.keys(studio.valueStyles ?? {})) {
			if (fullK.startsWith(propPrefix)) pushVal(fullK.slice(propPrefix.length));
		}
		return styledHits.length ? [...styledHits, ...seen.filter(v => !styledHits.includes(v))] : seen;
	};

	const sampleValueForProp = (prop: string, offset = 0): { val: string; isBool: boolean } => {
		const desc = propByKey.get(prop);
		if (desc?.type === 'boolean') return { val: 'true', isBool: true };
		const pool = samplePoolForProp(prop);
		if (pool.length) {
			return { val: pool[(uiState.sampleCycle + offset) % pool.length], isBool: false };
		}
		return { val: desc?.type === 'number' ? '9.5' : prop, isBool: false };
	};

	const buildPreviewOverrides = (): Record<string, { vals: string[]; isBool: boolean }> => {
		const out: Record<string, { vals: string[]; isBool: boolean }> = {};
		for (const s of studio.slots ?? []) {
			if (!s.property || out[s.property]) continue;
			const desc = propByKey.get(s.property);
			if (desc?.type === 'boolean') {
				out[s.property] = { vals: ['true'], isBool: true };
				continue;
			}
			const pool = samplePoolForProp(s.property);
			const isMultiProp = desc?.type === 'list'
				|| baseRecords.slice(0, 120).some(r => Array.isArray(r.fields[s.property]) && (r.fields[s.property] as unknown[]).length > 1);
			if (isMultiProp && pool.length >= 2) {
				const count = Math.min(4, pool.length);
				const rotated: string[] = [];
				for (let i = 0; i < count; i++) {
					rotated.push(pool[(uiState.sampleCycle + i) % pool.length]);
				}
				out[s.property] = { vals: rotated, isBool: false };
			} else {
				const sample = sampleValueForProp(s.property);
				out[s.property] = { vals: [sample.val], isBool: sample.isBool };
			}
		}
		return out;
	};

	// ── 2-Column Studio Layout: Left = Controls, Right = Sticky 0ms Live Preview ──
	const layout = cardBody.createDiv('bc-cs-studio-layout');
	const controlsCol = layout.createDiv('bc-cs-studio-controls');
	const previewAside = layout.createDiv('bc-cs-studio-preview');

	const previewCard = previewAside.createDiv('bc-cs-prev-box');
	const prevTop = previewCard.createDiv('bc-cs-prev-head');
	prevTop.createSpan({ text: t('cs_live_preview').toUpperCase(), cls: 'bc-cs-slot-lbl bc-mono' });
	const prevHeadActs = prevTop.createDiv('bc-cs-prev-head-acts');
	const prevWidthBtn = prevHeadActs.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-cs-dir-btn bc-mono',
		attr: { title: t('cs_prev_size_toggle') },
	});
	const syncPrevWidthBtn = () => {
		prevWidthBtn.setText(uiState.previewWidth === 'compact' ? 'S' : uiState.previewWidth === 'wide' ? 'L' : 'M');
	};
	syncPrevWidthBtn();
	prevWidthBtn.onclick = () => {
		uiState.previewWidth = uiState.previewWidth === 'default'
			? 'compact'
			: uiState.previewWidth === 'compact'
				? 'wide'
				: 'default';
		syncPrevWidthBtn();
		redrawPreview();
	};
	const cycleBtn = prevHeadActs.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-btn-icon',
		attr: { title: t('cs_cycle_sample') },
	});
	createIcon(cycleBtn, 'refresh-cw', 12);
	cycleBtn.onclick = () => {
		uiState.sampleCycle++;
		redrawPreview();
	};

	const prevModeHost = previewCard.createDiv();
	const prevStage = previewCard.createDiv('bc-cs-prev-stage');
	const prevCaption = previewCard.createDiv('bc-cs-prev-caption bc-mono');

	const renderSyntheticArt = (host: HTMLElement, title: string, hueIdx: number) => {
		const art = host.createDiv('bc-cs-synth-art');
		art.dataset.tone = String(hueIdx % 4);
		art.createDiv({ text: title.slice(0, 2).toUpperCase(), cls: 'bc-cs-synth-mono bc-display' });
		art.createDiv({ text: activeSpace.name.toUpperCase(), cls: 'bc-cs-synth-sub bc-mono' });
	};

	const renderSyntheticProgress = (host: HTMLElement) => {
		if (!studio.progress?.enabled) return;
		const barWrap = host.createDiv('bc-cs-prog-wrap');
		const track = barWrap.createDiv('bc-cs-prog-track');
		track.createDiv('bc-cs-prog-fill is-demo');
		if (studio.progress.showLabel !== false) {
			barWrap.createSpan({ text: '68%', cls: 'bc-cs-prog-lbl bc-mono' });
		}
	};

	const redrawPreview = () => {
		prevStage.empty();
		const stripeProp = studio.shelf?.stripeProperty?.trim() || '';
		const overrides = buildPreviewOverrides();
		const demoTitles = ['Chronicle I', 'Odyssey', 'Vanguard', 'Solstice'];
		const mainTitle = demoTitles[uiState.sampleCycle % demoTitles.length];
		const stripeSample = stripeProp ? sampleValueForProp(stripeProp).val : '';
		prevCaption.setText(stripeSample ? `${mainTitle} · ${stripeSample}` : mainTitle);

		if (uiState.previewMode === 'spine') {
			const shelfWrap = prevStage.createDiv('bc-cs-prev-spines');
			for (let i = 0; i < 4; i++) {
				const sVal = stripeProp ? sampleValueForProp(stripeProp, i).val : demoTitles[i];
				const sBrand = resolveStripeBrand(sVal, studio, spaceIndex, stripeProp || undefined);
				const gSpine = shelfWrap.createDiv('bc-game-spine bc-cs-prev-spine-el');
				gSpine.style.setProperty('--bc-band-bg', sBrand.color);
				gSpine.style.setProperty('--bc-band-ink', sBrand.ink);
				const topBand = gSpine.createDiv('bc-game-spine-band bc-mono');
				if (sBrand.logo?.kind === 'image') {
					topBand.createEl('img', { cls: 'bc-shelf-spine-logo', attr: { loading: 'lazy', decoding: 'async', alt: sBrand.logo.label, src: sBrand.logo.src } });
				} else if (sBrand.logo?.kind === 'icon') {
					createIcon(topBand, sBrand.logo.icon, 13);
				} else {
					topBand.setText(sBrand.short || '•');
				}
				const mid = gSpine.createDiv('bc-game-spine-body');
				mid.createSpan({ text: demoTitles[i], cls: 'bc-spine-title' });
				gSpine.createDiv('bc-game-spine-foot');
			}
			return;
		}

		const widthCls = uiState.previewWidth === 'compact'
			? ' is-prev-compact'
			: uiState.previewWidth === 'wide'
				? ' is-prev-wide'
				: '';

		if (uiState.previewMode === 'box') {
			const brand = stripeSample ? resolveStripeBrand(stripeSample, studio, spaceIndex, stripeProp) : null;
			const box = prevStage.createDiv(`bc-game-box bc-cs-prev-card-el${widthCls}`);
			if (stripeSample && brand) {
				const hdr = box.createDiv('bc-game-box-hdr bc-mono');
				hdr.style.setProperty('--bc-band-bg', brand.color);
				hdr.style.setProperty('--bc-band-ink', brand.ink);
				if (brand.logo?.kind === 'image') {
					hdr.createEl('img', { cls: 'bc-shelf-box-logo', attr: { loading: 'lazy', decoding: 'async', alt: brand.logo.label, src: brand.logo.src } });
				} else if (brand.logo?.kind === 'icon') {
					createIcon(hdr, brand.logo.icon, 12);
				}
				hdr.createSpan({ text: stripeSample });
			}
			const cover = box.createDiv('bc-game-box-cover');
			renderSyntheticArt(cover, mainTitle, uiState.sampleCycle);
			renderCoverStudioOverlays(cover, null, activeSpace, spaceIndex, overrides, undefined, true);
			renderSyntheticProgress(cover);
			box.createDiv({ text: mainTitle, cls: 'bc-game-box-title' });
			return;
		}

		// Standard Card Preview
		const card = prevStage.createDiv(`bc-rat-card bc-cs-prev-card-el${widthCls}`);
		const media = card.createDiv('bc-rat-media bc-card-media');
		renderSyntheticArt(media, mainTitle, uiState.sampleCycle);
		renderCoverStudioOverlays(media, null, activeSpace, spaceIndex, overrides, undefined, true);
		renderSyntheticProgress(media);
		const body = card.createDiv('bc-rat-card-body');
		body.createDiv({ text: mainTitle, cls: 'bc-rat-card-title' });
	};

	createEditorialSegmented<PreviewMode>({
		parent: prevModeHost,
		fullWidth: true,
		value: uiState.previewMode,
		options: [
			{ value: 'card', label: t('cs_prev_card') },
			{ value: 'box', label: t('cs_shelf_box_short') },
			{ value: 'spine', label: t('cs_shelf_spine_short') },
		],
		onChange: (next) => {
			uiState.previewMode = next;
			redrawPreview();
		},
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
		const desc = propByKey.get(slot.property);
		const isBool = desc?.type === 'boolean';

		const box = slotEditorHost.createDiv('bc-cs-slot-editor');
		const head = box.createDiv('bc-cs-se-head');
		const titleL = head.createDiv('bc-cs-se-title');
		titleL.createSpan({ text: slot.property, cls: 'bc-mono' });
		titleL.createSpan({ text: desc?.type ?? 'text', cls: 'bc-cs-type-pill bc-mono' });

		const doneBtn = head.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono',
			text: t('done'),
		});
		doneBtn.onclick = () => {
			uiState.selectedSlotIdx = null;
			renderCorners();
			renderSlotEditor();
		};

		// Display Mode Segmented Control (Auto | Icon/Logo | Icon+Text | Text)
		const modeRow = box.createDiv('bc-cs-se-row');
		modeRow.createSpan({ text: t('cs_display_mode'), cls: 'bc-cs-se-lbl' });
		createEditorialSegmented<CoverSlotDisplayMode>({
			parent: modeRow,
			value: slot.mode,
			options: [
				{ value: 'logo_or_text', label: t('cs_mode_auto') },
				{ value: 'logo', label: t('cs_mode_icon_logo') },
				{ value: 'icon_text', label: t('cs_mode_icon_text') },
				{ value: 'text', label: t('cs_mode_text') },
			],
			onChange: (nextMode) => {
				slot.mode = nextMode;
				renderCorners();
				redrawPreview();
				saveSilently();
			},
		});

		// Boolean-specific smart rule: Show only when true
		if (isBool) {
			const boolRow = box.createDiv('bc-cs-se-row');
			boolRow.createSpan({ text: t('cs_only_when_true', { prop: slot.property }), cls: 'bc-cs-se-lbl' });
			createEditorialToggle({
				parent: boolRow,
				checked: slot.onlyWhenTrue !== false,
				onChange: (on) => {
					slot.onlyWhenTrue = on;
					redrawPreview();
					saveSilently();
				},
			});
		}

		// Opt-in Interactive Cover Action (edit writable YAML properties directly from cover badges)
		const isReadOnlySlot = !isWritableFrontmatterKey(slot.property)
			|| desc?.kind === 'formula'
			|| desc?.kind === 'file'
			|| desc?.kind === 'addon';
		if (isReadOnlySlot) {
			box.createDiv({ text: t('cs_interactive_formula_ro'), cls: 'bc-cs-se-hint' });
		} else {
			const interRow = box.createDiv('bc-cs-se-row');
			const interLblCol = interRow.createDiv('bc-cs-se-lbl-col');
			interLblCol.createSpan({ text: t('cs_interactive_lbl'), cls: 'bc-cs-se-lbl' });
			interLblCol.createSpan({
				text: isBool ? t('cs_interactive_hint_bool') : t('cs_interactive_hint_val'),
				cls: 'bc-cs-se-sub',
			});
			createEditorialToggle({
				parent: interRow,
				checked: Boolean(slot.interactive),
				onChange: (on) => {
					slot.interactive = on || undefined;
					if (!on) slot.clickMode = undefined;
					renderCorners();
					renderSlotEditor();
					saveSilently();
				},
			});

			if (slot.interactive && (desc?.type === 'text' || !desc)) {
				const clickRow = box.createDiv('bc-cs-se-row');
				clickRow.createSpan({ text: t('cs_click_mode'), cls: 'bc-cs-se-lbl' });
				createEditorialSegmented<CoverSlotClickMode>({
					parent: clickRow,
					value: slot.clickMode ?? 'popover',
					options: [
						{ value: 'popover', label: t('cs_click_popover') },
						{ value: 'cycle', label: t('cs_click_cycle') },
					],
					onChange: (nextClickMode) => {
						slot.clickMode = nextClickMode === 'popover' ? undefined : nextClickMode;
						renderCorners();
						saveSilently();
					},
				});
			}
		}

		// Slot Icon + 2D Accent Color
		const styleRow = box.createDiv('bc-cs-se-row');
		styleRow.createSpan({ text: isBool ? t('cs_slot_icon_color_bool') : t('cs_slot_icon_color'), cls: 'bc-cs-se-lbl' });
		const styleActs = styleRow.createDiv('bc-cs-se-acts');

		const swatchBtn = styleActs.createEl('button', {
			type: 'button',
			cls: 'bc-cs-val-color-btn',
			attr: { title: t('cs_band_color') },
		});
		swatchBtn.style.setProperty('--bc-val-swatch', slot.color || '#627CF4');
		swatchBtn.dataset.custom = String(Boolean(slot.color));
		swatchBtn.onclick = (ev) => {
			ev.stopPropagation();
			const popKey = `cs-slot-clr-${idx}`;
			if (closePopoverForHost(swatchBtn, popKey)) return;
			const { el: pop, close } = createAnchoredPopover({
				host: swatchBtn,
				key: popKey,
				align: 'right',
				width: '280px',
			});
			pop.addClass('bc-sec-color-pop');
			createEditorialColorPicker({
				parent: pop,
				hex: slot.color || '#627CF4',
				themeMode: settings.themeMode,
				onLiveChange: (hex) => {
					slot.color = hex;
					swatchBtn.style.setProperty('--bc-val-swatch', hex);
					swatchBtn.dataset.custom = 'true';
					renderCorners();
					redrawPreview();
				},
				onCommit: (hex) => {
					slot.color = hex;
					swatchBtn.style.setProperty('--bc-val-swatch', hex);
					swatchBtn.dataset.custom = 'true';
					renderCorners();
					redrawPreview();
					saveSilently();
				},
			});
			const foot = pop.createDiv('bc-sec-color-foot');
			const resetBtn = foot.createEl('button', { type: 'button', text: t('cs_color_auto'), cls: 'bc-btn bc-btn-ghost bc-mono' });
			resetBtn.onclick = () => {
				slot.color = undefined;
				close();
				renderCorners();
				renderSlotEditor();
				redrawPreview();
				saveSilently();
			};
		};

		if (slot.color) {
			const clrReset = styleActs.createEl('button', { type: 'button', cls: 'bc-cs-mode-chip bc-mono', text: t('cs_color_auto') });
			clrReset.onclick = () => {
				slot.color = undefined;
				renderCorners();
				renderSlotEditor();
				redrawPreview();
				saveSilently();
			};
		}

		// Inline searchable Lucide Icon Picker for this slot
		renderLucideIconPicker({
			parent: box,
			value: slot.icon ?? '',
			onSelect: (iconId) => {
				slot.icon = iconId || undefined;
				renderCorners();
				renderSlotEditor();
				redrawPreview();
				saveSilently();
			},
		});

		// Shortcut to edit per-value visuals for non-boolean properties
		if (!isBool) {
			const jumpRow = box.createDiv('bc-cs-se-row bc-cs-se-jump');
			jumpRow.createSpan({ text: t('cs_per_val_hint'), cls: 'bc-cs-se-lbl' });
			const jumpBtn = jumpRow.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-mono',
				text: t('cs_edit_prop_values', { prop: slot.property }),
			});
			jumpBtn.onclick = () => vvHandle?.setProperty(slot.property);
		}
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

	redrawPreview();
}
