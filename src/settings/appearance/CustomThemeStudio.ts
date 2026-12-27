import { Notice, TFile, type App } from 'obsidian';
import type {
	AtmosphereIntensity,
	AtmosphereScope,
	CurioSettings,
	CustomThemeConfig,
	CustomThemeParticlePreset,
} from '../../types';
import { DEFAULT_AMBIENT } from '../../types';
import { downloadJsonFile } from '../../core/ExportUtils';
import {
	resolveAtmosphereIntensity,
	resolveAtmosphereScope,
} from '../../core/SeasonalDecor';
import {
	exportCustomThemeJson,
	extractThemeMediaPalette,
	isVideoMediaPath,
	resolveThemeMediaUrl,
	syncCustomThemesToRegistry,
	toCustomThemeSeasonId,
} from '../../core/themes';
import { t, type I18nKey } from '../../i18n';
import {
	attachEditorialSuggester,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialSlider,
	createIcon,
	openColorPickerPopover,
	setButtonContent,
} from '../../ui/primitives';
import { openLocalImageUploader } from '../ProfileMediaUpload';
import { createTraktRow, createTraktSectionHead, uid } from '../SettingsRenderer';
import { getVaultImages } from '../VaultSuggester';

export interface CustomThemeStudioParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	editingCustomThemeId: string;
	onBack: () => void;
	applyLiveTheme: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

const PARTICLE_OPTIONS: { value: CustomThemeParticlePreset; labelKey: I18nKey }[] = [
	{ value: 'none', labelKey: 'set_ts_p_none' },
	{ value: 'snow', labelKey: 'set_ts_p_snow' },
	{ value: 'sakura', labelKey: 'set_ts_p_sakura' },
	{ value: 'petals', labelKey: 'set_ts_p_petals' },
	{ value: 'rain', labelKey: 'set_ts_p_rain' },
	{ value: 'starry', labelKey: 'set_ts_p_starry' },
	{ value: 'motes', labelKey: 'set_ts_p_motes' },
	{ value: 'leaves', labelKey: 'set_ts_p_leaves' },
	{ value: 'sunset', labelKey: 'set_ts_p_sunset' },
	{ value: 'moonlit', labelKey: 'set_ts_p_moonlit' },
];

const VAULT_VIDEO_EXTS = new Set(['mp4', 'webm']);

function clamp(val: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, val));
}

function getVaultThemeMedia(app: App, preferredFolder?: string): string[] {
	const images = getVaultImages(app, preferredFolder);
	const videos: string[] = [];
	for (const f of app.vault.getFiles()) {
		if (f instanceof TFile && VAULT_VIDEO_EXTS.has(f.extension.toLowerCase())) {
			videos.push(f.path);
		}
	}
	if (videos.length === 0) return images;
	const combined = [...images, ...videos];
	const clean = preferredFolder
		? preferredFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
		: '';
	if (!clean) {
		return combined.sort((a, b) => a.localeCompare(b));
	}
	const prefix = `${clean.toLowerCase()}/`;
	const preferred: string[] = [];
	const rest: string[] = [];
	for (const p of combined) {
		if (p.toLowerCase().startsWith(prefix)) {
			preferred.push(p);
		} else {
			rest.push(p);
		}
	}
	preferred.sort((a, b) => a.localeCompare(b));
	rest.sort((a, b) => a.localeCompare(b));
	return [...preferred, ...rest];
}

/**
 * 2-Column Custom Theme Studio with Sticky Live Preview (matching Cover & Shelf):
 * - Left: Identity, Artwork (GIF / Image + TopBar Strip), Color Palette (Auto-Analyze + Swatches + Accent/Tint), Ambient Particles
 * - Right: Sticky miniature Curio frame (TopBar Strip + Full Canvas + Palette Readout) updating live on every edit
 */
export function renderCustomThemeStudio(params: CustomThemeStudioParams): void {
	const { parent, app, settings, editingCustomThemeId, onBack, applyLiveTheme, onSave } = params;

	const ambient = settings.ambient ?? { ...DEFAULT_AMBIENT };
	settings.ambient = ambient;
	const existingList = ambient.customThemes ?? [];
	const existing = editingCustomThemeId === '__new__'
		? undefined
		: existingList.find(ct => ct.id === editingCustomThemeId);
	const isNew = !existing;

	const draft: CustomThemeConfig = existing
		? {
			...existing,
			extractedSwatches: existing.extractedSwatches ? [...existing.extractedSwatches] : [],
		}
		: {
			id: uid('ct'),
			name: '',
			subtitle: '',
			backdropPath: '',
			topBarMode: 'crop',
			topBarPath: '',
			topBarFocusY: 50,
			particlePreset: 'none',
			particleDensity: 1,
			accentHex: settings.accentHex,
			surfaceTintHex: undefined,
			extractedSwatches: [],
		};

	const buildCleanDraft = (): CustomThemeConfig => {
		const name = draft.name.trim() || t('set_ts_default_name');
		const subtitle = draft.subtitle?.trim() || undefined;
		const backdropPath = draft.backdropPath.trim();
		const topBarMode: CustomThemeConfig['topBarMode'] =
			draft.topBarMode === 'fullscreen' || draft.topBarMode === 'separate'
				? draft.topBarMode
				: 'crop';
		const topBarPath = topBarMode === 'separate' ? (draft.topBarPath?.trim() || undefined) : undefined;
		const topBarFocusY = clamp(Math.round(draft.topBarFocusY ?? 50), 0, 100);
		const particlePreset = draft.particlePreset ?? 'none';
		const particleDensity = Math.round(clamp(draft.particleDensity ?? 1, 0.4, 1.8) * 10) / 10;
		const accentHex = draft.accentHex?.trim() || undefined;
		const surfaceTintHex = draft.surfaceTintHex?.trim() || undefined;
		const extractedSwatches = draft.extractedSwatches && draft.extractedSwatches.length > 0
			? draft.extractedSwatches.slice(0, 6)
			: undefined;

		return {
			id: draft.id,
			name,
			...(subtitle ? { subtitle } : {}),
			backdropPath,
			topBarMode,
			...(topBarPath ? { topBarPath } : {}),
			topBarFocusY,
			particlePreset,
			particleDensity,
			...(accentHex ? { accentHex } : {}),
			...(surfaceTintHex ? { surfaceTintHex } : {}),
			...(extractedSwatches ? { extractedSwatches } : {}),
		};
	};

	const handleSave = async () => {
		const clean = buildCleanDraft();
		const nextList = [...(ambient.customThemes ?? [])];
		const idx = nextList.findIndex(item => item.id === clean.id);
		if (idx >= 0) nextList[idx] = clean;
		else nextList.push(clean);

		ambient.customThemes = nextList;
		ambient.season = toCustomThemeSeasonId(clean.id);
		syncCustomThemesToRegistry(app, ambient.customThemes);
		applyLiveTheme();
		await onSave(false);
		new Notice(t('set_ts_saved', { name: clean.name }));
		onBack();
	};

	// ── Top Bar ─────────────────────────────────────────────────────────────
	const headBar = parent.createDiv('bc-theme-studio-head');
	const headLeft = headBar.createDiv('bc-theme-studio-head-l');

	const backBtn = headLeft.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost' });
	setButtonContent(backBtn, 'arrow-left', t('set_ts_back'), 13);
	backBtn.onclick = onBack;

	const titleEl = headLeft.createDiv({
		text: isNew ? t('set_ts_new_title') : t('set_ts_edit_title', { name: draft.name || t('set_ts_default_name') }),
		cls: 'bc-theme-studio-title bc-display',
	});

	const syncHeadTitle = () => {
		titleEl.setText(
			isNew
				? t('set_ts_new_title')
				: t('set_ts_edit_title', { name: draft.name.trim() || t('set_ts_default_name') }),
		);
	};

	const headRight = headBar.createDiv('bc-theme-studio-head-r');
	if (!isNew) {
		const exportBtn = headRight.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
		setButtonContent(exportBtn, 'copy', t('set_theme_export'), 13);
		exportBtn.onclick = () => {
			void (async () => {
				const clean = buildCleanDraft();
				const json = exportCustomThemeJson(clean);
				try {
					await navigator.clipboard.writeText(json);
				} catch {
					const slug = clean.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-theme';
					downloadJsonFile(`curio-theme-${slug}.json`, JSON.parse(json));
				}
				new Notice(t('set_theme_exported'));
			})();
		};
	}

	const saveBtn = headRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent' });
	setButtonContent(saveBtn, 'check', t('set_ts_save'), 13);
	saveBtn.onclick = () => { void handleSave(); };

	// ── 2-Column Layout: Left Controls + Right Sticky Live Preview ──────────
	const layout = parent.createDiv('bc-theme-studio-layout');
	const controlsCol = layout.createDiv('bc-theme-studio-controls');
	const previewAside = layout.createDiv('bc-theme-studio-preview');

	// Build Sticky Live Preview Shell first so all controls call `syncPreview()` cleanly
	const prevHead = previewAside.createDiv('bc-ts-prev-head');
	const prevTitle = prevHead.createDiv('bc-ts-prev-title');
	createIcon(prevTitle, 'eye', 12);
	prevTitle.createSpan({ text: t('set_ts_prev_title') });
	prevHead.createSpan({ text: t('set_ts_prev_sub'), cls: 'bc-ct-badge bc-mono' });

	const prevFrame = previewAside.createDiv('bc-ts-prev-frame');
	let prevFullMediaEl: HTMLImageElement | HTMLVideoElement | null = null;
	const prevFullScrim = prevFrame.createDiv('bc-ts-prev-full-scrim');
	const prevTopBar = prevFrame.createDiv('bc-ts-prev-topbar');
	let prevTopBarMediaEl: HTMLImageElement | HTMLVideoElement | null = null;
	const prevTopBarVeil = prevTopBar.createDiv('bc-ts-prev-topbar-veil');
	const prevTabs = prevTopBar.createDiv('bc-ts-prev-tabs');
	prevTabs.createSpan({ text: t('nav_home'), cls: 'bc-ts-prev-tab is-active' });
	prevTabs.createSpan({ text: t('nav_records'), cls: 'bc-ts-prev-tab' });
	prevTabs.createSpan({ text: t('nav_dashboard'), cls: 'bc-ts-prev-tab' });
	const prevTopBarRight = prevTopBar.createDiv('bc-ts-prev-topbar-r');
	prevTopBarRight.createSpan('bc-ts-prev-avatar');

	const prevCanvas = prevFrame.createDiv('bc-ts-prev-canvas');
	let prevCanvasMediaEl: HTMLImageElement | HTMLVideoElement | null = null;
	const prevCanvasScrim = prevCanvas.createDiv('bc-ts-prev-canvas-scrim');
	const prevCards = prevCanvas.createDiv('bc-ts-prev-cards');

	const cardA = prevCards.createDiv('bc-ts-prev-card');
	cardA.createDiv('bc-ts-prev-card-bar');
	cardA.createDiv({ text: '142', cls: 'bc-ts-prev-card-num bc-display' });
	cardA.createDiv({ text: t('set_ts_prev_card_a'), cls: 'bc-ts-prev-card-lbl bc-mono' });

	const cardB = prevCards.createDiv('bc-ts-prev-card');
	cardB.createDiv('bc-ts-prev-card-bar');
	cardB.createDiv({ text: '18d', cls: 'bc-ts-prev-card-num bc-display' });
	cardB.createDiv({ text: t('set_ts_prev_card_b'), cls: 'bc-ts-prev-card-lbl bc-mono' });

	const prevReadout = previewAside.createDiv('bc-ts-prev-readout');

	let lastRenderedFullUrl: string | null | undefined = undefined;
	let lastRenderedTopBarUrl: string | null | undefined = undefined;
	let lastRenderedCanvasUrl: string | null | undefined = undefined;

	const disposePreviewMedia = (el: HTMLImageElement | HTMLVideoElement | null) => {
		if (!el) return;
		if ('pause' in el && typeof el.pause === 'function') {
			el.pause();
		}
		el.remove();
	};

	const mountPreviewMedia = (
		container: HTMLElement,
		beforeNode: HTMLElement,
		url: string,
		cls: string,
	): HTMLImageElement | HTMLVideoElement => {
		if (isVideoMediaPath(url)) {
			const doc = container.ownerDocument;
			const reduced = Boolean(doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
			const shouldPlay = ambient.animated !== false && !reduced;
			const attrs: Record<string, string> = {
				muted: '',
				loop: '',
				playsinline: '',
				preload: 'auto',
				'aria-hidden': 'true',
			};
			if (shouldPlay) {
				attrs.autoplay = '';
			}
			const video = container.createEl('video', { cls: `${cls} bc-ts-prev-video`, attr: attrs });
			video.muted = true;
			video.loop = true;
			video.playsInline = true;
			video.autoplay = shouldPlay;
			video.preload = 'auto';
			video.src = url;
			container.insertBefore(video, beforeNode);
			if (shouldPlay) {
				void video.play().catch(() => {});
			}
			return video;
		}
		const img = container.createEl('img', {
			cls,
			attr: {
				loading: 'eager',
				decoding: 'async',
				alt: draft.name || t('set_ts_default_name'),
			},
		});
		img.src = url;
		container.insertBefore(img, beforeNode);
		return img;
	};

	const syncPreview = () => {
		const effAccent = draft.accentHex || settings.accentHex;
		const effTint = draft.surfaceTintHex || effAccent;
		const focusY = clamp(Math.round(draft.topBarFocusY ?? 50), 0, 100);
		const activeScope = resolveAtmosphereScope(ambient);
		const activeIntensity = resolveAtmosphereIntensity(ambient);
		const isFullscreen = draft.topBarMode === 'fullscreen';

		prevFrame.dataset.ambientScope = activeScope;
		prevFrame.dataset.ambientIntensity = activeIntensity;
		prevFrame.dataset.topbarMode = draft.topBarMode;
		prevFrame.setCssProps({
			'--bc-prev-accent': effAccent,
			'--bc-prev-tint': effTint,
			'--bc-custom-topbar-y': `${focusY}%`,
		});

		const backdropUrl = resolveThemeMediaUrl(app, draft.backdropPath);
		const nextFullUrl = isFullscreen ? backdropUrl : null;
		const nextTopBarUrl = isFullscreen
			? null
			: (draft.topBarMode === 'separate'
				? resolveThemeMediaUrl(app, draft.topBarPath) ?? backdropUrl
				: backdropUrl);
		const nextCanvasUrl = isFullscreen ? null : backdropUrl;

		if (nextFullUrl !== lastRenderedFullUrl) {
			lastRenderedFullUrl = nextFullUrl;
			disposePreviewMedia(prevFullMediaEl);
			prevFullMediaEl = nextFullUrl
				? mountPreviewMedia(prevFrame, prevFullScrim, nextFullUrl, 'bc-ts-prev-full-img')
				: null;
		}

		if (nextTopBarUrl !== lastRenderedTopBarUrl) {
			lastRenderedTopBarUrl = nextTopBarUrl;
			disposePreviewMedia(prevTopBarMediaEl);
			prevTopBarMediaEl = nextTopBarUrl
				? mountPreviewMedia(prevTopBar, prevTopBarVeil, nextTopBarUrl, 'bc-ts-prev-topbar-img')
				: null;
		}

		if (nextCanvasUrl !== lastRenderedCanvasUrl) {
			lastRenderedCanvasUrl = nextCanvasUrl;
			disposePreviewMedia(prevCanvasMediaEl);
			prevCanvasMediaEl = nextCanvasUrl
				? mountPreviewMedia(prevCanvas, prevCanvasScrim, nextCanvasUrl, 'bc-ts-prev-canvas-img')
				: null;
		}

		// Live Palette Swatch & Particle Readout
		prevReadout.empty();

		const swatchesRead = prevReadout.createDiv('bc-ct-meta-l');
		const accDot = swatchesRead.createSpan('bc-ct-dot');
		accDot.setCssProps({ '--bc-swatch-c': effAccent });
		swatchesRead.createSpan({
			text: draft.accentHex ? draft.accentHex.toUpperCase() : t('set_ts_color_unset'),
			cls: 'bc-mono',
		});

		const tintDot = swatchesRead.createSpan('bc-ct-dot');
		tintDot.setCssProps({ '--bc-swatch-c': effTint });
		swatchesRead.createSpan({
			text: draft.surfaceTintHex ? draft.surfaceTintHex.toUpperCase() : t('set_ts_color_unset'),
			cls: 'bc-mono',
		});

		const pOpt = PARTICLE_OPTIONS.find(o => o.value === draft.particlePreset) ?? PARTICLE_OPTIONS[0];
		const pText = draft.particlePreset !== 'none'
			? `${t(pOpt.labelKey)} · ${(draft.particleDensity ?? 1).toFixed(1)}×`
			: t(pOpt.labelKey);
		prevReadout.createSpan({ text: pText, cls: 'bc-ct-badge bc-mono' });
	};

	// Forward hooks for palette & scope UI refresh
	let renderSwatches: () => void = () => {};
	let syncColorButtons: () => void = () => {};
	let syncScopeControls: () => void = () => {};
	let analyzeBtnEl: HTMLButtonElement | null = null;
	let isAnalyzing = false;

	const runAutoAnalyze = async (silentMissing: boolean) => {
		if (isAnalyzing) return;
		const targetPath = resolveThemeMediaUrl(app, draft.backdropPath)
			? draft.backdropPath
			: (resolveThemeMediaUrl(app, draft.topBarPath) ? draft.topBarPath : undefined);
		if (!targetPath) {
			if (!silentMissing) new Notice(t('set_ts_analyze_missing'));
			return;
		}
		isAnalyzing = true;
		if (analyzeBtnEl) {
			analyzeBtnEl.disabled = true;
			setButtonContent(analyzeBtnEl, 'sparkles', t('set_ts_analyze_busy'), 13);
		}
		try {
			const result = await extractThemeMediaPalette(app, targetPath);
			if (!parent.isConnected) return;
			if (result.ok) {
				draft.extractedSwatches = result.swatches;
				draft.accentHex = result.accentHex;
				draft.surfaceTintHex = result.surfaceTintHex;
				renderSwatches();
				syncColorButtons();
				syncPreview();
				new Notice(t('set_ts_analyze_ok'));
			} else if (result.reason === 'cors') {
				new Notice(t('set_ts_analyze_cors'), 5000);
			} else {
				new Notice(t('set_ts_analyze_err'), 3500);
			}
		} finally {
			isAnalyzing = false;
			if (analyzeBtnEl && analyzeBtnEl.isConnected) {
				analyzeBtnEl.disabled = false;
				setButtonContent(analyzeBtnEl, 'sparkles', t('set_ts_analyze_btn'), 13);
			}
		}
	};

	// ── 1. Identity ─────────────────────────────────────────────────────────
	createTraktSectionHead(controlsCol, t('set_ts_sec_identity'));
	const idGroup = controlsCol.createDiv('bc-trakt-group');

	const nameRow = createTraktRow({
		parent: idGroup,
		icon: 'type',
		activeIcon: true,
		title: t('set_ts_name'),
	});
	const nameIn = nameRow.ctrl.createEl('input', {
		type: 'text',
		cls: 'bc-input',
		placeholder: t('set_ts_name_ph'),
		value: draft.name,
		attr: { maxlength: '60' },
	});
	nameIn.addEventListener('input', () => {
		draft.name = nameIn.value;
		syncHeadTitle();
	});

	const subRow = createTraktRow({
		parent: idGroup,
		icon: 'align-left',
		title: t('set_ts_subtitle'),
	});
	const subIn = subRow.ctrl.createEl('input', {
		type: 'text',
		cls: 'bc-input',
		placeholder: t('set_ts_subtitle_ph'),
		value: draft.subtitle ?? '',
		attr: { maxlength: '100' },
	});
	subIn.addEventListener('input', () => {
		draft.subtitle = subIn.value;
	});

	// ── 2. Artwork (GIF / Image) ────────────────────────────────────────────
	createTraktSectionHead(controlsCol, t('set_ts_sec_artwork'));
	const artGroup = controlsCol.createDiv('bc-trakt-group');

	const backdropRow = createTraktRow({
		parent: artGroup,
		icon: 'image',
		activeIcon: Boolean(draft.backdropPath),
		title: t('set_ts_backdrop'),
		desc: t('set_ts_backdrop_desc'),
		withSubpanel: true,
	});
	const backdropMediaRow = backdropRow.subpanel!.createDiv('bc-ts-media-row');

	const upBackdropBtn = backdropMediaRow.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost',
	});
	setButtonContent(upBackdropBtn, 'upload', t('set_media_upload'), 13);

	const backdropIn = backdropMediaRow.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-flex-1',
		placeholder: t('set_ts_path_ph'),
		value: draft.backdropPath,
	});
	attachEditorialSuggester({
		input: backdropIn,
		maxItems: 24,
		cacheCandidates: false,
		getCandidates: () => getVaultThemeMedia(app, settings.profile?.mediaFolder),
		onSelect: (path) => {
			draft.backdropPath = path;
			backdropIn.value = path;
			backdropRow.iconTile.dataset.active = String(Boolean(path));
			syncPreview();
		},
	});
	backdropIn.addEventListener('input', () => {
		draft.backdropPath = backdropIn.value.trim();
		backdropRow.iconTile.dataset.active = String(Boolean(draft.backdropPath));
		syncPreview();
	});

	const clearBackdropBtn = backdropMediaRow.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost',
		attr: { 'aria-label': t('dp_clear'), title: t('dp_clear') },
	});
	createIcon(clearBackdropBtn, 'x', 13);
	clearBackdropBtn.onclick = () => {
		draft.backdropPath = '';
		backdropIn.value = '';
		backdropRow.iconTile.dataset.active = 'false';
		syncPreview();
	};

	upBackdropBtn.onclick = () => {
		openLocalImageUploader({
			app,
			folder: settings.profile?.mediaFolder ?? '',
			prefix: 'theme',
			acceptVideo: true,
			onUploaded: async (vaultPath) => {
				draft.backdropPath = vaultPath;
				backdropIn.value = vaultPath;
				backdropRow.iconTile.dataset.active = 'true';
				syncPreview();
				await runAutoAnalyze(true);
			},
		});
	};

	// TopBar Strip: Full Screen vs Auto-Crop vs Separate Image
	const topBarRow = createTraktRow({
		parent: artGroup,
		icon: 'panel-top',
		activeIcon: draft.topBarMode === 'fullscreen' || draft.topBarMode === 'separate',
		title: t('set_ts_topbar_strip'),
		withSubpanel: true,
	});
	const topBarSubHost = topBarRow.subpanel!;

	const renderTopBarSub = () => {
		topBarSubHost.empty();
		topBarRow.iconTile.dataset.active = String(
			draft.topBarMode === 'fullscreen' || draft.topBarMode === 'separate',
		);
		const hideSub = draft.topBarMode === 'fullscreen';
		topBarSubHost.classList.toggle('bc-hidden', hideSub);
		if (hideSub) return;

		if (draft.topBarMode === 'crop') {
			createEditorialSlider({
				parent: topBarSubHost,
				label: t('set_ts_topbar_focus'),
				value: clamp(Math.round(draft.topBarFocusY ?? 50), 0, 100),
				min: 0,
				max: 100,
				step: 1,
				formatValue: (v) => `${v}%`,
				onInput: (v) => {
					draft.topBarFocusY = v;
					syncPreview();
				},
				onChange: (v) => {
					draft.topBarFocusY = v;
					syncPreview();
				},
			});
		} else {
			const sepMediaRow = topBarSubHost.createDiv('bc-ts-media-row');

			const upSepBtn = sepMediaRow.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost',
			});
			setButtonContent(upSepBtn, 'upload', t('set_media_upload'), 13);

			const sepIn = sepMediaRow.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono bc-flex-1',
				placeholder: t('set_ts_path_ph'),
				value: draft.topBarPath ?? '',
			});
			attachEditorialSuggester({
				input: sepIn,
				maxItems: 24,
				cacheCandidates: false,
				getCandidates: () => getVaultThemeMedia(app, settings.profile?.mediaFolder),
				onSelect: (path) => {
					draft.topBarPath = path;
					sepIn.value = path;
					syncPreview();
				},
			});
			sepIn.addEventListener('input', () => {
				draft.topBarPath = sepIn.value.trim();
				syncPreview();
			});

			const clearSepBtn = sepMediaRow.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost',
				attr: { 'aria-label': t('dp_clear'), title: t('dp_clear') },
			});
			createIcon(clearSepBtn, 'x', 13);
			clearSepBtn.onclick = () => {
				draft.topBarPath = '';
				sepIn.value = '';
				syncPreview();
			};

			upSepBtn.onclick = () => {
				openLocalImageUploader({
					app,
					folder: settings.profile?.mediaFolder ?? '',
					prefix: 'theme-topbar',
					acceptVideo: true,
					onUploaded: (vaultPath) => {
						draft.topBarPath = vaultPath;
						sepIn.value = vaultPath;
						syncPreview();
					},
				});
			};
		}
	};

	createEditorialSegmented<CustomThemeConfig['topBarMode']>({
		parent: topBarRow.ctrl,
		value: draft.topBarMode === 'fullscreen' || draft.topBarMode === 'separate'
			? draft.topBarMode
			: 'crop',
		options: [
			{ value: 'fullscreen', label: t('set_ts_topbar_fullscreen') },
			{ value: 'crop', label: t('set_ts_topbar_crop') },
			{ value: 'separate', label: t('set_ts_topbar_separate') },
		],
		onChange: async (mode) => {
			draft.topBarMode = mode;
			renderTopBarSub();
			if (mode === 'fullscreen' && resolveAtmosphereScope(ambient) !== 'full') {
				ambient.scope = 'full';
				syncScopeControls();
				applyLiveTheme();
				await onSave(false);
			}
			syncPreview();
		},
	});
	renderTopBarSub();

	// ── 3. Color Palette ────────────────────────────────────────────────────
	createTraktSectionHead(controlsCol, t('set_ts_sec_palette'));
	const palGroup = controlsCol.createDiv('bc-trakt-group');

	const analyzeRow = createTraktRow({
		parent: palGroup,
		icon: 'sparkles',
		activeIcon: Boolean(draft.extractedSwatches?.length),
		title: t('set_ts_swatches'),
		withSubpanel: true,
	});

	analyzeBtnEl = analyzeRow.ctrl.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(analyzeBtnEl, 'sparkles', t('set_ts_analyze_btn'), 13);
	analyzeBtnEl.onclick = () => { void runAutoAnalyze(false); };

	const swatchSubHost = analyzeRow.subpanel!;
	renderSwatches = () => {
		swatchSubHost.empty();
		const list = draft.extractedSwatches ?? [];
		analyzeRow.iconTile.dataset.active = String(list.length > 0);
		swatchSubHost.classList.toggle('bc-hidden', list.length === 0);
		if (!list.length) return;

		const strip = swatchSubHost.createDiv('bc-ts-swatches');
		for (const hex of list) {
			const swBtn = strip.createEl('button', {
				type: 'button',
				cls: 'bc-ts-swatch',
				attr: { title: hex.toUpperCase(), 'aria-label': hex.toUpperCase() },
			});
			swBtn.setCssProps({ '--bc-swatch-c': hex });
			swBtn.dataset.active = String(draft.accentHex?.toLowerCase() === hex.toLowerCase());
			swBtn.onclick = () => {
				draft.accentHex = hex;
				renderSwatches();
				syncColorButtons();
				syncPreview();
			};
		}
	};
	renderSwatches();

	// Theme Accent & Atmosphere Tint rows (.bc-ts-color-row)
	const mkColorRow = (opts: {
		key: string;
		icon: string;
		label: string;
		getHex: () => string | undefined;
		fallbackHex: string;
		setHex: (hex: string | undefined) => void;
	}) => {
		const row = createTraktRow({
			parent: palGroup,
			icon: opts.icon,
			activeIcon: Boolean(opts.getHex()),
			title: opts.label,
		});
		const grp = row.ctrl.createDiv('bc-ts-color-row');
		const btn = grp.createEl('button', { type: 'button', cls: 'bc-ts-color-btn' });
		const dot = btn.createSpan('bc-ts-color-dot');
		const lbl = btn.createSpan();

		const clrBtn = grp.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost',
			attr: { 'aria-label': t('dp_clear'), title: t('dp_clear') },
		});
		createIcon(clrBtn, 'x', 12);

		const sync = () => {
			const val = opts.getHex();
			row.iconTile.dataset.active = String(Boolean(val));
			dot.setCssProps({ '--bc-swatch-c': val || opts.fallbackHex });
			dot.dataset.unset = String(!val);
			lbl.setText(val ? val.toUpperCase() : t('set_ts_color_unset'));
			clrBtn.classList.toggle('bc-hidden', !val);
		};

		btn.onclick = (ev) => {
			ev.stopPropagation();
			openColorPickerPopover({
				host: btn,
				key: opts.key,
				hex: opts.getHex() || opts.fallbackHex,
				themeMode: settings.themeMode,
				align: 'right',
				onLiveChange: (hex) => {
					opts.setHex(hex);
					sync();
					renderSwatches();
					syncPreview();
				},
				onCommit: (hex) => {
					opts.setHex(hex);
					sync();
					renderSwatches();
					syncPreview();
				},
				onReset: () => {
					opts.setHex(undefined);
					sync();
					renderSwatches();
					syncPreview();
				},
			});
		};

		clrBtn.onclick = () => {
			opts.setHex(undefined);
			sync();
			renderSwatches();
			syncPreview();
		};

		sync();
		return sync;
	};

	const syncAccentBtn = mkColorRow({
		key: 'bc-ts-accent-pop',
		icon: 'palette',
		label: t('set_ts_accent'),
		getHex: () => draft.accentHex,
		fallbackHex: settings.accentHex,
		setHex: (hex) => { draft.accentHex = hex; },
	});

	const syncTintBtn = mkColorRow({
		key: 'bc-ts-tint-pop',
		icon: 'droplet',
		label: t('set_ts_tint'),
		getHex: () => draft.surfaceTintHex,
		fallbackHex: draft.accentHex || settings.accentHex,
		setHex: (hex) => { draft.surfaceTintHex = hex; },
	});

	syncColorButtons = () => {
		syncAccentBtn();
		syncTintBtn();
	};

	// ── 4. Ambient Particles ────────────────────────────────────────────────
	createTraktSectionHead(controlsCol, t('set_ts_sec_particles'));
	const partGroup = controlsCol.createDiv('bc-trakt-group');

	const partRow = createTraktRow({
		parent: partGroup,
		icon: 'wind',
		activeIcon: draft.particlePreset !== 'none',
		title: t('set_ts_particle_preset'),
		withSubpanel: true,
	});
	const densityHost = partRow.subpanel!;

	const renderDensitySub = () => {
		densityHost.empty();
		const hasParticles = draft.particlePreset !== 'none';
		partRow.iconTile.dataset.active = String(hasParticles);
		densityHost.classList.toggle('bc-hidden', !hasParticles);
		if (!hasParticles) return;

		createEditorialSlider({
			parent: densityHost,
			label: t('set_ts_particle_density'),
			value: Math.round(clamp(draft.particleDensity ?? 1, 0.4, 1.8) * 10) / 10,
			min: 0.4,
			max: 1.8,
			step: 0.1,
			formatValue: (v) => `${v.toFixed(1)}×`,
			onInput: (v) => {
				draft.particleDensity = v;
				syncPreview();
			},
			onChange: (v) => {
				draft.particleDensity = v;
				syncPreview();
			},
		});
	};

	createEditorialDropdown<CustomThemeParticlePreset>({
		parent: partRow.ctrl,
		align: 'right',
		minWidth: '156px',
		value: draft.particlePreset ?? 'none',
		options: PARTICLE_OPTIONS.map(o => ({ value: o.value, label: t(o.labelKey) })),
		onChange: (preset) => {
			draft.particlePreset = preset;
			renderDensitySub();
			syncPreview();
		},
	});
	renderDensitySub();

	const initialScope: AtmosphereScope = resolveAtmosphereScope(ambient);
	const scopeRow = createTraktRow({
		parent: partGroup,
		icon: 'layers',
		activeIcon: initialScope === 'full',
		title: t('set_ambient_scope'),
		desc: t('set_ambient_scope_desc'),
	});

	const initialIntensity: AtmosphereIntensity = resolveAtmosphereIntensity(ambient);
	const intRow = createTraktRow({
		parent: partGroup,
		icon: 'sliders-horizontal',
		activeIcon: initialScope === 'full',
		title: t('set_ambient_intensity'),
		desc: t('set_ambient_intensity_desc'),
		disabled: initialScope !== 'full',
	});

	const renderScopeSegmented = () => {
		const curScope = resolveAtmosphereScope(ambient);
		const isFull = curScope === 'full';
		scopeRow.iconTile.dataset.active = String(isFull);
		intRow.iconTile.dataset.active = String(isFull);
		intRow.root.classList.toggle('is-disabled', !isFull);
		scopeRow.ctrl.empty();
		createEditorialSegmented<AtmosphereScope>({
			parent: scopeRow.ctrl,
			value: curScope,
			options: [
				{ value: 'topbar', label: t('set_ambient_scope_topbar') },
				{ value: 'full', label: t('set_ambient_scope_full') },
			],
			onChange: async (scope) => {
				ambient.scope = scope;
				const nextFull = scope === 'full';
				scopeRow.iconTile.dataset.active = String(nextFull);
				intRow.iconTile.dataset.active = String(nextFull);
				intRow.root.classList.toggle('is-disabled', !nextFull);
				syncPreview();
				applyLiveTheme();
				await onSave(false);
			},
		});
	};
	syncScopeControls = renderScopeSegmented;
	renderScopeSegmented();

	createEditorialSegmented<AtmosphereIntensity>({
		parent: intRow.ctrl,
		value: initialIntensity,
		options: [
			{ value: 'subtle', label: t('set_ambient_int_subtle') },
			{ value: 'balanced', label: t('set_ambient_int_balanced') },
			{ value: 'vivid', label: t('set_ambient_int_vivid') },
		],
		onChange: async (intensity) => {
			ambient.intensity = intensity;
			syncPreview();
			applyLiveTheme();
			await onSave(false);
		},
	});

	// Initial live preview paint
	syncPreview();
}
