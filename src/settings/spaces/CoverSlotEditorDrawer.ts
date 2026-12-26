import type {
	CoverSlotClickMode,
	CoverSlotConfig,
	CoverSlotDisplayMode,
	PropertyDescriptor,
	ThemeMode,
} from '../../types';
import { isTransparentColor, TRANSPARENT_COLOR } from '../../core/CoverStudio';
import { HEX_COLOR_RE, isWritableFrontmatterKey } from '../../core/utils';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
	openColorPickerPopover,
} from '../../ui/primitives';
import { renderLucideIconPicker } from './CoverIconPicker';
import { t } from '../../i18n';

export interface CoverSlotEditorPopoverParams {
	host: HTMLElement;
	slot: CoverSlotConfig;
	slotIdx: number;
	desc: PropertyDescriptor | undefined;
	themeMode: ThemeMode;
	onClose?: () => void;
	onSyncChip: () => void;
	onRedrawPreview: () => void;
	onSaveSilently: () => void;
	onJumpToValueVisuals: (propKey: string) => void;
}

const DEFAULT_SLOT_SWATCH = '#627CF4';

/**
 * Frosted-Glass Anchored Cover Badge Slot Popover (Display Mode, Boolean rule,
 * Interactive toggle, 2D Accent / Transparent Color picker, borderless 8-col Lucide
 * Icon grid, and deep-link shortcut to Per-Value Visuals).
 */
export function openCoverSlotEditorPopover(params: CoverSlotEditorPopoverParams): { close: () => void } | null {
	const {
		host,
		slot,
		slotIdx,
		desc,
		themeMode,
		onClose,
		onSyncChip,
		onRedrawPreview,
		onSaveSilently,
		onJumpToValueVisuals,
	} = params;

	const popKey = `cs-slot-pop-${slotIdx}`;
	if (closePopoverForHost(host, popKey)) return null;

	const popHandle = createAnchoredPopover({
		host,
		key: popKey,
		align: 'right',
		width: '336px',
		maxHeight: 480,
		onClose,
	});
	const pop = popHandle.el;
	pop.addClass('bc-cs-slot-pop');

	const isBool = desc?.type === 'boolean';

	// Header: property name + type chip + close ×
	const head = pop.createDiv('bc-cs-se-head');
	const titleL = head.createDiv('bc-cs-se-title');
	titleL.createSpan({ text: slot.property, cls: 'bc-cs-se-prop bc-mono', attr: { title: slot.property } });
	titleL.createSpan({ text: desc?.type ?? 'text', cls: 'bc-cs-type-pill bc-mono' });

	const closeBtn = head.createEl('button', {
		type: 'button',
		cls: 'bc-vs-pop-close',
		attr: { title: t('mob_sheet_close'), 'aria-label': t('mob_sheet_close') },
	});
	createIcon(closeBtn, 'x', 13);
	closeBtn.onclick = () => popHandle.close();

	// Display Mode Segmented Control (Auto | Icon | Both | Text)
	const modeSection = pop.createDiv('bc-cs-sp-block');
	modeSection.createSpan({ text: t('cs_display_mode'), cls: 'bc-cs-se-lbl' });
	createEditorialSegmented<CoverSlotDisplayMode>({
		parent: modeSection,
		fullWidth: true,
		value: slot.mode,
		options: [
			{ value: 'logo_or_text', label: t('cs_mode_auto') },
			{ value: 'logo', label: t('cs_mode_icon_short') },
			{ value: 'icon_text', label: t('cs_mode_both_short') },
			{ value: 'text', label: t('cs_mode_text') },
		],
		onChange: (nextMode) => {
			slot.mode = nextMode;
			onSyncChip();
			onRedrawPreview();
			onSaveSilently();
		},
	});

	// Boolean-specific smart rule: Show only when true
	if (isBool) {
		const boolRow = pop.createDiv('bc-cs-se-row bc-cs-sp-toggle-row');
		boolRow.createSpan({ text: t('cs_only_when_true', { prop: slot.property }), cls: 'bc-cs-se-lbl' });
		createEditorialToggle({
			parent: boolRow,
			checked: slot.onlyWhenTrue !== false,
			onChange: (on) => {
				slot.onlyWhenTrue = on;
				onRedrawPreview();
				onSaveSilently();
			},
		});
	}

	// Opt-in Interactive Cover Action (edit writable YAML properties directly from cover badges)
	const isReadOnlySlot = !isWritableFrontmatterKey(slot.property)
		|| desc?.kind === 'formula'
		|| desc?.kind === 'file'
		|| desc?.kind === 'addon';
	if (isReadOnlySlot) {
		pop.createDiv({ text: t('cs_interactive_formula_ro'), cls: 'bc-cs-se-hint' });
	} else {
		const interRow = pop.createDiv('bc-cs-se-row bc-cs-sp-toggle-row');
		const interLblCol = interRow.createDiv('bc-cs-se-lbl-col');
		interLblCol.createSpan({ text: t('cs_interactive_lbl'), cls: 'bc-cs-se-lbl' });
		interLblCol.createSpan({
			text: isBool ? t('cs_interactive_hint_bool') : t('cs_interactive_hint_val'),
			cls: 'bc-cs-se-sub',
		});

		const clickModeHost = pop.createDiv('bc-cs-sp-click-host');
		const renderClickModeRow = () => {
			clickModeHost.empty();
			const showClickMode = Boolean(slot.interactive) && (desc?.type === 'text' || !desc);
			clickModeHost.classList.toggle('bc-hidden', !showClickMode);
			if (!showClickMode) return;
			const clickRow = clickModeHost.createDiv('bc-cs-se-row');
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
					onSyncChip();
					onSaveSilently();
				},
			});
		};

		createEditorialToggle({
			parent: interRow,
			checked: Boolean(slot.interactive),
			onChange: (on) => {
				slot.interactive = on || undefined;
				if (!on) slot.clickMode = undefined;
				renderClickModeRow();
				onSyncChip();
				onRedrawPreview();
				onSaveSilently();
			},
		});
		renderClickModeRow();
	}

	// Default Icon & Fallback Color (with 2D HSV + Transparent support)
	const styleRow = pop.createDiv('bc-cs-se-row bc-cs-sp-style-row');
	styleRow.createSpan({
		text: isBool ? t('cs_slot_icon_color_bool') : t('cs_slot_icon_color'),
		cls: 'bc-cs-se-lbl',
	});
	const styleActs = styleRow.createDiv('bc-cs-se-acts');

	const swatchBtn = styleActs.createEl('button', {
		type: 'button',
		cls: 'bc-cs-val-color-btn',
		attr: { 'aria-label': t('cs_band_color') },
	});
	const clrReset = styleActs.createEl('button', {
		type: 'button',
		cls: 'bc-cs-mode-chip bc-mono',
		text: t('cs_color_auto'),
	});

	const syncSwatch = () => {
		const isTrans = isTransparentColor(slot.color);
		const hex = !isTrans && slot.color && HEX_COLOR_RE.test(slot.color) ? slot.color : DEFAULT_SLOT_SWATCH;
		swatchBtn.classList.toggle('is-transparent', isTrans);
		swatchBtn.setAttribute(
			'title',
			isTrans
				? `${t('cs_band_color')}: ${t('color_transparent')}`
				: `${t('cs_band_color')}: ${hex.toUpperCase()}`,
		);
		if (isTrans) {
			swatchBtn.dataset.transparent = 'true';
			swatchBtn.setCssProps({ '--bc-val-swatch': '' });
		} else {
			delete swatchBtn.dataset.transparent;
			swatchBtn.setCssProps({ '--bc-val-swatch': hex });
		}
		swatchBtn.dataset.custom = String(Boolean(slot.color));
		clrReset.classList.toggle('bc-hidden', !slot.color);
	};

	swatchBtn.onclick = (ev) => {
		ev.stopPropagation();
		const isTrans = isTransparentColor(slot.color);
		const curHex = !isTrans && slot.color && HEX_COLOR_RE.test(slot.color) ? slot.color : DEFAULT_SLOT_SWATCH;
		openColorPickerPopover({
			host: swatchBtn,
			key: `cs-slot-clr-${slotIdx}`,
			hex: curHex,
			themeMode,
			align: 'right',
			isTransparent: isTrans,
			onLiveChange: (hex) => {
				slot.color = hex;
				syncSwatch();
				onSyncChip();
				onRedrawPreview();
			},
			onCommit: (hex) => {
				slot.color = hex;
				syncSwatch();
				onSyncChip();
				onRedrawPreview();
				onSaveSilently();
			},
			onTransparent: () => {
				slot.color = TRANSPARENT_COLOR;
				syncSwatch();
				onSyncChip();
				onRedrawPreview();
				onSaveSilently();
			},
			onReset: () => {
				slot.color = undefined;
				syncSwatch();
				onSyncChip();
				onRedrawPreview();
				onSaveSilently();
			},
		});
	};

	clrReset.onclick = () => {
		slot.color = undefined;
		syncSwatch();
		onSyncChip();
		onRedrawPreview();
		onSaveSilently();
	};

	syncSwatch();

	// Borderless 8-col searchable Lucide Icon Picker
	renderLucideIconPicker({
		parent: pop,
		value: slot.icon ?? '',
		allowNone: true,
		onSelect: (iconId) => {
			slot.icon = iconId || undefined;
			onSyncChip();
			onRedrawPreview();
			onSaveSilently();
		},
	});

	// Footer deep-link button to Value Visuals tab for this property
	if (!isBool) {
		const jumpFoot = pop.createDiv('bc-cs-se-jump');
		const jumpBtn = jumpFoot.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono bc-cs-sp-jump-btn',
			text: t('cs_edit_prop_values', { prop: slot.property }),
		});
		jumpBtn.onclick = () => {
			popHandle.close();
			onJumpToValueVisuals(slot.property);
		};
	}

	return popHandle;
}
