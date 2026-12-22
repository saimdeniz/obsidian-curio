import type { CurioSettings, DrilldownFilter, StudioViewMode } from '../../types';

export interface PaneSlot {
	el: HTMLElement;
	cacheKey: string;
	scrollTop: number;
}

export interface PaneCacheKeyParams {
	settings: CurioSettings;
	view: StudioViewMode;
	statsOverviewMode: boolean;
	editMode: boolean;
	dataVersion: number;
	drilldownFilter: DrilldownFilter | null;
	activeAddonViewId?: string | null;
	addonViewParams?: Record<string, string>;
	addonDrilldownFilter?: DrilldownFilter | null;
}

/**
 * Computes the deterministic cache key for a keep-alive Studio pane slot.
 */
export function computePaneCacheKey(params: PaneCacheKeyParams): string {
	const {
		settings: s, view, statsOverviewMode, editMode, dataVersion, drilldownFilter,
		activeAddonViewId, addonViewParams, addonDrilldownFilter,
	} = params;
	if (view === 'dashboard') {
		const sp = s.spaces.find(x => x.id === s.activeSpaceId);
		return `${s.locale}|${s.activeSpaceId}|${statsOverviewMode}|${sp?.activeDashboardTabId ?? ''}|${s.activeTimeScope}|${s.activeYear}|${s.activeMonth}|${editMode}|${dataVersion}`;
	}
	if (view === 'home' || view === 'profile') {
		return `${s.locale}|${s.activeSpaceId}|${editMode}|${dataVersion}`;
	}
	if (view === 'records') {
		const sp = s.spaces.find(x => x.id === s.activeSpaceId);
		return `${s.locale}|${s.activeSpaceId}|${sp?.activeBaseViewId ?? ''}|${s.listNavigationMode ?? 'scroll'}|${s.listPageSize ?? 48}|${JSON.stringify(drilldownFilter)}|${dataVersion}`;
	}
	if (view === 'diary' || view === 'notes' || view === 'tags' || view === 'collection' || view === 'ratings' || view === 'lists') {
		return `${s.locale}|${s.activeSpaceId}|${s.listNavigationMode ?? 'scroll'}|${s.listPageSize ?? 48}|${dataVersion}`;
	}
	if (view === 'addon') {
		return `${s.locale}|${s.activeSpaceId}|${activeAddonViewId ?? ''}|${s.listNavigationMode ?? 'scroll'}|${s.listPageSize ?? 48}|${JSON.stringify(addonViewParams ?? null)}|${JSON.stringify(addonDrilldownFilter ?? null)}|${dataVersion}`;
	}
	return `${s.locale}|${s.activeSpaceId}|${dataVersion}`;
}

export interface ActivatePaneSlotParams {
	workspace: HTMLElement;
	targetView: StudioViewMode;
	expectedKey: string;
	forceRerender: boolean;
	preserveScroll: boolean;
	renderInto: (freshEl: HTMLElement) => void;
}

/**
 * Keep-Alive Pane Slot Registry:
 * Preserves rendered DOM slots across view switches (`data-active="false"`),
 * restores per-pane scroll positions, and swaps newly built detached slots
 * into the DOM with zero 0px height collapse or scroll jumps.
 */
export class PaneSlotRegistry {
	private slots = new Map<StudioViewMode, PaneSlot>();
	private activeView: StudioViewMode | null = null;

	getActiveSlotElement(): HTMLElement | null {
		return this.activeView ? (this.slots.get(this.activeView)?.el ?? null) : null;
	}

	/** Returns the saved scrollTop for `view` (0 if never visited). */
	getSavedScroll(view: StudioViewMode): number {
		return this.slots.get(view)?.scrollTop ?? 0;
	}

	/**
	 * Saves the scroll position of the outgoing view and hides its slot.
	 * Call BEFORE any banner layout mutation changes scroll geometry.
	 */
	saveOutgoingScroll(workspace: HTMLElement, nextView: StudioViewMode): void {
		if (this.activeView && this.activeView !== nextView) {
			const prevSlot = this.slots.get(this.activeView);
			if (prevSlot) {
				prevSlot.scrollTop = workspace.scrollTop;
				prevSlot.el.dataset.active = 'false';
			}
		}
	}

	/**
	 * Activates `targetView`, reusing its cached DOM if `expectedKey` matches,
	 * or rendering into a detached slot and swapping it cleanly into `workspace`.
	 * Returns `true` when the pane was re-rendered, or `false` on a cache hit.
	 */
	activateAndRender(params: ActivatePaneSlotParams): boolean {
		const { workspace, targetView, expectedKey, forceRerender, preserveScroll, renderInto } = params;
		const isSameView = this.activeView === targetView;
		this.activeView = targetView;

		let slot = this.slots.get(targetView);
		if (!slot) {
			const el = workspace.createDiv('bc-pane-slot');
			slot = { el, cacheKey: '', scrollTop: 0 };
			this.slots.set(targetView, slot);
		}

		for (const [v, s] of this.slots.entries()) {
			s.el.dataset.active = String(v === targetView);
		}

		const doc = workspace.ownerDocument;
		const win = doc.defaultView ?? window;

		if (!forceRerender && slot.cacheKey === expectedKey && targetView !== 'settings') {
			const targetScroll = slot.scrollTop;
			workspace.scrollTop = targetScroll;
			win.requestAnimationFrame(() => {
				if (this.activeView === targetView && workspace.isConnected) {
					workspace.scrollTop = targetScroll;
				}
			});
			return false;
		}

		const keepScroll = isSameView || preserveScroll ? workspace.scrollTop : 0;

		const freshEl = createDiv();
		freshEl.className = 'bc-pane-slot';
		freshEl.dataset.active = 'true';

		renderInto(freshEl);

		slot.el.replaceWith(freshEl);
		slot.el = freshEl;
		slot.cacheKey = expectedKey;
		slot.scrollTop = keepScroll;

		workspace.scrollTop = keepScroll;
		win.requestAnimationFrame(() => {
			if (this.activeView === targetView && workspace.isConnected) {
				workspace.scrollTop = keepScroll;
			}
		});
		return true;
	}

	clear(): void {
		this.slots.clear();
		this.activeView = null;
	}

	destroy(): void {
		for (const slot of this.slots.values()) {
			slot.el.remove();
		}
		this.slots.clear();
		this.activeView = null;
	}
}
