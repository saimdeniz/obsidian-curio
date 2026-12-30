import type { App } from 'obsidian';
import type { CurioSettings, SpaceConfig, StudioViewMode } from '../types';
import { DEFAULT_PROFILE } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { applyAvatarCropVars, normalizeAvatarShape } from '../core/CoverResolver';
import { curioExtensions } from '../core/ExtensionRegistry';
import { executeSpaceQuickAction, resolveCommandName } from '../core/QuickActions';
import { clamp } from '../core/utils';
import { createIcon } from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';
import { MobileSpaceSwitcher } from './mobile/MobileSpaceSwitcher';

export interface MobileNavDrawerSyncParams {
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	activeSpace: SpaceConfig | null;
	activeView: StudioViewMode;
	statsOverviewActive?: boolean;
	activeAddonViewId?: string | null;
	onSwitchSpace: (spaceId: string) => void;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenStatsOverview?: () => void;
	onOpenAddonView: (addonViewId: string) => void;
	onOpenChange?: (open: boolean) => void;
}

const COLLECTION_SUB_VIEWS = new Set<StudioViewMode>(['collection', 'ratings', 'lists', 'notes', 'tags']);
const SWIPE_ACTIVATE_PX = 10;
const SWIPE_CLOSE_DISTANCE_PX = 72;
const SWIPE_CLOSE_VELOCITY_PX_MS = 0.45;
const SWIPE_FLICK_MIN_PX = 24;

/**
 * Direction A — Tactile Left Slide-Over Mobile Navigation Drawer:
 * - Zero bottom nav bar (eliminates all collisions with Obsidian Mobile v1.8+ native floating controls)
 * - Smooth slide-in / slide-out transitions with frosted dimmed backdrop scrim
 * - Swipe-left gesture on the drawer (with velocity & proportional scrim fade) or scrim tap / Escape to close
 * - Sections: Collapsible Workspace Space Switcher · Navigation (all core views + active Addons) · Quick Actions · Pinned Settings Footer
 */
export class MobileNavDrawer {
	private wrapEl: HTMLElement;
	private scrimEl: HTMLElement;
	private drawerEl: HTMLElement;
	private headerEl: HTMLElement;
	private switcherHostEl: HTMLElement;
	private spaceSwitcher: MobileSpaceSwitcher;
	private scrollEl: HTMLElement;
	private footerEl: HTMLElement;

	private openState = false;
	private lastParams: MobileNavDrawerSyncParams | null = null;
	private boundDoc: Document | null = null;
	private expandedAddonIds = new Set<string>();
	private lastAutoExpandedAddonId: string | null = null;

	// Swipe-left-to-close pointer tracking
	private dragPointerId: number | null = null;
	private dragStartX = 0;
	private dragStartY = 0;
	private dragLastX = 0;
	private dragLastTime = 0;
	private dragVelocityX = 0;
	private dragActive = false;
	private dragRejected = false;
	private dragLastDx = 0;

	private readonly onKeyDown = (e: KeyboardEvent): void => {
		if (e.key === 'Escape' && this.openState) {
			if (this.spaceSwitcher.isExpanded()) {
				e.preventDefault();
				e.stopPropagation();
				this.spaceSwitcher.collapse();
				return;
			}
			e.preventDefault();
			e.stopPropagation();
			this.close();
		}
	};

	private readonly onDrawerPointerDown = (e: PointerEvent): void => {
		if (!this.openState) return;
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		if (this.dragPointerId !== null) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('input, textarea, select')) return;
		this.dragPointerId = e.pointerId;
		this.dragStartX = e.clientX;
		this.dragStartY = e.clientY;
		this.dragLastX = e.clientX;
		this.dragLastTime = e.timeStamp;
		this.dragVelocityX = 0;
		this.dragActive = false;
		this.dragRejected = false;
		this.dragLastDx = 0;
	};

	private readonly onDrawerPointerMove = (e: PointerEvent): void => {
		if (this.dragPointerId !== e.pointerId || this.dragRejected) return;
		const dx = e.clientX - this.dragStartX;
		const dy = e.clientY - this.dragStartY;

		if (!this.dragActive) {
			const absX = Math.abs(dx);
			const absY = Math.abs(dy);
			if (absY > SWIPE_ACTIVATE_PX && absY >= absX) {
				// User is vertically scrolling inside the drawer
				this.dragRejected = true;
				return;
			}
			if (dx < -SWIPE_ACTIVATE_PX && absX > absY * 1.2) {
				this.dragActive = true;
				this.drawerEl.classList.add('is-dragging');
				this.scrimEl.classList.add('is-dragging');
				try {
					this.drawerEl.setPointerCapture(e.pointerId);
				} catch {
					// Ignore capture errors in synthetic environments
				}
			} else {
				return;
			}
		}

		const clampedDx = Math.min(0, dx);
		const dt = e.timeStamp - this.dragLastTime;
		if (dt > 0) {
			this.dragVelocityX = (e.clientX - this.dragLastX) / dt;
		}
		this.dragLastX = e.clientX;
		this.dragLastTime = e.timeStamp;
		this.dragLastDx = clampedDx;

		const drawerWidth = Math.max(220, this.drawerEl.getBoundingClientRect().width);
		const alpha = clamp(1 + clampedDx / drawerWidth, 0, 1);
		this.drawerEl.style.setProperty('--bc-drawer-drag-x', `${Math.round(clampedDx)}px`);
		this.scrimEl.style.setProperty('--bc-drawer-scrim-alpha', alpha.toFixed(3));
	};

	private readonly onDrawerPointerUp = (e: PointerEvent): void => {
		if (this.dragPointerId !== e.pointerId) return;
		const wasDragging = this.dragActive;
		const finalDx = this.dragLastDx;
		const velocityX = this.dragVelocityX;

		this.resetDragState(e.pointerId);
		if (!wasDragging) return;

		const shouldClose =
			finalDx < -SWIPE_CLOSE_DISTANCE_PX ||
			(velocityX < -SWIPE_CLOSE_VELOCITY_PX_MS && finalDx < -SWIPE_FLICK_MIN_PX);
		if (shouldClose) {
			this.close();
		}
	};

	private readonly onDrawerPointerCancel = (e: PointerEvent): void => {
		if (this.dragPointerId !== e.pointerId) return;
		this.resetDragState(e.pointerId);
	};

	constructor(studioRoot: HTMLElement) {
		this.wrapEl = studioRoot.createDiv('bc-mob-drawer-wrap');
		this.wrapEl.dataset.open = 'false';

		this.scrimEl = this.wrapEl.createDiv('bc-mob-drawer-scrim');
		this.scrimEl.dataset.open = 'false';
		this.scrimEl.addEventListener('click', () => this.close());

		this.drawerEl = this.wrapEl.createEl('aside', {
			cls: 'bc-mob-drawer',
			attr: {
				role: 'dialog',
				'aria-modal': 'true',
				'aria-label': t('app_name'),
			},
		});
		this.drawerEl.dataset.open = 'false';

		this.headerEl = this.drawerEl.createDiv('bc-mob-drawer-head');
		this.switcherHostEl = this.drawerEl.createDiv('bc-mob-drawer-switcher-host');
		this.spaceSwitcher = new MobileSpaceSwitcher(this.switcherHostEl);
		this.scrollEl = this.drawerEl.createDiv('bc-mob-drawer-scroll bc-scroll');
		this.footerEl = this.drawerEl.createDiv('bc-mob-drawer-foot');

		this.drawerEl.addEventListener('pointerdown', this.onDrawerPointerDown);
		this.drawerEl.addEventListener('pointermove', this.onDrawerPointerMove);
		this.drawerEl.addEventListener('pointerup', this.onDrawerPointerUp);
		this.drawerEl.addEventListener('pointercancel', this.onDrawerPointerCancel);

		const doc = studioRoot.ownerDocument ?? (typeof activeDocument !== 'undefined' ? activeDocument : document);
		this.boundDoc = doc;
		doc.addEventListener('keydown', this.onKeyDown);
	}

	isOpen(): boolean {
		return this.openState;
	}

	open(): void {
		this.setOpen(true);
	}

	close(): void {
		this.setOpen(false);
	}

	toggle(): void {
		this.setOpen(!this.openState);
	}

	sync(params: MobileNavDrawerSyncParams): void {
		const prevView = this.lastParams?.activeView;
		const prevSpaceId = this.lastParams?.activeSpace?.id;
		this.lastParams = params;

		if ((prevView && prevView !== params.activeView) || (prevSpaceId && prevSpaceId !== params.activeSpace?.id)) {
			this.expandedAddonIds.clear();
			this.lastAutoExpandedAddonId = null;
			this.setOpen(false);
		}

		this.drawerEl.setAttribute('aria-label', t('app_name'));

		if (this.openState) {
			this.renderDrawerContent(params);
		}
	}

	private setOpen(open: boolean): void {
		if (this.openState === open) return;
		this.openState = open;
		this.clearDragVisuals();
		this.wrapEl.dataset.open = String(open);
		this.scrimEl.dataset.open = String(open);
		this.drawerEl.dataset.open = String(open);

		if (open && this.lastParams) {
			this.renderDrawerContent(this.lastParams);
		} else if (!open) {
			this.spaceSwitcher.collapse();
		}
		this.lastParams?.onOpenChange?.(open);
	}

	private resetDragState(pointerId: number): void {
		try {
			if (this.drawerEl.hasPointerCapture(pointerId)) {
				this.drawerEl.releasePointerCapture(pointerId);
			}
		} catch {
			// Ignore capture release errors
		}
		this.dragPointerId = null;
		this.dragActive = false;
		this.dragRejected = false;
		this.dragLastDx = 0;
		this.dragVelocityX = 0;
		this.clearDragVisuals();
	}

	private clearDragVisuals(): void {
		this.drawerEl.classList.remove('is-dragging');
		this.scrimEl.classList.remove('is-dragging');
		this.drawerEl.style.removeProperty('--bc-drawer-drag-x');
		this.scrimEl.style.removeProperty('--bc-drawer-scrim-alpha');
	}

	private renderDrawerContent(params: MobileNavDrawerSyncParams): void {
		const {
			app,
			settings,
			spaceIndex,
			activeSpace,
			activeView,
			statsOverviewActive,
			activeAddonViewId,
			onSwitchSpace,
			onNavigateView,
			onOpenStatsOverview,
			onOpenAddonView,
		} = params;

		const spaceRecords = activeSpace ? spaceIndex.getBaseRecords(activeSpace) : [];
		const profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}) };
		const displayName = profile.displayName.trim() || t('app_name');
		const avatarSrc = profile.avatarPath ? spaceIndex.resolveImageSrc(profile.avatarPath) : null;

		// ── Personal Header (Avatar + Display Name + Space Subtitle · Clean Close Button Only) ──
		this.headerEl.empty();
		const profileBtn = this.headerEl.createEl('button', {
			type: 'button',
			cls: 'bc-mob-drawer-profile-btn',
			attr: { 'aria-label': t('nav_profile') },
		});
		const avEl = profileBtn.createDiv('bc-mob-drawer-avatar');
		avEl.dataset.avatarShape = normalizeAvatarShape(profile.avatarShape);
		if (avatarSrc) {
			const avImg = avEl.createEl('img', {
				attr: {
					loading: 'lazy',
					decoding: 'async',
					alt: displayName,
					src: avatarSrc,
				},
			});
			applyAvatarCropVars(avImg, profile);
		} else {
			avEl.createSpan({ text: displayName.slice(0, 1).toUpperCase(), cls: 'bc-mono' });
		}

		const idEl = profileBtn.createDiv('bc-mob-drawer-id');
		idEl.createDiv({ text: displayName, cls: 'bc-mob-drawer-name' });
		idEl.createDiv({
			text: activeSpace
				? `${activeSpace.name} · ${t('notes_count', { count: formatLocaleNumber(spaceRecords.length) })}`
				: t('nav_settings'),
			cls: 'bc-mob-drawer-sub bc-mono',
		});
		profileBtn.onclick = () => {
			if (!activeSpace) return;
			this.close();
			onNavigateView('profile');
		};

		const closeBtn = this.headerEl.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-mob-drawer-close',
			attr: { 'aria-label': t('mob_sheet_close') },
		});
		createIcon(closeBtn, 'x', 17);
		closeBtn.onclick = () => this.close();

		// ── Collapsible Single-Row Workspace Space Switcher ────────────────
		this.switcherHostEl.classList.toggle('bc-hidden', settings.spaces.length === 0);
		this.spaceSwitcher.render({
			spaces: settings.spaces,
			activeSpace,
			spaceIndex,
			onSelectSpace: (spaceId) => {
				this.close();
				onSwitchSpace(spaceId);
			},
		});

		// ── Scrollable Borderless Grouped Sections (1:1 Desktop Profile Flyout Language) ──
		this.scrollEl.empty();
		let hasSectionAbove = false;

		const createSectionNav = (label: string): HTMLElement => {
			if (hasSectionAbove) {
				this.scrollEl.createDiv('bc-mob-drawer-sep');
			}
			hasSectionAbove = true;
			const sec = this.scrollEl.createDiv('bc-mob-drawer-sec');
			sec.createDiv({ text: label, cls: 'bc-mob-drawer-sec-lbl bc-mono' });
			return sec.createEl('nav', {
				cls: 'bc-mob-drawer-nav',
				attr: { 'aria-label': label },
			});
		};

		const addFlatRow = (
			parent: HTMLElement,
			icon: string,
			label: string,
			active: boolean,
			onClick: () => void,
			opts?: { count?: string; tag?: string },
		) => {
			const row = parent.createEl('button', {
				type: 'button',
				cls: 'bc-mob-drawer-nav-item',
			});
			row.dataset.active = String(active);
			const left = row.createSpan('bc-mob-drawer-nav-l');
			createIcon(left, icon, 15, 'bc-mob-drawer-nav-svg');
			left.createSpan({ text: label, cls: 'bc-mob-drawer-nav-lbl' });

			if (opts?.tag || opts?.count) {
				const right = row.createSpan('bc-mob-drawer-nav-r');
				if (opts.tag) {
					right.createSpan({ text: opts.tag, cls: 'bc-mob-drawer-nav-tag bc-mono' });
				}
				if (opts.count) {
					right.createSpan({ text: opts.count, cls: 'bc-mob-drawer-nav-meta bc-mono' });
				}
			}

			row.onclick = () => {
				this.close();
				onClick();
			};
		};

		// Section 1: ARCHIVE
		if (activeSpace) {
			const archiveNav = createSectionNav(t('flyout_archive'));
			addFlatRow(archiveNav, 'home', t('mob_nav_home'), activeView === 'home', () => onNavigateView('home'));
			addFlatRow(archiveNav, 'user', t('nav_profile'), activeView === 'profile', () => onNavigateView('profile'));
			addFlatRow(
				archiveNav,
				'layout-grid',
				t('mob_nav_library'),
				activeView === 'records',
				() => onNavigateView('records'),
				{ count: formatLocaleNumber(spaceRecords.length) },
			);
			if (activeSpace.features.diaryEnabled) {
				addFlatRow(archiveNav, 'history', t('nav_diary'), activeView === 'diary', () => onNavigateView('diary'));
			}
			addFlatRow(
				archiveNav,
				'bookmark',
				t('mob_nav_collection'),
				COLLECTION_SUB_VIEWS.has(activeView),
				() => onNavigateView('collection'),
			);
			if (activeSpace.features.calendarEnabled) {
				addFlatRow(archiveNav, 'calendar', t('nav_calendar'), activeView === 'calendar', () => onNavigateView('calendar'));
			}
			if (activeSpace.features.activityEnabled !== false) {
				addFlatRow(archiveNav, 'activity', t('nav_activity'), activeView === 'activity', () => onNavigateView('activity'));
			}
			if (activeSpace.features.awardsEnabled !== false) {
				addFlatRow(archiveNav, 'trophy', t('nav_awards'), activeView === 'awards', () => onNavigateView('awards'));
			}
		}

		// Section 2: STATS
		const statsNav = createSectionNav(t('flyout_stats'));
		const isStatsView = activeView === 'dashboard' || activeView === 'profile_stats';
		const isOverviewActive = isStatsView && Boolean(statsOverviewActive);
		if (settings.spaces.length > 1 && onOpenStatsOverview) {
			addFlatRow(
				statsNav,
				'layers',
				t('ov_tab_label'),
				isOverviewActive,
				() => onOpenStatsOverview(),
				{ count: String(settings.spaces.length) },
			);
		}
		addFlatRow(
			statsNav,
			'bar-chart-2',
			t('mob_nav_stats'),
			isStatsView && !isOverviewActive,
			() => onNavigateView('dashboard'),
		);

		// Section 3: ADDONS (100% dynamic, scalable per-addon collapsible accordion)
		if (activeSpace) {
			const addonGroups = curioExtensions
				.getAddonsWithSpaceViewsFor(activeSpace, spaceRecords)
				.filter(grp => grp.views.length > 0);
			if (addonGroups.length > 0) {
				const activeGroup = activeView === 'addon' && activeAddonViewId
					? addonGroups.find(grp => grp.views.some(v => v.id === activeAddonViewId)) ?? null
					: null;
				const currentActiveAddonId = activeGroup && activeGroup.views.length > 1 ? activeGroup.addonId : null;
				if (currentActiveAddonId !== this.lastAutoExpandedAddonId) {
					if (this.lastAutoExpandedAddonId) {
						this.expandedAddonIds.delete(this.lastAutoExpandedAddonId);
					}
					if (currentActiveAddonId) {
						this.expandedAddonIds.add(currentActiveAddonId);
					}
					this.lastAutoExpandedAddonId = currentActiveAddonId;
				}
				const validMultiAddonIds = new Set(
					addonGroups.filter(grp => grp.views.length > 1).map(grp => grp.addonId),
				);
				for (const id of [...this.expandedAddonIds]) {
					if (!validMultiAddonIds.has(id)) {
						this.expandedAddonIds.delete(id);
					}
				}

				const addonsNav = createSectionNav(t('nav_addons'));
				for (const grp of addonGroups) {
					const manifestIcon = curioExtensions.getAddonById(grp.addonId)?.icon;
					if (grp.views.length === 1) {
						const onlyView = grp.views[0];
						const isExtActive = activeView === 'addon' && activeAddonViewId === onlyView.id;
						const primaryLabel = onlyView.label || grp.addonName;
						const tag = grp.addonName && grp.addonName !== primaryLabel ? grp.addonName : undefined;
						addFlatRow(
							addonsNav,
							onlyView.icon || manifestIcon || 'puzzle',
							primaryLabel,
							isExtActive,
							() => onOpenAddonView(onlyView.id),
							tag ? { tag } : undefined,
						);
						continue;
					}

					const activeViewInGroup = activeView === 'addon' && activeAddonViewId
						? grp.views.find(v => v.id === activeAddonViewId) ?? null
						: null;
					const isGroupActive = activeViewInGroup !== null;
					const isExpanded = this.expandedAddonIds.has(grp.addonId);
					const targetViewId = activeViewInGroup ? activeViewInGroup.id : grp.views[0].id;

					const grpEl = addonsNav.createDiv('bc-mob-addon-grp');
					grpEl.dataset.expanded = String(isExpanded);
					grpEl.dataset.active = String(isGroupActive);

					const rowEl = grpEl.createDiv('bc-mob-addon-row');
					rowEl.dataset.active = String(isGroupActive);

					const mainBtn = rowEl.createEl('button', {
						type: 'button',
						cls: 'bc-mob-addon-main',
					});
					const left = mainBtn.createSpan('bc-mob-drawer-nav-l');
					createIcon(left, manifestIcon || grp.views[0].icon || 'puzzle', 15, 'bc-mob-drawer-nav-svg');
					left.createSpan({ text: grp.addonName, cls: 'bc-mob-drawer-nav-lbl' });
					mainBtn.onclick = () => {
						this.close();
						onOpenAddonView(targetViewId);
					};

					const toggleBtn = rowEl.createEl('button', {
						type: 'button',
						cls: 'bc-mob-addon-toggle',
						attr: {
							'aria-expanded': String(isExpanded),
							'aria-label': grp.addonName,
						},
					});
					toggleBtn.createSpan({
						text: formatLocaleNumber(grp.views.length),
						cls: 'bc-mob-addon-cnt bc-mono',
					});
					const chevWrap = toggleBtn.createSpan('bc-mob-addon-chev');
					createIcon(chevWrap, 'chevron-down', 14);

					const panelOuter = grpEl.createDiv('bc-mob-addon-panel-outer');
					panelOuter.setAttribute('aria-hidden', String(!isExpanded));
					const panelInner = panelOuter.createDiv('bc-mob-addon-panel');
					const subListEl = panelInner.createDiv('bc-mob-addon-sublist');
					const subButtons: HTMLButtonElement[] = [];

					for (const ext of grp.views) {
						const isExtActive = activeView === 'addon' && activeAddonViewId === ext.id;
						const subBtn = subListEl.createEl('button', {
							type: 'button',
							cls: 'bc-mob-drawer-nav-item bc-mob-addon-subitem',
						});
						subBtn.dataset.active = String(isExtActive);
						subBtn.tabIndex = isExpanded ? 0 : -1;
						const subLeft = subBtn.createSpan('bc-mob-drawer-nav-l');
						createIcon(subLeft, ext.icon || 'puzzle', 14, 'bc-mob-drawer-nav-svg');
						subLeft.createSpan({ text: ext.label, cls: 'bc-mob-drawer-nav-lbl' });
						subBtn.onclick = () => {
							this.close();
							onOpenAddonView(ext.id);
						};
						subButtons.push(subBtn);
					}

					toggleBtn.onclick = (e) => {
						e.stopPropagation();
						const next = !this.expandedAddonIds.has(grp.addonId);
						if (next) {
							this.expandedAddonIds.add(grp.addonId);
						} else {
							this.expandedAddonIds.delete(grp.addonId);
						}
						grpEl.dataset.expanded = String(next);
						toggleBtn.setAttribute('aria-expanded', String(next));
						panelOuter.setAttribute('aria-hidden', String(!next));
						for (const btn of subButtons) {
							btn.tabIndex = next ? 0 : -1;
						}
					};
				}
			}
		}

		// Section 4: QUICK ACTIONS (only when Space Quick Actions exist)
		const spaceQuickActions = activeSpace?.quickActions?.topBar ?? [];
		if (spaceQuickActions.length > 0) {
			const qaNav = createSectionNav(t('mob_flyout_quick_actions'));
			for (const act of spaceQuickActions) {
				const lbl = act.label || resolveCommandName(app, act.commandId);
				addFlatRow(qaNav, act.icon || 'zap', lbl, false, () => {
					void executeSpaceQuickAction(app, act);
				});
			}
		}

		// ── Single Pinned STUDIO Footer (Safe Android Bottom Clearance) ────
		this.footerEl.empty();
		this.footerEl.createDiv({ text: t('flyout_studio'), cls: 'bc-mob-drawer-sec-lbl bc-mono' });
		addFlatRow(
			this.footerEl,
			'settings',
			t('nav_settings'),
			activeView === 'settings',
			() => onNavigateView('settings'),
		);
	}

	destroy(): void {
		this.drawerEl.removeEventListener('pointerdown', this.onDrawerPointerDown);
		this.drawerEl.removeEventListener('pointermove', this.onDrawerPointerMove);
		this.drawerEl.removeEventListener('pointerup', this.onDrawerPointerUp);
		this.drawerEl.removeEventListener('pointercancel', this.onDrawerPointerCancel);
		if (this.boundDoc) {
			this.boundDoc.removeEventListener('keydown', this.onKeyDown);
			this.boundDoc = null;
		}
		this.clearDragVisuals();
		this.expandedAddonIds.clear();
		this.lastAutoExpandedAddonId = null;
		this.spaceSwitcher.destroy();
		this.wrapEl.remove();
		this.lastParams = null;
	}
}
