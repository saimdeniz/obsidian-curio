import type {
	ArchiveBannerMode,
	AtmosphereIntensity,
	AtmosphereScope,
	BackgroundMode,
	CurioSettings,
	GradientStyle,
	ListPaginationMode,
	PageWidthMode,
	SeasonDecorMode,
	SeasonTheme,
	ThemeMode,
	UiMode,
} from '../types';
import { DEFAULT_AMBIENT, DEFAULT_BACKGROUND } from '../types';
import {
	mountSeasonThumbnail,
	resolveAtmosphereIntensity,
	resolveAtmosphereScope,
	resolveEffectiveSeason,
	resolveSeasonDecor,
} from '../core/SeasonalDecor';
import {
	getAtmosphereTheme,
	listAtmosphereThemes,
	resolveThemeLabel,
	resolveThemeSubtitle,
} from '../core/themes';
import { AVAILABLE_LOCALES, setLocale, t } from '../i18n';
import {
	createEditorialColorPicker,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialSlider,
	createEditorialToggle,
	createIcon,
} from '../ui/primitives';
import { createTraktRow, createTraktSectionHead } from './SettingsRenderer';

export interface AppearanceTabParams {
	parent: HTMLElement;
	settings: CurioSettings;
	activeBgTone: 'A' | 'B';
	onSelectBgTone: (tone: 'A' | 'B') => void;
	applyLiveTheme: () => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/**
 * Settings -> Appearance & Studio Atmosphere (Trakt Calm Grouped Row-List):
 * Group 1: Interface & Navigation (7 flat icon-rows, inline Pagination page size subpanel)
 * Group 2: Studio Accent Color & Studio Canvas Background (inline 2D pickers, zero nested boxes)
 * Group 3: Seasonal Ambient Themes with header-integrated Ambient Motion toggle & Decor selector
 */
export function renderAppearanceTab(params: AppearanceTabParams): void {
	const { parent, settings, activeBgTone, onSelectBgTone, applyLiveTheme, rerender, onSave } = params;

	const sec = parent.createDiv('bc-settings-section');

	// Clean Borderless Editorial Page Header
	const head = sec.createDiv('bc-settings-head');
	const headLeft = head.createDiv('bc-settings-head-left');
	headLeft.createDiv({ text: t('set_appearance'), cls: 'bc-display bc-u-page-title' });
	headLeft.createDiv({ text: t('set_appearance_sub'), cls: 'bc-settings-sub' });

	// ── Group 1: Interface & Navigation ─────────────────────────────────────
	createTraktSectionHead(sec, t('set_app_interface'), t('set_app_interface_desc'));
	const ifaceGroup = sec.createDiv('bc-trakt-group');
	ifaceGroup.dataset.setAnchor = 'app-interface';

	// Theme Mode
	const themeRow = createTraktRow({
		parent: ifaceGroup,
		icon: 'sun',
		activeIcon: true,
		title: t('set_theme_mode'),
		anchor: 'app-theme',
	});
	createEditorialSegmented<ThemeMode>({
		parent: themeRow.ctrl,
		value: settings.themeMode,
		options: [
			{ value: 'system', label: t('set_theme_system'), minWidth: '58px' },
			{ value: 'dark', label: t('set_theme_dark'), minWidth: '54px' },
			{ value: 'light', label: t('set_theme_light'), minWidth: '54px' },
		],
		onChange: async (mode) => {
			settings.themeMode = mode;
			applyLiveTheme();
			await onSave(false);
			rerender();
		},
	});

	// Interface Language
	const langRow = createTraktRow({
		parent: ifaceGroup,
		icon: 'globe',
		title: t('set_language'),
		anchor: 'app-language',
	});
	createEditorialDropdown({
		parent: langRow.ctrl,
		align: 'right',
		minWidth: '148px',
		value: settings.locale,
		options: AVAILABLE_LOCALES.map(loc => ({ value: loc.code, label: loc.nativeName, meta: loc.code })),
		onChange: async (code) => {
			settings.locale = code;
			setLocale(settings.locale);
			await onSave(true);
			rerender();
		},
	});

	// Interface Mode (Auto / Desktop / Mobile)
	const uiMode: UiMode = settings.uiMode ?? 'auto';
	const uiModeRow = createTraktRow({
		parent: ifaceGroup,
		icon: 'monitor',
		activeIcon: uiMode !== 'auto',
		title: t('set_ui_mode'),
		desc: t('set_ui_mode_desc'),
		anchor: 'app-ui-mode',
	});
	createEditorialSegmented<UiMode>({
		parent: uiModeRow.ctrl,
		value: uiMode,
		options: [
			{ value: 'auto', label: t('set_ui_mode_auto') },
			{ value: 'desktop', label: t('set_ui_mode_desktop') },
			{ value: 'mobile', label: t('set_ui_mode_mobile') },
		],
		onChange: async (mode) => {
			settings.uiMode = mode;
			applyLiveTheme();
			await onSave(true);
		},
	});

	// Content Width (Full vs Centered)
	const widthMode: PageWidthMode = settings.pageWidth ?? 'full';
	const widthRow = createTraktRow({
		parent: ifaceGroup,
		icon: 'layout',
		activeIcon: widthMode === 'centered',
		title: t('set_page_width'),
		desc: t('set_page_width_desc'),
		anchor: 'app-page-width',
	});
	createEditorialSegmented<PageWidthMode>({
		parent: widthRow.ctrl,
		value: widthMode,
		options: [
			{ value: 'full', label: t('set_page_width_full') },
			{ value: 'centered', label: t('set_page_width_centered') },
		],
		onChange: async (mode) => {
			settings.pageWidth = mode;
			applyLiveTheme();
			await onSave(false);
		},
	});

	// List Navigation Mode + Inline Items per Page subpanel when Pagination
	const navMode: ListPaginationMode = settings.listNavigationMode ?? 'scroll';
	const navRow = createTraktRow({
		parent: ifaceGroup,
		icon: 'list',
		activeIcon: navMode === 'pagination',
		title: t('set_list_nav'),
		desc: t('set_list_nav_desc'),
		anchor: 'app-list-nav',
		withSubpanel: navMode === 'pagination',
	});
	createEditorialSegmented<ListPaginationMode>({
		parent: navRow.ctrl,
		value: navMode,
		options: [
			{ value: 'scroll', label: t('set_list_nav_scroll') },
			{ value: 'pagination', label: t('set_list_nav_page') },
		],
		onChange: async (mode) => {
			settings.listNavigationMode = mode;
			if (mode === 'pagination' && !settings.listPageSize) {
				settings.listPageSize = 48;
			}
			await onSave(true);
			rerender();
		},
	});

	if (navRow.subpanel) {
		const sizeRow = navRow.subpanel.createDiv('bc-trakt-subrow');
		sizeRow.dataset.setAnchor = 'app-page-size';
		sizeRow.createSpan({ text: t('set_page_size'), cls: 'bc-trakt-subrow-lbl' });
		const curSize = String(settings.listPageSize ?? 48);
		createEditorialSegmented<string>({
			parent: sizeRow,
			value: ['24', '48', '96', '120'].includes(curSize) ? curSize : '48',
			options: [
				{ value: '24', label: '24' },
				{ value: '48', label: '48' },
				{ value: '96', label: '96' },
				{ value: '120', label: '120' },
			],
			onChange: async (val) => {
				settings.listPageSize = Number(val) || 48;
				await onSave(true);
			},
		});
	}

	// Archive Banner Visibility Mode
	const bannerMode: ArchiveBannerMode = settings.archiveBannerMode ?? 'default';
	const bannerRow = createTraktRow({
		parent: ifaceGroup,
		icon: 'image',
		activeIcon: bannerMode !== 'default',
		title: t('set_banner_mode'),
		desc: t('set_banner_mode_desc'),
		anchor: 'app-banner-mode',
	});
	createEditorialSegmented<ArchiveBannerMode>({
		parent: bannerRow.ctrl,
		value: bannerMode,
		options: [
			{ value: 'default', label: t('set_banner_mode_default') },
			{ value: 'profile_only', label: t('set_banner_mode_profile') },
			{ value: 'hidden', label: t('set_banner_mode_hidden') },
		],
		onChange: async (mode) => {
			settings.archiveBannerMode = mode;
			await onSave(true);
		},
	});

	// Full-Bleed Studio Header
	const hideHeader = settings.hideViewHeader ?? true;
	const hdrRow = createTraktRow({
		parent: ifaceGroup,
		icon: 'maximize-2',
		activeIcon: hideHeader,
		title: t('set_hide_view_header'),
		desc: t('set_hide_view_header_desc'),
		anchor: 'app-hide-header',
	});
	createEditorialToggle({
		parent: hdrRow.ctrl,
		checked: hideHeader,
		onChange: async (on) => {
			settings.hideViewHeader = on;
			hdrRow.iconTile.dataset.active = String(on);
			applyLiveTheme();
			await onSave(false);
		},
	});

	// ── Group 2: Studio Accent Color & Canvas Atmosphere ────────────────────
	createTraktSectionHead(sec, t('set_accent'), t('set_accent_desc'));
	const colorGroup = sec.createDiv('bc-trakt-group');

	// Studio Accent Color Row
	const accRow = createTraktRow({
		parent: colorGroup,
		icon: 'palette',
		activeIcon: true,
		title: t('set_accent'),
		desc: t('set_accent_desc'),
		anchor: 'app-accent',
		withSubpanel: true,
	});
	const accBadge = accRow.ctrl.createSpan('bc-trakt-color-pill bc-mono');
	const accDot = accBadge.createSpan('bc-trakt-color-dot');
	accDot.style.background = settings.accentHex;
	const accHexLbl = accBadge.createSpan({ text: settings.accentHex.toUpperCase() });

	createEditorialColorPicker({
		parent: accRow.subpanel!,
		hex: settings.accentHex,
		themeMode: settings.themeMode,
		onLiveChange: (hex) => {
			settings.accentHex = hex;
			accDot.style.background = hex;
			accHexLbl.setText(hex.toUpperCase());
			applyLiveTheme();
		},
		onCommit: async (hex) => {
			settings.accentHex = hex;
			accDot.style.background = hex;
			accHexLbl.setText(hex.toUpperCase());
			applyLiveTheme();
			await onSave(false);
		},
	});

	// Studio Canvas Background Row
	const bg = settings.background ?? { ...DEFAULT_BACKGROUND };
	settings.background = bg;

	const bgRow = createTraktRow({
		parent: colorGroup,
		icon: 'droplet',
		activeIcon: bg.mode !== 'default',
		title: t('set_canvas_bg'),
		desc: t('set_canvas_bg_desc'),
		anchor: 'app-canvas-bg',
		withSubpanel: bg.mode !== 'default',
	});
	createEditorialSegmented<BackgroundMode>({
		parent: bgRow.ctrl,
		value: bg.mode,
		options: [
			{ value: 'default', label: t('set_bg_default') },
			{ value: 'solid', label: t('set_bg_solid') },
			{ value: 'gradient', label: t('set_bg_gradient') },
		],
		onChange: async (mode) => {
			bg.mode = mode;
			applyLiveTheme();
			await onSave(false);
			rerender();
		},
	});

	if (bgRow.subpanel) {
		const bgSub = bgRow.subpanel;
		if (bg.mode === 'solid') {
			createEditorialColorPicker({
				parent: bgSub,
				hex: bg.colorA,
				themeMode: settings.themeMode,
				onLiveChange: (hex) => { bg.colorA = hex; applyLiveTheme(); },
				onCommit: async (hex) => { bg.colorA = hex; applyLiveTheme(); await onSave(false); },
			});
		} else {
			const styleRow = bgSub.createDiv('bc-trakt-subrow');
			styleRow.createSpan({ text: t('set_bg_style'), cls: 'bc-trakt-subrow-lbl' });
			createEditorialSegmented<GradientStyle>({
				parent: styleRow,
				value: bg.style,
				options: [
					{ value: 'top-glow', label: t('set_bg_top_glow') },
					{ value: 'diagonal', label: t('set_bg_diagonal') },
					{ value: 'radial', label: t('set_bg_radial') },
				],
				onChange: async (st) => { bg.style = st; applyLiveTheme(); await onSave(false); },
			});

			const intCol = bgSub.createDiv();
			createEditorialSlider({
				parent: intCol,
				label: t('set_bg_intensity'),
				value: Math.round((bg.intensity ?? 0.35) * 100),
				min: 10,
				max: 75,
				step: 5,
				formatValue: (v) => `${v}%`,
				onChange: async (v) => { bg.intensity = v / 100; applyLiveTheme(); await onSave(false); },
			});

			const toneTabs = bgSub.createDiv('bc-tone-tabs');
			const mkToneBtn = (which: 'A' | 'B', label: string, hex: string) => {
				const btn = toneTabs.createEl('button', { type: 'button', cls: 'bc-btn bc-mono bc-tone-btn' });
				btn.dataset.active = String(activeBgTone === which);
				const sw = btn.createSpan('bc-tone-swatch');
				sw.style.background = hex;
				const txt = btn.createSpan({ text: `${label} (${hex})`, cls: 'bc-tone-label' });
				txt.title = `${label} (${hex})`;
				btn.onclick = () => { onSelectBgTone(which); rerender(); };
				return sw;
			};

			const swA = mkToneBtn('A', t('set_bg_color_a'), bg.colorA);
			const swB = mkToneBtn('B', t('set_bg_color_b'), bg.colorB);

			createEditorialColorPicker({
				parent: bgSub,
				hex: activeBgTone === 'A' ? bg.colorA : bg.colorB,
				themeMode: settings.themeMode,
				onLiveChange: (hex) => {
					if (activeBgTone === 'A') { bg.colorA = hex; swA.style.background = hex; }
					else { bg.colorB = hex; swB.style.background = hex; }
					applyLiveTheme();
				},
				onCommit: async (hex) => {
					if (activeBgTone === 'A') bg.colorA = hex;
					else bg.colorB = hex;
					applyLiveTheme();
					await onSave(false);
				},
			});
		}
	}

	// ── Group 3: Seasonal Ambient Themes ────────────────────────────────────
	const ambient = settings.ambient ?? { ...DEFAULT_AMBIENT };
	settings.ambient = ambient;

	createTraktSectionHead(sec, t('set_season_heading'), t('set_season_desc'));
	const seasonGroup = sec.createDiv('bc-trakt-group');

	const seasonRow = createTraktRow({
		parent: seasonGroup,
		icon: 'sparkles',
		activeIcon: ambient.season !== 'default',
		title: t('set_season_heading'),
		desc: t('set_season_desc'),
		anchor: 'app-season',
		withSubpanel: true,
	});

	if (ambient.season !== 'default') {
		const motionWrap = seasonRow.ctrl.createDiv('bc-s-14');
		motionWrap.createSpan({ text: t('set_season_animated'), cls: 'bc-s-15' });
		createEditorialToggle({
			parent: motionWrap,
			checked: ambient.animated !== false,
			onChange: async (on) => {
				ambient.animated = on;
				applyLiveTheme();
				await onSave(false);
			},
		});
	}

	const seasonSub = seasonRow.subpanel!;
	const autoResolved = resolveEffectiveSeason('auto');
	const autoDef = getAtmosphereTheme(autoResolved);
	const autoSeasonLabel = autoDef ? resolveThemeLabel(autoDef) : t('set_season_default');

	const seasonGroups: {
		heading: string;
		items: { id: SeasonTheme; label: string; sub: string }[];
	}[] = [
		{
			heading: t('set_season_grp_seasons'),
			items: [
				{ id: 'default', label: t('set_season_default'), sub: t('set_season_default_sub') },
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

	for (const group of seasonGroups) {
		const grpWrap = seasonSub.createDiv('bc-season-group');
		const grpHead = grpWrap.createDiv('bc-season-group-head');
		grpHead.createSpan({ text: group.heading, cls: 'bc-season-group-lbl' });
		grpHead.createSpan({ text: String(group.items.length), cls: 'bc-season-group-cnt' });
		const seasonGrid = grpWrap.createDiv('bc-season-grid');

		for (const s of group.items) {
			const isActive = ambient.season === s.id;
			const tile = seasonGrid.createEl('button', { type: 'button', cls: 'bc-season-tile' });
			tile.dataset.active = String(isActive);
			tile.dataset.season = s.id;

			const preview = tile.createDiv('bc-theme-card-preview');
			mountSeasonThumbnail(preview, s.id);
			if (isActive) {
				const checkBadge = preview.createSpan('bc-theme-card-check');
				createIcon(checkBadge, 'check', 11);
			}

			const body = tile.createDiv('bc-theme-card-body');
			const top = body.createDiv('bc-season-tile-top');
			top.createSpan({ text: s.label, cls: 'bc-season-tile-name' });
			body.createDiv({ text: s.sub, cls: 'bc-season-tile-sub' });

			tile.onclick = async () => {
				ambient.season = s.id;
				applyLiveTheme();
				await onSave(false);
				rerender();
			};
		}
	}

	if (ambient.season !== 'default') {
		const decorRow = seasonSub.createDiv('bc-season-decor-row');
		const decorInfo = decorRow.createDiv('bc-season-decor-info');
		decorInfo.createDiv({ text: t('set_season_decor_lbl'), cls: 'bc-trakt-row-title' });
		decorInfo.createDiv({ text: t('set_season_decor_desc'), cls: 'bc-trakt-row-desc' });
		createEditorialSegmented<SeasonDecorMode>({
			parent: decorRow,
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
	}

	if (bg.mode !== 'default' && ambient.season !== 'default') {
		const info = seasonSub.createDiv('bc-set-info-strip');
		createIcon(info, 'sparkles', 13);
		info.createSpan({ text: t('set_app_season_preserved') });
	}

	if (ambient.season !== 'default') {
		const activeScope: AtmosphereScope = resolveAtmosphereScope(ambient);
		const scopeRow = createTraktRow({
			parent: seasonGroup,
			icon: 'layers',
			activeIcon: activeScope === 'full',
			title: t('set_ambient_scope'),
			desc: t('set_ambient_scope_desc'),
			anchor: 'app-ambient-scope',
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

		if (activeScope === 'full') {
			const activeIntensity: AtmosphereIntensity = resolveAtmosphereIntensity(ambient);
			const intRow = createTraktRow({
				parent: seasonGroup,
				icon: 'sliders-horizontal',
				activeIcon: true,
				title: t('set_ambient_intensity'),
				desc: t('set_ambient_intensity_desc'),
				anchor: 'app-ambient-intensity',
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
	}
}
