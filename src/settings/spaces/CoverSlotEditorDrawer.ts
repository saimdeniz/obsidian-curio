import type {
	CoverSlotClickMode,
	CoverSlotConfig,
	CoverSlotDisplayMode,
	PropertyDescriptor,
	ThemeMode,
} from '../../types';
import { isWritableFrontmatterKey } from '../../core/utils';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialColorPicker,
	createEditorialSegmented,
	createEditorialToggle,
} from '../../ui/primitives';
import { renderLucideIconPicker } from './CoverIconPicker';
import { t } from '../../i18n';

export interface CoverSlotEditorDrawerParams {
	host: HTMLElement;
	slot: CoverSlotConfig;
	slotIdx: number;
	desc: PropertyDescriptor | undefined;
	themeMode: ThemeMode;
	onDone: () => void;
	onRefreshCorners: () => void;
	onRefreshEditor: () => void;
	onRedrawPreview: () => void;
	onSaveSilently: () => void;
	onJumpToValueVisuals: (propKey: string) => void;
}

/**
 * Inline Cover Badge Slot Configuration Drawer (Display Mode, Boolean rule, Interactive toggle,
 * 2D Accent Color picker, searchable Lucide Icon picker, and Per-Value Visuals shortcut).
 */
export function renderCoverSlotEditorDrawer(params: CoverSlotEditorDrawerParams): void {
	const {
		host,
		slot,
		slotIdx,
		desc,
		themeMode,
		onDone,
		onRefreshCorners,
		onRefreshEditor,
		onRedrawPreview,
		onSaveSilently,
		onJumpToValueVisuals,
	} = params;

	const isBool = desc?.type === 'boolean';
	const box = host.createDiv('bc-cs-slot-editor');
	const head = box.createDiv('bc-cs-se-head');
	const titleL = head.createDiv('bc-cs-se-title');
	titleL.createSpan({ text: slot.property, cls: 'bc-mono' });
	titleL.createSpan({ text: desc?.type ?? 'text', cls: 'bc-cs-type-pill bc-mono' });

	const doneBtn = head.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono',
		text: t('done'),
	});
	doneBtn.onclick = onDone;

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
			onRefreshCorners();
			onRedrawPreview();
			onSaveSilently();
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
				onRefreshCorners();
				onRefreshEditor();
				onSaveSilently();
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
					onRefreshCorners();
					onSaveSilently();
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
		const popKey = `cs-slot-clr-${slotIdx}`;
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
			themeMode,
			onLiveChange: (hex) => {
				slot.color = hex;
				swatchBtn.style.setProperty('--bc-val-swatch', hex);
				swatchBtn.dataset.custom = 'true';
				onRefreshCorners();
				onRedrawPreview();
			},
			onCommit: (hex) => {
				slot.color = hex;
				swatchBtn.style.setProperty('--bc-val-swatch', hex);
				swatchBtn.dataset.custom = 'true';
				onRefreshCorners();
				onRedrawPreview();
				onSaveSilently();
			},
		});
		const foot = pop.createDiv('bc-sec-color-foot');
		const resetBtn = foot.createEl('button', { type: 'button', text: t('cs_color_auto'), cls: 'bc-btn bc-btn-ghost bc-mono' });
		resetBtn.onclick = () => {
			slot.color = undefined;
			close();
			onRefreshCorners();
			onRefreshEditor();
			onRedrawPreview();
			onSaveSilently();
		};
	};

	if (slot.color) {
		const clrReset = styleActs.createEl('button', { type: 'button', cls: 'bc-cs-mode-chip bc-mono', text: t('cs_color_auto') });
		clrReset.onclick = () => {
			slot.color = undefined;
			onRefreshCorners();
			onRefreshEditor();
			onRedrawPreview();
			onSaveSilently();
		};
	}

	// Inline searchable Lucide Icon Picker for this slot
	renderLucideIconPicker({
		parent: box,
		value: slot.icon ?? '',
		onSelect: (iconId) => {
			slot.icon = iconId || undefined;
			onRefreshCorners();
			onRefreshEditor();
			onRedrawPreview();
			onSaveSilently();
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
		jumpBtn.onclick = () => onJumpToValueVisuals(slot.property);
	}
}
