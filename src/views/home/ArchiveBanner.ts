import type { CurioSettings, SpaceConfig, StudioViewMode } from '../../types';
import { DEFAULT_HEADER_TABS, DEFAULT_PROFILE } from '../../types';
import type { ResolvedUiMode } from '../../core/UiMode';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { applyAvatarCropVars, applyAvatarSizeVar, normalizeAvatarShape, resolveAvatarSize } from '../../core/CoverResolver';
import { curioExtensions, type CurioSpaceViewExtension } from '../../core/ExtensionRegistry';
import {
	appendAvatarSeasonalCharm,
	appendBannerSeasonalDecor,
	resolveEffectiveSeason,
	resolveSeasonDecor,
} from '../../core/SeasonalDecor';
import { attachListDragReorder, closePopoverForHost, createAnchoredPopover, createIcon } from '../../ui/primitives';
import { appendBannerSticker, applyBannerStickerVars } from './BannerSticker';
import { t } from '../../i18n';

export interface PersistentBannerSyncParams {
	settings: CurioSettings;
	space: SpaceConfig | null;
	spaceIndex: SpaceIndex;
	activeView: StudioViewMode;
	activeAddonViewId?: string | null;
	uiMode?: ResolvedUiMode;
	editMode?: boolean;
	onSaveSticker?: () => void | Promise<void>;
	onReorderProfileTabs?: (nextOrder: StudioViewMode[]) => void | Promise<void>;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenAddonView?: (addonViewId: string) => void;
	onOpenProfileSettings: () => void;
	/** Skip CSS height transition when scroll position is changing or entering from a non-banner view. */
	skipHeightTransition?: boolean;
}

const ARCHIVE_VIEWS = new Set<StudioViewMode>([
	'profile',
	'dashboard',
	'profile_stats',
	'records',
	'diary',
	'collection',
	'notes',
	'tags',
	'ratings',
	'awards',
	'lists',
	'activity',
	'addon',
]);

const DEFAULT_PROFILE_TABS: readonly StudioViewMode[] = [
	'profile',
	'dashboard',
	'records',
	'diary',
	'collection',
	'activity',
	'awards',
];

/**
 * Single persistent Archive Banner + Sub-Nav DOM controller mounted once inside `.bc-workspace`.
 * Mutating `.is-expanded` <-> `.is-compact` on the SAME live DOM element enables a genuine
 * silky-smooth CSS height & avatar transition when switching Profile <-> Library <-> History <-> Notes <-> Addon
 * with 0px horizontal tab shift!
 */
export class PersistentArchiveBanner {
	private hostEl: HTMLElement;
	private bannerEl: HTMLElement | null = null;
	private stickerEl: HTMLElement | null = null;
	private avatarWrapEl: HTMLElement | null = null;
	private avatarEl: HTMLElement | null = null;
	private nameEl: HTMLElement | null = null;
	private barEl: HTMLElement | null = null;
	private barInnerEl: HTMLElement | null = null;
	private addonActionsHostEl: HTMLElement | null = null;
	private hasVisibleSubnav = true;
	private tabBtns = new Map<string, HTMLButtonElement>();
	private structuralKey = '';
	private subnavKey = '';
	private noAnimRafId: number | null = null;
	private onNavigate: (v: StudioViewMode) => void = () => {};
	private onOpenAddon: (addonViewId: string) => void = () => {};
	private onOpenProfile: () => void = () => {};
	private onSaveSticker: () => void | Promise<void> = () => {};
	private onReorderProfileTabs: (nextOrder: StudioViewMode[]) => void | Promise<void> = () => {};

	constructor(parent: HTMLElement) {
		this.hostEl = parent.createDiv('bc-shared-archive-shell bc-hidden');
	}

	/** Returns the right-hand actions slot inside `.bc-archive-bar-inner` (Addon Shell mode). */
	getAddonActionsHost(): HTMLElement | null {
		return this.addonActionsHostEl;
	}

	sync(params: PersistentBannerSyncParams): void {
		const {
			settings, space, spaceIndex, activeView, activeAddonViewId, editMode, onSaveSticker,
			onReorderProfileTabs, onNavigateView, onOpenAddonView, onOpenProfileSettings,
		} = params;
		this.onNavigate = onNavigateView;
		this.onOpenAddon = onOpenAddonView ?? (() => {});
		this.onOpenProfile = onOpenProfileSettings;
		this.onSaveSticker = onSaveSticker ?? (() => {});
		this.onReorderProfileTabs = onReorderProfileTabs ?? (() => {});

		if (!space || !ARCHIVE_VIEWS.has(activeView)) {
			this.hostEl.classList.add('bc-hidden');
			return;
		}

		const wasHidden = this.hostEl.classList.contains('bc-hidden');
		this.hostEl.classList.remove('bc-hidden');
		const isNative = settings.visualPreset === 'native';
		const profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}) };
		const bannerMode = settings.archiveBannerMode ?? 'default';
		const showBanner =
			profile.showBanner !== false &&
			bannerMode !== 'hidden' &&
			(bannerMode === 'default' || activeView === 'profile');
		const rawHeaderTabs = settings.headerTabs?.length ? settings.headerTabs : DEFAULT_HEADER_TABS;
		const topBarTabs = new Set<StudioViewMode>(
			rawHeaderTabs.map(id => (id === 'profile_stats' ? 'dashboard' : id)),
		);
		const headerTabsKey = [...topBarTabs].join(',');
		const records = spaceIndex.getBaseRecords(space);
		const recordCount = records.length;

		const isAddonMode = activeView === 'addon';
		if (params.uiMode) {
			this.hostEl.dataset.uiMode = params.uiMode;
		} else {
			delete this.hostEl.dataset.uiMode;
		}
		const pinnedAddons = curioExtensions.getPinnedArchiveAddonsFor(space, records);
		let activeAddonId = '';
		let activeAddonName = '';
		let addonGroupViews: CurioSpaceViewExtension[] = [];
		let allAddonGroups: { addonId: string; addonName: string; views: CurioSpaceViewExtension[] }[] = [];
		if (isAddonMode) {
			const activeExt = curioExtensions.getSpaceViewById(activeAddonViewId);
			allAddonGroups = curioExtensions.getAddonsWithSpaceViewsFor(space, records);
			const matchedGroup = (activeExt && allAddonGroups.find(g => g.addonId === activeExt.addonId)) ?? allAddonGroups[0];
			if (matchedGroup) {
				activeAddonId = matchedGroup.addonId;
				activeAddonName = matchedGroup.addonName;
				addonGroupViews = matchedGroup.views;
			}
		}

		const isPinnedActiveAddon =
			isAddonMode &&
			Boolean(activeAddonId) &&
			pinnedAddons.some(g => g.addonId === activeAddonId);
		const useAddonShell = isAddonMode && !isPinnedActiveAddon;
		this.hostEl.dataset.addonMode = String(useAddonShell);

		const effectiveSeason = resolveEffectiveSeason(settings.ambient?.season);
		const seasonDecor = resolveSeasonDecor(settings.ambient);
		const canEditSticker = Boolean(editMode && activeView === 'profile' && settings.profile?.bannerSticker?.enabled);
		const nextKey = [
			settings.locale,
			space.id,
			space.name,
			recordCount,
			showBanner ? '1' : '0',
			canEditSticker ? 'edit' : 'view',
			effectiveSeason,
			seasonDecor,
			profile.displayName,
			profile.bio ?? '',
			profile.avatarPath ?? '',
			normalizeAvatarShape(profile.avatarShape),
			resolveAvatarSize(profile),
			profile.avatarFocusX ?? 50,
			profile.avatarFocusY ?? 50,
			profile.avatarZoom ?? 100,
			profile.bannerPath ?? '',
			profile.bannerFocusY ?? 35,
			JSON.stringify(profile.bannerSticker ?? null),
		].join('|');

		const pinnedKey = pinnedAddons
			.map(g => `${g.addonId}:${g.addonName}:${g.icon}:${g.views[0]?.id ?? ''}`)
			.join(';');
		const customOrderKey = (settings.profileTabOrder ?? []).join(',');
		const nextSubnavKey = useAddonShell
			? `addon|${activeAddonId}|${allAddonGroups.map(g => `${g.addonId}:${g.addonName}`).join(';')}|${addonGroupViews.map(v => `${v.id}:${v.label}:${v.icon}`).join(',')}`
			: `archive|${settings.locale}|${showBanner ? '1' : '0'}|${isNative ? 'native' : 'studio'}|${headerTabsKey}|${customOrderKey}|${space.features.diaryEnabled ? '1' : '0'}|${space.features.notesEnabled ? '1' : '0'}|${space.features.tagsEnabled !== false ? '1' : '0'}|${space.features.ratingsEnabled !== false ? '1' : '0'}|${space.features.awardsEnabled !== false ? '1' : '0'}|${space.features.listsEnabled !== false ? '1' : '0'}|${space.features.activityEnabled !== false ? '1' : '0'}|${pinnedKey}`;

		const isExpanded = activeView === 'profile';

		if (this.structuralKey !== nextKey) {
			this.structuralKey = nextKey;
			this.subnavKey = '';
			this.buildBannerShell(space, spaceIndex, settings, profile, showBanner, recordCount, isExpanded, canEditSticker);
		}

		if (this.subnavKey !== nextSubnavKey) {
			this.subnavKey = nextSubnavKey;
			this.buildSubNav(settings, space, showBanner, topBarTabs, useAddonShell, activeAddonId, activeAddonName, addonGroupViews, allAddonGroups, pinnedAddons);
		}

		if (!showBanner && !this.hasVisibleSubnav) {
			this.hostEl.classList.add('bc-hidden');
		}

		// Smoothly animate height & avatar size on the SAME DOM nodes when both tabs are at scrollTop=0;
		// snap synchronously when scroll position jumps or re-entering from a hidden-banner view so scrollTop never fights height!
		if (this.bannerEl) {
			const prevExpanded = this.bannerEl.classList.contains('is-expanded');
			const stateChanged = prevExpanded !== isExpanded;
			const shouldSnap = stateChanged && (wasHidden || Boolean(params.skipHeightTransition));
			if (shouldSnap) {
				const win = this.bannerEl.ownerDocument.defaultView ?? window;
				if (this.noAnimRafId !== null) {
					win.cancelAnimationFrame(this.noAnimRafId);
					this.noAnimRafId = null;
				}
				this.bannerEl.classList.add('is-no-anim');
			}

			this.bannerEl.classList.toggle('is-expanded', isExpanded);
			this.bannerEl.classList.toggle('is-compact', !isExpanded);
			if (this.avatarWrapEl) {
				this.avatarWrapEl.classList.toggle('is-lg', isExpanded);
				this.avatarWrapEl.classList.toggle('is-sm', !isExpanded);
			}
			if (this.avatarEl) {
				this.avatarEl.classList.toggle('is-lg', isExpanded);
				this.avatarEl.classList.toggle('is-sm', !isExpanded);
			}
			if (this.nameEl) {
				this.nameEl.classList.toggle('is-lg', isExpanded);
				this.nameEl.classList.toggle('is-sm', !isExpanded);
			}
			const activeSticker = settings.profile?.bannerSticker ?? profile.bannerSticker;
			if (this.stickerEl && activeSticker?.enabled) {
				const stickerMode = isExpanded ? 'profile' : 'slim';
				this.stickerEl.dataset.viewMode = stickerMode;
				applyBannerStickerVars(this.stickerEl, activeSticker, 1, stickerMode);
			}

			if (shouldSnap) {
				// Force synchronous layout so subsequent scrollTop restoration uses final banner height
				void this.bannerEl.offsetHeight;
				const bannerRef = this.bannerEl;
				const win = bannerRef.ownerDocument.defaultView ?? window;
				this.noAnimRafId = win.requestAnimationFrame(() => {
					this.noAnimRafId = null;
					bannerRef.classList.remove('is-no-anim');
				});
			}
		}

		const collectionSubViews = new Set<StudioViewMode>(['ratings', 'lists', 'notes', 'tags']);
		const activeKey = useAddonShell
			? (activeAddonViewId ?? addonGroupViews[0]?.id ?? '')
			: isAddonMode && activeAddonId
			? `addon:${activeAddonId}`
			: collectionSubViews.has(activeView)
			? 'collection'
			: activeView === 'profile_stats'
			? 'dashboard'
			: activeView;
		for (const [vid, btn] of this.tabBtns.entries()) {
			btn.dataset.active = String(vid === activeKey);
		}
	}

	private buildBannerShell(
		space: SpaceConfig,
		spaceIndex: SpaceIndex,
		settings: CurioSettings,
		profile: typeof DEFAULT_PROFILE,
		showBanner: boolean,
		recordCount: number,
		isExpanded: boolean,
		canEditSticker: boolean,
	): void {
		this.hostEl.empty();
		this.bannerEl = null;
		this.stickerEl = null;
		this.avatarWrapEl = null;
		this.avatarEl = null;
		this.nameEl = null;
		this.barEl = null;
		this.barInnerEl = null;
		this.addonActionsHostEl = null;
		this.tabBtns.clear();

		const displayName = profile.displayName.trim() || DEFAULT_PROFILE.displayName;
		const avatarSrc = profile.avatarPath ? spaceIndex.resolveImageSrc(profile.avatarPath) : null;
		const bannerSrc = profile.bannerPath ? spaceIndex.resolveImageSrc(profile.bannerPath) : null;
		const focusY = profile.bannerFocusY ?? 35;

		if (showBanner) {
			const banner = this.hostEl.createDiv(`bc-profile-banner ${isExpanded ? 'is-expanded' : 'is-compact'}${bannerSrc ? ' has-photo' : ''}`);
			banner.dataset.avatarShape = normalizeAvatarShape(profile.avatarShape);
			applyAvatarSizeVar(banner, profile);
			this.bannerEl = banner;

			if (bannerSrc) {
				const img = banner.createEl('img', {
					cls: 'bc-profile-banner-img',
					attr: { loading: 'lazy', decoding: 'async', alt: '', src: bannerSrc },
				});
				img.style.objectPosition = `center ${focusY}%`;
				banner.createDiv('bc-profile-banner-scrim');
			} else {
				banner.createDiv('bc-profile-banner-fallback');
			}

			const effectiveSeason = resolveEffectiveSeason(settings.ambient?.season);
			const seasonDecor = resolveSeasonDecor(settings.ambient);
			const activeSticker = settings.profile?.bannerSticker ?? profile.bannerSticker;
			const hasCustomSticker = Boolean(activeSticker?.enabled && activeSticker.path?.trim());
			appendBannerSeasonalDecor(
				banner,
				effectiveSeason,
				seasonDecor,
				hasCustomSticker,
			);

			this.stickerEl = appendBannerSticker(
				banner,
				activeSticker,
				spaceIndex,
				canEditSticker
					? {
						onCommit: () => this.onSaveSticker(),
					}
					: undefined,
				isExpanded ? 'profile' : 'slim',
			);

			const inner = banner.createDiv('bc-profile-banner-inner');
			const idWrap = inner.createDiv('bc-hero-id');

			const avWrap = idWrap.createDiv(`bc-hero-avatar-wrap ${isExpanded ? 'is-lg' : 'is-sm'}`);
			this.avatarWrapEl = avWrap;
			const av = avWrap.createDiv(`bc-hero-avatar ${isExpanded ? 'is-lg' : 'is-sm'}`);
			this.avatarEl = av;
			if (avatarSrc) {
				const avImg = av.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: displayName, src: avatarSrc } });
				applyAvatarCropVars(avImg, profile);
			} else {
				av.createSpan({ text: displayName.slice(0, 1).toUpperCase(), cls: 'bc-display' });
			}
			appendAvatarSeasonalCharm(avWrap, effectiveSeason, seasonDecor, 'hero');

			const metaCol = idWrap.createDiv('bc-hero-meta-col');
			this.nameEl = metaCol.createDiv({
				text: displayName,
				cls: `bc-display bc-hero-name ${isExpanded ? 'is-lg' : 'is-sm'}`,
			});
			const sub = metaCol.createDiv('bc-hero-sub bc-mono');
			sub.createSpan({ text: space.name });
			sub.createSpan({ text: '·' });
			sub.createSpan({ text: t('notes_count', { count: recordCount }) });
			if (profile.bio?.trim()) {
				const bioWrap = sub.createSpan({ cls: 'bc-hero-bio-inline' });
				bioWrap.setText(`· ${profile.bio.trim()}`);
			}

			const editBtn = inner.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-profile-banner-edit',
			});
			createIcon(editBtn, 'image', 13);
			editBtn.createSpan({ text: t('prof_change_banner') });
			editBtn.onclick = () => this.onOpenProfile();
		}

		// Pixel-locked Archive / Addon Sub-Nav Bar (Full width aligned with Topbar & Library!)
		const bar = this.hostEl.createDiv('bc-archive-bar');
		this.barEl = bar;
		this.barInnerEl = bar.createDiv('bc-archive-bar-inner');
	}

	private buildSubNav(
		settings: CurioSettings,
		space: SpaceConfig,
		showBanner: boolean,
		topBarTabs: ReadonlySet<StudioViewMode>,
		useAddonShell: boolean,
		activeAddonId: string,
		addonName: string,
		addonViews: CurioSpaceViewExtension[],
		allAddonGroups: { addonId: string; addonName: string; views: CurioSpaceViewExtension[] }[],
		pinnedAddons: { addonId: string; addonName: string; icon: string; views: CurioSpaceViewExtension[] }[],
	): void {
		if (!this.barInnerEl) return;
		this.barInnerEl.empty();
		this.tabBtns.clear();
		this.addonActionsHostEl = null;

		const tabsWrap = this.barInnerEl.createDiv('bc-archive-tabs');

		if (useAddonShell) {
			this.hasVisibleSubnav = true;
			this.barEl?.classList.remove('bc-hidden');
			if (addonName) {
				if (allAddonGroups.length > 1) {
					const swBtn = tabsWrap.createEl('button', {
						type: 'button',
						cls: 'bc-archive-addon-switcher bc-mono',
					});
					swBtn.createSpan({ text: addonName });
					createIcon(swBtn, 'chevron-down', 11);
					swBtn.onclick = (e) => {
						e.stopPropagation();
						if (closePopoverForHost(swBtn, 'addon-shell-switcher')) return;
						const { el: pop, close } = createAnchoredPopover({
							host: swBtn,
							key: 'addon-shell-switcher',
							align: 'left',
							width: '196px',
						});
						const list = pop.createDiv('bc-dropdown-list');
						for (const grp of allAddonGroups) {
							const item = list.createEl('button', { type: 'button', cls: 'bc-dropdown-item' });
							item.dataset.active = String(grp.addonId === activeAddonId);
							item.createSpan({ text: grp.addonName });
							if (grp.views.length > 1) {
								const cnt = item.createSpan({ text: String(grp.views.length), cls: 'bc-mono' });
								cnt.classList.add('bc-s-204');
							}
							item.onclick = () => {
								close();
								if (grp.addonId !== activeAddonId && grp.views[0]) {
									this.onOpenAddon(grp.views[0].id);
								}
							};
						}
					};
				} else {
					tabsWrap.createSpan({ text: addonName, cls: 'bc-archive-addon-tag bc-mono' });
				}
			}
			for (const ext of addonViews) {
				const btn = tabsWrap.createEl('button', {
					type: 'button',
					cls: 'bc-archive-tab',
					attr: { 'aria-label': ext.label },
				});
				if (ext.icon) createIcon(btn, ext.icon, 13);
				btn.createSpan({ text: ext.label, cls: 'bc-archive-tab-lbl' });
				btn.onclick = () => this.onOpenAddon(ext.id);
				this.tabBtns.set(ext.id, btn);
			}
			this.addonActionsHostEl = this.barInnerEl.createDiv('bc-archive-bar-actions');
			return;
		}

		const hasCollectionContent =
			space.features.ratingsEnabled !== false ||
			space.features.listsEnabled !== false ||
			Boolean(space.features.notesEnabled) ||
			space.features.tagsEnabled !== false ||
			Boolean(space.pinnedFavorites?.length || space.features.favoriteProperty);

		const tabDefs = new Map<StudioViewMode, { id: StudioViewMode; label: string; icon: string; visible: boolean }>([
			['profile',    { id: 'profile',    label: t('nav_profile'),    icon: 'user',        visible: true }],
			['dashboard',  { id: 'dashboard',  label: t('nav_dashboard'),  icon: 'bar-chart-2', visible: true }],
			['records',    { id: 'records',    label: t('nav_records'),    icon: 'layout-grid', visible: true }],
			['diary',      { id: 'diary',      label: t('nav_diary'),      icon: 'history',     visible: Boolean(space.features.diaryEnabled) }],
			['collection', { id: 'collection', label: t('nav_collection'), icon: 'bookmark',    visible: hasCollectionContent }],
			['activity',   { id: 'activity',   label: t('nav_activity'),   icon: 'activity',    visible: space.features.activityEnabled !== false }],
			['awards',     { id: 'awards',     label: t('nav_awards'),     icon: 'trophy',      visible: space.features.awardsEnabled !== false }],
		]);

		// Apply user custom Profile sub-tab order while migrating legacy 'profile_stats' -> 'dashboard'
		const rawOrder = settings.profileTabOrder?.length ? settings.profileTabOrder : [...DEFAULT_PROFILE_TABS];
		const orderedIds: StudioViewMode[] = [];
		for (const rawId of rawOrder) {
			const id: StudioViewMode = rawId === 'profile_stats' ? 'dashboard' : rawId;
			if (tabDefs.has(id) && !orderedIds.includes(id)) orderedIds.push(id);
		}
		for (const id of DEFAULT_PROFILE_TABS) {
			if (!orderedIds.includes(id)) orderedIds.push(id);
		}

		const dedupeTopBar = !showBanner;
		let renderedTabCount = 0;
		let draggedTabId: string | null = null;
		for (const id of orderedIds) {
			const tab = tabDefs.get(id);
			if (!tab || !tab.visible) continue;
			if (dedupeTopBar && topBarTabs.has(id)) continue;
			renderedTabCount++;
			const btn = tabsWrap.createEl('button', {
				type: 'button',
				cls: 'bc-archive-tab',
				attr: { 'aria-label': tab.label },
			});
			createIcon(btn, tab.icon, 13);
			btn.createSpan({ text: tab.label, cls: 'bc-archive-tab-lbl' });
			btn.onclick = () => this.onNavigate(tab.id);
			attachListDragReorder({
				el: btn,
				container: tabsWrap,
				id: tab.id,
				getDraggedId: () => draggedTabId,
				setDraggedId: (next) => { draggedTabId = next; },
				onReorder: (fromId, toId) => {
					const next = [...orderedIds];
					const fi = next.indexOf(fromId as StudioViewMode);
					const ti = next.indexOf(toId as StudioViewMode);
					if (fi < 0 || ti < 0 || fi === ti) return;
					const [moved] = next.splice(fi, 1);
					next.splice(ti, 0, moved);
					void this.onReorderProfileTabs(next);
				},
			});
			this.tabBtns.set(tab.id, btn);
		}

		if (pinnedAddons.length > 0) {
			if (renderedTabCount > 0) {
				tabsWrap.createSpan({ cls: 'bc-archive-addon-sep', attr: { 'aria-hidden': 'true' } });
			}
			for (const grp of pinnedAddons) {
				const firstView = grp.views[0];
				if (!firstView) continue;
				const btn = tabsWrap.createEl('button', {
					type: 'button',
					cls: 'bc-archive-tab is-pinned-addon',
					attr: { 'aria-label': grp.addonName },
				});
				createIcon(btn, grp.icon, 13);
				btn.createSpan({ text: grp.addonName, cls: 'bc-archive-tab-lbl' });
				btn.onclick = () => this.onOpenAddon(firstView.id);
				this.tabBtns.set(`addon:${grp.addonId}`, btn);
			}
		}

		this.hasVisibleSubnav = renderedTabCount > 0 || pinnedAddons.length > 0;
		this.barEl?.classList.toggle('bc-hidden', !this.hasVisibleSubnav);
	}
}
