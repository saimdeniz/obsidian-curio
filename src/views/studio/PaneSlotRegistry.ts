import type { CurioSettings, DrilldownFilter, StudioViewMode } from '../../types';
import type { ResolvedUiMode } from '../../core/UiMode';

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
	spaceIndexVersion?: number;
	drilldownFilter: DrilldownFilter | null;
	activeAddonViewId?: string | null;
	addonViewParams?: Record<string, string>;
	addonDrilldownFilter?: DrilldownFilter | null;
	uiMode?: ResolvedUiMode;
}

/**
 * Computes the deterministic cache key for a keep-alive Studio pane slot.
 */
export function computePaneCacheKey(params: PaneCacheKeyParams): string {
	const {
		settings: s, view, statsOverviewMode, editMode, dataVersion, spaceIndexVersion, drilldownFilter,
		activeAddonViewId, addonViewParams, addonDrilldownFilter, uiMode,
	} = params;
	const mode = uiMode ?? 'desktop';
	const ver = `${dataVersion}:${spaceIndexVersion ?? 0}`;
	if (view === 'dashboard') {
		const sp = s.spaces.find(x => x.id === s.activeSpaceId);
		return `${mode}|${s.locale}|${s.activeSpaceId}|${statsOverviewMode}|${sp?.activeDashboardTabId ?? ''}|${s.activeTimeScope}|${s.activeYear}|${s.activeMonth}|${editMode}|${ver}`;
	}
	if (view === 'home' || view === 'profile') {
		return `${mode}|${s.locale}|${s.activeSpaceId}|${editMode}|${ver}`;
	}
	if (view === 'records') {
		const sp = s.spaces.find(x => x.id === s.activeSpaceId);
		return `${mode}|${s.locale}|${s.activeSpaceId}|${sp?.activeBaseViewId ?? ''}|${s.listNavigationMode ?? 'scroll'}|${s.listPageSize ?? 48}|${JSON.stringify(drilldownFilter)}|${ver}`;
	}
	if (view === 'diary' || view === 'notes' || view === 'tags' || view === 'collection' || view === 'ratings' || view === 'lists') {
		return `${mode}|${s.locale}|${s.activeSpaceId}|${s.listNavigationMode ?? 'scroll'}|${s.listPageSize ?? 48}|${ver}`;
	}
	if (view === 'addon') {
		return `${mode}|${s.locale}|${s.activeSpaceId}|${activeAddonViewId ?? ''}|${s.listNavigationMode ?? 'scroll'}|${s.listPageSize ?? 48}|${JSON.stringify(addonViewParams ?? null)}|${JSON.stringify(addonDrilldownFilter ?? null)}|${ver}`;
	}
	return `${mode}|${s.locale}|${s.activeSpaceId}|${ver}`;
}

export interface ActivatePaneSlotParams {
	workspace: HTMLElement;
	targetView: StudioViewMode;
	expectedKey: string;
	forceRerender: boolean;
	preserveScroll: boolean;
	renderInto: (freshEl: HTMLElement) => void;
	onEvict?: (view: StudioViewMode) => void;
}

const MAX_WARM_SLOTS = 3;

/**
 * Keep-Alive Pane Slot Registry with LRU DOM Memory Cap:
 * - Preserves the 3 most recently visited rendered DOM slots (`data-active="false"`) for 0ms switching.
 * - Evicts older hidden DOM slots from memory to keep long Obsidian sessions lean, while retaining
 *   every view's saved `scrollTop` so revisiting an evicted view restores scroll cleanly.
 */
export class PaneSlotRegistry {
	private slots = new Map<StudioViewMode, PaneSlot>();
	private savedScrolls = new Map<StudioViewMode, number>();
	private lruOrder: StudioViewMode[] = [];
	private activeView: StudioViewMode | null = null;

	getActiveView(): StudioViewMode | null {
		return this.activeView;
	}

	getActiveSlotElement(): HTMLElement | null {
		return this.activeView ? (this.slots.get(this.activeView)?.el ?? null) : null;
	}

	/** Returns the saved scrollTop for `view` (0 if never visited). */
	getSavedScroll(view: StudioViewMode): number {
		return this.slots.get(view)?.scrollTop ?? this.savedScrolls.get(view) ?? 0;
	}

	/**
	 * Saves the scroll position of the outgoing view and hides its slot.
	 * Call BEFORE any banner layout mutation changes scroll geometry.
	 */
	saveOutgoingScroll(workspace: HTMLElement, nextView: StudioViewMode): void {
		if (this.activeView && this.activeView !== nextView) {
			this.savedScrolls.set(this.activeView, workspace.scrollTop);
			const prevSlot = this.slots.get(this.activeView);
			if (prevSlot) {
				prevSlot.scrollTop = workspace.scrollTop;
				prevSlot.el.dataset.active = 'false';
			}
		}
	}

	private touchLru(view: StudioViewMode, onEvict?: (evicted: StudioViewMode) => void): void {
		const idx = this.lruOrder.indexOf(view);
		if (idx >= 0) this.lruOrder.splice(idx, 1);
		this.lruOrder.push(view);

		while (this.slots.size > MAX_WARM_SLOTS && this.lruOrder.length > 1) {
			const victim = this.lruOrder.find(v => v !== view && this.slots.has(v));
			if (!victim) break;
			const vSlot = this.slots.get(victim);
			if (vSlot) {
				this.savedScrolls.set(victim, vSlot.scrollTop);
				vSlot.el.remove();
				this.slots.delete(victim);
				onEvict?.(victim);
			}
			const vIdx = this.lruOrder.indexOf(victim);
			if (vIdx >= 0) this.lruOrder.splice(vIdx, 1);
		}
	}

	/**
	 * Activates `targetView`, reusing its cached DOM if `expectedKey` matches,
	 * or attaching a fresh slot into `workspace` before rendering into it so
	 * panes can resolve connected ancestors (such as `.curio-studio[data-ui-mode]`)
	 * during initial render.
	 * Returns `true` when the pane was re-rendered, or `false` on a cache hit.
	 */
	activateAndRender(params: ActivatePaneSlotParams): boolean {
		const { workspace, targetView, expectedKey, forceRerender, preserveScroll, renderInto, onEvict } = params;
		const isSameView = this.activeView === targetView;
		this.activeView = targetView;

		let slot = this.slots.get(targetView);
		if (!slot) {
			const el = workspace.createDiv('bc-pane-slot');
			slot = { el, cacheKey: '', scrollTop: this.savedScrolls.get(targetView) ?? 0 };
			this.slots.set(targetView, slot);
		}

		for (const [v, s] of this.slots.entries()) {
			s.el.dataset.active = String(v === targetView);
		}

		const doc = workspace.ownerDocument;
		const win = doc.defaultView ?? window;

		if (!forceRerender && slot.cacheKey === expectedKey && targetView !== 'settings') {
			const targetScroll = isSameView || preserveScroll ? workspace.scrollTop : slot.scrollTop;
			slot.scrollTop = targetScroll;
			this.savedScrolls.set(targetView, targetScroll);
			this.touchLru(targetView, onEvict);
			workspace.scrollTop = targetScroll;
			workspace.dispatchEvent(new Event('scroll'));
			win.requestAnimationFrame(() => {
				if (this.activeView === targetView && workspace.isConnected) {
					workspace.scrollTop = targetScroll;
					workspace.dispatchEvent(new Event('scroll'));
				}
			});
			return false;
		}

		const keepScroll = isSameView || preserveScroll
			? workspace.scrollTop
			: (this.savedScrolls.get(targetView) ?? 0);

		const freshEl = createDiv();
		freshEl.className = 'bc-pane-slot';
		freshEl.dataset.active = 'true';

		slot.el.replaceWith(freshEl);
		slot.el = freshEl;
		slot.cacheKey = '';

		renderInto(freshEl);

		slot.cacheKey = expectedKey;
		slot.scrollTop = keepScroll;
		this.savedScrolls.set(targetView, keepScroll);
		this.touchLru(targetView, onEvict);

		workspace.scrollTop = keepScroll;
		workspace.dispatchEvent(new Event('scroll'));
		win.requestAnimationFrame(() => {
			if (this.activeView === targetView && workspace.isConnected) {
				workspace.scrollTop = keepScroll;
				workspace.dispatchEvent(new Event('scroll'));
			}
		});
		return true;
	}

	clear(): void {
		for (const slot of this.slots.values()) {
			slot.el.remove();
		}
		this.slots.clear();
		this.lruOrder = [];
		this.activeView = null;
	}

	destroy(): void {
		for (const slot of this.slots.values()) {
			slot.el.remove();
		}
		this.slots.clear();
		this.savedScrolls.clear();
		this.lruOrder = [];
		this.activeView = null;
	}
}
