import type { App } from 'obsidian';
import type { CurioSettings, DrilldownFilter, SavedBaseView, SpaceConfig } from '../types';
import { DEFAULT_BACKGROUND } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { applyStudioTheme } from '../core/ColorEngine';
import { curioExtensions } from '../core/ExtensionRegistry';
import { scrollElementInsideContainer, uid } from '../core/utils';
import { createIcon, setButtonContent } from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';
import { renderSpacesTab, type SpaceSubTabId } from './SpacesTab';
import type { CoverStudioSection } from './spaces/SpaceAppearanceSubTab';
import { renderAppearanceTab, type AppearanceSubTabId } from './AppearanceTab';
import { renderProfileTab } from './ProfileTab';
import { renderAddonsTab } from './AddonsTab';
import { renderBackupTab } from './BackupTab';

export { uid };

export interface TraktRowOptions {
	parent: HTMLElement;
	icon: string;
	activeIcon?: boolean;
	title: string;
	desc?: string;
	anchor?: string;
	withSubpanel?: boolean;
	disabled?: boolean;
}

export interface TraktRowHandle {
	root: HTMLElement;
	row: HTMLElement;
	iconTile: HTMLElement;
	copy: HTMLElement;
	titleEl: HTMLElement;
	ctrl: HTMLElement;
	subpanel: HTMLElement | null;
}

export interface SettingsContextBarOptions {
	parent: HTMLElement;
	icon: string;
	title: string;
	meta?: string;
	anchor?: string;
	tooltip?: string;
}

export interface SettingsContextBarHandle {
	head: HTMLElement;
	left: HTMLElement;
	pill: HTMLElement;
	iconEl: HTMLElement;
	titleEl: HTMLElement;
	metaEl: HTMLElement;
	right: HTMLElement;
	setMeta: (nextMeta: string) => void;
}

/**
 * Creates the unified 40px Settings Context Pill Bar (Option A) matching Spaces & Addons 1:1
 * so all 5 Settings tabs share the exact same top baseline and vertical geometry.
 */
export function createSettingsContextBar(opts: SettingsContextBarOptions): SettingsContextBarHandle {
	const { parent, icon, title, meta = '', anchor, tooltip } = opts;
	const head = parent.createDiv('bc-space-ctx-head');
	if (anchor) head.dataset.setAnchor = anchor;

	const left = head.createDiv('bc-space-ctx-left');
	const pill = left.createDiv('bc-space-picker-btn');
	pill.dataset.static = 'true';
	pill.setAttr('aria-label', tooltip ?? (meta ? `${title} · ${meta}` : title));

	const iconEl = pill.createSpan('bc-space-picker-ico');
	createIcon(iconEl, icon, 14);
	const titleEl = pill.createSpan({ text: title, cls: 'bc-space-picker-name' });
	const metaEl = pill.createSpan({ text: meta, cls: 'bc-space-picker-meta bc-mono' });
	metaEl.classList.toggle('bc-hidden', !meta);

	const right = head.createDiv('bc-space-ctx-right');

	const setMeta = (nextMeta: string) => {
		metaEl.setText(nextMeta);
		metaEl.classList.toggle('bc-hidden', !nextMeta);
		pill.setAttr('aria-label', nextMeta ? `${title} · ${nextMeta}` : title);
	};

	return { head, left, pill, iconEl, titleEl, metaEl, right, setMeta };
}

/** Creates an editorial section header above a flat grouped row-list. */
export function createTraktSectionHead(
	parent: HTMLElement,
	title: string,
	desc?: string,
): { head: HTMLElement; right: HTMLElement } {
	const head = parent.createDiv('bc-trakt-sec-head');
	const left = head.createDiv('bc-trakt-sec-head-l');
	left.createDiv({ text: title, cls: 'bc-trakt-sec-title' });
	if (desc) {
		left.createDiv({ text: desc, cls: 'bc-trakt-sec-desc' });
	}
	const right = head.createDiv('bc-trakt-sec-head-r');
	return { head, right };
}

/** Creates a calm horizontal Trakt-style setting row with a 32x32 tinted icon tile and optional indented subpanel. */
export function createTraktRow(opts: TraktRowOptions): TraktRowHandle {
	const { parent, icon, activeIcon = false, title, desc, anchor, withSubpanel = false, disabled = false } = opts;
	const root = withSubpanel ? parent.createDiv('bc-trakt-row-wrap') : parent;
	const row = root.createDiv('bc-trakt-row');
	if (disabled) (withSubpanel ? root : row).classList.add('is-disabled');
	if (anchor) {
		(withSubpanel ? root : row).dataset.setAnchor = anchor;
	}

	const left = row.createDiv('bc-trakt-row-l');
	const iconTile = left.createSpan('bc-trakt-icon-tile');
	iconTile.dataset.active = String(activeIcon);
	createIcon(iconTile, icon, 15);

	const copy = left.createDiv('bc-trakt-row-copy');
	const titleEl = copy.createDiv({ text: title, cls: 'bc-trakt-row-title' });
	if (desc) {
		copy.createDiv({ text: desc, cls: 'bc-trakt-row-desc' });
	}

	const ctrl = row.createDiv('bc-trakt-row-ctrl');
	const subpanel = withSubpanel ? root.createDiv('bc-trakt-subpanel') : null;

	return {
		root: withSubpanel ? root : row,
		row,
		iconTile,
		copy,
		titleEl,
		ctrl,
		subpanel,
	};
}

interface QuickJumpEntry {
	id: string;
	tab: SettingsTabId;
	spaceSubTab?: SpaceSubTabId;
	appearanceSubTab?: AppearanceSubTabId;
	coverSection?: CoverStudioSection;
	anchor?: string;
	title: string;
	crumb: string;
	keywords: string;
}

function buildQuickJumpEntries(): QuickJumpEntry[] {
	const spTab = t('set_tab_spaces');
	const profTab = t('set_tab_profile');
	const appTab = t('set_tab_appearance');
	const addTab = t('set_tab_addons');
	const bakTab = t('set_tab_backup');
	const csSub = t('set_subtab_appearance');
	const modSub = t('set_subtab_modules');

	return [
		// Spaces -> General
		{
			id: 'sp-source',
			tab: 'spaces',
			spaceSubTab: 'general',
			anchor: 'sp-source',
			title: t('set_source'),
			crumb: `${spTab} · ${t('set_subtab_general')}`,
			keywords: 'source folder tag property extra filters space notes',
		},
		{
			id: 'sp-roles',
			tab: 'spaces',
			spaceSubTab: 'general',
			anchor: 'sp-roles',
			title: t('set_core_roles_rating'),
			crumb: `${spTab} · ${t('set_subtab_general')}`,
			keywords: 'rating score stars primary date cover image favorite yaml wikilink period filter role convert scale',
		},
		{
			id: 'sp-tools',
			tab: 'spaces',
			spaceSubTab: 'general',
			anchor: 'sp-tools',
			title: t('set_space_tools'),
			crumb: `${spTab} · ${t('set_subtab_general')}`,
			keywords: 'health audit missing cover date out of range duplicate titles quality check tools',
		},
		{
			id: 'sp-wiki',
			tab: 'spaces',
			spaceSubTab: 'general',
			anchor: 'sp-wiki',
			title: t('set_wikilink_default'),
			crumb: `${spTab} · ${t('set_subtab_general')}`,
			keywords: 'wikilink click modifier ctrl alt shift side inspector',
		},
		// Spaces -> Modules
		{
			id: 'mod-calendar',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-calendar',
			title: t('nav_calendar'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'calendar schedule month week year module',
		},
		{
			id: 'mod-history',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-history',
			title: t('set_history_view'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'history diary ledger start end date in progress columns module',
		},
		{
			id: 'mod-notes',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-notes',
			title: t('set_enable_notes'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'notes review reflections heading extra headings body module',
		},
		{
			id: 'mod-shelves',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-shelves',
			title: t('set_enable_tags'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'shelves tags taxonomy browse module',
		},
		{
			id: 'mod-ratings',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-ratings',
			title: t('nav_ratings'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'ratings favorites stars score histogram module',
		},
		{
			id: 'mod-awards',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-awards',
			title: t('nav_awards'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'awards best of trophy eligibility date module',
		},
		{
			id: 'mod-lists',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-lists',
			title: t('nav_lists'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'lists static dynamic ranked module',
		},
		{
			id: 'mod-activity',
			tab: 'spaces',
			spaceSubTab: 'modules',
			anchor: 'mod-activity',
			title: t('nav_activity'),
			crumb: `${spTab} · ${modSub}`,
			keywords: 'activity heatmap habits timeline streak module',
		},
		// Spaces -> Cover & Shelf (3 inner tabs)
		{
			id: 'cs-badges',
			tab: 'spaces',
			spaceSubTab: 'appearance',
			coverSection: 'badges',
			anchor: 'cs-badges',
			title: t('cs_slots_heading'),
			crumb: `${spTab} · ${csSub}`,
			keywords: 'cover badges corner slot size multi-value capsule grid counter interactive',
		},
		{
			id: 'cs-progress',
			tab: 'spaces',
			spaceSubTab: 'appearance',
			coverSection: 'badges',
			anchor: 'cs-progress',
			title: t('cs_prog_heading'),
			crumb: `${spTab} · ${csSub}`,
			keywords: 'progress bar cover percent current total',
		},
		{
			id: 'cs-visuals',
			tab: 'spaces',
			spaceSubTab: 'appearance',
			coverSection: 'visuals',
			anchor: 'cs-visuals',
			title: t('cs_vv_heading'),
			crumb: `${spTab} · ${csSub}`,
			keywords: 'value visuals icon logo png svg color hide brand badge',
		},
		{
			id: 'cs-shelf',
			tab: 'spaces',
			spaceSubTab: 'appearance',
			coverSection: 'shelf',
			anchor: 'cs-shelf',
			title: `${t('base_layout_shelf')} & ${t('cs_shelf_spine_short')}`,
			crumb: `${spTab} · ${csSub}`,
			keywords: 'shelf spine bookshelf thickness top band material walnut oak slate alcove finish ribbed foil linen lean glow face-out favorites',
		},
		// Spaces -> Awards, Quick Actions, Formulas
		{
			id: 'sp-awards',
			tab: 'spaces',
			spaceSubTab: 'awards',
			title: t('nav_awards'),
			crumb: `${spTab} · ${t('nav_awards')}`,
			keywords: 'awards categories spotlight winner annual',
		},
		{
			id: 'sp-actions',
			tab: 'spaces',
			spaceSubTab: 'actions',
			title: t('set_subtab_actions'),
			crumb: `${spTab} · ${t('set_subtab_actions')}`,
			keywords: 'quick actions commands top bar side inspector obsidian',
		},
		{
			id: 'sp-formulas',
			tab: 'spaces',
			spaceSubTab: 'formulas',
			title: t('set_subtab_formulas'),
			crumb: `${spTab} · ${t('set_subtab_formulas')}`,
			keywords: 'formulas schema number format unit scale calculated properties',
		},
		// Profile
		{
			id: 'prof-identity',
			tab: 'profile',
			anchor: 'prof-identity',
			title: t('set_profile_identity'),
			crumb: profTab,
			keywords: 'profile display name bio greeting tagline identity',
		},
		{
			id: 'prof-media',
			tab: 'profile',
			anchor: 'prof-media',
			title: t('set_profile_media'),
			crumb: profTab,
			keywords: 'avatar banner image upload folder media url',
		},
		{
			id: 'prof-framing',
			tab: 'profile',
			anchor: 'prof-framing',
			title: t('set_profile_framing'),
			crumb: profTab,
			keywords: 'banner focal point vertical framing adaptive show banner',
		},
		{
			id: 'prof-sticker',
			tab: 'profile',
			anchor: 'prof-sticker',
			title: t('set_sticker_heading'),
			crumb: profTab,
			keywords: 'mascot sticker overlay png gif webp flip banner',
		},
		// Appearance -> Interface
		{
			id: 'app-theme',
			tab: 'appearance',
			appearanceSubTab: 'interface',
			anchor: 'app-theme',
			title: t('set_theme_mode'),
			crumb: `${appTab} · ${t('set_app_subtab_interface')}`,
			keywords: 'theme dark light system mode color',
		},
		{
			id: 'app-language',
			tab: 'appearance',
			appearanceSubTab: 'interface',
			anchor: 'app-language',
			title: t('set_language'),
			crumb: `${appTab} · ${t('set_app_subtab_interface')}`,
			keywords: 'language locale english turkish translation',
		},
		{
			id: 'app-ui-mode',
			tab: 'appearance',
			appearanceSubTab: 'interface',
			anchor: 'app-ui-mode',
			title: t('set_ui_mode'),
			crumb: `${appTab} · ${t('set_app_subtab_interface')}`,
			keywords: 'mobile desktop auto interface mode responsive dock layout',
		},
		{
			id: 'app-list-nav',
			tab: 'appearance',
			appearanceSubTab: 'interface',
			anchor: 'app-list-nav',
			title: t('set_list_nav'),
			crumb: `${appTab} · ${t('set_app_subtab_interface')}`,
			keywords: 'pagination endless scroll items per page list navigation',
		},
		{
			id: 'app-page-width',
			tab: 'appearance',
			appearanceSubTab: 'interface',
			anchor: 'app-page-width',
			title: t('set_page_width'),
			crumb: `${appTab} · ${t('set_app_subtab_interface')}`,
			keywords: 'content width full centered editorial layout',
		},
		{
			id: 'app-banner-mode',
			tab: 'appearance',
			appearanceSubTab: 'interface',
			anchor: 'app-banner-mode',
			title: t('set_banner_mode'),
			crumb: `${appTab} · ${t('set_app_subtab_interface')}`,
			keywords: 'archive banner visibility hidden profile only header',
		},
		{
			id: 'app-hide-header',
			tab: 'appearance',
			appearanceSubTab: 'interface',
			anchor: 'app-hide-header',
			title: t('set_hide_view_header'),
			crumb: `${appTab} · ${t('set_app_subtab_interface')}`,
			keywords: 'full-bleed studio header hide view title bar',
		},
		// Appearance -> Colors & Canvas
		{
			id: 'app-accent',
			tab: 'appearance',
			appearanceSubTab: 'colors',
			anchor: 'app-accent',
			title: t('set_accent'),
			crumb: `${appTab} · ${t('set_app_subtab_colors')}`,
			keywords: 'accent color palette hex ramp charts',
		},
		{
			id: 'app-bg',
			tab: 'appearance',
			appearanceSubTab: 'colors',
			anchor: 'app-canvas-bg',
			title: t('set_canvas_bg'),
			crumb: `${appTab} · ${t('set_app_subtab_colors')}`,
			keywords: 'canvas background solid gradient glow radial diagonal atmosphere',
		},
		// Appearance -> Themes
		{
			id: 'app-ambient',
			tab: 'appearance',
			appearanceSubTab: 'themes',
			anchor: 'app-season',
			title: t('set_season_heading'),
			crumb: `${appTab} · ${t('set_app_subtab_themes')}`,
			keywords: 'seasonal ambient winter snow autumn spring sakura summer particles festive decor themes',
		},
		{
			id: 'app-custom-themes',
			tab: 'appearance',
			appearanceSubTab: 'themes',
			anchor: 'app-custom-themes',
			title: t('set_theme_grp_custom'),
			crumb: `${appTab} · ${t('set_app_subtab_themes')}`,
			keywords: 'custom theme gif wallpaper image backdrop studio palette import export',
		},
		// Addons & Backup
		{
			id: 'addons-main',
			tab: 'addons',
			title: t('set_addons_heading'),
			crumb: addTab,
			keywords: 'addons extensions plugins linked spaces lootar',
		},
		{
			id: 'backup-main',
			tab: 'backup',
			anchor: 'bak-file',
			title: t('set_backup'),
			crumb: bakTab,
			keywords: 'backup restore export import json file clipboard snapshot',
		},
	];
}

export function createDefaultBaseView(name: string, coverRole = ''): SavedBaseView {
	return {
		id: uid('view'),
		name,
		layout: 'cards',
		cardSize: 180,
		imageProperty: coverRole,
		imageFit: 'cover',
		aspectRatio: 1.35,
		sorts: [],
		filters: { logic: 'and', rules: [] },
		visibleProperties: [],
		summaries: {},
	};
}

export function createEmptySpace(name: string): SpaceConfig {
	return {
		id: uid('sp'),
		name,
		source: { mode: 'folder', value: '' },
		roles: {},
		features: {
			calendarEnabled: true,
			diaryEnabled: false,
			diaryShowInProgress: true,
			diaryStartDate: undefined,
			diaryEndDate: undefined,
			diaryDisplayFields: [],
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [createDefaultBaseView(t('rec_view_all'))],
	};
}

export type SettingsTabId = 'spaces' | 'profile' | 'appearance' | 'addons' | 'backup';

export interface SettingsHostCallbacks {
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	isEmbeddedInStudio: boolean;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onLiveThemeChange?: () => void;
	onCloseSettings?: () => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
}

/**
 * Trakt.tv-Inspired Minimal Editorial Settings Studio shell mounted in Curio Studio (`⚙`).
 * Calm, borderless 2-column architecture: sticky 204px category rail (header + back + inline search
 * + 5 rounded-pill categories) alongside a wide, airy right content canvas with zero ancestor overflow traps.
 */
export class SettingsRenderer {
	private activeTab: SettingsTabId = 'spaces';
	private editingSpaceId: string | null = null;
	private lastSyncedActiveSpaceId: string | null = null;
	private editingAddonId: string | null = null;
	private addonSettingsCleanup: (() => void) | null = null;
	private searchDismissController: AbortController | null = null;
	private spaceSubTab: SpaceSubTabId = 'general';
	private appearanceSubTab: AppearanceSubTabId = 'interface';
	private editingCustomThemeId: string | null = null;
	private requestedCoverSection: CoverStudioSection | undefined = undefined;
	private pendingJumpAnchor: string | null = null;
	private searchQuery = '';
	private activeBgTone: 'A' | 'B' = 'A';
	private profilePreviewMode: 'expanded' | 'slim' = 'expanded';

	constructor(private cb: SettingsHostCallbacks) {
		this.syncEditingSpaceToActive();
	}

	private resolveValidActiveSpaceId(): string | null {
		const { settings } = this.cb;
		const active = settings.activeSpaceId;
		if (active && settings.spaces.some(s => s.id === active)) return active;
		return settings.spaces[0]?.id ?? null;
	}

	/** Syncs the Spaces settings editor to whichever Space is currently active in the TopBar dropdown. Returns true if changed. */
	syncEditingSpaceToActive(): boolean {
		const resolved = this.resolveValidActiveSpaceId();
		const changed = this.editingSpaceId !== resolved;
		this.editingSpaceId = resolved;
		this.lastSyncedActiveSpaceId = this.cb.settings.activeSpaceId || null;
		return changed;
	}

	updateCallbacks(partial: Partial<SettingsHostCallbacks>): void {
		Object.assign(this.cb, partial);
		const curActive = this.cb.settings.activeSpaceId || null;
		if (curActive !== this.lastSyncedActiveSpaceId) {
			this.syncEditingSpaceToActive();
		}
	}

	setActiveTab(tab: SettingsTabId, addonId?: string): void {
		this.activeTab = tab;
		if (addonId) this.editingAddonId = addonId;
	}

	destroy(): void {
		this.runCleanup();
	}

	private runCleanup(): void {
		if (this.addonSettingsCleanup) {
			try { this.addonSettingsCleanup(); } catch { /* ignore */ }
			this.addonSettingsCleanup = null;
		}
		if (this.searchDismissController) {
			this.searchDismissController.abort();
			this.searchDismissController = null;
		}
	}

	render(container: HTMLElement): void {
		this.runCleanup();
		const { app, settings, spaceIndex, isEmbeddedInStudio, onSave } = this.cb;
		const curActive = settings.activeSpaceId || null;
		if (curActive !== this.lastSyncedActiveSpaceId || !this.editingSpaceId || !settings.spaces.some(s => s.id === this.editingSpaceId)) {
			this.syncEditingSpaceToActive();
		}
		if (!settings.background) settings.background = { ...DEFAULT_BACKGROUND };

		const scroller = container.closest<HTMLElement>('.bc-workspace') ?? container;
		const prevScroll = scroller.scrollTop;
		container.empty();

		const root = isEmbeddedInStudio
			? container.createDiv('bc-settings-wrap')
			: container.createDiv('curio-root bc-settings-tab-host');

		const applySelfTheme = () => {
			if (!isEmbeddedInStudio) {
				applyStudioTheme(root, settings.themeMode, settings.accentHex, settings.background);
			}
			this.cb.onLiveThemeChange?.();
		};

		if (!isEmbeddedInStudio) {
			applyStudioTheme(root, settings.themeMode, settings.accentHex, settings.background);
		}
		const wrap = isEmbeddedInStudio ? root : root.createDiv('bc-settings-wrap');

		// ── Calm Borderless 2-Column Shell (204px Sticky Rail + Airy Right Canvas) ──
		const shell = wrap.createDiv('bc-settings-shell');
		const rail = shell.createEl('aside', { cls: 'bc-settings-rail' });

		// Compact Rail Header: Title + Back
		const railHead = rail.createDiv('bc-rail-head');
		railHead.createDiv({ text: t('nav_settings'), cls: 'bc-rail-title bc-display' });
		if (isEmbeddedInStudio && this.cb.onCloseSettings) {
			const backBtn = railHead.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-rail-back-btn',
			});
			setButtonContent(backBtn, 'arrow-left', t('set_back'), 13);
			backBtn.onclick = () => this.cb.onCloseSettings?.();
		}

		// Inline Cross-Section Search + Live Quick Jump Popover
		const searchWrap = rail.createDiv('bc-set-search-wrap');
		const searchIco = searchWrap.createSpan('bc-set-search-ico');
		createIcon(searchIco, 'search', 13);

		const searchIn = searchWrap.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-set-search-in',
			placeholder: t('base_search'),
			value: this.searchQuery,
		});

		const clearBtn = searchWrap.createEl('button', {
			type: 'button',
			cls: 'bc-set-search-clear',
			attr: { 'aria-label': t('base_clear_search') },
		});
		createIcon(clearBtn, 'x', 12);
		clearBtn.classList.toggle('bc-hidden', !this.searchQuery);

		const jumpMenu = searchWrap.createDiv('bc-set-jump-menu bc-hidden');

		// 5 Rounded-Pill Category Navigation Items (Spaces NEVER listed individually here!)
		const nav = rail.createEl('nav', {
			cls: 'bc-rail-nav',
			attr: { 'aria-label': t('nav_settings') },
		});

		const addonCount = curioExtensions.getAddons().length;
		const navDefs: { id: SettingsTabId; icon: string; label: string; count?: string }[] = [
			{
				id: 'spaces',
				icon: 'layers',
				label: t('set_tab_spaces'),
				count: settings.spaces.length > 0 ? formatLocaleNumber(settings.spaces.length) : undefined,
			},
			{ id: 'profile', icon: 'user', label: t('set_tab_profile') },
			{ id: 'appearance', icon: 'palette', label: t('set_tab_appearance') },
			{
				id: 'addons',
				icon: 'puzzle',
				label: t('set_tab_addons'),
				count: addonCount > 0 ? formatLocaleNumber(addonCount) : undefined,
			},
			{ id: 'backup', icon: 'download', label: t('set_tab_backup') },
		];

		for (const item of navDefs) {
			const btn = nav.createEl('button', { type: 'button', cls: 'bc-rail-item' });
			btn.dataset.active = String(this.activeTab === item.id);
			const ico = btn.createSpan('bc-rail-item-ico');
			createIcon(ico, item.icon, 15);
			btn.createSpan({ text: item.label, cls: 'bc-rail-item-lbl' });
			if (item.count) {
				btn.createSpan({ text: item.count, cls: 'bc-rail-item-cnt bc-mono' });
			}
			btn.onclick = () => {
				if (this.activeTab === item.id) return;
				this.activeTab = item.id;
				this.searchQuery = '';
				this.render(container);
			};
		}

		// Right Wide Airy Content Canvas
		const mainCol = shell.createDiv('bc-settings-main');
		const bodyHost = mainCol.createDiv('bc-settings-body');

		const rerenderLocal = () => {
			if (!container.isConnected) return;
			this.render(container);
		};

		const coverSecToPass = this.requestedCoverSection;
		this.requestedCoverSection = undefined;

		if (this.activeTab === 'spaces') {
			renderSpacesTab({
				parent: bodyHost,
				app,
				settings,
				spaceIndex,
				editingSpaceId: this.editingSpaceId,
				activeSubTab: this.spaceSubTab,
				initialCoverSection: coverSecToPass,
				onSelectSubTab: (tab) => { this.spaceSubTab = tab; },
				onSelectSpace: (id) => { this.editingSpaceId = id; },
				rerender: rerenderLocal,
				onSave,
				onDrillRulesToRecords: this.cb.onDrillRulesToRecords,
			});
		} else if (this.activeTab === 'profile') {
			renderProfileTab({
				parent: bodyHost,
				app,
				settings,
				spaceIndex,
				previewMode: this.profilePreviewMode,
				onSelectPreviewMode: (mode) => { this.profilePreviewMode = mode; },
				onSave,
				rerender: rerenderLocal,
			});
		} else if (this.activeTab === 'appearance') {
			renderAppearanceTab({
				parent: bodyHost,
				app,
				settings,
				spaceIndex,
				activeSubTab: this.appearanceSubTab,
				onSelectSubTab: (tab) => {
					this.appearanceSubTab = tab;
					this.editingCustomThemeId = null;
				},
				editingCustomThemeId: this.editingCustomThemeId,
				onSelectEditingCustomTheme: (id) => {
					this.editingCustomThemeId = id;
				},
				activeBgTone: this.activeBgTone,
				onSelectBgTone: (tone) => { this.activeBgTone = tone; },
				applyLiveTheme: applySelfTheme,
				rerender: rerenderLocal,
				onSave,
			});
		} else if (this.activeTab === 'addons') {
			this.addonSettingsCleanup = renderAddonsTab({
				parent: bodyHost,
				settings,
				spaceIndex,
				editingAddonId: this.editingAddonId,
				onSelectAddon: (id) => { this.editingAddonId = id; },
				rerender: rerenderLocal,
				onSave,
			});
		} else {
			renderBackupTab({ parent: bodyHost, settings, spaceIndex, rerender: rerenderLocal, onSave });
		}

		// ── Wire Live Active-Tab Highlight & Cross-Tab Quick Jump ───────────
		const entries = buildQuickJumpEntries();
		let selectedIdx = 0;
		let currentMatches: QuickJumpEntry[] = [];

		const applyActiveTabHighlight = (rawQuery: string) => {
			const q = rawQuery.trim().toLowerCase();
			const targets = Array.from(
				bodyHost.querySelectorAll<HTMLElement>(
					'.bc-trakt-row-wrap, .bc-trakt-row, .bc-mod-card, .bc-set-row-box, [data-set-anchor]',
				),
			);
			for (const el of targets) {
				el.classList.remove('is-search-hit', 'is-search-dim');
			}
			if (!q) return;

			const leafTargets = targets.filter(
				el => !el.querySelector('.bc-trakt-row, .bc-set-row-box, .bc-mod-card'),
			);
			const hits: HTMLElement[] = [];
			for (const el of leafTargets) {
				const txt = (el.textContent ?? '').toLowerCase();
				if (txt.includes(q)) hits.push(el);
			}
			if (hits.length > 0) {
				const hitSet = new Set(hits);
				for (const el of leafTargets) {
					if (hitSet.has(el)) el.classList.add('is-search-hit');
					else el.classList.add('is-search-dim');
				}
			}
		};

		const jumpToEntry = (entry: QuickJumpEntry) => {
			this.searchQuery = '';
			searchIn.value = '';
			clearBtn.classList.add('bc-hidden');
			jumpMenu.classList.add('bc-hidden');
			applyActiveTabHighlight('');

			this.activeTab = entry.tab;
			if (entry.spaceSubTab) this.spaceSubTab = entry.spaceSubTab;
			if (entry.appearanceSubTab) {
				this.appearanceSubTab = entry.appearanceSubTab;
				this.editingCustomThemeId = null;
			}
			if (entry.coverSection) this.requestedCoverSection = entry.coverSection;
			this.pendingJumpAnchor = entry.anchor ?? null;
			this.render(container);
		};

		const renderJumpMenu = (rawQuery: string, showMenu: boolean) => {
			const q = rawQuery.trim().toLowerCase();
			clearBtn.classList.toggle('bc-hidden', !q);
			applyActiveTabHighlight(rawQuery);

			if (!q || !showMenu) {
				currentMatches = [];
				jumpMenu.classList.add('bc-hidden');
				jumpMenu.empty();
				return;
			}

			const terms = q.split(/\s+/).filter(Boolean);
			currentMatches = entries
				.filter(e => {
					const hay = `${e.title} ${e.crumb} ${e.keywords}`.toLowerCase();
					return terms.every(term => hay.includes(term));
				})
				.slice(0, 8);

			selectedIdx = Math.min(selectedIdx, Math.max(0, currentMatches.length - 1));
			jumpMenu.empty();
			jumpMenu.classList.remove('bc-hidden');

			if (!currentMatches.length) {
				jumpMenu.createDiv({ text: t('empty_records'), cls: 'bc-set-jump-empty bc-mono' });
				return;
			}

			currentMatches.forEach((entry, idx) => {
				const opt = jumpMenu.createEl('button', { type: 'button', cls: 'bc-set-jump-opt' });
				opt.dataset.active = String(idx === selectedIdx);
				const left = opt.createDiv('bc-set-jump-opt-l');
				left.createSpan({ text: entry.title, cls: 'bc-set-jump-title' });
				left.createSpan({ text: entry.crumb, cls: 'bc-set-jump-crumb bc-mono' });
				const arrow = opt.createSpan('bc-set-jump-arrow');
				createIcon(arrow, 'corner-down-left', 12);
				opt.onmousedown = (ev) => {
					ev.preventDefault();
					jumpToEntry(entry);
				};
				opt.onmouseenter = () => {
					selectedIdx = idx;
					jumpMenu.querySelectorAll<HTMLElement>('.bc-set-jump-opt').forEach((node, i) => {
						node.dataset.active = String(i === selectedIdx);
					});
				};
			});
		};

		searchIn.addEventListener('input', () => {
			this.searchQuery = searchIn.value;
			selectedIdx = 0;
			renderJumpMenu(searchIn.value, true);
		});

		searchIn.addEventListener('focus', () => {
			if (searchIn.value.trim()) renderJumpMenu(searchIn.value, true);
		});

		searchIn.addEventListener('keydown', (ev) => {
			if (ev.key === 'Escape') {
				this.searchQuery = '';
				searchIn.value = '';
				renderJumpMenu('', false);
				searchIn.blur();
			} else if (ev.key === 'ArrowDown' && currentMatches.length > 0) {
				ev.preventDefault();
				selectedIdx = (selectedIdx + 1) % currentMatches.length;
				renderJumpMenu(searchIn.value, true);
			} else if (ev.key === 'ArrowUp' && currentMatches.length > 0) {
				ev.preventDefault();
				selectedIdx = (selectedIdx - 1 + currentMatches.length) % currentMatches.length;
				renderJumpMenu(searchIn.value, true);
			} else if (ev.key === 'Enter' && currentMatches.length > 0) {
				ev.preventDefault();
				jumpToEntry(currentMatches[selectedIdx] ?? currentMatches[0]);
			}
		});

		clearBtn.onclick = () => {
			this.searchQuery = '';
			searchIn.value = '';
			renderJumpMenu('', false);
			searchIn.focus();
		};

		const dismissCtrl = new AbortController();
		this.searchDismissController = dismissCtrl;
		container.ownerDocument.addEventListener('pointerdown', (ev) => {
			if (!searchWrap.isConnected) {
				dismissCtrl.abort();
				return;
			}
			const tgt = ev.target;
			if (tgt instanceof Node && !searchWrap.contains(tgt)) {
				jumpMenu.classList.add('bc-hidden');
			}
		}, { signal: dismissCtrl.signal });

		if (this.searchQuery) {
			applyActiveTabHighlight(this.searchQuery);
		}

		// Handle smooth scroll + highlight flash after Quick Jump
		if (this.pendingJumpAnchor) {
			const anchor = this.pendingJumpAnchor;
			this.pendingJumpAnchor = null;
			const target = bodyHost.querySelector<HTMLElement>(`[data-set-anchor="${anchor}"]`);
			if (target) {
				scrollElementInsideContainer(target.closest<HTMLElement>('.bc-workspace'), target, { block: 'center', behavior: 'smooth' });
				target.classList.add('is-jump-flash');
				window.setTimeout(() => target.classList.remove('is-jump-flash'), 1400);
			}
		} else if (prevScroll > 0) {
			scroller.scrollTop = prevScroll;
		}
	}
}
