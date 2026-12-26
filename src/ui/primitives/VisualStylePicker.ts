import { TFile, type App } from 'obsidian';
import type { SpaceIndex } from '../../core/SpaceIndex';
import type { ThemeMode } from '../../types';
import { contrastInkForHex, isTransparentColor, TRANSPARENT_COLOR } from '../../core/CoverStudio';
import { HEX_COLOR_RE } from '../../core/utils';
import { openLocalImageUploader, resolveDefaultMediaFolder } from '../../settings/ProfileMediaUpload';
import { getVaultImages } from '../../settings/VaultSuggester';
import { renderLucideIconPicker } from '../../settings/spaces/CoverIconPicker';
import { t } from '../../i18n';
import { createEditorialColorPicker } from './ColorPicker';
import { createIcon } from './Icon';
import { closePopoverForHost, createAnchoredPopover } from './Popover';
import { attachEditorialSuggester } from './Suggester';

/** Domain-agnostic badge/value visual override (1:1 compatible with `CoverValueStyle`). */
export interface CurioVisualStyle {
	icon?: string;
	image?: string;
	color?: string;
	hidden?: boolean;
}

const DEFAULT_FALLBACK_COLOR = '#3b4d61';

function resolveVisualImageSrc(raw: unknown, spaceIndex?: SpaceIndex, app?: App): string | null {
	if (typeof raw !== 'string') return null;
	const s = raw.trim();
	if (!s) return null;
	if (spaceIndex) {
		return spaceIndex.resolveImageSrc(s);
	}
	if (/^https?:\/\//i.test(s) || /^data:image\/(png|jpe?g|webp|gif|avif);/i.test(s)) {
		return s;
	}
	if (!app || /^data:/i.test(s)) return null;
	const wikiMatch = s.match(/^\[\[(.*?)(?:\]\]|\|)/);
	const target = wikiMatch ? wikiMatch[1].trim() : s;
	if (!/\.(jpg|jpeg|png|webp|gif|svg|avif)$/i.test(target)) return null;
	const file = app.metadataCache.getFirstLinkpathDest(target, '')
		?? app.vault.getAbstractFileByPath(target);
	if (file instanceof TFile) {
		return app.vault.getResourcePath(file);
	}
	return null;
}

function normalizeStyle(style: CurioVisualStyle): CurioVisualStyle | null {
	const out: CurioVisualStyle = {};
	if (style.icon?.trim()) out.icon = style.icon.trim();
	if (style.image?.trim()) out.image = style.image.trim();
	if (style.color) {
		const clean = style.color.trim();
		if (isTransparentColor(clean)) out.color = TRANSPARENT_COLOR;
		else if (HEX_COLOR_RE.test(clean)) out.color = clean;
	}
	if (style.hidden) out.hidden = true;
	return Object.keys(out).length > 0 ? out : null;
}

function resolveColor(color: string | undefined, defaultColor: string | undefined): string {
	if (color && HEX_COLOR_RE.test(color)) return color;
	if (defaultColor && HEX_COLOR_RE.test(defaultColor)) return defaultColor;
	return DEFAULT_FALLBACK_COLOR;
}

export interface VaultMediaUploadParams {
	app: App;
	mediaFolder?: string;
	prefix?: string;
	onUploaded: (vaultPath: string) => void | Promise<void>;
}

/** Opens Obsidian's local image/SVG uploader targeting Curio's configured Vault media folder. */
export function openVaultMediaUpload(params: VaultMediaUploadParams): void {
	openLocalImageUploader({
		app: params.app,
		folder: resolveDefaultMediaFolder(params.app, params.mediaFolder),
		prefix: params.prefix ?? 'logo',
		onUploaded: params.onUploaded,
	});
}

export interface ColorPickerPopoverOptions {
	host: HTMLElement;
	key: string;
	hex: string;
	themeMode?: ThemeMode;
	align?: 'left' | 'right';
	/** Highlights the Transparent option as active when the badge currently uses `'transparent'`. */
	isTransparent?: boolean;
	onLiveChange: (hex: string) => void;
	onCommit: (hex: string) => void;
	/** Optional Transparent swatch action (saves `color: 'transparent'`, distinct from Auto/Reset). */
	onTransparent?: () => void;
	onReset?: () => void;
}

/** Opens Curio's anchored 2D HSV ColorPicker popover with optional Transparent and Reset/Auto color actions. */
export function openColorPickerPopover(opts: ColorPickerPopoverOptions): { close: () => void } | null {
	if (closePopoverForHost(opts.host, opts.key)) return null;
	const popHandle = createAnchoredPopover({
		host: opts.host,
		key: opts.key,
		align: opts.align ?? 'right',
		width: '280px',
	});
	popHandle.el.addClass('bc-sec-color-pop');

	createEditorialColorPicker({
		parent: popHandle.el,
		hex: opts.hex,
		themeMode: opts.themeMode ?? 'dark',
		onLiveChange: opts.onLiveChange,
		onCommit: opts.onCommit,
	});

	if (opts.onTransparent || opts.onReset) {
		const foot = popHandle.el.createDiv('bc-sec-color-foot');
		if (opts.onTransparent) {
			const transBtn = foot.createEl('button', {
				type: 'button',
				cls: `bc-btn bc-btn-ghost bc-mono bc-color-trans-btn${opts.isTransparent ? ' is-active' : ''}`,
				attr: { 'aria-pressed': String(Boolean(opts.isTransparent)) },
			});
			transBtn.createSpan('bc-color-trans-swatch is-transparent');
			transBtn.createSpan({ text: t('color_transparent') });
			transBtn.onclick = () => {
				popHandle.close();
				opts.onTransparent?.();
			};
		}
		if (opts.onReset) {
			const resetBtn = foot.createEl('button', {
				type: 'button',
				text: t('cs_color_auto'),
				cls: 'bc-btn bc-btn-ghost bc-mono',
			});
			resetBtn.onclick = () => {
				popHandle.close();
				opts.onReset?.();
			};
		}
	}

	return popHandle;
}

export interface StyledBadgeOptions {
	style?: CurioVisualStyle;
	label?: string;
	spaceIndex?: SpaceIndex;
	app?: App;
	fallbackGlyph?: (el: HTMLElement) => void;
	cls?: string;
	size?: 'xs' | 'sm' | 'md';
}

const BADGE_ICON_PX: Record<'xs' | 'sm' | 'md', number> = {
	xs: 11,
	sm: 13,
	md: 15,
};

/**
 * Renders a styled visual badge using custom uploaded image (strictly `<img src>` with lazy/async
 * attributes set before `src`), Lucide icon, or `fallbackGlyph` with automatic contrast ink.
 */
export function renderStyledBadge(parent: HTMLElement, opts: StyledBadgeOptions): HTMLElement {
	const size = opts.size ?? 'sm';
	const cls = opts.cls ? `bc-styled-badge ${opts.cls}` : 'bc-styled-badge';
	const badge = parent.createSpan(cls);
	badge.dataset.size = size;
	if (opts.label) {
		badge.setAttribute('title', opts.label);
	}

	const isTrans = isTransparentColor(opts.style?.color);
	const customHex = !isTrans && opts.style?.color && HEX_COLOR_RE.test(opts.style.color) ? opts.style.color : null;
	if (isTrans) {
		badge.classList.add('is-transparent-bg');
		badge.dataset.transparent = 'true';
	} else if (customHex) {
		badge.style.setProperty('--bc-badge-bg', customHex);
		badge.style.setProperty('--bc-badge-ink', contrastInkForHex(customHex));
		badge.dataset.colored = 'true';
	}

	const imgSrc = opts.style?.image ? resolveVisualImageSrc(opts.style.image, opts.spaceIndex, opts.app) : null;
	if (imgSrc) {
		const img = badge.createEl('img', { cls: 'bc-styled-badge-img' });
		img.loading = 'lazy';
		img.decoding = 'async';
		img.alt = opts.label ?? '';
		img.src = imgSrc;
		return badge;
	}

	if (opts.style?.icon?.trim()) {
		createIcon(badge, opts.style.icon.trim(), BADGE_ICON_PX[size]);
		return badge;
	}

	if (opts.fallbackGlyph) {
		opts.fallbackGlyph(badge);
		return badge;
	}

	if (opts.label) {
		badge.createSpan({ text: opts.label.slice(0, 2).toUpperCase(), cls: 'bc-styled-badge-abbr bc-mono' });
	}
	return badge;
}

interface VisualMediaControlsOptions {
	parent: HTMLElement;
	app?: App;
	mediaFolder?: string;
	image?: string;
	icon?: string;
	onImageChange: (image: string) => void;
	onIconChange: (iconId: string) => void;
}

/**
 * Shared Vault image path suggester + PNG/SVG upload + searchable Lucide icon grid.
 * Consumed by `renderVisualStylePicker`, `renderVisualStyleDrawer`, `renderValueVisualsEditor`,
 * and Cover Studio's `CoverValueVisualsPanel`.
 */
function renderVisualMediaControls(opts: VisualMediaControlsOptions): void {
	const { parent, app, mediaFolder, image, icon, onImageChange, onIconChange } = opts;

	const imgRow = parent.createDiv('bc-cs-vv-img-row');
	const imgIn = imgRow.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono',
		placeholder: t('cs_img_path_ph'),
		value: image ?? '',
	});
	if (app) {
		attachEditorialSuggester({
			input: imgIn,
			cacheCandidates: true,
			getCandidates: () => getVaultImages(app),
			onSelect: (path) => {
				imgIn.value = path;
				onImageChange(path);
			},
		});
	}
	imgIn.addEventListener('change', () => {
		onImageChange(imgIn.value.trim());
	});

	if (app) {
		const upBtn = imgRow.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono',
			attr: { title: t('cs_upload_logo') },
		});
		createIcon(upBtn, 'upload', 12);
		upBtn.createSpan({ text: t('cs_upload_logo') });
		upBtn.onclick = () => {
			openVaultMediaUpload({
				app,
				mediaFolder,
				prefix: 'logo',
				onUploaded: (savedPath) => onImageChange(savedPath),
			});
		};
	}

	renderLucideIconPicker({
		parent,
		value: icon ?? '',
		onSelect: onIconChange,
	});
}

export interface VisualStyleDrawerOptions {
	parent: HTMLElement;
	app?: App;
	mediaFolder?: string;
	/** Optional scope badge displayed before `→ label` (e.g. active property name). */
	scopeLabel?: string;
	label: string;
	image?: string;
	icon?: string;
	/** Custom label for the clear-media button (defaults to Reset). */
	clearLabel?: string;
	onImageChange: (image: string) => void;
	onIconChange: (iconId: string) => void;
	onClear: () => void;
	onDone: () => void;
}

/**
 * Renders Curio's inline icon/logo customizer drawer (title bar with clear/done actions,
 * Vault image path suggester + PNG/SVG upload, and searchable Lucide icon grid).
 */
export function renderVisualStyleDrawer(opts: VisualStyleDrawerOptions): HTMLElement {
	const {
		parent,
		app,
		mediaFolder,
		scopeLabel,
		label,
		image,
		icon,
		clearLabel,
		onImageChange,
		onIconChange,
		onClear,
		onDone,
	} = opts;

	const drawer = parent.createDiv('bc-cs-vv-drawer');
	const head = drawer.createDiv('bc-cs-vv-drawer-head');
	const titleL = head.createDiv('bc-cs-vv-drawer-title');
	if (scopeLabel) {
		titleL.createSpan({ text: scopeLabel, cls: 'bc-cs-slot-lbl bc-mono' });
		titleL.createSpan({ text: '→', cls: 'bc-text-faint' });
	}
	titleL.createSpan({ text: label, cls: 'bc-mono' });

	const headR = head.createDiv('bc-cs-vv-drawer-actions');
	const clearBtn = headR.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono',
		text: clearLabel ?? t('wb_widget_color_reset'),
	});
	clearBtn.onclick = onClear;

	const doneBtn = headR.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-accent bc-mono',
		text: t('done'),
	});
	doneBtn.onclick = onDone;

	renderVisualMediaControls({
		parent: drawer,
		app,
		mediaFolder,
		image,
		icon,
		onImageChange,
		onIconChange,
	});

	return drawer;
}

export interface VisualStylePickerOptions {
	parent: HTMLElement;
	app?: App;
	spaceIndex?: SpaceIndex;
	mediaFolder?: string;
	themeMode?: ThemeMode;
	style: CurioVisualStyle;
	defaultColor?: string;
	onChange: (next: CurioVisualStyle) => void;
}

/**
 * Standalone domain-agnostic customizer for a single badge/value visual:
 * live preview swatch, 2D HSV ColorPicker, Vault image suggester + PNG/SVG upload,
 * searchable Lucide icon grid, and Reset.
 */
export function renderVisualStylePicker(opts: VisualStylePickerOptions): void {
	const { parent, app, spaceIndex, mediaFolder, themeMode, defaultColor, onChange } = opts;
	let cur: CurioVisualStyle = { ...opts.style };

	const root = parent.createDiv('bc-vsp-panel');

	const emit = (patch: Partial<CurioVisualStyle>) => {
		cur = { ...cur, ...patch };
		const clean = normalizeStyle(cur) ?? {};
		cur = clean;
		onChange({ ...clean });
		if (root.isConnected) paint();
	};

	const paint = () => {
		root.empty();
		const isTrans = isTransparentColor(cur.color);
		const effColor = resolveColor(cur.color, defaultColor);

		// Top preview + color swatch + reset bar
		const topBar = root.createDiv('bc-vsp-bar');
		const prevWrap = topBar.createDiv('bc-vsp-preview-row');
		const previewBadge = renderStyledBadge(prevWrap, {
			style: { ...cur, color: isTrans ? TRANSPARENT_COLOR : effColor },
			spaceIndex,
			app,
			size: 'md',
		});

		const colorBtn = prevWrap.createEl('button', {
			type: 'button',
			cls: `bc-cs-val-color-btn${isTrans ? ' is-transparent' : ''}`,
			attr: {
				title: isTrans
					? `${t('cs_band_color')}: ${t('color_transparent')}`
					: `${t('cs_band_color')}: ${effColor.toUpperCase()}`,
				'aria-label': t('cs_band_color'),
			},
		});
		if (isTrans) {
			colorBtn.dataset.transparent = 'true';
		} else {
			colorBtn.style.setProperty('--bc-val-swatch', effColor);
		}
		colorBtn.dataset.custom = String(Boolean(cur.color));
		colorBtn.onclick = (ev) => {
			ev.stopPropagation();
			openColorPickerPopover({
				host: colorBtn,
				key: 'bc-vsp-color',
				hex: effColor,
				themeMode,
				align: 'left',
				isTransparent: isTrans,
				onLiveChange: (hex) => {
					cur = { ...cur, color: hex };
					colorBtn.classList.remove('is-transparent');
					delete colorBtn.dataset.transparent;
					colorBtn.style.setProperty('--bc-val-swatch', hex);
					colorBtn.dataset.custom = 'true';
					previewBadge.classList.remove('is-transparent-bg');
					delete previewBadge.dataset.transparent;
					previewBadge.style.setProperty('--bc-badge-bg', hex);
					previewBadge.style.setProperty('--bc-badge-ink', contrastInkForHex(hex));
					previewBadge.dataset.colored = 'true';
					onChange({ ...(normalizeStyle(cur) ?? {}) });
				},
				onCommit: (hex) => emit({ color: hex }),
				onTransparent: () => emit({ color: TRANSPARENT_COLOR }),
				onReset: () => emit({ color: undefined }),
			});
		};

		const resetBtn = topBar.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono',
			text: t('wb_widget_color_reset'),
		});
		resetBtn.onclick = () => emit({ icon: undefined, image: undefined, color: undefined });

		// Vault image path + upload button + searchable Lucide icon grid
		renderVisualMediaControls({
			parent: root,
			app,
			mediaFolder,
			image: cur.image,
			icon: cur.icon,
			onImageChange: (clean) => emit({ image: clean || undefined, ...(clean ? { icon: undefined } : {}) }),
			onIconChange: (iconId) => emit({ icon: iconId || undefined, ...(iconId ? { image: undefined } : {}) }),
		});
	};

	paint();
}

export interface ValueVisualItem {
	key: string;
	label: string;
	count?: number;
	defaultColor?: string;
	fallbackGlyph?: (el: HTMLElement) => void;
}

export interface ValueVisualsEditorOptions {
	parent: HTMLElement;
	app?: App;
	spaceIndex?: SpaceIndex;
	mediaFolder?: string;
	themeMode?: ThemeMode;
	items: ValueVisualItem[];
	styles: Record<string, CurioVisualStyle>;
	allowHide?: boolean;
	allowCustomAdd?: boolean;
	filterPlaceholder?: string;
	onChange: (key: string, next: CurioVisualStyle | null) => void;
	onAddCustom?: (key: string) => void;
}

/**
 * Searchable 2-column visual card grid matching Curio's `Value Visuals` 1:1:
 * each card shows a live preview swatch + label + optional count + inline icon/logo
 * drawer trigger + 2D color swatch + optional hide toggle.
 */
export function renderValueVisualsEditor(opts: ValueVisualsEditorOptions): void {
	const {
		parent,
		app,
		spaceIndex,
		mediaFolder,
		themeMode,
		allowHide = false,
		allowCustomAdd = false,
		filterPlaceholder,
		onChange,
		onAddCustom,
	} = opts;

	const localItems: ValueVisualItem[] = [...opts.items];
	const localStyles: Record<string, CurioVisualStyle> = {};
	for (const [k, v] of Object.entries(opts.styles)) {
		if (v) localStyles[k] = { ...v };
	}

	let searchQuery = '';
	let expandedKey: string | null = null;

	const box = parent.createDiv('bc-cs-vv-box');
	const toolbar = box.createDiv('bc-cs-vv-toolbar');
	const searchIn = toolbar.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-cs-vv-search',
		placeholder: filterPlaceholder ?? t('cs_logos_search_ph'),
	});
	const countEl = toolbar.createSpan({ cls: 'bc-cs-map-count bc-mono' });

	const gridWrap = box.createDiv('bc-cs-map-scroll bc-scroll');
	const grid = gridWrap.createDiv('bc-cs-vv-grid');
	const drawerHost = box.createDiv();

	const getStyle = (key: string): CurioVisualStyle => localStyles[key] ?? {};

	const patchStyle = (key: string, patch: Partial<CurioVisualStyle>, repaint = true) => {
		const merged: CurioVisualStyle = { ...getStyle(key), ...patch };
		const normalized = normalizeStyle(merged);
		if (normalized) {
			localStyles[key] = normalized;
		} else {
			delete localStyles[key];
		}
		onChange(key, normalized);
		if (repaint && box.isConnected) renderValues();
	};

	const renderInlineDrawer = () => {
		drawerHost.empty();
		if (!expandedKey) return;
		const activeItem = localItems.find(it => it.key === expandedKey);
		if (!activeItem) return;
		const cur = getStyle(activeItem.key);

		renderVisualStyleDrawer({
			parent: drawerHost,
			app,
			mediaFolder,
			label: activeItem.label,
			image: cur.image,
			icon: cur.icon,
			onImageChange: (clean) => {
				patchStyle(activeItem.key, { image: clean || undefined, ...(clean ? { icon: undefined } : {}) });
			},
			onIconChange: (iconId) => {
				patchStyle(activeItem.key, { icon: iconId || undefined, ...(iconId ? { image: undefined } : {}) });
			},
			onClear: () => {
				patchStyle(activeItem.key, { icon: undefined, image: undefined });
			},
			onDone: () => {
				expandedKey = null;
				renderValues();
			},
		});
	};

	const renderValues = () => {
		grid.empty();
		const q = searchQuery.trim().toLowerCase();
		const filtered = q
			? localItems.filter(it => it.label.toLowerCase().includes(q) || it.key.toLowerCase().includes(q))
			: localItems;
		countEl.setText(`${filtered.length}/${localItems.length}`);

		if (!filtered.length) {
			grid.createDiv({ text: t('empty_records'), cls: 'bc-set-row-desc bc-cs-vv-empty' });
			renderInlineDrawer();
			return;
		}

		for (const item of filtered.slice(0, 80)) {
			const eff = getStyle(item.key);
			const isTrans = isTransparentColor(eff.color);
			const effColor = resolveColor(eff.color, item.defaultColor);
			const effInk = contrastInkForHex(effColor);
			const imgSrc = eff.image ? resolveVisualImageSrc(eff.image, spaceIndex, app) : null;
			const isExpanded = expandedKey === item.key;

			const tile = grid.createDiv(
				`bc-cs-vv-tile${eff.hidden ? ' is-hidden-val' : ''}${isExpanded ? ' is-selected' : ''}`,
			);

			const prev = tile.createDiv(`bc-cs-vv-prev${isTrans ? ' is-transparent-bg' : ''}`);
			if (isTrans) {
				prev.dataset.transparent = 'true';
			} else {
				prev.style.setProperty('--bc-brand-bg', effColor);
				prev.style.setProperty('--bc-brand-ink', effInk);
			}
			if (imgSrc) {
				const img = prev.createEl('img');
				img.loading = 'lazy';
				img.decoding = 'async';
				img.alt = item.label;
				img.src = imgSrc;
			} else if (eff.icon) {
				createIcon(prev, eff.icon, 13);
			} else if (item.fallbackGlyph) {
				item.fallbackGlyph(prev);
			} else {
				prev.createSpan({ text: item.label.slice(0, 2).toUpperCase(), cls: 'bc-mono' });
			}

			const info = tile.createDiv('bc-cs-vv-info');
			info.createDiv({ text: item.label, cls: 'bc-cs-val-name bc-mono', attr: { title: item.label } });
			if (item.count !== undefined && item.count > 0) {
				info.createDiv({ text: String(item.count), cls: 'bc-cs-vv-cnt bc-mono' });
			}

			const acts = tile.createDiv('bc-cs-vv-acts');

			const visBtn = acts.createEl('button', {
				type: 'button',
				cls: `bc-cs-mode-chip bc-mono${isExpanded ? ' is-active' : ''}`,
				attr: { title: t('cs_pick_visual') },
			});
			if (imgSrc) {
				visBtn.setText(t('cs_mode_logo'));
			} else if (eff.icon) {
				createIcon(visBtn, eff.icon, 11);
			} else {
				createIcon(visBtn, 'sparkles', 11);
			}
			visBtn.onclick = () => {
				expandedKey = isExpanded ? null : item.key;
				renderValues();
			};

			const colorBtn = acts.createEl('button', {
				type: 'button',
				cls: `bc-cs-val-color-btn${isTrans ? ' is-transparent' : ''}`,
				attr: {
					title: isTrans
						? `${t('cs_band_color')}: ${t('color_transparent')}`
						: `${t('cs_band_color')}: ${effColor.toUpperCase()}`,
					'aria-label': t('cs_band_color'),
				},
			});
			if (isTrans) {
				colorBtn.dataset.transparent = 'true';
			} else {
				colorBtn.style.setProperty('--bc-val-swatch', effColor);
			}
			colorBtn.dataset.custom = String(Boolean(eff.color));
			colorBtn.onclick = (ev) => {
				ev.stopPropagation();
				openColorPickerPopover({
					host: colorBtn,
					key: `bc-vve-color-${item.key}`,
					hex: effColor,
					themeMode,
					align: 'right',
					isTransparent: isTrans,
					onLiveChange: (hex) => {
						patchStyle(item.key, { color: hex }, false);
						colorBtn.classList.remove('is-transparent');
						delete colorBtn.dataset.transparent;
						colorBtn.style.setProperty('--bc-val-swatch', hex);
						colorBtn.dataset.custom = 'true';
						prev.classList.remove('is-transparent-bg');
						delete prev.dataset.transparent;
						prev.style.setProperty('--bc-brand-bg', hex);
						prev.style.setProperty('--bc-brand-ink', contrastInkForHex(hex));
					},
					onCommit: (hex) => {
						patchStyle(item.key, { color: hex }, false);
						colorBtn.classList.remove('is-transparent');
						delete colorBtn.dataset.transparent;
						colorBtn.style.setProperty('--bc-val-swatch', hex);
						colorBtn.dataset.custom = 'true';
					},
					onTransparent: () => {
						patchStyle(item.key, { color: TRANSPARENT_COLOR }, true);
					},
					onReset: () => {
						patchStyle(item.key, { color: undefined }, true);
					},
				});
			};

			if (allowHide) {
				const hideBtn = acts.createEl('button', {
					type: 'button',
					cls: 'bc-cs-badge-rm',
					attr: { title: eff.hidden ? t('cs_val_hidden_tip') : t('cs_val_visible_tip') },
				});
				createIcon(hideBtn, eff.hidden ? 'eye-off' : 'eye', 12);
				hideBtn.onclick = () => {
					patchStyle(item.key, { hidden: !eff.hidden });
				};
			}
		}

		renderInlineDrawer();
	};

	if (allowCustomAdd) {
		const addRow = box.createDiv('bc-cs-vv-add');
		const customIn = addRow.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('cs_add_custom_val_ph'),
		});
		const addBtn = addRow.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono',
			text: `+ ${t('add_btn')}`,
		});
		const commitAdd = () => {
			const v = customIn.value.trim();
			if (!v) return;
			if (!localItems.some(it => it.key === v)) {
				localItems.push({ key: v, label: v });
			}
			customIn.value = '';
			expandedKey = v;
			onAddCustom?.(v);
			renderValues();
		};
		addBtn.onclick = commitAdd;
		customIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				commitAdd();
			}
		});
	}

	searchIn.addEventListener('input', () => {
		searchQuery = searchIn.value;
		renderValues();
	});

	renderValues();
}
