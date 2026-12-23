import { closePopoverForHost, createAnchoredPopover } from './Popover';
import { createEditorialSegmented, type SegmentedOption } from './Segmented';
import { createEditorialSlider } from './Slider';
import { createEditorialToggle } from './Toggle';
import { t } from '../../i18n';

export interface PosterDisplaySettings {
	cardSize: number;
	imageFit: 'cover' | 'contain';
	aspectRatio: number;
}

export interface PosterSliderOptions {
	label?: string;
	min?: number;
	max?: number;
	step?: number;
	unit?: string;
	formatValue?: (val: number) => string;
}

export interface PosterLayoutModeOptions<L extends string = string> {
	label?: string;
	value: L;
	options: SegmentedOption<L>[];
	closeOnChange?: boolean;
	onChange: (layout: L) => void | Promise<void>;
}

export interface PosterToggleOption {
	label: string;
	checked: boolean;
	ariaLabel?: string;
	onChange: (checked: boolean) => void | Promise<void>;
}

export interface PosterDisplayPopoverOptions<L extends string = string> {
	host: HTMLElement;
	key?: string;
	align?: 'left' | 'right';
	width?: string;
	/** Current resolved poster display settings. */
	value: PosterDisplaySettings;
	/** Optional layout switcher rendered at top (e.g. Ledger/Posters, Feed/Grid). */
	layoutMode?: PosterLayoutModeOptions<L>;
	/** Set `false` to hide poster-specific controls (cardSize / imageFit / aspectRatio). Default: `true`. */
	showPosterControls?: boolean;
	/** Card Size slider configuration, or `false` to omit. */
	cardSize?: PosterSliderOptions | false;
	/** Image Fit segmented control (`cover` | `contain`), or `false` to omit. */
	imageFit?: {
		label?: string;
		coverLabel?: string;
		containLabel?: string;
	} | false;
	/** Aspect Ratio slider configuration, or `false` to omit. */
	aspectRatio?: PosterSliderOptions | false;
	/** Optional Show Title toggle row. */
	showTitle?: PosterToggleOption;
	/** Optional Show Subtitle toggle row. */
	showSubtitle?: PosterToggleOption;
	/** Optional extra toggle rows (e.g. Show Covers). */
	extraToggles?: PosterToggleOption[];
	/** Live callback fired during slider dragging and on every control change. */
	onInput?: (next: PosterDisplaySettings) => void;
	/** Persist/commit callback fired on slider `change` or segmented `onChange`. */
	onChange?: (next: PosterDisplaySettings) => void | Promise<void>;
	/** Optional Reset-to-default action button at the bottom of the popover. */
	resetToDefault?: {
		label?: string;
		visible: boolean;
		onReset: () => void | Promise<void>;
	};
}

export interface PosterDisplayVarNames {
	width?: string;
	ratio?: string;
	aspect?: string;
	fit?: string;
}

/**
 * Applies live CSS custom properties for poster grids (`--bc-${prefix}-card-w`,
 * `--bc-${prefix}-ratio`, `--bc-${prefix}-aspect`, and `--bc-${prefix}-fit`)
 * for zero-rerender 60fps slider updates.
 */
export function applyPosterDisplayVars(
	el: HTMLElement,
	prefix: string,
	cfg: PosterDisplaySettings,
	varNames?: PosterDisplayVarNames,
): void {
	const safeRatio = cfg.aspectRatio > 0 && Number.isFinite(cfg.aspectRatio)
		? (1 / cfg.aspectRatio).toFixed(4)
		: '0.6667';
	const widthVar = varNames?.width ?? `--bc-${prefix}-card-w`;
	const ratioVar = varNames?.ratio ?? `--bc-${prefix}-ratio`;
	const fitVar = varNames?.fit ?? `--bc-${prefix}-fit`;

	el.style.setProperty(widthVar, `${cfg.cardSize}px`);
	el.style.setProperty(ratioVar, safeRatio);
	if (!varNames?.ratio || varNames?.aspect) {
		el.style.setProperty(varNames?.aspect ?? `--bc-${prefix}-aspect`, safeRatio);
	}
	el.style.setProperty(fitVar, cfg.imageFit);
}

function appendToggleRow(parent: HTMLElement, cfg: PosterToggleOption): void {
	const row = parent.createDiv();
	row.classList.add('bc-s-148');
	const lbl = row.createSpan({ text: cfg.label, cls: 'bc-cal-side-lbl bc-mono' });
	lbl.classList.add('bc-u-mb-0');
	createEditorialToggle({
		parent: row,
		checked: cfg.checked,
		ariaLabel: cfg.ariaLabel ?? cfg.label,
		onChange: (checked) => {
			void cfg.onChange(checked);
		},
	});
}

/**
 * Unified Display Settings Popover supporting optional Layout switcher, Card Size slider,
 * Image Fit segmented control, Aspect Ratio slider, Show Title / Show Subtitle / extra toggles,
 * and Reset-to-default button.
 */
export function openPosterDisplayPopover<L extends string = string>(
	opts: PosterDisplayPopoverOptions<L>,
): { el: HTMLElement; close: () => void } | null {
	const {
		host,
		key,
		align = 'right',
		width = '260px',
		value,
		layoutMode,
		showPosterControls = true,
		cardSize,
		imageFit,
		aspectRatio,
		showTitle,
		showSubtitle,
		extraToggles,
		onInput,
		onChange,
		resetToDefault,
	} = opts;

	if (closePopoverForHost(host, key)) return null;
	const pop = createAnchoredPopover({ host, key, align, width });
	const pad = pop.el.createDiv();
	pad.classList.add('bc-s-149');

	const state: PosterDisplaySettings = {
		cardSize: value.cardSize,
		imageFit: value.imageFit,
		aspectRatio: value.aspectRatio,
	};

	let resetBtn: HTMLButtonElement | null = null;
	const revealReset = () => {
		if (resetBtn) resetBtn.classList.remove('bc-hidden');
	};

	if (layoutMode) {
		const layLbl = pad.createDiv({
			text: layoutMode.label ?? t('base_layout'),
			cls: 'bc-cal-side-lbl bc-mono',
		});
		layLbl.classList.add('bc-u-mb-0');
		createEditorialSegmented<L>({
			parent: pad,
			fullWidth: true,
			value: layoutMode.value,
			options: layoutMode.options,
			onChange: async (nextLayout) => {
				if (layoutMode.closeOnChange) pop.close();
				await layoutMode.onChange(nextLayout);
			},
		});
	}

	if (showPosterControls) {
		if (cardSize !== false) {
			const unit = cardSize?.unit ?? 'px';
			createEditorialSlider({
				parent: pad,
				label: cardSize?.label ?? t('base_card_size'),
				value: state.cardSize,
				min: cardSize?.min ?? 100,
				max: cardSize?.max ?? 240,
				step: cardSize?.step ?? 4,
				formatValue: cardSize?.formatValue ?? ((v) => `${v}${unit}`),
				onInput: (v) => {
					state.cardSize = v;
					revealReset();
					onInput?.({ ...state });
				},
				onChange: async (v) => {
					state.cardSize = v;
					revealReset();
					onInput?.({ ...state });
					await onChange?.({ ...state });
				},
			});
		}

		if (imageFit !== false) {
			const fitLbl = pad.createDiv({
				text: imageFit?.label ?? t('base_image_fit'),
				cls: 'bc-cal-side-lbl bc-mono',
			});
			fitLbl.classList.add('bc-u-mb-0');
			createEditorialSegmented<'cover' | 'contain'>({
				parent: pad,
				fullWidth: true,
				value: state.imageFit,
				options: [
					{ value: 'cover',   label: imageFit?.coverLabel ?? t('base_fit_cover') },
					{ value: 'contain', label: imageFit?.containLabel ?? t('base_fit_contain') },
				],
				onChange: async (fit) => {
					state.imageFit = fit;
					revealReset();
					onInput?.({ ...state });
					await onChange?.({ ...state });
				},
			});
		}

		if (aspectRatio !== false) {
			const arMin = aspectRatio?.min ?? 0.6;
			const arMax = aspectRatio?.max ?? 2.0;
			const arStep = aspectRatio?.step ?? 0.05;
			const arUnit = aspectRatio?.unit ?? '';
			createEditorialSlider({
				parent: pad,
				label: aspectRatio?.label ?? t('base_aspect_ratio'),
				value: state.aspectRatio,
				min: arMin,
				max: arMax,
				step: arStep,
				formatValue: aspectRatio?.formatValue ?? ((v) => `${v.toFixed(2)}${arUnit}`),
				onInput: (v) => {
					state.aspectRatio = Math.round(v * 100) / 100;
					revealReset();
					onInput?.({ ...state });
				},
				onChange: async (v) => {
					state.aspectRatio = Math.round(v * 100) / 100;
					revealReset();
					onInput?.({ ...state });
					await onChange?.({ ...state });
				},
			});
		}
	}

	if (showTitle) appendToggleRow(pad, showTitle);
	if (showSubtitle) appendToggleRow(pad, showSubtitle);
	if (extraToggles?.length) {
		for (const toggle of extraToggles) {
			appendToggleRow(pad, toggle);
		}
	}

	if (resetToDefault) {
		resetBtn = pad.createEl('button', {
			type: 'button',
			text: resetToDefault.label ?? t('hist_display_reset'),
			cls: 'bc-btn bc-btn-ghost bc-mono',
		});
		if (!resetToDefault.visible) {
			resetBtn.classList.add('bc-hidden');
		}
		resetBtn.onclick = async () => {
			await resetToDefault.onReset();
			pop.close();
		};
	}

	return pop;
}
