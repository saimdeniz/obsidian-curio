import type { App } from 'obsidian';
import type { BannerStickerConfig, BannerStickerViewMode, CurioSettings, ProfileAvatarShape } from '../types';
import { DEFAULT_PROFILE } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { applyAvatarCropVars, applyAvatarSizeVar, normalizeAvatarShape, resolveAvatarCrop, resolveAvatarSize } from '../core/CoverResolver';
import {
	attachEditorialSuggester,
	createEditorialSegmented,
	createEditorialSlider,
	createEditorialToggle,
	createIcon,
} from '../ui/primitives';
import {
	appendBannerSticker,
	applyBannerStickerVars,
	BANNER_STICKER_VIEW_SCALES,
	DEFAULT_BANNER_STICKER,
	getBannerStickerModeLabel,
	resetBannerStickerViewPlacement,
	resolveBannerStickerPlacement,
	STICKER_MAX_HEIGHT,
	STICKER_MAX_Y,
	STICKER_MIN_HEIGHT,
	STICKER_MIN_Y,
	updateBannerStickerViewPlacement,
} from '../views/home/BannerSticker';
import { formatLocaleNumber, t } from '../i18n';
import { createSettingsContextBar, createTraktRow, createTraktSectionHead } from './SettingsRenderer';
import { getVaultFolders, getVaultImages } from './VaultSuggester';
import { openLocalImageUploader, resolveDefaultMediaFolder } from './ProfileMediaUpload';
import { sanitizeMediaFolder } from './backupUtils';

export interface ProfileTabParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	previewMode: 'expanded' | 'slim' | BannerStickerViewMode;
	onSelectPreviewMode: (mode: 'expanded' | 'slim') => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	rerender: () => void;
}

const PREVIEW_REAL_HEIGHTS: Record<BannerStickerViewMode, number> = {
	profile: 280,
	dashboard: 240,
	slim: 112,
};

let persistedPreviewMode: BannerStickerViewMode | null = null;

function resolveInitialPreviewMode(mode: ProfileTabParams['previewMode']): BannerStickerViewMode {
	if (persistedPreviewMode) return persistedPreviewMode;
	if (mode === 'dashboard') return 'dashboard';
	if (mode === 'slim') return 'slim';
	return 'profile';
}

/**
 * Settings -> Profile & Adaptive Banner (Trakt Calm Grouped Row-List):
 * - 3-Mode True 1:1 Live Banner Preview (Profile | Dashboard | Archive Slim + draggable per-view Mascot)
 * - Grouped Identity rows (Display Name, Bio with live char counters)
 * - Grouped Media rows (Avatar + Upload, Banner + Upload, Vault Upload Folder)
 * - Grouped Framing & Mascot rows (Focal Point slider, Show Adaptive Banner, per-view Mascot controls)
 */
export function renderProfileTab(params: ProfileTabParams): void {
	const { parent, app, settings, spaceIndex, previewMode, onSelectPreviewMode, onSave } = params;
	const profile = settings.profile ?? { ...DEFAULT_PROFILE };
	settings.profile = profile;
	if (!profile.bannerSticker) {
		profile.bannerSticker = { ...DEFAULT_BANNER_STICKER };
	} else {
		profile.bannerSticker.path ??= DEFAULT_BANNER_STICKER.path;
		profile.bannerSticker.enabled ??= DEFAULT_BANNER_STICKER.enabled;
		profile.bannerSticker.x ??= DEFAULT_BANNER_STICKER.x;
		profile.bannerSticker.y ??= DEFAULT_BANNER_STICKER.y;
		profile.bannerSticker.height ??= DEFAULT_BANNER_STICKER.height;
		profile.bannerSticker.flipX ??= DEFAULT_BANNER_STICKER.flipX;
	}
	const sticker: BannerStickerConfig = profile.bannerSticker;
	let activeMode: BannerStickerViewMode = resolveInitialPreviewMode(previewMode);
	let syncStickerControls: (() => void) | null = null;
	let activeStickerBox: HTMLElement | null = null;
	let activeStickerMode: BannerStickerViewMode | null = null;

	const activeSpace =
		settings.spaces.find(s => s.id === settings.activeSpaceId) ??
		settings.spaces[0] ??
		null;
	const activeSpaceName = activeSpace?.name ?? t('app_name');
	const activeSpaceCount = activeSpace ? spaceIndex.getBaseRecords(activeSpace).length : 0;
	const curYear = new Date().getUTCFullYear();

	const sec = parent.createDiv('bc-settings-section');

	const bannerTitlePart = t('set_profile_heading').split('&')[1]?.trim() || t('set_profile_show_banner');
	const formatProfileMeta = (): string => {
		const name = (profile.displayName || DEFAULT_PROFILE.displayName).trim();
		return profile.showBanner === false
			? `${name} · ${bannerTitlePart} (${t('set_prof_banner_off')})`
			: `${name} · ${bannerTitlePart}`;
	};

	// Unified 40px Context Pill Bar (Option A)
	const ctxBar = createSettingsContextBar({
		parent: sec,
		icon: 'user',
		title: t('set_tab_profile'),
		meta: formatProfileMeta(),
	});

	// ── 3-Mode True 1:1 Live Banner Preview Card ────────────────────────────
	const { right: previewHeadRight } = createTraktSectionHead(
		sec,
		t('set_profile_preview'),
		t('set_profile_preview_desc'),
	);

	createEditorialSegmented<BannerStickerViewMode>({
		parent: previewHeadRight,
		value: activeMode,
		options: [
			{ value: 'profile', label: t('nav_profile') },
			{ value: 'dashboard', label: t('nav_home') },
			{ value: 'slim', label: t('set_profile_preview_slim') },
		],
		onChange: (mode) => {
			activeMode = mode;
			persistedPreviewMode = mode;
			onSelectPreviewMode(mode === 'slim' ? 'slim' : 'expanded');
			previewBox.dataset.mode = mode;
			syncPreview(true);
			syncStickerControls?.();
		},
	});

	const previewGroup = sec.createDiv('bc-trakt-group bc-prof-hero-group');
	previewGroup.dataset.setAnchor = 'prof-preview';

	const previewBox = previewGroup.createDiv('bc-prof-preview bc-prof-preview-flush bc-prof-preview-live');
	previewBox.dataset.mode = activeMode;
	previewBox.dataset.hidden = String(profile.showBanner === false);

	const modeTag = previewBox.createSpan({ cls: 'bc-prof-preview-mode-tag bc-mono' });
	const stickerHost = previewBox.createDiv('bc-prof-preview-sticker-host');

	const contentStack = previewBox.createDiv('bc-prof-preview-stack');
	const contentRow = contentStack.createDiv('bc-prof-preview-content');
	const avatarEl = contentRow.createDiv('bc-prof-preview-avatar');
	const textCol = contentRow.createDiv('bc-prof-preview-meta');
	const namePreviewEl = textCol.createDiv({ cls: 'bc-prof-preview-name' });
	const subPreviewEl = textCol.createDiv({ cls: 'bc-prof-preview-sub bc-mono' });
	const bioPreviewEl = textCol.createDiv({ cls: 'bc-prof-preview-bio' });

	// Translucent 4-card KPI dock silhouette (visible only in Dashboard mode, flush to bottom)
	const kpiDock = previewBox.createDiv('bc-prof-preview-kpi-dock');
	const kpiDefs: { label: string; value: string; hue: number }[] = [
		{
			label: t('home_total_records'),
			value: activeSpaceCount > 0 ? formatLocaleNumber(activeSpaceCount) : '142',
			hue: 1,
		},
		{
			label: t('home_logged_year', { year: curYear }),
			value: '28',
			hue: 2,
		},
		{
			label: t('home_active_count'),
			value: '4',
			hue: 3,
		},
		{
			label: t('home_avg_rating'),
			value: '4.4',
			hue: 4,
		},
	];
	for (const kd of kpiDefs) {
		const cell = kpiDock.createDiv(`bc-prof-preview-kpi-cell bc-glass-hue-${kd.hue}`);
		cell.createDiv({ text: kd.label, cls: 'bc-prof-preview-kpi-lbl bc-mono' });
		cell.createDiv({ text: kd.value, cls: 'bc-prof-preview-kpi-val bc-display' });
		cell.createDiv('bc-prof-preview-kpi-bar');
	}

	const syncStickerOverlay = (rebuild: boolean) => {
		if (!rebuild && activeStickerBox && activeStickerMode === activeMode && sticker.enabled) {
			const placement = resolveBannerStickerPlacement(sticker, activeMode);
			applyBannerStickerVars(activeStickerBox, sticker, 1, activeMode);
			activeStickerBox.dataset.custom = String(placement.isCustom);
			const sz = activeStickerBox.querySelector<HTMLElement>('.bc-sticker-bar-sz');
			if (sz) sz.setText(`${Math.round(placement.height)}px`);
			const rst = activeStickerBox.querySelector<HTMLElement>('.bc-sticker-bar-btn.is-reset');
			if (rst) rst.classList.toggle('bc-hidden', !placement.isCustom);
			return;
		}

		stickerHost.empty();
		activeStickerBox = null;
		activeStickerMode = activeMode;
		const stEl = appendBannerSticker(
			stickerHost,
			sticker,
			spaceIndex,
			sticker.enabled
				? {
					scale: 1,
					onLiveChange: () => {
						syncStickerControls?.();
					},
					onCommit: async () => {
						syncStickerControls?.();
						await onSave(false);
					},
				}
				: undefined,
			activeMode,
		);
		if (stEl) {
			activeStickerBox = stEl;
			applyBannerStickerVars(stEl, sticker, 1, activeMode);
		}
	};

	const syncPreview = (rebuildSticker = true) => {
		const bannerSrc = profile.bannerPath ? spaceIndex.resolveImageSrc(profile.bannerPath) : null;
		const focusY = profile.bannerFocusY ?? 35;
		if (bannerSrc) {
			previewBox.classList.remove('bc-prof-preview-fallback');
			const safeBannerSrc = bannerSrc.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
			previewBox.style.backgroundImage = `url("${safeBannerSrc}")`;
			previewBox.style.backgroundPosition = `center ${focusY}%`;
		} else {
			previewBox.classList.add('bc-prof-preview-fallback');
			previewBox.style.removeProperty('background-image');
			previewBox.style.backgroundPosition = `center ${focusY}%`;
		}
		previewBox.dataset.mode = activeMode;
		previewBox.dataset.hidden = String(profile.showBanner === false);
		previewBox.dataset.avatarShape = normalizeAvatarShape(profile.avatarShape);
		applyAvatarSizeVar(previewBox, profile);

		const modeLabel = getBannerStickerModeLabel(activeMode);
		const focalLabel = t('set_prof_focal_y', { n: focusY }).replace(/\s*·\s*/g, ' ');
		const bannerOffSuffix = profile.showBanner === false ? ` · ${t('set_prof_banner_off')}` : '';
		modeTag.setText(`${modeLabel} · ${PREVIEW_REAL_HEIGHTS[activeMode]}px · ${focalLabel}${bannerOffSuffix}`);

		syncStickerOverlay(rebuildSticker);

		const displayName = (profile.displayName || DEFAULT_PROFILE.displayName).trim();
		ctxBar.setMeta(formatProfileMeta());
		const isDash = activeMode === 'dashboard';
		const isSlim = activeMode === 'slim';

		namePreviewEl.setText(isDash ? t('home_hello', { name: displayName }) : displayName);

		const countText = t('notes_count', { count: activeSpaceCount });
		if (isDash) {
			subPreviewEl.setText(`${activeSpaceName.toUpperCase()} · ${curYear}`);
		} else {
			subPreviewEl.setText(`${activeSpaceName} · ${countText}`);
		}

		const bioText = (profile.bio ?? '').trim();
		bioPreviewEl.setText(bioText);
		bioPreviewEl.classList.toggle('bc-hidden', !bioText || isDash || isSlim);

		kpiDock.classList.toggle('bc-hidden', !isDash);

		const avatarSrc = profile.avatarPath ? spaceIndex.resolveImageSrc(profile.avatarPath) : null;
		const existingImg = avatarEl.querySelector<HTMLImageElement>('img');
		if (avatarSrc) {
			if (existingImg && existingImg.getAttribute('src') === avatarSrc) {
				applyAvatarCropVars(existingImg, profile);
			} else {
				avatarEl.empty();
				const img = avatarEl.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: displayName, src: avatarSrc } });
				applyAvatarCropVars(img, profile);
				img.onerror = () => {
					avatarEl.empty();
					avatarEl.setText(displayName.charAt(0).toUpperCase() || 'B');
				};
			}
		} else {
			avatarEl.empty();
			avatarEl.setText(displayName.charAt(0).toUpperCase() || 'B');
		}
	};

	syncPreview(true);

	const wireInputField = (opts: {
		host: HTMLElement;
		counterHost?: HTMLElement;
		value: string;
		placeholder: string;
		onLive: (v: string) => void;
		onCommit: (v: string) => void | Promise<void>;
		mono?: boolean;
		suggestImages?: boolean;
		maxLength?: number;
		uploadPrefix?: string;
		wide?: boolean;
	}) => {
		const {
			host, counterHost, value, placeholder, onLive, onCommit,
			mono = false, suggestImages = false, maxLength, uploadPrefix, wide = false,
		} = opts;

		let counterEl: HTMLSpanElement | null = null;
		const syncCounter = (len: number) => {
			if (!counterEl || !maxLength) return;
			counterEl.setText(`${len} / ${maxLength}`);
			counterEl.classList.toggle('bc-text-accent', len >= maxLength);
			counterEl.classList.toggle('bc-text-faint', len < maxLength);
		};
		if (maxLength && counterHost) {
			counterEl = counterHost.createSpan({ cls: 'bc-mono bc-bio-counter bc-text-faint bc-trakt-counter' });
			syncCounter(value.length);
		}

		const rowWrap = uploadPrefix ? host.createDiv('bc-media-input-row bc-trakt-media-ctrl') : host;
		const inp = rowWrap.createEl('input', {
			type: 'text',
			cls: `bc-input ${mono ? 'bc-mono' : ''} ${wide ? 'bc-w-full' : 'bc-trakt-field-in'}`,
			placeholder,
			value: maxLength ? value.slice(0, maxLength) : value,
		});
		if (maxLength) inp.maxLength = maxLength;
		inp.addEventListener('input', () => {
			if (maxLength && inp.value.length > maxLength) {
				inp.value = inp.value.slice(0, maxLength);
			}
			syncCounter(inp.value.length);
			onLive(inp.value);
		});
		inp.addEventListener('change', () => {
			const clean = maxLength ? inp.value.trim().slice(0, maxLength) : inp.value.trim();
			inp.value = clean;
			syncCounter(clean.length);
			void onCommit(clean);
		});
		if (suggestImages) {
			attachEditorialSuggester({
				input: inp,
				maxItems: 24,
				cacheCandidates: false,
				getCandidates: () => getVaultImages(app, profile.mediaFolder),
				onSelect: (v) => { inp.value = v; onLive(v); void onCommit(v); },
			});
		}
		if (uploadPrefix) {
			const upBtn = rowWrap.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-media-upload-btn',
				attr: { 'aria-label': t('set_media_upload') },
			});
			createIcon(upBtn, 'upload', 13);
			upBtn.createSpan({ text: t('set_media_upload') });
			upBtn.onclick = () => {
				openLocalImageUploader({
					app,
					folder: resolveDefaultMediaFolder(app, profile.mediaFolder),
					prefix: uploadPrefix,
					onUploaded: async (vaultPath) => {
						inp.value = vaultPath;
						onLive(vaultPath);
						await onCommit(vaultPath);
					},
				});
			};
		}
		return inp;
	};

	// ── Group 1: Identity ───────────────────────────────────────────────────
	createTraktSectionHead(sec, t('set_profile_identity'), t('set_profile_identity_desc'));
	const idGroup = sec.createDiv('bc-trakt-group');
	idGroup.dataset.setAnchor = 'prof-identity';

	const nameRow = createTraktRow({
		parent: idGroup,
		icon: 'user',
		activeIcon: true,
		title: t('set_profile_name'),
	});
	wireInputField({
		host: nameRow.ctrl,
		counterHost: nameRow.titleEl,
		value: profile.displayName ?? '',
		placeholder: 'Explorer',
		maxLength: 40,
		onLive: (v) => { profile.displayName = v || DEFAULT_PROFILE.displayName; syncPreview(false); },
		onCommit: async (v) => { profile.displayName = v || DEFAULT_PROFILE.displayName; syncPreview(false); await onSave(true); },
	});

	const bioRow = createTraktRow({
		parent: idGroup,
		icon: 'file-text',
		title: t('set_profile_bio'),
	});
	wireInputField({
		host: bioRow.ctrl,
		counterHost: bioRow.titleEl,
		value: profile.bio ?? '',
		placeholder: t('set_profile_bio_ph'),
		maxLength: 120,
		onLive: (v) => { profile.bio = v; syncPreview(false); },
		onCommit: async (v) => { profile.bio = v; syncPreview(false); await onSave(false); },
	});

	// ── Group 2: Avatar & Banner Media ──────────────────────────────────────
	createTraktSectionHead(sec, t('set_profile_media'), t('set_profile_media_desc'));
	const mediaGroup = sec.createDiv('bc-trakt-group');
	mediaGroup.dataset.setAnchor = 'prof-media';

	const avatarRow = createTraktRow({
		parent: mediaGroup,
		icon: 'image',
		activeIcon: Boolean(profile.avatarPath),
		title: t('set_profile_avatar'),
		withSubpanel: true,
	});
	const avatarCropHost = avatarRow.subpanel!;

	const renderAvatarCropControls = () => {
		avatarCropHost.empty();
		const hasAvatar = Boolean(profile.avatarPath?.trim());
		avatarCropHost.classList.toggle('bc-hidden', !hasAvatar);
		if (!hasAvatar) return;

		const crop = resolveAvatarCrop(profile);
		const row = avatarCropHost.createDiv('bc-avatar-crop-row');

		const syncResetState = (btn: HTMLButtonElement) => {
			const c = resolveAvatarCrop(profile);
			btn.disabled = c.x === 50 && c.y === 50 && c.zoom === 100;
		};

		let resetBtn!: HTMLButtonElement;

		createEditorialSlider({
			parent: row,
			label: t('set_prof_avatar_x'),
			value: crop.x,
			min: 0,
			max: 100,
			step: 1,
			formatValue: (v) => `${v}%`,
			onInput: (v) => {
				profile.avatarFocusX = v;
				syncPreview(false);
				syncResetState(resetBtn);
			},
			onChange: async (v) => {
				profile.avatarFocusX = v;
				syncPreview(false);
				syncResetState(resetBtn);
				await onSave(true);
			},
		});

		createEditorialSlider({
			parent: row,
			label: t('set_prof_avatar_y'),
			value: crop.y,
			min: 0,
			max: 100,
			step: 1,
			formatValue: (v) => `${v}%`,
			onInput: (v) => {
				profile.avatarFocusY = v;
				syncPreview(false);
				syncResetState(resetBtn);
			},
			onChange: async (v) => {
				profile.avatarFocusY = v;
				syncPreview(false);
				syncResetState(resetBtn);
				await onSave(true);
			},
		});

		createEditorialSlider({
			parent: row,
			label: t('set_prof_avatar_zoom'),
			value: crop.zoom,
			min: 100,
			max: 250,
			step: 5,
			formatValue: (v) => `${v}%`,
			onInput: (v) => {
				profile.avatarZoom = v;
				syncPreview(false);
				syncResetState(resetBtn);
			},
			onChange: async (v) => {
				profile.avatarZoom = v;
				syncPreview(false);
				syncResetState(resetBtn);
				await onSave(true);
			},
		});

		resetBtn = row.createEl('button', {
			type: 'button',
			text: t('wb_widget_color_reset'),
			cls: 'bc-btn bc-btn-ghost bc-avatar-crop-reset',
		});
		syncResetState(resetBtn);
		resetBtn.onclick = async () => {
			profile.avatarFocusX = 50;
			profile.avatarFocusY = 50;
			profile.avatarZoom = 100;
			renderAvatarCropControls();
			syncPreview(false);
			await onSave(true);
		};
	};

	renderAvatarCropControls();

	wireInputField({
		host: avatarRow.ctrl,
		value: profile.avatarPath ?? '',
		placeholder: t('set_profile_banner_ph'),
		mono: true,
		suggestImages: true,
		uploadPrefix: 'avatar',
		onLive: (v) => {
			const hadAvatar = Boolean(profile.avatarPath?.trim());
			profile.avatarPath = v.trim();
			const hasNow = Boolean(profile.avatarPath);
			avatarRow.iconTile.dataset.active = String(hasNow);
			if (hadAvatar !== hasNow) renderAvatarCropControls();
			syncPreview(false);
		},
		onCommit: async (v) => {
			profile.avatarPath = v;
			renderAvatarCropControls();
			syncPreview(false);
			await onSave(true);
		},
	});

	const avatarShapeRow = createTraktRow({
		parent: mediaGroup,
		icon: 'user',
		activeIcon: normalizeAvatarShape(profile.avatarShape) !== 'circle' || resolveAvatarSize(profile) !== 100,
		title: t('set_prof_avatar_shape'),
		withSubpanel: true,
	});
	const avatarSizeHost = avatarShapeRow.subpanel!;
	const formatAvatarSizeLabel = (pct: number): string => {
		const shape = normalizeAvatarShape(profile.avatarShape);
		const scale = pct / 100;
		const baseW = shape === 'portrait' ? 122 : shape === 'square' ? 96 : 78;
		const baseH = shape === 'portrait' ? 168 : shape === 'square' ? 96 : 78;
		return `${pct}% · ${Math.round(baseW * scale)}×${Math.round(baseH * scale)}`;
	};

	const renderAvatarSizeControl = () => {
		avatarSizeHost.empty();
		const row = avatarSizeHost.createDiv('bc-insp-blur-row');
		let resetSizeBtn!: HTMLButtonElement;
		const syncReset = () => {
			const cur = resolveAvatarSize(profile);
			resetSizeBtn.disabled = cur === 100;
			avatarShapeRow.iconTile.dataset.active = String(
				normalizeAvatarShape(profile.avatarShape) !== 'circle' || cur !== 100,
			);
		};
		createEditorialSlider({
			parent: row,
			label: t('set_prof_avatar_size'),
			value: resolveAvatarSize(profile),
			min: 70,
			max: 220,
			step: 5,
			formatValue: formatAvatarSizeLabel,
			onInput: (v) => {
				profile.avatarSize = v === 100 ? undefined : v;
				syncPreview(false);
				syncReset();
			},
			onChange: async (v) => {
				profile.avatarSize = v === 100 ? undefined : v;
				syncPreview(false);
				syncReset();
				await onSave(true);
			},
		});
		resetSizeBtn = row.createEl('button', {
			type: 'button',
			text: t('wb_widget_color_reset'),
			cls: 'bc-btn bc-btn-ghost bc-avatar-crop-reset',
		});
		syncReset();
		resetSizeBtn.onclick = async () => {
			profile.avatarSize = undefined;
			renderAvatarSizeControl();
			syncPreview(false);
			await onSave(true);
		};
	};

	createEditorialSegmented<ProfileAvatarShape>({
		parent: avatarShapeRow.ctrl,
		value: normalizeAvatarShape(profile.avatarShape),
		options: [
			{ value: 'circle', label: t('set_prof_avatar_shape_circle') },
			{ value: 'square', label: t('set_prof_avatar_shape_square') },
			{ value: 'portrait', label: t('set_prof_avatar_shape_portrait') },
		],
		onChange: async (nextShape) => {
			profile.avatarShape = nextShape === 'circle' ? undefined : nextShape;
			renderAvatarSizeControl();
			syncPreview(false);
			await onSave(true);
		},
	});
	renderAvatarSizeControl();

	const bannerRow = createTraktRow({
		parent: mediaGroup,
		icon: 'image',
		activeIcon: Boolean(profile.bannerPath),
		title: t('set_profile_banner'),
	});
	wireInputField({
		host: bannerRow.ctrl,
		value: profile.bannerPath ?? '',
		placeholder: t('set_profile_banner_ph'),
		mono: true,
		suggestImages: true,
		uploadPrefix: 'banner',
		onLive: (v) => { profile.bannerPath = v.trim(); bannerRow.iconTile.dataset.active = String(Boolean(profile.bannerPath)); syncPreview(false); },
		onCommit: async (v) => { profile.bannerPath = v; syncPreview(false); await onSave(true); },
	});

	const folderRow = createTraktRow({
		parent: mediaGroup,
		icon: 'folder',
		title: t('set_media_folder'),
	});
	const folderIn = folderRow.ctrl.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-trakt-field-in',
		placeholder: resolveDefaultMediaFolder(app),
		value: profile.mediaFolder ?? '',
	});
	folderIn.addEventListener('change', () => {
		const raw = folderIn.value.trim();
		const safe = raw ? sanitizeMediaFolder(raw) : undefined;
		profile.mediaFolder = safe;
		folderIn.value = safe ?? '';
		void onSave(false);
	});
	attachEditorialSuggester({
		input: folderIn,
		cacheCandidates: true,
		getCandidates: () => getVaultFolders(app),
		onSelect: (v) => {
			const safe = sanitizeMediaFolder(v);
			folderIn.value = safe ?? '';
			profile.mediaFolder = safe;
			void onSave(false);
		},
	});

	// ── Group 3: Banner Framing & Mascot / Sticker ──────────────────────────
	createTraktSectionHead(sec, t('set_profile_framing'), t('set_profile_framing_desc'));
	const frameGroup = sec.createDiv('bc-trakt-group');
	frameGroup.dataset.setAnchor = 'prof-framing';

	const focalRow = createTraktRow({
		parent: frameGroup,
		icon: 'sliders-horizontal',
		title: t('set_profile_banner_focus'),
	});
	const sliderHost = focalRow.ctrl.createDiv('bc-trakt-slider-host');
	createEditorialSlider({
		parent: sliderHost,
		label: t('set_profile_banner_focus'),
		value: profile.bannerFocusY ?? 35,
		min: 0,
		max: 100,
		step: 5,
		formatValue: (v) => `${v}%`,
		onInput: (v) => {
			profile.bannerFocusY = v;
			syncPreview(false);
		},
		onChange: async (v) => {
			profile.bannerFocusY = v;
			syncPreview(false);
			await onSave(true);
		},
	});

	const showRow = createTraktRow({
		parent: frameGroup,
		icon: 'eye',
		activeIcon: profile.showBanner !== false,
		title: t('set_profile_show_banner'),
		desc: t('set_profile_show_banner_desc'),
	});
	createEditorialToggle({
		parent: showRow.ctrl,
		checked: profile.showBanner !== false,
		onChange: async (on) => {
			profile.showBanner = on;
			showRow.iconTile.dataset.active = String(on);
			syncPreview(false);
			await onSave(false);
		},
	});

	// Banner Mascot / Sticker Row + Inline Indented Per-View Controls
	const stickerRow = createTraktRow({
		parent: frameGroup,
		icon: 'sparkles',
		activeIcon: Boolean(sticker.enabled),
		title: t('set_sticker_heading'),
		desc: t('set_sticker_desc'),
		anchor: 'prof-sticker',
		withSubpanel: true,
	});
	const stickerBodyHost = stickerRow.subpanel!;

	const renderStickerBody = () => {
		stickerBodyHost.empty();
		syncStickerControls = null;
		const isOn = Boolean(sticker.enabled);
		stickerBodyHost.classList.toggle('bc-hidden', !isOn);
		stickerRow.iconTile.dataset.active = String(isOn);
		if (!isOn) return;

		const pathBlock = stickerBodyHost.createDiv();
		pathBlock.createDiv({ text: t('set_sticker_image'), cls: 'bc-s-62' });
		wireInputField({
			host: pathBlock,
			value: sticker.path ?? '',
			placeholder: t('set_profile_banner_ph'),
			mono: true,
			suggestImages: true,
			uploadPrefix: 'sticker',
			wide: true,
			onLive: (v) => { sticker.path = v.trim(); syncPreview(true); },
			onCommit: async (v) => { sticker.path = v; syncPreview(true); await onSave(false); },
		});

		// Active View Mode Indicator (Auto-scaled vs Custom) + Per-View Reset
		const modeBar = stickerBodyHost.createDiv('bc-sticker-mode-bar');
		const modeBarLeft = modeBar.createDiv('bc-sticker-mode-bar-l');
		const modePill = modeBarLeft.createSpan({ cls: 'bc-sticker-mode-pill bc-mono' });
		const statusPill = modeBarLeft.createSpan({ cls: 'bc-sticker-status-pill bc-mono' });
		const resetViewBtn = modeBar.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-sticker-reset-btn',
		});
		createIcon(resetViewBtn, 'rotate-ccw', 12);
		resetViewBtn.createSpan({ text: t('wb_widget_color_reset') });
		resetViewBtn.onclick = async () => {
			resetBannerStickerViewPlacement(sticker, activeMode);
			syncPreview(false);
			syncStickerControls?.();
			await onSave(false);
		};

		const curPlacement = resolveBannerStickerPlacement(sticker, activeMode);

		const stGrid = stickerBodyHost.createDiv('bc-field-grid-2 bc-sticker-sliders');
		const xSliderWrap = createEditorialSlider({
			parent: stGrid.createDiv(),
			label: t('set_sticker_x'),
			value: curPlacement.x,
			min: 0,
			max: 100,
			step: 1,
			formatValue: (v) => `${v}%`,
			onInput: (v) => {
				updateBannerStickerViewPlacement(sticker, activeMode, { x: v });
				syncPreview(false);
				syncStickerControls?.();
			},
			onChange: async (v) => {
				updateBannerStickerViewPlacement(sticker, activeMode, { x: v });
				syncPreview(false);
				syncStickerControls?.();
				await onSave(false);
			},
		});

		const ySliderWrap = createEditorialSlider({
			parent: stGrid.createDiv(),
			label: t('set_sticker_y'),
			value: curPlacement.y,
			min: STICKER_MIN_Y,
			max: STICKER_MAX_Y,
			step: 2,
			formatValue: (v) => `${v}px`,
			onInput: (v) => {
				updateBannerStickerViewPlacement(sticker, activeMode, { y: v });
				syncPreview(false);
				syncStickerControls?.();
			},
			onChange: async (v) => {
				updateBannerStickerViewPlacement(sticker, activeMode, { y: v });
				syncPreview(false);
				syncStickerControls?.();
				await onSave(false);
			},
		});

		const hSliderWrap = createEditorialSlider({
			parent: stGrid.createDiv(),
			label: t('set_sticker_height'),
			value: curPlacement.height,
			min: STICKER_MIN_HEIGHT,
			max: STICKER_MAX_HEIGHT,
			step: 4,
			formatValue: (v) => `${v}px`,
			onInput: (v) => {
				updateBannerStickerViewPlacement(sticker, activeMode, { height: v });
				syncPreview(false);
				syncStickerControls?.();
			},
			onChange: async (v) => {
				updateBannerStickerViewPlacement(sticker, activeMode, { height: v });
				syncPreview(false);
				syncStickerControls?.();
				await onSave(false);
			},
		});

		const flipRow = stGrid.createDiv('bc-trakt-subrow');
		flipRow.createSpan({ text: t('set_sticker_flip'), cls: 'bc-trakt-subrow-lbl' });
		const flipToggleBtn = createEditorialToggle({
			parent: flipRow,
			checked: curPlacement.flipX,
			onChange: async (on) => {
				updateBannerStickerViewPlacement(sticker, activeMode, { flipX: on });
				syncPreview(false);
				syncStickerControls?.();
				await onSave(false);
			},
		});

		const syncSliderDom = (wrap: HTMLElement, val: number, fmt: (n: number) => string) => {
			const inp = wrap.querySelector<HTMLInputElement>('input.bc-range');
			const lbl = wrap.querySelector<HTMLElement>('.bc-slider-head .bc-mono');
			if (inp) inp.value = String(val);
			if (lbl) lbl.setText(fmt(val));
		};

		syncStickerControls = () => {
			const placed = resolveBannerStickerPlacement(sticker, activeMode);
			const pct = Math.round((BANNER_STICKER_VIEW_SCALES[activeMode] ?? 1) * 100);
			modePill.setText(getBannerStickerModeLabel(activeMode));
			statusPill.dataset.custom = String(placed.isCustom);
			statusPill.setText(
				placed.isCustom
					? `${Math.round(placed.height)}px · ${placed.x}%`
					: `${t('cs_mode_auto')} (${pct}%)`,
			);
			resetViewBtn.classList.toggle('bc-hidden', !placed.isCustom);

			syncSliderDom(xSliderWrap, placed.x, (v) => `${v}%`);
			syncSliderDom(ySliderWrap, placed.y, (v) => `${v}px`);
			syncSliderDom(hSliderWrap, placed.height, (v) => `${v}px`);
			flipToggleBtn.dataset.on = String(placed.flipX);
			flipToggleBtn.setAttribute('aria-checked', String(placed.flipX));
		};

		syncStickerControls();
	};

	createEditorialToggle({
		parent: stickerRow.ctrl,
		checked: Boolean(sticker.enabled),
		onChange: async (on) => {
			sticker.enabled = on;
			renderStickerBody();
			syncPreview(true);
			await onSave(false);
		},
	});
	renderStickerBody();
}
