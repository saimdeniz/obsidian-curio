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
import { createEditorialSegmented, type SegmentedOption } from './Segmented';
import { attachEditorialSuggester } from './Suggester';

/** Domain-agnostic badge/value visual override (1:1 compatible with `CoverValueStyle`). */
export interface CurioVisualStyle {
	icon?: string;
	image?: string;
	color?: string;
	hidden?: boolean;
}

export type VisualStyleTabMode = 'icon' | 'logo' | 'text';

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

function extractLogoDisplayName(rawPath: string): string {
	const trimmed = rawPath.trim();
	if (!trimmed) return '';
	const noWiki = trimmed.replace(/^\[\[/, '').replace(/\]\]$/, '').split('|')[0] ?? trimmed;
	const parts = noWiki.split(/[\\/]/);
	return parts[parts.length - 1] || noWiki;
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
		badge.setAttribute('aria-label', opts.label);
	}

	const isTrans = isTransparentColor(opts.style?.color);
	const customHex = !isTrans && opts.style?.color && HEX_COLOR_RE.test(opts.style.color) ? opts.style.color : null;
	if (isTrans) {
		badge.classList.add('is-transparent-bg');
		badge.dataset.transparent = 'true';
	} else if (customHex) {
		badge.setCssProps({
			'--bc-badge-bg': customHex,
			'--bc-badge-ink': contrastInkForHex(customHex),
		});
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

interface VisualStyleTabsOptions {
	parent: HTMLElement;
	app?: App;
	spaceIndex?: SpaceIndex;
	mediaFolder?: string;
	label?: string;
	allowTextOnly?: boolean;
	getState: () => { icon: string; image: string; color?: string };
	onImageChange: (image: string) => void;
	onIconChange: (iconId: string) => void;
	onClear: () => void;
}

/**
 * Shared 3-mode tabbed visual editor (`Lucide Icon | Logo | Text Only`) powering
 * both the frosted-glass `openVisualStylePopover` and standalone `renderVisualStylePicker`.
 */
function renderVisualStyleTabs(opts: VisualStyleTabsOptions): { repaint: (nextTab?: VisualStyleTabMode) => void } {
	const {
		parent,
		app,
		spaceIndex,
		mediaFolder,
		label = '',
		allowTextOnly = true,
		getState,
		onImageChange,
		onIconChange,
		onClear,
	} = opts;

	const initial = getState();
	let activeTab: VisualStyleTabMode = initial.image ? 'logo' : 'icon';

	const tabsHost = parent.createDiv('bc-vs-tabs-host');
	const body = parent.createDiv('bc-vs-tab-body');

	const tabOptions: SegmentedOption<VisualStyleTabMode>[] = [
		{ value: 'icon', label: t('cs_vs_tab_icon') },
		{ value: 'logo', label: t('cs_vs_tab_logo') },
	];
	if (allowTextOnly) {
		tabOptions.push({ value: 'text', label: t('cs_vs_tab_text') });
	}

	const paintTabs = () => {
		tabsHost.empty();
		createEditorialSegmented<VisualStyleTabMode>({
			parent: tabsHost,
			fullWidth: true,
			value: activeTab,
			options: tabOptions,
			onChange: (next) => {
				activeTab = next;
				if (next === 'text') {
					const st = getState();
					if (st.icon || st.image) {
						onClear();
					}
				}
				paintBody();
			},
		});
	};

	const paintBody = () => {
		body.empty();
		const state = getState();

		if (activeTab === 'icon') {
			renderLucideIconPicker({
				parent: body,
				value: state.icon,
				allowNone: true,
				onSelect: (iconId) => {
					onIconChange(iconId);
				},
			});
			return;
		}

		if (activeTab === 'logo') {
			const previewRow = body.createDiv('bc-vs-logo-prev-row');
			const thumb = previewRow.createDiv('bc-vs-logo-thumb');
			const metaCol = previewRow.createDiv('bc-vs-logo-meta');

			const renderLogoPreview = (imgPath: string) => {
				thumb.empty();
				metaCol.empty();
				const curColor = getState().color;
				const isTrans = !curColor || isTransparentColor(curColor);
				thumb.classList.toggle('is-transparent-bg', isTrans);
				if (isTrans) {
					thumb.dataset.transparent = 'true';
					thumb.setCssProps({ '--bc-brand-bg': '', '--bc-brand-ink': '' });
				} else if (HEX_COLOR_RE.test(curColor)) {
					delete thumb.dataset.transparent;
					thumb.setCssProps({
						'--bc-brand-bg': curColor,
						'--bc-brand-ink': contrastInkForHex(curColor),
					});
				}

				const resolved = imgPath ? resolveVisualImageSrc(imgPath, spaceIndex, app) : null;
				if (resolved) {
					const img = thumb.createEl('img', { cls: 'bc-vs-logo-img' });
					img.loading = 'lazy';
					img.decoding = 'async';
					img.alt = label;
					img.src = resolved;
					metaCol.createDiv({
						text: extractLogoDisplayName(imgPath),
						cls: 'bc-vs-logo-path bc-mono',
						attr: { 'aria-label': imgPath },
					});
					const clearLogoBtn = metaCol.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-ghost bc-mono bc-vs-logo-clear-btn',
						text: t('cs_vs_logo_clear'),
					});
					clearLogoBtn.onclick = () => {
						imgIn.value = '';
						onImageChange('');
						renderLogoPreview('');
					};
				} else {
					const emptyIco = thumb.createSpan('bc-vs-logo-empty-ico');
					createIcon(emptyIco, 'image', 18);
					metaCol.createDiv({
						text: t('cs_vs_logo_empty'),
						cls: 'bc-vs-logo-empty',
					});
				}
			};

			const imgIn = body.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono bc-vs-logo-input',
				placeholder: t('cs_img_path_ph'),
				value: state.image,
			});
			if (app) {
				attachEditorialSuggester({
					input: imgIn,
					maxItems: 24,
					cacheCandidates: false,
					getCandidates: () => getVaultImages(app, mediaFolder),
					onSelect: (path) => {
						imgIn.value = path;
						onImageChange(path);
						renderLogoPreview(path);
					},
				});
			}
			const commitInput = () => {
				const clean = imgIn.value.trim();
				onImageChange(clean);
				renderLogoPreview(clean);
			};
			imgIn.addEventListener('change', commitInput);
			imgIn.addEventListener('keydown', (e) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					commitInput();
				}
			});

			if (app) {
				const upBtn = body.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-mono bc-vs-upload-btn',
					attr: { 'aria-label': t('cs_upload_logo') },
				});
				createIcon(upBtn, 'upload', 13);
				upBtn.createSpan({ text: t('cs_upload_logo') });
				upBtn.onclick = () => {
					openVaultMediaUpload({
						app,
						mediaFolder,
						prefix: 'logo',
						onUploaded: (savedPath) => {
							imgIn.value = savedPath;
							onImageChange(savedPath);
							renderLogoPreview(savedPath);
						},
					});
				};
			}

			renderLogoPreview(state.image);
			return;
		}

		// Text Only confirmation state
		const textState = body.createDiv('bc-vs-text-state');
		const textBadge = textState.createSpan('bc-vs-text-state-ico');
		createIcon(textBadge, 'type', 16);
		const textCopy = textState.createDiv('bc-vs-text-state-copy');
		textCopy.createDiv({ text: t('cs_vs_text_only_title'), cls: 'bc-vs-text-state-title' });
		textCopy.createDiv({ text: t('cs_vs_text_only_desc'), cls: 'bc-vs-text-state-desc' });
	};

	paintTabs();
	paintBody();

	return {
		repaint: (nextTab?: VisualStyleTabMode) => {
			if (nextTab && (nextTab !== 'text' || allowTextOnly)) {
				activeTab = nextTab;
			}
			paintTabs();
			paintBody();
		},
	};
}

export interface VisualStylePopoverOptions {
	host: HTMLElement;
	key: string;
	app?: App;
	spaceIndex?: SpaceIndex;
	mediaFolder?: string;
	/** Optional scope badge displayed before `→ label` (e.g. active property name). */
	scopeLabel?: string;
	label: string;
	image?: string;
	icon?: string;
	/** Current badge color (hex or `'transparent'`) for accurate logo preview background. */
	color?: string;
	/** Show the 3rd `Text Only` tab (default `true`). When `false`, renders `Lucide Icon | Logo`. */
	allowTextOnly?: boolean;
	align?: 'left' | 'right' | 'center';
	onImageChange: (image: string) => void;
	onIconChange: (iconId: string) => void;
	onClear: () => void;
	onClose?: () => void;
}

/**
 * Opens Curio's frosted-glass anchored Visual Style Popover (`Lucide Icon | Logo | Text Only`),
 * shared by both Cover Studio Value Visuals and Lootar's Badge Logos & Colors.
 */
export function openVisualStylePopover(opts: VisualStylePopoverOptions): { close: () => void } | null {
	if (closePopoverForHost(opts.host, opts.key)) return null;

	const popHandle = createAnchoredPopover({
		host: opts.host,
		key: opts.key,
		align: opts.align ?? 'right',
		width: '320px',
		maxHeight: 420,
		onClose: opts.onClose,
	});
	popHandle.el.addClass('bc-vs-pop');

	let curIcon = opts.icon?.trim() ?? '';
	let curImage = opts.image?.trim() ?? '';

	const head = popHandle.el.createDiv('bc-vs-pop-head');
	const titleWrap = head.createDiv('bc-vs-pop-title');
	const fullTitle = opts.scopeLabel ? `${opts.scopeLabel} → ${opts.label}` : opts.label;
	titleWrap.setAttribute('aria-label', fullTitle);
	if (opts.scopeLabel) {
		titleWrap.createSpan({ text: opts.scopeLabel, cls: 'bc-vs-pop-scope bc-mono' });
		titleWrap.createSpan({ text: '→', cls: 'bc-vs-pop-arrow' });
	}
	titleWrap.createSpan({ text: opts.label, cls: 'bc-vs-pop-name bc-mono' });

	const headActs = head.createDiv('bc-vs-pop-head-acts');
	const resetBtn = headActs.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono bc-vs-pop-reset',
		text: t('wb_widget_color_reset'),
	});

	const closeBtn = headActs.createEl('button', {
		type: 'button',
		cls: 'bc-vs-pop-close',
		attr: { 'aria-label': t('mob_sheet_close') },
	});
	createIcon(closeBtn, 'x', 13);
	closeBtn.onclick = () => popHandle.close();

	const tabsHandle = renderVisualStyleTabs({
		parent: popHandle.el,
		app: opts.app,
		spaceIndex: opts.spaceIndex,
		mediaFolder: opts.mediaFolder,
		label: opts.label,
		allowTextOnly: opts.allowTextOnly ?? true,
		getState: () => ({ icon: curIcon, image: curImage, color: opts.color }),
		onIconChange: (iconId) => {
			curIcon = iconId;
			if (iconId) curImage = '';
			opts.onIconChange(iconId);
		},
		onImageChange: (imgPath) => {
			curImage = imgPath;
			if (imgPath) curIcon = '';
			opts.onImageChange(imgPath);
		},
		onClear: () => {
			curIcon = '';
			curImage = '';
			opts.onClear();
		},
	});

	resetBtn.onclick = () => {
		curIcon = '';
		curImage = '';
		opts.onClear();
		tabsHandle.repaint();
	};

	return popHandle;
}

export interface VisualStylePickerOptions {
	parent: HTMLElement;
	app?: App;
	spaceIndex?: SpaceIndex;
	mediaFolder?: string;
	themeMode?: ThemeMode;
	style: CurioVisualStyle;
	defaultColor?: string;
	allowTextOnly?: boolean;
	onChange: (next: CurioVisualStyle) => void;
}

/**
 * Standalone domain-agnostic customizer for a single badge/value visual:
 * live preview swatch, 2D HSV ColorPicker, and 3-mode visual tabs (`Lucide Icon | Logo | Text Only`).
 */
export function renderVisualStylePicker(opts: VisualStylePickerOptions): void {
	const { parent, app, spaceIndex, mediaFolder, themeMode, defaultColor, allowTextOnly = true, onChange } = opts;
	let cur: CurioVisualStyle = { ...opts.style };

	const root = parent.createDiv('bc-vsp-panel');
	const topBar = root.createDiv('bc-vsp-bar');
	const prevWrap = topBar.createDiv('bc-vsp-preview-row');
	const badgeHost = prevWrap.createSpan('bc-vsp-badge-host');
	const colorBtn = prevWrap.createEl('button', {
		type: 'button',
		cls: 'bc-cs-val-color-btn',
		attr: { 'aria-label': t('cs_band_color') },
	});
	const resetBtn = topBar.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono',
		text: t('wb_widget_color_reset'),
	});
	const tabsWrap = root.createDiv('bc-vsp-tabs-wrap');

	const syncTopBar = () => {
		const isTrans = isTransparentColor(cur.color);
		const effColor = resolveColor(cur.color, defaultColor);

		badgeHost.empty();
		renderStyledBadge(badgeHost, {
			style: { ...cur, color: isTrans ? TRANSPARENT_COLOR : effColor },
			spaceIndex,
			app,
			size: 'md',
		});

		colorBtn.classList.toggle('is-transparent', isTrans);
		colorBtn.setAttribute(
			'aria-label',
			isTrans
				? `${t('cs_band_color')}: ${t('color_transparent')}`
				: `${t('cs_band_color')}: ${effColor.toUpperCase()}`,
		);
		if (isTrans) {
			colorBtn.dataset.transparent = 'true';
			colorBtn.setCssProps({ '--bc-val-swatch': '' });
		} else {
			delete colorBtn.dataset.transparent;
			colorBtn.setCssProps({ '--bc-val-swatch': effColor });
		}
		colorBtn.dataset.custom = String(Boolean(cur.color));
	};

	const emit = (patch: Partial<CurioVisualStyle>) => {
		cur = normalizeStyle({ ...cur, ...patch }) ?? {};
		onChange({ ...cur });
		if (root.isConnected) syncTopBar();
	};

	colorBtn.onclick = (ev) => {
		ev.stopPropagation();
		const isTrans = isTransparentColor(cur.color);
		const effColor = resolveColor(cur.color, defaultColor);
		openColorPickerPopover({
			host: colorBtn,
			key: 'bc-vsp-color',
			hex: effColor,
			themeMode,
			align: 'left',
			isTransparent: isTrans,
			onLiveChange: (hex) => {
				cur = normalizeStyle({ ...cur, color: hex }) ?? {};
				syncTopBar();
				onChange({ ...cur });
			},
			onCommit: (hex) => emit({ color: hex }),
			onTransparent: () => emit({ color: TRANSPARENT_COLOR }),
			onReset: () => emit({ color: undefined }),
		});
	};

	const tabsHandle = renderVisualStyleTabs({
		parent: tabsWrap,
		app,
		spaceIndex,
		mediaFolder,
		allowTextOnly,
		getState: () => ({
			icon: cur.icon ?? '',
			image: cur.image ?? '',
			color: cur.color ?? defaultColor,
		}),
		onImageChange: (clean) => emit({ image: clean || undefined, ...(clean ? { icon: undefined } : {}) }),
		onIconChange: (iconId) => emit({ icon: iconId || undefined, ...(iconId ? { image: undefined } : {}) }),
		onClear: () => emit({ icon: undefined, image: undefined }),
	});

	resetBtn.onclick = () => {
		emit({ icon: undefined, image: undefined, color: undefined });
		tabsHandle.repaint();
	};

	syncTopBar();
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
	allowTextOnly?: boolean;
	filterPlaceholder?: string;
	onChange: (key: string, next: CurioVisualStyle | null) => void;
	onAddCustom?: (key: string) => void;
}

/**
 * Searchable 2-column visual card grid shared across Curio & Lootar:
 * each card shows a live preview swatch + label + optional count + frosted-glass visual
 * style popover trigger + 2D color swatch + optional hide toggle.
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
		allowTextOnly = true,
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
	let openKey: string | null = null;
	const triggerByKey = new Map<string, HTMLButtonElement>();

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

	const getStyle = (key: string): CurioVisualStyle => localStyles[key] ?? {};

	const patchStyle = (key: string, patch: Partial<CurioVisualStyle>) => {
		const merged: CurioVisualStyle = { ...getStyle(key), ...patch };
		const normalized = normalizeStyle(merged);
		if (normalized) {
			localStyles[key] = normalized;
		} else {
			delete localStyles[key];
		}
		onChange(key, normalized);
	};

	const renderValues = () => {
		grid.empty();
		triggerByKey.clear();
		const q = searchQuery.trim().toLowerCase();
		const filtered = q
			? localItems.filter(it => it.label.toLowerCase().includes(q) || it.key.toLowerCase().includes(q))
			: localItems;
		countEl.setText(`${filtered.length}/${localItems.length}`);

		if (!filtered.length) {
			grid.createDiv({ text: t('empty_records'), cls: 'bc-set-row-desc bc-cs-vv-empty' });
			return;
		}

		for (const item of filtered.slice(0, 80)) {
			const tile = grid.createDiv('bc-cs-vv-tile');
			const prev = tile.createDiv('bc-cs-vv-prev');

			const info = tile.createDiv('bc-cs-vv-info');
			info.createDiv({ text: item.label, cls: 'bc-cs-val-name bc-mono', attr: { 'aria-label': item.label } });
			if (item.count !== undefined && item.count > 0) {
				info.createDiv({ text: String(item.count), cls: 'bc-cs-vv-cnt bc-mono' });
			}

			const acts = tile.createDiv('bc-cs-vv-acts');

			const visBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-cs-mode-chip bc-mono',
				attr: { 'aria-label': t('cs_pick_visual') },
			});
			triggerByKey.set(item.key, visBtn);

			const colorBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-cs-val-color-btn',
				attr: { 'aria-label': t('cs_band_color') },
			});

			const hideBtn = allowHide
				? acts.createEl('button', { type: 'button', cls: 'bc-cs-badge-rm' })
				: null;

			const syncTileUI = () => {
				const eff = getStyle(item.key);
				const isTrans = isTransparentColor(eff.color);
				const effColor = resolveColor(eff.color, item.defaultColor);
				const effInk = contrastInkForHex(effColor);
				const imgSrc = eff.image ? resolveVisualImageSrc(eff.image, spaceIndex, app) : null;
				const isOpen = openKey === item.key;

				tile.classList.toggle('is-hidden-val', Boolean(eff.hidden));
				tile.classList.toggle('is-selected', isOpen);

				prev.empty();
				prev.classList.toggle('is-transparent-bg', isTrans);
				if (isTrans) {
					prev.dataset.transparent = 'true';
					prev.setCssProps({ '--bc-brand-bg': '', '--bc-brand-ink': '' });
				} else {
					delete prev.dataset.transparent;
					prev.setCssProps({ '--bc-brand-bg': effColor, '--bc-brand-ink': effInk });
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

				visBtn.empty();
				visBtn.classList.toggle('is-active', isOpen);
				if (imgSrc) {
					visBtn.setText(t('cs_mode_logo'));
				} else if (eff.icon) {
					createIcon(visBtn, eff.icon, 11);
				} else {
					createIcon(visBtn, 'sparkles', 11);
				}

				colorBtn.classList.toggle('is-transparent', isTrans);
				colorBtn.setAttribute(
					'aria-label',
					isTrans
						? `${t('cs_band_color')}: ${t('color_transparent')}`
						: `${t('cs_band_color')}: ${effColor.toUpperCase()}`,
				);
				if (isTrans) {
					colorBtn.dataset.transparent = 'true';
					colorBtn.setCssProps({ '--bc-val-swatch': '' });
				} else {
					delete colorBtn.dataset.transparent;
					colorBtn.setCssProps({ '--bc-val-swatch': effColor });
				}
				colorBtn.dataset.custom = String(Boolean(eff.color));

				if (hideBtn) {
					hideBtn.empty();
					hideBtn.setAttribute('aria-label', eff.hidden ? t('cs_val_hidden_tip') : t('cs_val_visible_tip'));
					createIcon(hideBtn, eff.hidden ? 'eye-off' : 'eye', 12);
				}
			};

			visBtn.onclick = (ev) => {
				ev.stopPropagation();
				const cur = getStyle(item.key);
				const handle = openVisualStylePopover({
					host: visBtn,
					key: `bc-vve-vis-${item.key}`,
					app,
					spaceIndex,
					mediaFolder,
					label: item.label,
					image: cur.image,
					icon: cur.icon,
					color: cur.color ?? item.defaultColor,
					allowTextOnly,
					align: 'right',
					onImageChange: (clean) => {
						patchStyle(item.key, { image: clean || undefined, ...(clean ? { icon: undefined } : {}) });
						syncTileUI();
					},
					onIconChange: (iconId) => {
						patchStyle(item.key, { icon: iconId || undefined, ...(iconId ? { image: undefined } : {}) });
						syncTileUI();
					},
					onClear: () => {
						patchStyle(item.key, { icon: undefined, image: undefined });
						syncTileUI();
					},
					onClose: () => {
						if (openKey === item.key) openKey = null;
						if (tile.isConnected) syncTileUI();
					},
				});
				if (handle) {
					openKey = item.key;
					syncTileUI();
				}
			};

			colorBtn.onclick = (ev) => {
				ev.stopPropagation();
				const eff = getStyle(item.key);
				const isTrans = isTransparentColor(eff.color);
				const effColor = resolveColor(eff.color, item.defaultColor);
				openColorPickerPopover({
					host: colorBtn,
					key: `bc-vve-color-${item.key}`,
					hex: effColor,
					themeMode,
					align: 'right',
					isTransparent: isTrans,
					onLiveChange: (hex) => {
						patchStyle(item.key, { color: hex });
						syncTileUI();
					},
					onCommit: (hex) => {
						patchStyle(item.key, { color: hex });
						syncTileUI();
					},
					onTransparent: () => {
						patchStyle(item.key, { color: TRANSPARENT_COLOR });
						syncTileUI();
					},
					onReset: () => {
						patchStyle(item.key, { color: undefined });
						syncTileUI();
					},
				});
			};

			if (hideBtn) {
				hideBtn.onclick = () => {
					const eff = getStyle(item.key);
					patchStyle(item.key, { hidden: !eff.hidden });
					syncTileUI();
				};
			}

			syncTileUI();
		}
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
			onAddCustom?.(v);
			renderValues();
			const btn = triggerByKey.get(v);
			if (btn) btn.click();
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
