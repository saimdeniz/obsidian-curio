import type { App } from 'obsidian';
import type { CurioSettings, SpaceConfig, StudioViewMode, TimeScope } from '../types';
import { DEFAULT_HEADER_TABS, DEFAULT_PROFILE, DEFAULT_SPACE_ICON } from '../types';
import type { ResolvedUiMode } from '../core/UiMode';
import type { SpaceIndex } from '../core/SpaceIndex';
import { applyAvatarCropVars, normalizeAvatarShape } from '../core/CoverResolver';
import { curioExtensions } from '../core/ExtensionRegistry';
import { executeSpaceQuickAction, resolveCommandName } from '../core/QuickActions';
import {
	appendAvatarSeasonalCharm,
	appendFrostCap,
	appendTopBarSeasonalDecor,
	computeTopBarCustomSkyKey,
	resolveEffectiveSeason,
	resolveSeasonDecor,
	syncPreservedTopBarSky,
} from '../core/SeasonalDecor';
import { findCustomTheme, isCustomThemeSeasonId } from '../core/themes';
import { attachListDragReorder, closePopoverForHost, createAnchoredPopover, createEditorialDropdown, createIcon } from '../ui/primitives';
import { formatLocaleNumber, t, tList } from '../i18n';

/** Steps Stats period backward (-1) or forward (+1) when in Year or Month scope. */
export function stepStatsPeriod(settings: CurioSettings, delta: -1 | 1): boolean {
	if (settings.activeTimeScope === 'library') return false;
	if (settings.activeTimeScope === 'month') {
		if (delta < 0) {
			if (settings.activeMonth === 1) { settings.activeMonth = 12; settings.activeYear--; }
			else settings.activeMonth--;
		} else {
			if (settings.activeMonth === 12) { settings.activeMonth = 1; settings.activeYear++; }
			else settings.activeMonth++;
		}
		return true;
	}
	if (settings.activeTimeScope === 'year') {
		settings.activeYear += delta;
		return true;
	}
	return false;
}

/** Jumps Stats active year/month to today when in Year or Month scope. */
export function jumpStatsToToday(settings: CurioSettings): boolean {
	if (settings.activeTimeScope === 'library') return false;
	const now = new Date();
	const y = now.getUTCFullYear();
	const m = now.getUTCMonth() + 1;
	if (settings.activeYear === y && settings.activeMonth === m) return false;
	settings.activeYear = y;
	settings.activeMonth = m;
	return true;
}

export interface StudioTopBarParams {
	app: App;
	host: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	activeSpace: SpaceConfig | null;
	editMode: boolean;
	statsOverviewActive: boolean;
	activeAddonViewId?: string | null;
	uiMode?: ResolvedUiMode;
	mobileDrawerOpen?: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	onGoBack: () => void;
	onGoForward: () => void;
	onSwitchSpace: (spaceId: string) => void;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenAddonView?: (addonViewId: string) => void;
	onOpenQuickSwitcher?: () => void;
	onToggleMobileDrawer?: () => void;
	onJumpStatsScope: (scope: TimeScope) => void;
	onToggleStatsOverview?: () => void;
	onOpenStatsOverview: () => void;
	onTimeChanged?: () => Promise<void>;
	onToggleEditMode: () => void;
	onHeaderTabsChanged: () => Promise<void>;
	mountAddonTopBarActions?: (utilsContainer: HTMLElement) => (() => void) | void;
}

const CUSTOMIZABLE_TABS: { id: StudioViewMode; labelKey: () => string; icon: string }[] = [
	{ id: 'home',       labelKey: () => t('nav_home'),       icon: 'home' },
	{ id: 'records',    labelKey: () => t('nav_records'),    icon: 'layout-grid' },
	{ id: 'calendar',   labelKey: () => t('nav_calendar'),   icon: 'calendar' },
	{ id: 'dashboard',  labelKey: () => t('nav_dashboard'),  icon: 'bar-chart-2' },
	{ id: 'profile',    labelKey: () => t('nav_profile'),    icon: 'user' },
	{ id: 'diary',      labelKey: () => t('nav_diary'),      icon: 'history' },
	{ id: 'collection', labelKey: () => t('nav_collection'), icon: 'bookmark' },
	{ id: 'activity',   labelKey: () => t('nav_activity'),   icon: 'activity' },
	{ id: 'awards',     labelKey: () => t('nav_awards'),     icon: 'trophy' },
];

function isViewAvailable(id: StudioViewMode, activeSpace: SpaceConfig | null): boolean {
	if (id === 'dashboard') return true;
	if (!activeSpace) return false;
	if (id === 'home' || id === 'records' || id === 'profile' || id === 'collection') return true;
	if (id === 'calendar') return Boolean(activeSpace.features.calendarEnabled);
	if (id === 'diary') return Boolean(activeSpace.features.diaryEnabled);
	if (id === 'activity') return activeSpace.features.activityEnabled !== false;
	if (id === 'awards') return activeSpace.features.awardsEnabled !== false;
	return false;
}

const topbarCleanups = new WeakMap<HTMLElement, () => void>();
const NAV_OVERFLOW_HYSTERESIS_PX = 24;

/**
 * Progressive 5-Tier Editorial Studio Command Bar:
 * - Default tabs: Dashboard · Library · Calendar · Stats (user-customizable via hover-revealed pencil or Profile menu)
 * - Reclaims ~422px on non-Stats views via data-has-time="false" and morphs text -> icon-only seamlessly via ResizeObserver + @container queries
 * - Right-corner Avatar opens the Profile Flyout (Archive · Stats Shortcuts · Customize Tabs · Settings)
 */
function resolveMobileViewLabel(view: StudioViewMode, activeAddonViewId?: string | null): string {
	switch (view) {
		case 'home': return t('mob_nav_home');
		case 'records': return t('mob_nav_library');
		case 'collection':
		case 'ratings':
		case 'lists':
		case 'notes':
		case 'tags':
			return t('mob_nav_collection');
		case 'dashboard':
		case 'profile_stats':
			return t('mob_nav_stats');
		case 'profile': return t('nav_profile');
		case 'calendar': return t('nav_calendar');
		case 'diary': return t('nav_diary');
		case 'activity': return t('nav_activity');
		case 'awards': return t('nav_awards');
		case 'settings': return t('nav_settings');
		case 'addon': {
			const ext = curioExtensions.getSpaceViewById(activeAddonViewId);
			return ext?.label || t('nav_addons');
		}
		default:
			return t('app_name');
	}
}

export function renderStudioTopBar(params: StudioTopBarParams): void {
	const {
		app, host, settings, spaceIndex, activeSpace, editMode, statsOverviewActive,
		activeAddonViewId, uiMode, mobileDrawerOpen, canGoBack, canGoForward, onGoBack, onGoForward, onSwitchSpace,
		onNavigateView, onOpenAddonView, onOpenQuickSwitcher, onToggleMobileDrawer, onJumpStatsScope, onOpenStatsOverview,
		onToggleEditMode, onHeaderTabsChanged, mountAddonTopBarActions,
	} = params;

	const prevCleanup = topbarCleanups.get(host);
	if (prevCleanup) {
		prevCleanup();
		topbarCleanups.delete(host);
	}

	const isStatsView = settings.activeView === 'dashboard' || settings.activeView === 'profile_stats';
	const showTimeControls = false;
	const supportsEdit = isStatsView || settings.activeView === 'home' || settings.activeView === 'profile';

	const effectiveSeason = resolveEffectiveSeason(settings.ambient?.season);
	const seasonDecor = resolveSeasonDecor(settings.ambient);
	const customTheme = findCustomTheme(settings, effectiveSeason);
	const topBarMode = customTheme?.topBarMode ?? '';
	const ambientAnimated = settings.ambient?.animated !== false;
	const nextSkyKey = computeTopBarCustomSkyKey(effectiveSeason, seasonDecor, topBarMode);

	// Preserve existing custom TopBar image/video sky across tab & space switches so live GIFs/videos never flash or restart
	let bar: HTMLElement | null = null;
	let preservedSky: HTMLElement | null = null;
	if (nextSkyKey) {
		const existingBar = Array.from(host.children).find(
			(el): el is HTMLElement => el.tagName === 'HEADER' && el.classList.contains('bc-topbar'),
		);
		if (existingBar) {
			const existingSky = Array.from(existingBar.children).find(
				(el): el is HTMLElement =>
					el.classList.contains('bc-topbar-festive-sky') &&
					el.getAttribute('data-custom-theme') === 'true' &&
					el.getAttribute('data-sky-key') === nextSkyKey,
			);
			if (existingSky) {
				bar = existingBar;
				preservedSky = existingSky;
			}
		}
	}

	if (bar && preservedSky) {
		for (const child of Array.from(bar.childNodes)) {
			if (child !== preservedSky) {
				child.remove();
			}
		}
		if (uiMode !== 'mobile') {
			delete bar.dataset.uiMode;
		}
	} else {
		host.empty();
		bar = host.createEl('header', { cls: 'bc-topbar' });
	}

	bar.dataset.hasTime = showTimeControls ? 'true' : 'false';
	bar.dataset.hasEdit = supportsEdit ? 'true' : 'false';
	bar.dataset.navMode = 'text';
	bar.dataset.customTheme = isCustomThemeSeasonId(effectiveSeason) ? 'true' : 'false';

	if (preservedSky) {
		syncPreservedTopBarSky(preservedSky, effectiveSeason, ambientAnimated);
	} else {
		appendTopBarSeasonalDecor(bar, effectiveSeason, seasonDecor, {
			topBarMode,
			animated: ambientAnimated,
		});
	}

	// ── Compact Mobile App Mode TopBar (Direction A: Slide-Over Drawer Trigger) ──
	if (uiMode === 'mobile') {
		bar.dataset.uiMode = 'mobile';
		const mobLeft = bar.createDiv('bc-topbar-left bc-mob-topbar-left');

		if (onToggleMobileDrawer) {
			const menuBtn = mobLeft.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-mob-hdr-btn bc-mob-menu-btn',
				attr: {
					'aria-label': t('mob_nav_more'),
					'aria-expanded': String(Boolean(mobileDrawerOpen)),
				},
			});
			createIcon(menuBtn, 'menu', 18);
			menuBtn.onclick = (e) => {
				e.stopPropagation();
				onToggleMobileDrawer();
			};
		}

		if (canGoBack) {
			const mobBackBtn = mobLeft.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-mob-hdr-btn bc-mob-back-btn',
				attr: { 'aria-label': t('nav_back') },
			});
			createIcon(mobBackBtn, 'arrow-left', 17);
			mobBackBtn.onclick = (e) => {
				e.stopPropagation();
				onGoBack();
			};
		}

		const titleGroup = mobLeft.createDiv('bc-mob-title-group');
		if (activeSpace && settings.activeView !== 'settings') {
			titleGroup.createSpan({
				text: activeSpace.name,
				cls: 'bc-mob-space-crumb',
			});
			titleGroup.createSpan({
				text: '·',
				cls: 'bc-mob-title-sep',
				attr: { 'aria-hidden': 'true' },
			});
		}
		titleGroup.createSpan({
			text: resolveMobileViewLabel(settings.activeView, activeAddonViewId),
			cls: 'bc-mob-view-title',
		});

		const mobRight = bar.createDiv('bc-topbar-right bc-mob-topbar-right');
		const mobUtils = mobRight.createDiv('bc-utility-icons bc-mob-topbar-utils');

		if (supportsEdit) {
			const editBtn = mobUtils.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-edit-layout-btn bc-mob-hdr-btn',
				attr: { 'aria-label': editMode ? t('edit_done') : t('edit_layout') },
			});
			createIcon(editBtn, 'pencil', 16);
			editBtn.dataset.signal = String(editMode);
			editBtn.onclick = onToggleEditMode;
		}

		if (onOpenQuickSwitcher) {
			const searchBtn = mobUtils.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-mob-hdr-btn',
				attr: { 'aria-label': t('base_search_btn') },
			});
			createIcon(searchBtn, 'search', 17);
			searchBtn.onclick = onOpenQuickSwitcher;
		}

		return;
	}

	const spaceOptions = settings.spaces.map(sp => {
		let cachedVersion = -1;
		let cachedMeta = '';
		return {
			value: sp.id,
			label: sp.name,
			icon: sp.icon || DEFAULT_SPACE_ICON,
			get meta(): string {
				const ver = spaceIndex.getVersion();
				if (cachedVersion !== ver) {
					cachedVersion = ver;
					cachedMeta = String(spaceIndex.getBaseRecords(sp).length);
				}
				return cachedMeta;
			},
		};
	});

	// Left: Back/Forward + Space Dropdown + Customizable Nav Tabs + Hover-Only Edit Pencil
	const left = bar.createDiv('bc-topbar-left');

	const histNav = left.createDiv('bc-history-nav');
	const backBtn = histNav.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-hist-btn',
		attr: { 'aria-label': `${t('nav_back')} (Alt+←)` },
	});
	createIcon(backBtn, 'arrow-left', 15);
	backBtn.disabled = !canGoBack;
	backBtn.onclick = onGoBack;

	const fwdBtn = histNav.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-hist-btn',
		attr: { 'aria-label': `${t('nav_forward')} (Alt+→)` },
	});
	createIcon(fwdBtn, 'arrow-right', 15);
	fwdBtn.disabled = !canGoForward;
	fwdBtn.onclick = onGoForward;

	left.createDiv('bc-topbar-divider bc-hist-divider');

	if (spaceOptions.length > 0) {
		const { button: spaceBtn } = createEditorialDropdown({
			parent: left,
			searchable: spaceOptions.length > 6,
			value: activeSpace?.id ?? spaceOptions[0].value,
			options: spaceOptions,
			onChange: onSwitchSpace,
		});
		spaceBtn.addClass('bc-space-switcher');
		appendFrostCap(spaceBtn, effectiveSeason, seasonDecor);
		left.createDiv('bc-topbar-divider');
	}

	const navWrap = left.createDiv('bc-nav-wrap');
	const nav = navWrap.createEl('nav', { cls: 'bc-nav' });
	const pinnedTabs = settings.headerTabs?.length ? settings.headerTabs : DEFAULT_HEADER_TABS;

	const navTabButtons: { btn: HTMLButtonElement; label: string }[] = [];
	for (const tabId of pinnedTabs) {
		const meta = CUSTOMIZABLE_TABS.find(x => x.id === tabId);
		if (!meta || !isViewAvailable(tabId, activeSpace)) continue;
		const label = meta.labelKey();
		const btn = nav.createEl('button', {
			type: 'button',
			cls: 'bc-nav-tab',
		});
		createIcon(btn, meta.icon, 15, 'bc-nav-tab-ico');
		btn.createSpan({ text: label, cls: 'bc-nav-tab-lbl' });
		btn.dataset.active = String(settings.activeView === tabId || (tabId === 'dashboard' && isStatsView));
		btn.onclick = () => onNavigateView(tabId);
		navTabButtons.push({ btn, label });
	}

	const activeSpaceRecords = activeSpace ? spaceIndex.getBaseRecords(activeSpace) : [];
	const addonGroups = activeSpace ? curioExtensions.getAddonsWithSpaceViewsFor(activeSpace, activeSpaceRecords) : [];
	const activeAddonExt = curioExtensions.getSpaceViewById(activeAddonViewId);
	if (addonGroups.length > 0 && onOpenAddonView) {
		const addonsLabel = t('nav_addons');
		const addonsBtn = nav.createEl('button', {
			type: 'button',
			cls: 'bc-nav-tab',
		});
		createIcon(addonsBtn, 'puzzle', 15, 'bc-nav-tab-ico');
		addonsBtn.createSpan({ text: addonsLabel, cls: 'bc-nav-tab-lbl' });
		addonsBtn.dataset.active = String(settings.activeView === 'addon');
		addonsBtn.onclick = () => {
			const matchedGroup = (activeAddonExt && addonGroups.find(g => g.addonId === activeAddonExt.addonId)) ?? addonGroups[0];
			const targetViewId =
				activeAddonViewId && matchedGroup.views.some(v => v.id === activeAddonViewId)
					? activeAddonViewId
					: matchedGroup.views[0].id;
			onOpenAddonView(targetViewId);
		};
		navTabButtons.push({ btn: addonsBtn, label: addonsLabel });
	}

	const openHeaderCustomizer = (anchor: HTMLElement, align: 'left' | 'right' = 'left') => {
		if (closePopoverForHost(anchor)) return;
		const { el: pop, close } = createAnchoredPopover({ host: anchor, align, width: '264px' });
		const h = pop.createDiv('bc-hdr-pop-head');
		h.createDiv({ text: t('hdr_customize'), cls: 'bc-hdr-pop-title' });
		h.createDiv({ text: t('hdr_customize_desc'), cls: 'bc-mono bc-hdr-pop-sub' });

		const list = pop.createDiv('bc-hdr-pop-list');
		let orderedPinned: StudioViewMode[] = [...(settings.headerTabs?.length ? settings.headerTabs : DEFAULT_HEADER_TABS)];
		let draggedTabId: string | null = null;

		const redraw = () => {
			list.empty();
			const pinnedSet = new Set(orderedPinned);
			const pinnedMetas = orderedPinned
				.map(id => CUSTOMIZABLE_TABS.find(x => x.id === id))
				.filter((x): x is (typeof CUSTOMIZABLE_TABS)[number] => Boolean(x));
			const hiddenMetas = CUSTOMIZABLE_TABS.filter(x => !pinnedSet.has(x.id));

			for (const item of [...pinnedMetas, ...hiddenMetas]) {
				const checked = pinnedSet.has(item.id);
				const row = list.createEl('button', { type: 'button', cls: 'bc-hdr-pop-row' });
				row.dataset.active = String(checked);
				const l = row.createSpan('bc-flyout-item-l');
				createIcon(l, item.icon, 13);
				l.createSpan({ text: item.labelKey() });

				const rightPart = row.createSpan();
				rightPart.classList.add('bc-s-228');
				rightPart.createSpan({ text: checked ? t('hdr_pinned') : t('hdr_hidden'), cls: 'bc-mono bc-flyout-meta' });
				if (checked && orderedPinned.length > 1) {
					const grip = createIcon(rightPart, 'grip-vertical', 12, 'bc-drag-grip');
					grip.setAttribute('aria-label', t('rec_reorder_cols_hint'));
					attachListDragReorder({
						el: row,
						container: list,
						id: item.id,
						getDraggedId: () => draggedTabId,
						setDraggedId: (id) => { draggedTabId = id; },
						onReorder: async (fromId, toId) => {
							const fromIdx = orderedPinned.indexOf(fromId as StudioViewMode);
							const toIdx = orderedPinned.indexOf(toId as StudioViewMode);
							if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
							const [moved] = orderedPinned.splice(fromIdx, 1);
							orderedPinned.splice(toIdx, 0, moved);
							settings.headerTabs = [...orderedPinned];
							redraw();
							await onHeaderTabsChanged();
						},
					});
				}

				row.onclick = async () => {
					if (checked && orderedPinned.length <= 1) return;
					if (checked) orderedPinned = orderedPinned.filter(id => id !== item.id);
					else orderedPinned = [...orderedPinned, item.id];
					settings.headerTabs = [...orderedPinned];
					redraw();
					await onHeaderTabsChanged();
				};
			}
		};
		redraw();

		const foot = pop.createDiv('bc-hdr-pop-foot');
		const rst = foot.createEl('button', { type: 'button', text: t('hdr_reset'), cls: 'bc-btn bc-btn-ghost bc-mono' });
		rst.onclick = async () => {
			settings.headerTabs = [...DEFAULT_HEADER_TABS];
			close();
			await onHeaderTabsChanged();
		};
		const done = foot.createEl('button', { type: 'button', text: t('edit_done'), cls: 'bc-btn bc-btn-accent' });
		done.onclick = close;
	};

	const editNavBtn = navWrap.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-nav-edit-btn',
		attr: { 'aria-label': t('hdr_customize') },
	});
	createIcon(editNavBtn, 'pencil', 12);
	editNavBtn.onclick = () => openHeaderCustomizer(editNavBtn);

	// Right: Stats Time Controls + Context Utility + Avatar Profile Flyout
	// Right: Clean Utility Icons (Quick Actions + Addon Actions + Edit + Profile Avatar)
	const right = bar.createDiv('bc-topbar-right');
	const utils = right.createDiv('bc-utility-icons');

	// Space-level Top Bar Quick Action (zero-hardcoded Obsidian command shortcut: 1 = instant click, 2+ = popover)
	const topBarQuickActions = activeSpace && settings.activeView !== 'settings'
		? (activeSpace.quickActions?.topBar ?? [])
		: [];
	if (topBarQuickActions.length > 0) {
		const pinnedActions = topBarQuickActions.filter(a => !a.groupInMenu);
		const groupedActions = topBarQuickActions.filter(a => Boolean(a.groupInMenu));

		for (const act of pinnedActions) {
			const tip = act.label || resolveCommandName(app, act.commandId);
			const btn = utils.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-qa-topbar-btn',
				attr: { 'aria-label': tip },
			});
			createIcon(btn, act.icon || 'plus', 15);
			btn.onclick = (e) => {
				e.stopPropagation();
				void executeSpaceQuickAction(app, act);
			};
		}

		if (groupedActions.length > 0) {
			const menuTip = t('qa_topbar_tip');
			const qaBtn = utils.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-qa-topbar-btn',
				attr: { 'aria-label': menuTip },
			});
			createIcon(qaBtn, 'zap', 15);
			qaBtn.onclick = (e) => {
				e.stopPropagation();
				if (closePopoverForHost(qaBtn, 'space-quick-actions')) return;
				const { el: pop, close } = createAnchoredPopover({
					host: qaBtn,
					key: 'space-quick-actions',
					align: 'right',
					width: '252px',
					maxHeight: 360,
				});
				pop.addClass('bc-profile-flyout');
				pop.createDiv({
					text: `${activeSpace?.name ?? ''} · ${t('set_subtab_actions')}`,
					cls: 'bc-flyout-sec bc-mono',
				});
				for (const act of groupedActions) {
					const lbl = act.label || resolveCommandName(app, act.commandId);
					const row = pop.createEl('button', { type: 'button', cls: 'bc-flyout-item' });
					const l = row.createSpan('bc-flyout-item-l');
					createIcon(l, act.icon || 'zap', 14);
					l.createSpan({ text: lbl });
					row.onclick = () => {
						close();
						void executeSpaceQuickAction(app, act);
					};
				}
			};
		}
	}

	const globalTopBarCleanups: (() => void)[] = [];
	if (activeSpace && settings.activeView !== 'settings') {
		const globalActions = curioExtensions.getTopBarActionsFor(activeSpace, activeSpaceRecords);
		for (const ext of globalActions) {
			try {
				const dispose = ext.render({
					container: utils,
					space: activeSpace,
					records: activeSpaceRecords,
					activeView: settings.activeView,
					ui: curioExtensions.sharedUI,
					onOpenAddonSettings: (addonId) => curioExtensions.openAddonSettings(addonId ?? ext.addonId),
					onRefreshStudio: () => curioExtensions.emitChange(),
				});
				if (typeof dispose === 'function') globalTopBarCleanups.push(dispose);
			} catch { /* ignore faulty addon topbar action */ }
		}
	}
	let addonTopBarCleanup: (() => void) | null = null;
	if (settings.activeView === 'addon' && mountAddonTopBarActions) {
		const res = mountAddonTopBarActions(utils);
		if (typeof res === 'function') addonTopBarCleanup = res;
	}

	if (supportsEdit) {
		const editBtn = utils.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-edit-layout-btn',
			attr: {
				'aria-label': `${editMode ? t('edit_done') : t('edit_layout')} (E)`,
			},
		});
		createIcon(editBtn, 'pencil', 15);
		editBtn.dataset.signal = String(editMode);
		editBtn.onclick = onToggleEditMode;
	}

	// Avatar Profile Button -> Opens Profile Flyout
	const profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}) };
	const displayName = profile.displayName.trim() || DEFAULT_PROFILE.displayName;
	const avatarSrc = profile.avatarPath ? spaceIndex.resolveImageSrc(profile.avatarPath) : null;

	const avatarWrap = utils.createDiv('bc-avatar-wrap');
	const avatarShape = normalizeAvatarShape(profile.avatarShape);
	const avatarBtn = avatarWrap.createEl('button', {
		type: 'button',
		cls: 'bc-avatar-btn',
	});
	avatarBtn.dataset.avatarShape = avatarShape;
	if (avatarSrc) {
		const avImg = avatarBtn.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: displayName, src: avatarSrc } });
		applyAvatarCropVars(avImg, profile);
	} else {
		avatarBtn.createSpan({ text: displayName.slice(0, 1).toUpperCase(), cls: 'bc-mono' });
	}
	appendAvatarSeasonalCharm(avatarWrap, effectiveSeason, seasonDecor);

	avatarBtn.onclick = () => {
		if (closePopoverForHost(avatarBtn)) return;
		const { el: pop, close } = createAnchoredPopover({ host: avatarBtn, align: 'right', width: '236px', maxHeight: 560 });
		pop.addClass('bc-profile-flyout');
		const head = pop.createDiv('bc-flyout-head');
		const avMini = head.createDiv('bc-avatar-btn bc-avatar-static');
		avMini.dataset.avatarShape = avatarShape;
		if (avatarSrc) {
			const avMiniImg = avMini.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: displayName, src: avatarSrc } });
			applyAvatarCropVars(avMiniImg, profile);
		} else avMini.createSpan({ text: displayName.slice(0, 1).toUpperCase(), cls: 'bc-mono' });

		const idInfo = head.createDiv('bc-flyout-id');
		idInfo.createDiv({ text: displayName, cls: 'bc-flyout-name' });
		const count = activeSpace ? spaceIndex.getBaseRecords(activeSpace).length : 0;
		idInfo.createDiv({
			text: activeSpace ? `${activeSpace.name} · ${t('notes_count', { count })}` : t('nav_settings'),
			cls: 'bc-mono bc-flyout-sub',
		});

		const addSec = (label: string) => pop.createDiv({ text: label, cls: 'bc-flyout-sec bc-mono' });
		const addItem = (icon: string, label: string, meta: string, active: boolean, onClick: () => void) => {
			const row = pop.createEl('button', { type: 'button', cls: 'bc-flyout-item' });
			row.dataset.active = String(active);
			const l = row.createSpan('bc-flyout-item-l');
			createIcon(l, icon, 14);
			l.createSpan({ text: label });
			if (meta) row.createSpan({ text: meta, cls: 'bc-mono bc-flyout-meta' });
			row.onclick = () => { close(); onClick(); };
		};

		if (activeSpace) {
			addSec(t('flyout_archive'));
			addItem('user', t('nav_profile'), '', settings.activeView === 'profile', () => onNavigateView('profile'));
			addItem(
				'layout-grid',
				t('nav_records'),
				formatLocaleNumber(count),
				settings.activeView === 'records',
				() => onNavigateView('records'),
			);
			if (activeSpace.features.diaryEnabled) {
				addItem('history', t('nav_diary'), '', settings.activeView === 'diary', () => onNavigateView('diary'));
			}
			addItem('bookmark', t('nav_collection'), '', settings.activeView === 'collection', () => onNavigateView('collection'));
			if (activeSpace.features.activityEnabled !== false) {
				addItem('activity', t('nav_activity'), '', settings.activeView === 'activity', () => onNavigateView('activity'));
			}
			if (activeSpace.features.awardsEnabled !== false) {
				addItem('trophy', t('nav_awards'), '', settings.activeView === 'awards', () => onNavigateView('awards'));
			}
			pop.createDiv('bc-flyout-sep');
		}

		const isOverviewActive = settings.activeView === 'dashboard' && statsOverviewActive;
		addSec(t('flyout_stats'));
		if (settings.spaces.length > 1) {
			addItem('layers', t('ov_tab_label'), String(settings.spaces.length), isOverviewActive, onOpenStatsOverview);
		}
		addItem('trending-up', t('flyout_all_time'), t('nav_dashboard'), settings.activeView === 'dashboard' && !isOverviewActive && settings.activeTimeScope === 'library', () => onJumpStatsScope('library'));
		addItem('calendar', t('flyout_year_review'), String(settings.activeYear), settings.activeView === 'dashboard' && !isOverviewActive && settings.activeTimeScope === 'year', () => onJumpStatsScope('year'));
		addItem('clock', t('flyout_month_review'), tList('months_short')[settings.activeMonth - 1], settings.activeView === 'dashboard' && !isOverviewActive && settings.activeTimeScope === 'month', () => onJumpStatsScope('month'));

		pop.createDiv('bc-flyout-sep');
		addSec(t('flyout_studio'));
		addItem('settings', t('nav_settings'), '', settings.activeView === 'settings', () => onNavigateView('settings'));
	};

	// Dynamic overflow detector with 24px hysteresis (catches 6-8 tabs or long TR labels at any desktop width)
	const win = bar.ownerDocument?.defaultView ?? window;
	const containerIconThreshold = showTimeControls ? 960 : 640;
	let requiredTextBarWidth = 0;
	let rafId: number | null = null;

	const syncTabTooltips = (isIconOnly: boolean) => {
		for (const { btn, label } of navTabButtons) {
			if (isIconOnly) {
				btn.setAttribute('aria-label', label);
			} else {
				btn.removeAttribute('aria-label');
				btn.removeAttribute('aria-label');
			}
		}
	};

	const syncNavMode = () => {
		rafId = null;
		if (!bar.isConnected) return;
		const barWidth = bar.clientWidth;
		if (barWidth <= 0) return;

		if (barWidth <= containerIconThreshold) {
			requiredTextBarWidth = 0;
			if (bar.dataset.navMode !== 'text') {
				bar.dataset.navMode = 'text';
			}
			syncTabTooltips(true);
			return;
		}

		if (bar.dataset.navMode === 'icons') {
			if (requiredTextBarWidth > 0 && barWidth < requiredTextBarWidth + NAV_OVERFLOW_HYSTERESIS_PX) {
				syncTabTooltips(true);
				return;
			}
			bar.dataset.navMode = 'text';
			const overflow = Math.max(
				nav.scrollWidth - nav.clientWidth,
				bar.scrollWidth - bar.clientWidth,
			);
			if (overflow > 2) {
				requiredTextBarWidth = Math.max(requiredTextBarWidth, barWidth + overflow);
				bar.dataset.navMode = 'icons';
				syncTabTooltips(true);
			} else {
				requiredTextBarWidth = 0;
				syncTabTooltips(false);
			}
			return;
		}

		const overflow = Math.max(
			nav.scrollWidth - nav.clientWidth,
			bar.scrollWidth - bar.clientWidth,
		);
		if (overflow > 2) {
			requiredTextBarWidth = barWidth + overflow;
			bar.dataset.navMode = 'icons';
			syncTabTooltips(true);
		} else {
			syncTabTooltips(false);
		}
	};

	const scheduleSync = () => {
		if (rafId !== null) return;
		rafId = win.requestAnimationFrame(syncNavMode);
	};

	const ResizeObsCtor = win.ResizeObserver
		?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
	let observer: ResizeObserver | null = null;
	if (ResizeObsCtor) {
		observer = new ResizeObsCtor(() => scheduleSync());
		observer.observe(bar);
	}
	scheduleSync();

	topbarCleanups.set(host, () => {
		for (const fn of globalTopBarCleanups) {
			try { fn(); } catch { /* ignore addon global topbar teardown */ }
		}
		globalTopBarCleanups.length = 0;
		if (addonTopBarCleanup) {
			try { addonTopBarCleanup(); } catch { /* ignore addon topbar teardown */ }
			addonTopBarCleanup = null;
		}
		if (observer) {
			observer.disconnect();
			observer = null;
		}
		if (rafId !== null) {
			win.cancelAnimationFrame(rafId);
			rafId = null;
		}
	});
}

/** Tears down ResizeObserver and addon topbar actions for a given topbar host (call on leaf close). */
export function cleanupStudioTopBar(host: HTMLElement | null): void {
	if (!host) return;
	topbarCleanups.get(host)?.();
	topbarCleanups.delete(host);
}
