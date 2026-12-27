import { Notice, type App } from 'obsidian';
import type {
	AtmosphereIntensity,
	AtmosphereScope,
	CurioSettings,
	CustomThemeConfig,
	CustomThemeParticlePreset,
	SeasonDecorMode,
	SeasonTheme,
} from '../../types';
import { DEFAULT_AMBIENT, DEFAULT_PROFILE } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { downloadJsonFile, pickJsonFileText } from '../../core/ExportUtils';
import {
	mountSeasonThumbnail,
	resolveAtmosphereIntensity,
	resolveAtmosphereScope,
	resolveEffectiveSeason,
	resolveSeasonDecor,
} from '../../core/SeasonalDecor';
import {
	exportCustomThemeJson,
	getAtmosphereTheme,
	listAtmosphereThemes,
	parseImportedCustomThemeJson,
	resolveThemeLabel,
	resolveThemeSubtitle,
	resolveThemeMediaUrl,
	syncCustomThemesToRegistry,
	toCustomThemeSeasonId,
} from '../../core/themes';
import { t, type I18nKey } from '../../i18n';
import {
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
	setButtonContent,
} from '../../ui/primitives';
import { createEditorialModal } from '../../ui/primitives/ModalShell';
import { createTraktRow, createTraktSectionHead, uid } from '../SettingsRenderer';
import { renderCustomThemeStudio } from './CustomThemeStudio';

export interface ThemesSubTabParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	editingCustomThemeId: string | null;
	onSelectEditingCustomTheme: (id: string | null) => void;
	applyLiveTheme: () => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

const PARTICLE_LABEL_KEYS: Record<CustomThemeParticlePreset, I18nKey> = {
	none: 'set_ts_p_none',
	snow: 'set_ts_p_snow',
	sakura: 'set_ts_p_sakura',
	petals: 'set_ts_p_petals',
	rain: 'set_ts_p_rain',
	starry: 'set_ts_p_starry',
	motes: 'set_ts_p_motes',
	leaves: 'set_ts_p_leaves',
	sunset: 'set_ts_p_sunset',
	moonlit: 'set_ts_p_moonlit',
};

async function copyOrDownloadThemeJson(theme: CustomThemeConfig): Promise<void> {
	const json = exportCustomThemeJson(theme);
	try {
		await navigator.clipboard.writeText(json);
		new Notice(t('set_theme_exported'));
	} catch {
		const slug = theme.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-theme';
		downloadJsonFile(`curio-theme-${slug}.json`, JSON.parse(json));
		new Notice(t('set_theme_exported'));
	}
}

function openImportThemeModal(params: {
	studioRoot: HTMLElement;
	app: App;
	settings: CurioSettings;
	applyLiveTheme: () => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { studioRoot, app, settings, applyLiveTheme, rerender, onSave } = params;
	const modal = createEditorialModal({
		studioRoot,
		title: t('set_theme_import_title'),
		maxWidth: '480px',
	});

	const body = modal.box.createDiv('bc-modal-body');
	body.createDiv({ text: t('set_theme_import_desc'), cls: 'bc-trakt-row-desc' });

	const textarea = body.createEl('textarea', {
		cls: 'bc-input bc-mono bc-ts-import-area',
		attr: {
			rows: '8',
			placeholder: t('set_theme_import_ph'),
		},
	});

	const importRaw = async (raw: string) => {
		const parsed = parseImportedCustomThemeJson(raw);
		if (!parsed) {
			new Notice(t('set_theme_import_invalid'));
			return;
		}
		const ambient = settings.ambient ?? { ...DEFAULT_AMBIENT };
		settings.ambient = ambient;
		const existing = ambient.customThemes ?? [];
		if (existing.some(ct => ct.id === parsed.id)) {
			parsed.id = uid('ct');
		}
		ambient.customThemes = [...existing, parsed];
		ambient.season = toCustomThemeSeasonId(parsed.id);
		syncCustomThemesToRegistry(app, ambient.customThemes);
		applyLiveTheme();
		await onSave(false);
		modal.close();
		new Notice(t('set_theme_imported', { name: parsed.name }));
		rerender();
	};

	const actions = body.createDiv('bc-ts-import-actions');
	const fileBtn = actions.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
	setButtonContent(fileBtn, 'upload', t('set_theme_import_file'), 13);
	fileBtn.onclick = () => {
		void (async () => {
			const text = await pickJsonFileText();
			if (text !== null) {
				textarea.value = text;
				textarea.focus();
			}
		})();
	};

	const cancelBtn = actions.createEl('button', {
		type: 'button',
		text: t('cancel'),
		cls: 'bc-btn bc-btn-ghost',
	});
	cancelBtn.onclick = () => modal.close();

	const submitBtn = actions.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-accent',
	});
	setButtonContent(submitBtn, 'check', t('set_theme_import_submit'), 13);
	submitBtn.onclick = () => {
		void importRaw(textarea.value);
	};

	window.requestAnimationFrame(() => {
		if (textarea.isConnected) textarea.focus();
	});
}

/**
 * Settings -> Appearance -> Themes Sub-Tab:
 * Clean Gallery ↔ Studio switch (NEVER both stacked simultaneously).
 */
export function renderThemesSubTab(params: ThemesSubTabParams): void {
	const {
		parent,
		app,
		settings,
		editingCustomThemeId,
		onSelectEditingCustomTheme,
		applyLiveTheme,
		rerender,
		onSave,
	} = params;

	const ambient = settings.ambient ?? { ...DEFAULT_AMBIENT };
	settings.ambient = ambient;
	syncCustomThemesToRegistry(app, ambient.customThemes);

	// ── Studio Mode: completely hides gallery so nothing crowds or overlaps ──
	if (editingCustomThemeId !== null) {
		renderCustomThemeStudio({
			parent,
			app,
			settings,
			editingCustomThemeId,
			onBack: () => {
				onSelectEditingCustomTheme(null);
				rerender();
			},
			applyLiveTheme,
			onSave,
		});
		return;
	}

	const studioRoot = parent.closest<HTMLElement>('.curio-root') ?? parent.ownerDocument.body;

	// ── Top Controls Row (Clean Trakt Group) ────────────────────────────────
	createTraktSectionHead(parent, t('set_themes_controls_heading'), t('set_themes_controls_desc'));
	const ctrlGroup = parent.createDiv('bc-trakt-group');

	const motionRow = createTraktRow({
		parent: ctrlGroup,
		icon: 'sparkles',
		activeIcon: ambient.animated !== false,
		title: t('set_season_animated'),
		desc: t('set_season_animated_desc'),
	});
	createEditorialToggle({
		parent: motionRow.ctrl,
		checked: ambient.animated !== false,
		onChange: async (on) => {
			ambient.animated = on;
			motionRow.iconTile.dataset.active = String(on);
			applyLiveTheme();
			await onSave(false);
		},
	});

	const autoAccentRow = createTraktRow({
		parent: ctrlGroup,
		icon: 'palette',
		activeIcon: Boolean(ambient.autoApplyAccent),
		title: t('set_theme_auto_accent'),
		desc: t('set_theme_auto_accent_desc'),
	});
	createEditorialToggle({
		parent: autoAccentRow.ctrl,
		checked: Boolean(ambient.autoApplyAccent),
		onChange: async (on) => {
			ambient.autoApplyAccent = on;
			autoAccentRow.iconTile.dataset.active = String(on);
			applyLiveTheme();
			await onSave(false);
		},
	});

	const importRow = createTraktRow({
		parent: ctrlGroup,
		icon: 'upload',
		title: t('set_theme_import_title'),
		desc: t('set_theme_import_desc'),
	});
	const importBtn = importRow.ctrl.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(importBtn, 'upload', t('set_theme_import_btn'), 13);
	importBtn.onclick = () => {
		openImportThemeModal({ studioRoot, app, settings, applyLiveTheme, rerender, onSave });
	};

	// ── Gallery Card Host ───────────────────────────────────────────────────
	createTraktSectionHead(parent, t('set_app_subtab_themes'));
	const galleryGroup = parent.createDiv('bc-trakt-group bc-trakt-group-pad');
	const customThemes = ambient.customThemes ?? [];

	// Section 1: CUSTOM THEMES
	const customSec = galleryGroup.createDiv('bc-season-group');
	customSec.dataset.setAnchor = 'app-custom-themes';
	const customHead = customSec.createDiv('bc-season-group-head');
	customHead.createSpan({ text: t('set_theme_grp_custom'), cls: 'bc-season-group-lbl' });
	customHead.createSpan({ text: String(customThemes.length), cls: 'bc-season-group-cnt' });

	const customGrid = customSec.createDiv('bc-season-grid bc-custom-themes-grid');

	const isNativePreset = settings.visualPreset === 'native';

	for (const ct of customThemes) {
		const seasonId = toCustomThemeSeasonId(ct.id);
		const isActive = !isNativePreset && ambient.season === seasonId;

		const card = customGrid.createDiv('bc-custom-theme-card');
		card.setAttribute('role', 'button');
		card.tabIndex = 0;
		card.dataset.active = String(isActive);
		card.dataset.season = seasonId;

		const selectCustomTheme = async () => {
			const presetChanged = settings.visualPreset === 'native';
			settings.visualPreset = 'studio';
			ambient.season = seasonId;
			syncCustomThemesToRegistry(app, ambient.customThemes);
			applyLiveTheme();
			await onSave(presetChanged);
			rerender();
		};

		card.onclick = () => { void selectCustomTheme(); };
		card.addEventListener('keydown', (ev) => {
			if (ev.target !== card) return;
			if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				void selectCustomTheme();
			}
		});

		const preview = card.createDiv('bc-theme-card-preview');
		const thumbUrl = resolveThemeMediaUrl(app, ct.backdropPath) ?? resolveThemeMediaUrl(app, ct.topBarPath);
		if (thumbUrl) {
			const img = preview.createEl('img', { cls: 'bc-season-thumb-img' });
			img.loading = 'lazy';
			img.decoding = 'async';
			img.alt = ct.name;
			img.src = thumbUrl;
		} else {
			const fallback = preview.createDiv('bc-ct-thumb-fallback');
			fallback.setCssProps({
				'--bc-swatch-c': ct.accentHex || settings.accentHex,
				'--bc-prev-tint': ct.surfaceTintHex || ct.accentHex || settings.accentHex,
			});
		}

		if (isActive) {
			const checkBadge = preview.createSpan('bc-theme-card-check');
			createIcon(checkBadge, 'check', 11);
		}

		const body = card.createDiv('bc-theme-card-body');
		const top = body.createDiv('bc-season-tile-top');
		top.createSpan({ text: ct.name, cls: 'bc-season-tile-name' });
		if (ct.subtitle) {
			body.createDiv({ text: ct.subtitle, cls: 'bc-season-tile-sub' });
		}

		const dotsList = ct.extractedSwatches && ct.extractedSwatches.length > 0
			? ct.extractedSwatches.slice(0, 5)
			: [ct.accentHex, ct.surfaceTintHex].filter((x): x is string => Boolean(x));
		const hasParticle = Boolean(ct.particlePreset && ct.particlePreset !== 'none');

		const metaRow = body.createDiv('bc-ct-meta');
		const metaLeft = metaRow.createDiv('bc-ct-meta-l');
		if (dotsList.length > 0) {
			const dots = metaLeft.createDiv('bc-ct-dots');
			for (const hex of dotsList) {
				const dot = dots.createSpan('bc-ct-dot');
				dot.setCssProps({ '--bc-swatch-c': hex });
			}
		}
		if (hasParticle) {
			const pKey = PARTICLE_LABEL_KEYS[ct.particlePreset] ?? 'set_ts_p_none';
			metaLeft.createSpan({ text: t(pKey), cls: 'bc-ct-badge bc-mono' });
		}

		// Compact icon action buttons (Edit / Export / Delete)
		const actions = metaRow.createDiv('bc-ct-actions');
		const stopEv = (ev: Event) => {
			ev.stopPropagation();
		};

		const editBtn = actions.createEl('button', {
			type: 'button',
			cls: 'bc-ct-act-btn',
			attr: { title: t('set_theme_edit'), 'aria-label': t('set_theme_edit') },
		});
		createIcon(editBtn, 'pencil', 12);
		editBtn.onclick = (ev) => {
			stopEv(ev);
			onSelectEditingCustomTheme(ct.id);
			rerender();
		};

		const expBtn = actions.createEl('button', {
			type: 'button',
			cls: 'bc-ct-act-btn',
			attr: { title: t('set_theme_export'), 'aria-label': t('set_theme_export') },
		});
		createIcon(expBtn, 'copy', 12);
		expBtn.onclick = (ev) => {
			stopEv(ev);
			void copyOrDownloadThemeJson(ct);
		};

		const delBtn = actions.createEl('button', {
			type: 'button',
			cls: 'bc-ct-act-btn is-danger',
			attr: { title: t('set_theme_delete'), 'aria-label': t('set_theme_delete') },
		});
		createIcon(delBtn, 'trash-2', 12);
		delBtn.onclick = (ev) => {
			stopEv(ev);
			void (async () => {
				ambient.customThemes = (ambient.customThemes ?? []).filter(item => item.id !== ct.id);
				if (ambient.season === seasonId) {
					ambient.season = 'default';
				}
				syncCustomThemesToRegistry(app, ambient.customThemes);
				applyLiveTheme();
				await onSave(false);
				new Notice(t('set_theme_deleted', { name: ct.name }));
				rerender();
			})();
		};
	}

	// Dashed "+ New Custom Theme" card button at end of Custom Themes grid
	const addCard = customGrid.createEl('button', {
		type: 'button',
		cls: 'bc-custom-theme-add',
	});
	const addIco = addCard.createSpan('bc-custom-theme-add-ico');
	createIcon(addIco, 'plus', 16);
	addCard.createSpan({ text: t('set_theme_new_custom'), cls: 'bc-custom-theme-add-lbl' });
	addCard.onclick = () => {
		onSelectEditingCustomTheme('__new__');
		rerender();
	};

	// Section 2: SEASONS (6) & Section 3: ATMOSPHERES (5)
	const autoResolved = resolveEffectiveSeason('auto');
	const autoDef = getAtmosphereTheme(autoResolved);
	const autoSeasonLabel = autoDef ? resolveThemeLabel(autoDef) : t('set_season_default');

	const builtInGroups: {
		anchor?: string;
		heading: string;
		items: { id: SeasonTheme | 'obsidian_native'; label: string; sub: string }[];
	}[] = [
		{
			anchor: 'app-season',
			heading: t('set_season_grp_seasons'),
			items: [
				{ id: 'default', label: t('set_season_default'), sub: t('set_season_default_sub') },
				{ id: 'obsidian_native', label: t('set_preset_native'), sub: t('set_preset_native_desc') },
				{ id: 'auto', label: t('set_season_auto'), sub: t('set_season_auto_sub', { season: autoSeasonLabel }) },
				...listAtmosphereThemes('season').map((def) => ({
					id: def.id as SeasonTheme,
					label: resolveThemeLabel(def),
					sub: resolveThemeSubtitle(def),
				})),
			],
		},
		{
			heading: t('set_season_grp_atmospheres'),
			items: listAtmosphereThemes('atmosphere').map((def) => ({
				id: def.id as SeasonTheme,
				label: resolveThemeLabel(def),
				sub: resolveThemeSubtitle(def),
			})),
		},
	];

	for (const group of builtInGroups) {
		const grpWrap = galleryGroup.createDiv('bc-season-group');
		if (group.anchor) grpWrap.dataset.setAnchor = group.anchor;
		const grpHead = grpWrap.createDiv('bc-season-group-head');
		grpHead.createSpan({ text: group.heading, cls: 'bc-season-group-lbl' });
		grpHead.createSpan({ text: String(group.items.length), cls: 'bc-season-group-cnt' });
		const seasonGrid = grpWrap.createDiv('bc-season-grid');

		for (const s of group.items) {
			const isActive = s.id === 'obsidian_native' ? isNativePreset : (!isNativePreset && ambient.season === s.id);
			const tile = seasonGrid.createEl('button', { type: 'button', cls: 'bc-season-tile' });
			tile.dataset.active = String(isActive);
			tile.dataset.season = s.id === 'obsidian_native' ? 'default' : s.id;

			const preview = tile.createDiv('bc-theme-card-preview');
			mountSeasonThumbnail(preview, s.id === 'obsidian_native' ? 'default' : s.id);
			if (isActive) {
				const checkBadge = preview.createSpan('bc-theme-card-check');
				createIcon(checkBadge, 'check', 11);
			}

			const body = tile.createDiv('bc-theme-card-body');
			const top = body.createDiv('bc-season-tile-top');
			top.createSpan({ text: s.label, cls: 'bc-season-tile-name' });
			body.createDiv({ text: s.sub, cls: 'bc-season-tile-sub' });

			tile.onclick = () => {
				void (async () => {
					const prevPreset = settings.visualPreset ?? 'studio';
					if (s.id === 'obsidian_native') {
						settings.visualPreset = 'native';
						if (prevPreset !== 'native') {
							settings.profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}), showBanner: false };
							if (settings.profile.bannerSticker) {
								settings.profile.bannerSticker = { ...settings.profile.bannerSticker, enabled: false };
							}
						}
					} else {
						settings.visualPreset = 'studio';
						ambient.season = s.id;
					}
					applyLiveTheme();
					await onSave(prevPreset !== settings.visualPreset);
					rerender();
				})();
			};
		}
	}

	if (settings.background?.mode && settings.background.mode !== 'default' && ambient.season !== 'default') {
		const info = galleryGroup.createDiv('bc-set-info-strip');
		createIcon(info, 'sparkles', 13);
		info.createSpan({ text: t('set_app_season_preserved') });
	}

	// ── Section 4: ATMOSPHERE CONTROLS (Single Clean Trakt Group) ───────────
	createTraktSectionHead(parent, t('set_theme_atmo_controls'), t('set_theme_atmo_controls_desc'));
	const atmoGroup = parent.createDiv('bc-trakt-group');
	const isDefaultSeason = ambient.season === 'default';

	const decorRow = createTraktRow({
		parent: atmoGroup,
		icon: 'sparkles',
		activeIcon: !isDefaultSeason,
		title: t('set_season_decor_lbl'),
		desc: t('set_season_decor_desc'),
		disabled: isDefaultSeason,
	});
	createEditorialSegmented<SeasonDecorMode>({
		parent: decorRow.ctrl,
		value: resolveSeasonDecor(ambient),
		options: [
			{ value: 'particles', label: t('set_season_decor_particles') },
			{ value: 'editorial', label: t('set_season_decor_editorial') },
			{ value: 'festive', label: t('set_season_decor_festive') },
		],
		onChange: async (mode) => {
			ambient.decor = mode;
			applyLiveTheme();
			await onSave(false);
		},
	});

	const activeScope: AtmosphereScope = resolveAtmosphereScope(ambient);
	const scopeRow = createTraktRow({
		parent: atmoGroup,
		icon: 'layers',
		activeIcon: !isDefaultSeason && activeScope === 'full',
		title: t('set_ambient_scope'),
		desc: t('set_ambient_scope_desc'),
		anchor: 'app-ambient-scope',
		disabled: isDefaultSeason,
	});
	createEditorialSegmented<AtmosphereScope>({
		parent: scopeRow.ctrl,
		value: activeScope,
		options: [
			{ value: 'topbar', label: t('set_ambient_scope_topbar') },
			{ value: 'full', label: t('set_ambient_scope_full') },
		],
		onChange: async (scope) => {
			ambient.scope = scope;
			applyLiveTheme();
			await onSave(false);
			rerender();
		},
	});

	const activeIntensity: AtmosphereIntensity = resolveAtmosphereIntensity(ambient);
	const intRow = createTraktRow({
		parent: atmoGroup,
		icon: 'sliders-horizontal',
		activeIcon: !isDefaultSeason && activeScope === 'full',
		title: t('set_ambient_intensity'),
		desc: t('set_ambient_intensity_desc'),
		anchor: 'app-ambient-intensity',
		disabled: isDefaultSeason || activeScope !== 'full',
	});
	createEditorialSegmented<AtmosphereIntensity>({
		parent: intRow.ctrl,
		value: activeIntensity,
		options: [
			{ value: 'subtle', label: t('set_ambient_int_subtle') },
			{ value: 'balanced', label: t('set_ambient_int_balanced') },
			{ value: 'vivid', label: t('set_ambient_int_vivid') },
		],
		onChange: async (intensity) => {
			ambient.intensity = intensity;
			applyLiveTheme();
			await onSave(false);
		},
	});
}
