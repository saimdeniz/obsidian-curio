import type { App } from 'obsidian';
import type {
	ArchiveBannerMode,
	BackgroundMode,
	CurioSettings,
	GradientStyle,
	ListPaginationMode,
	PageWidthMode,
	ThemeMode,
	UiMode,
} from '../types';
import { DEFAULT_AMBIENT, DEFAULT_BACKGROUND } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { resolveEffectiveSeason } from '../core/SeasonalDecor';
import { findCustomTheme, getAtmosphereTheme, listAtmosphereThemes, resolveThemeLabel } from '../core/themes';
import { AVAILABLE_LOCALES, formatLocaleNumber, setLocale, t } from '../i18n';
import {
	createEditorialColorPicker,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialSlider,
	createEditorialToggle,
	createIcon,
} from '../ui/primitives';
import { createSettingsContextBar, createTraktRow, createTraktSectionHead } from './SettingsRenderer';
import { renderThemesSubTab } from './appearance/ThemesSubTab';

export type AppearanceSubTabId = 'interface' | 'colors' | 'themes';

export interface AppearanceTabParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	activeSubTab: AppearanceSubTabId;
	onSelectSubTab: (tab: AppearanceSubTabId) => void;
	editingCustomThemeId: string | null;
	onSelectEditingCustomTheme: (id: string | null) => void;
	activeBgTone: 'A' | 'B';
	onSelectBgTone: (tone: 'A' | 'B') => void;
	applyLiveTheme: () => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/**
 * Settings -> Appearance & Studio Atmosphere (3-Sub-Tab Shell matching SpacesTab 1:1):
 * - Interface: Theme Mode, Language, UI Mode, Page Width, List Navigation + Page Size, Archive Banner, Full-Bleed Header
 * - Colors & Canvas: Studio Accent Color + Studio Canvas Background 2D pickers + Auto-Apply Theme Accent notice
 * - Themes: Clean Themes Gallery ↔ 2-Column Sticky Custom Theme Studio
 */
export function renderAppearanceTab(params: AppearanceTabParams): void {
	const {
		parent,
		app,
		settings,
		spaceIndex,
		activeSubTab,
		onSelectSubTab,
		editingCustomThemeId,
		onSelectEditingCustomTheme,
		activeBgTone,
		onSelectBgTone,
		applyLiveTheme,
		rerender,
		onSave,
	} = params;

	const ambient = settings.ambient ?? { ...DEFAULT_AMBIENT };
	settings.ambient = ambient;

	const sec = parent.createDiv('bc-settings-section');

	const modeLabel = settings.themeMode === 'light'
		? t('set_theme_light')
		: settings.themeMode === 'system'
			? t('set_theme_system')
			: t('set_theme_dark');

	const resolveActiveThemeName = (): string => {
		if (settings.visualPreset === 'native') return t('set_preset_native');
		const season = ambient.season ?? 'default';
		if (season === 'default') return t('set_season_default');
		if (season === 'auto') {
			const eff = resolveEffectiveSeason('auto');
			const effDef = getAtmosphereTheme(eff);
			return effDef ? `${t('set_season_auto')} (${resolveThemeLabel(effDef)})` : t('set_season_auto');
		}
		const def = getAtmosphereTheme(season);
		if (def) return resolveThemeLabel(def);
		const custom = findCustomTheme(settings, season);
		if (custom?.name) return custom.name;
		return t('set_season_default');
	};

	// Unified 40px Context Pill Bar (Option A) — directly above pixel-locked .bc-space-utabs
	createSettingsContextBar({
		parent: sec,
		icon: 'palette',
		title: t('set_tab_appearance'),
		meta: `${modeLabel} · ${resolveActiveThemeName()}`,
	});

	// Underline Sub-Tab Bar matching SpacesTab 1:1 (.bc-space-utabs / .bc-space-utab)
	const totalThemeCount =
		3
		+ listAtmosphereThemes('season').length
		+ listAtmosphereThemes('atmosphere').length
		+ (ambient.customThemes?.length ?? 0);

	const subTabsBar = sec.createDiv('bc-space-utabs');
	const subDefs: { id: AppearanceSubTabId; label: string; count?: string }[] = [
		{ id: 'interface', label: t('set_app_subtab_interface') },
		{ id: 'colors', label: t('set_app_subtab_colors') },
		{ id: 'themes', label: t('set_app_subtab_themes'), count: formatLocaleNumber(totalThemeCount) },
	];

	for (const st of subDefs) {
		const btn = subTabsBar.createEl('button', { type: 'button', cls: 'bc-space-utab' });
		btn.dataset.active = String(activeSubTab === st.id);
		btn.createSpan({ text: st.label });
		if (st.count) {
			btn.createSpan({ text: st.count, cls: 'bc-space-utab-cnt bc-mono' });
		}
		btn.onclick = () => {
			if (activeSubTab === st.id && editingCustomThemeId === null) return;
			onSelectEditingCustomTheme(null);
			onSelectSubTab(st.id);
			rerender();
		};
	}

	const tabBody = sec.createDiv('bc-space-tab-body');

	if (activeSubTab === 'interface') {
		renderInterfaceSubTab({ parent: tabBody, settings, applyLiveTheme, rerender, onSave });
	} else if (activeSubTab === 'colors') {
		renderColorsSubTab({
			parent: tabBody,
			settings,
			activeBgTone,
			onSelectBgTone,
			applyLiveTheme,
			rerender,
			onSave,
		});
	} else {
		renderThemesSubTab({
			parent: tabBody,
			app,
			settings,
			spaceIndex,
			editingCustomThemeId,
			onSelectEditingCustomTheme,
			applyLiveTheme,
			rerender,
			onSave,
		});
	}
}

function renderInterfaceSubTab(params: {
	parent: HTMLElement;
	settings: CurioSettings;
	applyLiveTheme: () => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { parent, settings, applyLiveTheme, rerender, onSave } = params;

	createTraktSectionHead(parent, t('set_app_interface'), t('set_app_interface_desc'));
	const ifaceGroup = parent.createDiv('bc-trakt-group');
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
}

function renderColorsSubTab(params: {
	parent: HTMLElement;
	settings: CurioSettings;
	activeBgTone: 'A' | 'B';
	onSelectBgTone: (tone: 'A' | 'B') => void;
	applyLiveTheme: () => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { parent, settings, activeBgTone, onSelectBgTone, applyLiveTheme, rerender, onSave } = params;

	createTraktSectionHead(parent, t('set_app_subtab_colors'));
	const colorGroup = parent.createDiv('bc-trakt-group');

	// Subtle info callout when Auto-Apply Theme Accent is overriding the user's accent
	const ambient = settings.ambient;
	if (ambient?.autoApplyAccent && ambient.season && ambient.season !== 'default') {
		const noticeStrip = parent.createDiv('bc-set-info-strip');
		createIcon(noticeStrip, 'sparkles', 13);
		noticeStrip.createSpan({ text: t('set_app_accent_auto_notice') });
		parent.insertBefore(noticeStrip, colorGroup);
	}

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
	accDot.setCssProps({ background: settings.accentHex });
	const accHexLbl = accBadge.createSpan({ text: settings.accentHex.toUpperCase() });

	createEditorialColorPicker({
		parent: accRow.subpanel!,
		hex: settings.accentHex,
		themeMode: settings.themeMode,
		onLiveChange: (hex) => {
			settings.accentHex = hex;
			accDot.setCssProps({ background: hex });
			accHexLbl.setText(hex.toUpperCase());
			applyLiveTheme();
		},
		onCommit: async (hex) => {
			settings.accentHex = hex;
			accDot.setCssProps({ background: hex });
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
				sw.setCssProps({ background: hex });
				const txt = btn.createSpan({ text: `${label} (${hex})`, cls: 'bc-tone-label' });
				txt.setAttribute('aria-label', `${label} (${hex})`);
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
					if (activeBgTone === 'A') { bg.colorA = hex; swA.setCssProps({ background: hex }); }
					else { bg.colorB = hex; swB.setCssProps({ background: hex }); }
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
}
