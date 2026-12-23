import type { App } from 'obsidian';
import type { BannerStickerConfig, CurioSettings } from '../types';
import { DEFAULT_PROFILE } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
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
	DEFAULT_BANNER_STICKER,
	STICKER_MAX_HEIGHT,
	STICKER_MAX_Y,
	STICKER_MIN_HEIGHT,
	STICKER_MIN_Y,
} from '../views/home/BannerSticker';
import { t } from '../i18n';
import { getVaultFolders, getVaultImages } from './VaultSuggester';
import { openLocalImageUploader, resolveDefaultMediaFolder } from './ProfileMediaUpload';

export interface ProfileTabParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	previewMode: 'expanded' | 'slim';
	onSelectPreviewMode: (mode: 'expanded' | 'slim') => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	rerender: () => void;
}

/**
 * Settings -> Profile & Adaptive Banner tab (Unified Settings Studio v2):
 * Live Banner & Focal-Point preview card, Identity & Visual Media cards, and Framing controls.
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
	let syncStickerControls: (() => void) | null = null;

	const sec = parent.createDiv('bc-settings-section');

	// Page Header
	const head = sec.createDiv('bc-settings-head');
	const headLeft = head.createDiv('bc-settings-head-left');
	const h2 = headLeft.createDiv({ text: t('set_profile_heading'), cls: 'bc-display' });
	h2.classList.add('bc-u-page-title');
	headLeft.createDiv({ text: t('set_profile_sub'), cls: 'bc-settings-sub' });

	// ── Card 1: Live Banner Preview ─────────────────────────────────────────
	const previewCard = sec.createDiv('bc-set-card');
	const previewHead = previewCard.createDiv('bc-set-card-head');
	const pTitleGrp = previewHead.createDiv('bc-set-card-title-group');
	pTitleGrp.createDiv({ text: t('set_profile_preview'), cls: 'bc-set-card-title' });
	pTitleGrp.createDiv({ text: t('set_profile_preview_desc'), cls: 'bc-set-card-desc' });

	createEditorialSegmented<'expanded' | 'slim'>({
		parent: previewHead,
		value: previewMode,
		options: [
			{ value: 'expanded', label: t('set_profile_preview_expanded') },
			{ value: 'slim', label: t('set_profile_preview_slim') },
		],
		onChange: (mode) => {
			onSelectPreviewMode(mode);
			previewBox.dataset.mode = mode;
			syncPreview();
		},
	});

	const previewBody = previewCard.createDiv('bc-set-card-body');
	const previewBox = previewBody.createDiv('bc-prof-preview');
	previewBox.dataset.mode = previewMode;
	previewBox.dataset.hidden = String(profile.showBanner === false);

	const focalTag = previewBox.createSpan({ cls: 'bc-prof-preview-tag' });
	const stickerHost = previewBox.createDiv('bc-prof-preview-sticker-host');
	const contentRow = previewBox.createDiv('bc-prof-preview-content');
	const avatarEl = contentRow.createDiv('bc-prof-preview-avatar');
	const textCol = contentRow.createDiv();
	const namePreviewEl = textCol.createDiv({ cls: 'bc-prof-preview-name' });
	const bioPreviewEl = textCol.createDiv({ cls: 'bc-prof-preview-bio' });

	const syncPreview = () => {
		const bannerSrc = profile.bannerPath ? spaceIndex.resolveImageSrc(profile.bannerPath) : null;
		const focusY = profile.bannerFocusY ?? 35;
		if (bannerSrc) {
			previewBox.classList.remove('bc-prof-preview-fallback');
			previewBox.style.backgroundImage = `url("${bannerSrc.replace(/"/g, '\\"')}")`;
			previewBox.style.backgroundPosition = `center ${focusY}%`;
		} else {
			previewBox.classList.add('bc-prof-preview-fallback');
			previewBox.style.removeProperty('background-image');
			previewBox.style.backgroundPosition = `center ${focusY}%`;
		}
		previewBox.dataset.hidden = String(profile.showBanner === false);
		focalTag.setText(
			profile.showBanner === false
				? `${t('set_prof_focal_y', { n: focusY })} · ${t('set_prof_banner_off')}`
				: t('set_prof_focal_y', { n: focusY }),
		);

		stickerHost.empty();
		const previewScale = previewBox.dataset.mode === 'slim' ? 0.34 : 0.56;
		const stImg = appendBannerSticker(
			stickerHost,
			sticker,
			spaceIndex,
			sticker.enabled
				? {
					scale: previewScale,
					onLiveChange: () => {
						syncStickerControls?.();
					},
					onCommit: async () => {
						syncStickerControls?.();
						await onSave(false);
					},
				}
				: undefined,
		);
		if (stImg) {
			applyBannerStickerVars(stImg, sticker, previewScale);
		}

		const displayName = (profile.displayName || DEFAULT_PROFILE.displayName).trim();
		namePreviewEl.setText(displayName);
		bioPreviewEl.setText(profile.bio ?? '');
		bioPreviewEl.style.display = profile.bio ? '' : 'none';

		avatarEl.empty();
		const avatarSrc = profile.avatarPath ? spaceIndex.resolveImageSrc(profile.avatarPath) : null;
		if (avatarSrc) {
			const img = avatarEl.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: displayName, src: avatarSrc } });
			img.onerror = () => {
				avatarEl.empty();
				avatarEl.setText(displayName.charAt(0).toUpperCase() || 'B');
			};
		} else {
			avatarEl.setText(displayName.charAt(0).toUpperCase() || 'B');
		}
	};

	syncPreview();

	// ── Row 2: Two-Column Identity + Visual Media Cards ─────────────────────
	const pairGrid = sec.createDiv('bc-field-grid-2');

	const mkField = (
		parentEl: HTMLElement,
		label: string,
		value: string,
		placeholder: string,
		onLive: (v: string) => void,
		onCommit: (v: string) => void | Promise<void>,
		mono = false,
		suggestImages = false,
		maxLength?: number,
		uploadPrefix?: string,
	) => {
		const block = parentEl.createDiv();
		const lblRow = block.createDiv();
		lblRow.classList.add('bc-s-20');
		const lbl = lblRow.createSpan({ text: label });
		lbl.classList.add('bc-s-21');

		let counterEl: HTMLSpanElement | null = null;
		const syncCounter = (len: number) => {
			if (!counterEl || !maxLength) return;
			counterEl.setText(`${len} / ${maxLength}`);
			counterEl.classList.toggle('bc-text-accent', len >= maxLength);
			counterEl.classList.toggle('bc-text-faint', len < maxLength);
		};
		if (maxLength) {
			counterEl = lblRow.createSpan({ cls: 'bc-mono bc-bio-counter bc-text-faint' });
			syncCounter(value.length);
		}

		const inputRow = uploadPrefix ? block.createDiv('bc-media-input-row') : block;
		const inp = inputRow.createEl('input', {
			type: 'text',
			cls: `bc-input ${mono ? 'bc-mono' : ''}`,
			placeholder,
			value: maxLength ? value.slice(0, maxLength) : value,
		});
		if (maxLength) inp.maxLength = maxLength;
		inp.classList.add('bc-w-full');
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
				cacheCandidates: true,
				getCandidates: () => getVaultImages(app),
				onSelect: (v) => { inp.value = v; onLive(v); void onCommit(v); },
			});
		}
		if (uploadPrefix) {
			const upBtn = inputRow.createEl('button', {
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

	// Left Card: Identity
	const idCard = pairGrid.createDiv('bc-set-card');
	const idHead = idCard.createDiv('bc-set-card-head');
	const idGrp = idHead.createDiv('bc-set-card-title-group');
	idGrp.createDiv({ text: t('set_profile_identity'), cls: 'bc-set-card-title' });
	idGrp.createDiv({ text: t('set_profile_identity_desc'), cls: 'bc-set-card-desc' });
	const idBody = idCard.createDiv('bc-set-card-body');

	mkField(
		idBody,
		t('set_profile_name'),
		profile.displayName ?? '',
		'Explorer',
		(v) => { profile.displayName = v || DEFAULT_PROFILE.displayName; syncPreview(); },
		async (v) => { profile.displayName = v || DEFAULT_PROFILE.displayName; syncPreview(); await onSave(true); },
		false,
		false,
		40,
	);

	mkField(
		idBody,
		t('set_profile_bio'),
		profile.bio ?? '',
		t('set_profile_bio_ph'),
		(v) => { profile.bio = v; syncPreview(); },
		async (v) => { profile.bio = v; syncPreview(); await onSave(false); },
		false,
		false,
		120,
	);

	// Right Card: Avatar & Banner Media
	const mediaCard = pairGrid.createDiv('bc-set-card');
	const mediaHead = mediaCard.createDiv('bc-set-card-head');
	const mediaGrp = mediaHead.createDiv('bc-set-card-title-group');
	mediaGrp.createDiv({ text: t('set_profile_media'), cls: 'bc-set-card-title' });
	mediaGrp.createDiv({ text: t('set_profile_media_desc'), cls: 'bc-set-card-desc' });
	const mediaBody = mediaCard.createDiv('bc-set-card-body');

	mkField(
		mediaBody,
		t('set_profile_avatar'),
		profile.avatarPath ?? '',
		t('set_profile_banner_ph'),
		(v) => { profile.avatarPath = v.trim(); syncPreview(); },
		async (v) => { profile.avatarPath = v; syncPreview(); await onSave(true); },
		true,
		true,
		undefined,
		'avatar',
	);

	mkField(
		mediaBody,
		t('set_profile_banner'),
		profile.bannerPath ?? '',
		t('set_profile_banner_ph'),
		(v) => { profile.bannerPath = v.trim(); syncPreview(); },
		async (v) => { profile.bannerPath = v; syncPreview(); await onSave(true); },
		true,
		true,
		undefined,
		'banner',
	);

	// Vault Upload Folder (for local image uploads)
	const folderBlock = mediaBody.createDiv();
	const folderLblRow = folderBlock.createDiv();
	folderLblRow.classList.add('bc-s-20');
	folderLblRow.createSpan({ text: t('set_media_folder') }).classList.add('bc-s-21');
	const folderIn = folderBlock.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-w-full',
		placeholder: resolveDefaultMediaFolder(app),
		value: profile.mediaFolder ?? '',
	});
	folderIn.addEventListener('change', () => {
		profile.mediaFolder = folderIn.value.trim() || undefined;
		void onSave(false);
	});
	attachEditorialSuggester({
		input: folderIn,
		cacheCandidates: true,
		getCandidates: () => getVaultFolders(app),
		onSelect: (v) => {
			folderIn.value = v;
			profile.mediaFolder = v;
			void onSave(false);
		},
	});

	// ── Card 3: Banner Framing & Behavior ───────────────────────────────────
	const frameCard = sec.createDiv('bc-set-card');
	const frameHead = frameCard.createDiv('bc-set-card-head');
	const frameGrp = frameHead.createDiv('bc-set-card-title-group');
	frameGrp.createDiv({ text: t('set_profile_framing'), cls: 'bc-set-card-title' });
	frameGrp.createDiv({ text: t('set_profile_framing_desc'), cls: 'bc-set-card-desc' });
	const frameBody = frameCard.createDiv('bc-set-card-body');

	const sliderHost = frameBody.createDiv();
	createEditorialSlider({
		parent: sliderHost,
		label: t('set_profile_banner_focus'),
		value: profile.bannerFocusY ?? 35,
		min: 0,
		max: 100,
		step: 5,
		formatValue: (v) => `${v}%`,
		onChange: async (v) => {
			profile.bannerFocusY = v;
			syncPreview();
			await onSave(true);
		},
	});

	const showRow = frameBody.createDiv('bc-set-row-box');
	const showLeft = showRow.createDiv();
	showLeft.createDiv({ text: t('set_profile_show_banner'), cls: 'bc-set-row-title' });
	showLeft.createDiv({ text: t('set_profile_show_banner_desc'), cls: 'bc-set-row-desc' });
	createEditorialToggle({
		parent: showRow,
		checked: profile.showBanner !== false,
		onChange: async (on) => {
			profile.showBanner = on;
			syncPreview();
			await onSave(false);
		},
	});

	// ── Card 4: Banner Mascot / Sticker (MyAnimeList-inspired) ──────────────
	const stickerCard = sec.createDiv('bc-set-card');
	const stickerHead = stickerCard.createDiv('bc-set-card-head');
	const stGrp = stickerHead.createDiv('bc-set-card-title-group');
	stGrp.createDiv({ text: t('set_sticker_heading'), cls: 'bc-set-card-title' });
	stGrp.createDiv({ text: t('set_sticker_desc'), cls: 'bc-set-card-desc' });

	const stickerBodyHost = stickerCard.createDiv();
	const renderStickerBody = () => {
		stickerBodyHost.empty();
		syncStickerControls = null;
		if (!sticker.enabled) return;

		const stBody = stickerBodyHost.createDiv('bc-set-card-body');
		mkField(
			stBody,
			t('set_sticker_image'),
			sticker.path ?? '',
			t('set_profile_banner_ph'),
			(v) => { sticker.path = v.trim(); syncPreview(); },
			async (v) => { sticker.path = v; syncPreview(); await onSave(false); },
			true,
			true,
			undefined,
			'sticker',
		);

		const stGrid = stBody.createDiv('bc-field-grid-2');
		const xSliderWrap = createEditorialSlider({
			parent: stGrid.createDiv(),
			label: t('set_sticker_x'),
			value: sticker.x,
			min: 0,
			max: 100,
			step: 1,
			formatValue: (v) => `${v}%`,
			onInput: (v) => { sticker.x = v; syncPreview(); },
			onChange: async (v) => { sticker.x = v; syncPreview(); await onSave(false); },
		});

		const ySliderWrap = createEditorialSlider({
			parent: stGrid.createDiv(),
			label: t('set_sticker_y'),
			value: sticker.y,
			min: STICKER_MIN_Y,
			max: STICKER_MAX_Y,
			step: 2,
			formatValue: (v) => `${v}px`,
			onInput: (v) => { sticker.y = v; syncPreview(); },
			onChange: async (v) => { sticker.y = v; syncPreview(); await onSave(false); },
		});

		const hSliderWrap = createEditorialSlider({
			parent: stGrid.createDiv(),
			label: t('set_sticker_height'),
			value: sticker.height,
			min: STICKER_MIN_HEIGHT,
			max: STICKER_MAX_HEIGHT,
			step: 4,
			formatValue: (v) => `${v}px`,
			onInput: (v) => { sticker.height = v; syncPreview(); },
			onChange: async (v) => { sticker.height = v; syncPreview(); await onSave(false); },
		});

		const flipRow = stGrid.createDiv('bc-set-row-box');
		flipRow.createDiv({ text: t('set_sticker_flip'), cls: 'bc-set-row-title' });
		const flipToggleBtn = createEditorialToggle({
			parent: flipRow,
			checked: Boolean(sticker.flipX),
			onChange: async (on) => {
				sticker.flipX = on;
				syncPreview();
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
			syncSliderDom(xSliderWrap, sticker.x, (v) => `${v}%`);
			syncSliderDom(ySliderWrap, sticker.y, (v) => `${v}px`);
			syncSliderDom(hSliderWrap, sticker.height, (v) => `${v}px`);
			flipToggleBtn.dataset.on = String(Boolean(sticker.flipX));
			flipToggleBtn.setAttribute('aria-checked', String(Boolean(sticker.flipX)));
		};
	};

	createEditorialToggle({
		parent: stickerHead,
		checked: Boolean(sticker.enabled),
		onChange: async (on) => {
			sticker.enabled = on;
			renderStickerBody();
			syncPreview();
			await onSave(false);
		},
	});
	renderStickerBody();
}
