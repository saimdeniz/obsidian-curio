import { closePopoverForHost, createAnchoredPopover } from './Popover';
import { createEditorialDropdown, type DropdownOption } from './Dropdown';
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

export interface PosterCardSizeRange {
	min: number;
	max: number;
	step?: number;
	defaultVal: number;
}

export interface PosterLayoutControlPatch {
	value: PosterDisplaySettings;
	cardSizeRange?: PosterCardSizeRange;
	cardSize?: PosterSliderOptions | false;
	aspectRatio?: PosterSliderOptions | false;
	showPosterControls?: boolean;
	resetVisible?: boolean;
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

export interface PosterSegmentedOption {
	label: string;
	value: string;
	options: SegmentedOption<string>[];
	onChange: (val: string) => void | Promise<void>;
}

export interface PosterDropdownOption {
	label: string;
	value: string;
	options: DropdownOption<string>[];
	mono?: boolean;
	onChange: (val: string) => void | Promise<void>;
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
	/** Optional explicit range & default for the Card Size slider (overrides min/max/step on `cardSize`). */
	cardSizeRange?: PosterCardSizeRange;
	/** Optional resolver invoked when `layoutMode` switches in-place to refresh sliders for the active layout. */
	resolveForLayout?: (layout: L) => PosterLayoutControlPatch;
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
	/** Optional extra segmented controls (e.g. Row density). */
	extraSegmented?: PosterSegmentedOption[];
	/** Optional extra dropdown controls (e.g. Sort order, Min item count). */
	extraDropdowns?: PosterDropdownOption[];
	/** Optional extra toggle rows (e.g. Show Covers). */
	extraToggles?: PosterToggleOption[];
	/** Live callback fired during slider dragging and on every control change. */
	onInput?: (next: PosterDisplaySettings) => void;
	/** Alias for `onInput`, fired live during slider dragging and on every control change. */
	onLiveChange?: (next: PosterDisplaySettings) => void;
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
		cardSizeRange,
		resolveForLayout,
		imageFit,
		aspectRatio,
		showTitle,
		showSubtitle,
		extraSegmented,
		extraDropdowns,
		extraToggles,
		onInput,
		onLiveChange,
		onChange,
		resetToDefault,
	} = opts;

	if (closePopoverForHost(host, key)) return null;
	const pop = createAnchoredPopover({ host, key, align, width });
	const pad = pop.el.createDiv();
	pad.classList.add('bc-s-149');

	const emitLive = (next: PosterDisplaySettings) => {
		onInput?.(next);
		onLiveChange?.(next);
	};

	const controlsHost = pad.createDiv('bc-poster-display-controls');

	const renderControls = (patch: PosterLayoutControlPatch) => {
		controlsHost.empty();
		const activeShowPoster = patch.showPosterControls ?? showPosterControls;
		const activeCardSize = patch.cardSize !== undefined ? patch.cardSize : cardSize;
		const activeRange = patch.cardSizeRange ?? cardSizeRange;
		const activeAspectRatio = patch.aspectRatio !== undefined ? patch.aspectRatio : aspectRatio;

		const sizeMin = activeRange?.min ?? (activeCardSize !== false ? (activeCardSize?.min ?? 100) : 100);
		const sizeMax = activeRange?.max ?? (activeCardSize !== false ? (activeCardSize?.max ?? 240) : 240);
		const sizeStep = activeRange?.step ?? (activeCardSize !== false ? (activeCardSize?.step ?? 4) : 4);
		const rawCardSize = Number.isFinite(patch.value.cardSize)
			? patch.value.cardSize
			: (activeRange?.defaultVal ?? sizeMin);

		const state: PosterDisplaySettings = {
			cardSize: Math.min(sizeMax, Math.max(sizeMin, rawCardSize)),
			imageFit: patch.value.imageFit,
			aspectRatio: patch.value.aspectRatio,
		};

		let resetBtn: HTMLButtonElement | null = null;
		const revealReset = () => {
			if (resetBtn) resetBtn.classList.remove('bc-hidden');
		};

		if (activeShowPoster) {
			if (activeCardSize !== false) {
				const unit = activeCardSize?.unit ?? 'px';
				createEditorialSlider({
					parent: controlsHost,
					label: activeCardSize?.label ?? t('base_card_size'),
					value: state.cardSize,
					min: sizeMin,
					max: sizeMax,
					step: sizeStep,
					formatValue: activeCardSize?.formatValue ?? ((v) => `${v}${unit}`),
					onInput: (v) => {
						state.cardSize = v;
						revealReset();
						emitLive({ ...state });
					},
					onChange: async (v) => {
						state.cardSize = v;
						revealReset();
						emitLive({ ...state });
						await onChange?.({ ...state });
					},
				});
			}

			if (imageFit !== false) {
				const fitLbl = controlsHost.createDiv({
					text: imageFit?.label ?? t('base_image_fit'),
					cls: 'bc-cal-side-lbl bc-mono',
				});
				fitLbl.classList.add('bc-u-mb-0');
				createEditorialSegmented<'cover' | 'contain'>({
					parent: controlsHost,
					fullWidth: true,
					value: state.imageFit,
					options: [
						{ value: 'cover',   label: imageFit?.coverLabel ?? t('base_fit_cover') },
						{ value: 'contain', label: imageFit?.containLabel ?? t('base_fit_contain') },
					],
					onChange: async (fit) => {
						state.imageFit = fit;
						revealReset();
						emitLive({ ...state });
						await onChange?.({ ...state });
					},
				});
			}

			if (activeAspectRatio !== false) {
				const arMin = activeAspectRatio?.min ?? 0.6;
				const arMax = activeAspectRatio?.max ?? 2.0;
				const arStep = activeAspectRatio?.step ?? 0.05;
				const arUnit = activeAspectRatio?.unit ?? '';
				createEditorialSlider({
					parent: controlsHost,
					label: activeAspectRatio?.label ?? t('base_aspect_ratio'),
					value: state.aspectRatio,
					min: arMin,
					max: arMax,
					step: arStep,
					formatValue: activeAspectRatio?.formatValue ?? ((v) => `${v.toFixed(2)}${arUnit}`),
					onInput: (v) => {
						state.aspectRatio = Math.round(v * 100) / 100;
						revealReset();
						emitLive({ ...state });
					},
					onChange: async (v) => {
						state.aspectRatio = Math.round(v * 100) / 100;
						revealReset();
						emitLive({ ...state });
						await onChange?.({ ...state });
					},
				});
			}
		}

		if (extraSegmented?.length) {
			for (const seg of extraSegmented) {
				const segLbl = controlsHost.createDiv({
					text: seg.label,
					cls: 'bc-cal-side-lbl bc-mono',
				});
				segLbl.classList.add('bc-u-mb-0');
				createEditorialSegmented<string>({
					parent: controlsHost,
					fullWidth: true,
					value: seg.value,
					options: seg.options,
					onChange: async (nextVal) => {
						await seg.onChange(nextVal);
					},
				});
			}
		}

		if (extraDropdowns?.length) {
			for (const dd of extraDropdowns) {
				const ddLbl = controlsHost.createDiv({
					text: dd.label,
					cls: 'bc-cal-side-lbl bc-mono',
				});
				ddLbl.classList.add('bc-u-mb-0');
				createEditorialDropdown<string>({
					parent: controlsHost,
					value: dd.value,
					options: dd.options,
					fullWidth: true,
					mono: dd.mono ?? true,
					onChange: async (nextVal) => {
						await dd.onChange(nextVal);
					},
				});
			}
		}

		if (showTitle) appendToggleRow(controlsHost, showTitle);
		if (showSubtitle) appendToggleRow(controlsHost, showSubtitle);
		if (extraToggles?.length) {
			for (const toggle of extraToggles) {
				appendToggleRow(controlsHost, toggle);
			}
		}

		if (resetToDefault) {
			const isVisible = patch.resetVisible !== undefined ? patch.resetVisible : resetToDefault.visible;
			resetBtn = controlsHost.createEl('button', {
				type: 'button',
				text: resetToDefault.label ?? t('hist_display_reset'),
				cls: 'bc-btn bc-btn-ghost bc-mono',
			});
			if (!isVisible) {
				resetBtn.classList.add('bc-hidden');
			}
			resetBtn.onclick = async () => {
				await resetToDefault.onReset();
				pop.close();
			};
		}
	};

	if (layoutMode) {
		const layLbl = pad.createDiv({
			text: layoutMode.label ?? t('base_layout'),
			cls: 'bc-cal-side-lbl bc-mono',
		});
		layLbl.classList.add('bc-u-mb-0');
		const segEl = createEditorialSegmented<L>({
			parent: pad,
			fullWidth: true,
			value: layoutMode.value,
			options: layoutMode.options,
			onChange: async (nextLayout) => {
				if (layoutMode.closeOnChange) pop.close();
				await layoutMode.onChange(nextLayout);
				if (!layoutMode.closeOnChange && resolveForLayout && controlsHost.isConnected) {
					renderControls(resolveForLayout(nextLayout));
				}
			},
		});
		if (layoutMode.options.length >= 3) {
			segEl.classList.add('bc-seg-multi');
		}
		pad.insertBefore(layLbl, controlsHost);
		pad.insertBefore(segEl, controlsHost);
	}

	renderControls({
		value,
		cardSizeRange,
		cardSize,
		aspectRatio,
		showPosterControls,
		resetVisible: resetToDefault?.visible,
	});

	return pop;
}
