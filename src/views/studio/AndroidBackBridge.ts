import { isObsidianMobile } from '../../core/UiMode';
import {
	closeAllPopovers,
	hasOpenPopovers,
	registerPopoverLifecycleListener,
} from '../../ui/primitives/Popover';
import {
	closeModalByOverlay,
	registerModalLifecycleListener,
} from '../../ui/primitives/ModalShell';

interface CurioBackGuardState {
	curioBackGuard: true;
	token: string;
}

interface WindowBackCoordinator {
	win: Window;
	bridges: Set<AndroidBackBridge>;
	activeOwner: AndroidBackBridge | null;
	activeToken: string | null;
	ignoringSyntheticPop: boolean;
	pendingResync: boolean;
	handlingPopState: boolean;
	syntheticPopTimer: number | null;
	popstateHandler: () => void;
}

export interface AndroidBackBridgeOptions {
	studioRoot: HTMLElement;
	isLeafActive: () => boolean;
	isInspectorOpen: () => boolean;
	closeInspector: () => void;
	isMobileNavDrawerOpen: () => boolean;
	closeMobileNavDrawer: () => void;
	canGoBack: () => boolean;
	goBack: () => void;
}

const SYNTHETIC_POP_TIMEOUT_MS = 250;
const windowCoordinators = new WeakMap<Window, WindowBackCoordinator>();

function isCurioBackGuardState(state: unknown): state is CurioBackGuardState {
	if (!state || typeof state !== 'object') return false;
	const rec = state as Record<string, unknown>;
	return rec.curioBackGuard === true && typeof rec.token === 'string';
}

function isTrackedOverlayNode(node: Node): node is HTMLElement {
	if (node.nodeType !== 1) return false;
	const cls = (node as HTMLElement).classList;
	return cls.contains('bc-cal-mob-sheet-backdrop')
		|| cls.contains('bc-inspector-overlay')
		|| cls.contains('bc-modal-overlay');
}

function findActiveBridge(
	coord: WindowBackCoordinator,
	exclude?: AndroidBackBridge,
): AndroidBackBridge | null {
	for (const bridge of coord.bridges) {
		if (bridge === exclude) continue;
		if (bridge.isActive()) return bridge;
	}
	return null;
}

function resyncActiveBridge(coord: WindowBackCoordinator): void {
	const active = findActiveBridge(coord);
	if (active) {
		active.sync();
	} else if (coord.activeOwner) {
		releaseSentinel(coord, coord.activeOwner);
	}
}

function acquireSentinel(coord: WindowBackCoordinator, bridge: AndroidBackBridge): void {
	if (coord.handlingPopState) return;
	if (coord.ignoringSyntheticPop) {
		coord.pendingResync = true;
		return;
	}
	const rawState: unknown = coord.win.history.state;
	if (
		coord.activeToken !== null
		&& isCurioBackGuardState(rawState)
		&& rawState.token === coord.activeToken
	) {
		coord.activeOwner = bridge;
		return;
	}
	const token = `curio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
	try {
		coord.win.history.pushState({ curioBackGuard: true, token }, '');
		coord.activeOwner = bridge;
		coord.activeToken = token;
	} catch {
		coord.activeOwner = null;
		coord.activeToken = null;
	}
}

function releaseSentinel(coord: WindowBackCoordinator, bridge: AndroidBackBridge): void {
	if (coord.activeOwner !== bridge || coord.handlingPopState) return;

	// If another live Curio leaf is currently active and needs a guard, hand ownership over without history churn.
	const other = findActiveBridge(coord, bridge);
	if (other && other.needsGuard()) {
		coord.activeOwner = other;
		return;
	}

	const token = coord.activeToken;
	coord.activeOwner = null;
	coord.activeToken = null;

	const rawState: unknown = coord.win.history.state;
	if (token === null || !isCurioBackGuardState(rawState) || rawState.token !== token) {
		return;
	}

	coord.ignoringSyntheticPop = true;
	if (coord.syntheticPopTimer !== null) {
		coord.win.clearTimeout(coord.syntheticPopTimer);
	}
	coord.syntheticPopTimer = coord.win.setTimeout(() => {
		coord.syntheticPopTimer = null;
		if (!coord.ignoringSyntheticPop) return;
		coord.ignoringSyntheticPop = false;
		if (coord.pendingResync) {
			coord.pendingResync = false;
			resyncActiveBridge(coord);
		}
	}, SYNTHETIC_POP_TIMEOUT_MS);

	try {
		coord.win.history.back();
	} catch {
		coord.ignoringSyntheticPop = false;
		if (coord.syntheticPopTimer !== null) {
			coord.win.clearTimeout(coord.syntheticPopTimer);
			coord.syntheticPopTimer = null;
		}
	}
}

function handleCoordinatorPopState(coord: WindowBackCoordinator): void {
	if (coord.ignoringSyntheticPop) {
		coord.ignoringSyntheticPop = false;
		if (coord.syntheticPopTimer !== null) {
			coord.win.clearTimeout(coord.syntheticPopTimer);
			coord.syntheticPopTimer = null;
		}
		if (coord.pendingResync) {
			coord.pendingResync = false;
			resyncActiveBridge(coord);
		}
		return;
	}

	if (!isObsidianMobile() || !coord.activeOwner) return;

	const owner = coord.activeOwner;
	coord.activeOwner = null;
	coord.activeToken = null;

	const target = owner.isActive() ? owner : findActiveBridge(coord);
	if (!target) return;

	let handled: boolean;
	coord.handlingPopState = true;
	try {
		handled = target.handleBackAction();
	} finally {
		coord.handlingPopState = false;
	}

	// Re-arm a fresh sentinel ONLY when something was dismissed and another dismissible layer remains.
	if (handled && target.isActive() && target.needsGuard()) {
		acquireSentinel(coord, target);
	}
}

function getOrCreateCoordinator(win: Window): WindowBackCoordinator {
	const existing = windowCoordinators.get(win);
	if (existing) return existing;

	const coord: WindowBackCoordinator = {
		win,
		bridges: new Set<AndroidBackBridge>(),
		activeOwner: null,
		activeToken: null,
		ignoringSyntheticPop: false,
		pendingResync: false,
		handlingPopState: false,
		syntheticPopTimer: null,
		popstateHandler: () => handleCoordinatorPopState(coord),
	};
	win.addEventListener('popstate', coord.popstateHandler);
	windowCoordinators.set(win, coord);
	return coord;
}

function cleanupCoordinatorIfEmpty(coord: WindowBackCoordinator): void {
	if (coord.bridges.size > 0) return;
	coord.win.removeEventListener('popstate', coord.popstateHandler);
	if (coord.syntheticPopTimer !== null) {
		coord.win.clearTimeout(coord.syntheticPopTimer);
		coord.syntheticPopTimer = null;
	}
	coord.activeOwner = null;
	coord.activeToken = null;
	coord.ignoringSyntheticPop = false;
	coord.pendingResync = false;
	windowCoordinators.delete(coord.win);
}

/**
 * Coordinates Android back-gesture (`popstate`) interception across Curio leaves:
 * - Shares ONE module-level sentinel owner per Window across split/multiple Curio leaves.
 * - Uses explicit lifecycle hooks from `Popover.ts` & `ModalShell.ts` plus shallow direct-child
 *   observation (`subtree: false`) on `studioRoot` for mobile sheets & inspector — ZERO subtree MutationObserver.
 * - Dismisses overlays in strict priority order:
 *   0. `.bc-modal-overlay` (Editorial modals & RecordPickerModal)
 *   1. Open `Popover` -> `.bc-cal-mob-sheet-backdrop` -> `SideInspector`
 *   2. Open `MobileNavDrawer`
 *   3. `nav.goBack()`
 *   4. Clean passthrough (never traps back)
 * - Releases the history sentinel cleanly when the last overlay closes via UI tap or leaf detach,
 *   eliminating the double-back bug.
 */
export class AndroidBackBridge {
	private coord: WindowBackCoordinator | null = null;
	private unsubPopover: (() => void) | null = null;
	private unsubModal: (() => void) | null = null;
	private rootChildObserver: MutationObserver | null = null;
	private sheetAttrObserver: MutationObserver | null = null;
	private observedSheetEls = new Set<HTMLElement>();
	private destroyed = false;

	constructor(private opts: AndroidBackBridgeOptions) {
		if (!isObsidianMobile()) return;

		const win = opts.studioRoot.ownerDocument?.defaultView ?? window;
		this.coord = getOrCreateCoordinator(win);
		this.coord.bridges.add(this);

		this.unsubPopover = registerPopoverLifecycleListener((_ev, el, host) => {
			if (this.destroyed) return;
			if (this.opts.studioRoot.contains(el) || this.opts.studioRoot.contains(host)) {
				this.sync();
			}
		});

		this.unsubModal = registerModalLifecycleListener((_ev, _overlay, root) => {
			if (this.destroyed) return;
			if (root === this.opts.studioRoot) {
				this.sync();
			}
		});

		const MutObsCtor = win.MutationObserver
			?? (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
		if (MutObsCtor) {
			this.sheetAttrObserver = new MutObsCtor(() => {
				if (!this.destroyed) this.sync();
			});
			this.rootChildObserver = new MutObsCtor((mutations) => {
				if (this.destroyed) return;
				let relevant = false;
				for (const m of mutations) {
					for (const node of Array.from(m.addedNodes)) {
						if (isTrackedOverlayNode(node)) {
							relevant = true;
							break;
						}
					}
					if (!relevant) {
						for (const node of Array.from(m.removedNodes)) {
							if (isTrackedOverlayNode(node)) {
								relevant = true;
								break;
							}
						}
					}
					if (relevant) break;
				}
				if (relevant) {
					this.refreshObservedSheetChildren();
					this.sync();
				}
			});
			// Shallow direct-child watch ONLY (subtree: false — zero pane DOM mutation overhead)
			this.rootChildObserver.observe(opts.studioRoot, { childList: true, subtree: false });
			this.refreshObservedSheetChildren();
		}

		this.sync();
	}

	isActive(): boolean {
		return !this.destroyed && this.opts.isLeafActive();
	}

	needsGuard(): boolean {
		if (this.destroyed || !isObsidianMobile() || !this.opts.isLeafActive()) return false;
		return this.hasDismissibleOverlay() || this.opts.canGoBack();
	}

	sync(): void {
		if (this.destroyed || !isObsidianMobile() || !this.coord) return;
		if (!this.opts.isLeafActive()) {
			if (this.coord.activeOwner === this) {
				releaseSentinel(this.coord, this);
			}
			return;
		}
		if (this.needsGuard()) {
			acquireSentinel(this.coord, this);
		} else {
			releaseSentinel(this.coord, this);
		}
	}

	handleBackAction(): boolean {
		if (this.destroyed) return false;

		// Priority 0: Active `.bc-modal-overlay` (ModalShell modals & RecordPickerModal)
		const topModal = this.getTopmostModalOverlay();
		if (topModal) {
			if (!closeModalByOverlay(topModal)) {
				topModal.click();
				if (topModal.isConnected) {
					topModal.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
				}
			}
			return true;
		}

		// Priority 1: Open Popover -> Calendar mobile filter sheet -> SideInspector
		if (hasOpenPopovers(this.opts.studioRoot)) {
			closeAllPopovers();
			return true;
		}
		const calSheet = this.getOpenCalendarMobileSheet();
		if (calSheet) {
			calSheet.click();
			return true;
		}
		if (this.opts.isInspectorOpen()) {
			this.opts.closeInspector();
			return true;
		}

		// Priority 2: Open Mobile Navigation Drawer
		if (this.opts.isMobileNavDrawerOpen()) {
			this.opts.closeMobileNavDrawer();
			return true;
		}

		// Priority 3: In-Studio back navigation
		if (this.opts.canGoBack()) {
			this.opts.goBack();
			return true;
		}

		// Priority 4: Clean passthrough
		return false;
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;

		this.unsubPopover?.();
		this.unsubPopover = null;
		this.unsubModal?.();
		this.unsubModal = null;

		this.rootChildObserver?.disconnect();
		this.rootChildObserver = null;
		this.sheetAttrObserver?.disconnect();
		this.sheetAttrObserver = null;
		this.observedSheetEls.clear();

		if (this.coord) {
			const coord = this.coord;
			this.coord = null;
			if (coord.activeOwner === this) {
				releaseSentinel(coord, this);
			}
			coord.bridges.delete(this);
			cleanupCoordinatorIfEmpty(coord);
		}
	}

	private refreshObservedSheetChildren(): void {
		if (!this.sheetAttrObserver) return;
		const desired = new Set<HTMLElement>();
		for (const child of Array.from(this.opts.studioRoot.children)) {
			if (
				child.classList.contains('bc-cal-mob-sheet-backdrop')
				|| child.classList.contains('bc-inspector-overlay')
			) {
				desired.add(child as HTMLElement);
			}
		}

		let needsRebind = desired.size !== this.observedSheetEls.size;
		if (!needsRebind) {
			for (const el of desired) {
				if (!this.observedSheetEls.has(el)) {
					needsRebind = true;
					break;
				}
			}
		}
		if (!needsRebind) return;

		this.sheetAttrObserver.disconnect();
		this.observedSheetEls = desired;
		for (const el of desired) {
			this.sheetAttrObserver.observe(el, {
				attributes: true,
				attributeFilter: ['data-open', 'data-sheet-open', 'class'],
			});
		}
	}

	private getTopmostModalOverlay(): HTMLElement | null {
		const overlays = this.opts.studioRoot.querySelectorAll<HTMLElement>('.bc-modal-overlay');
		return overlays.length > 0 ? overlays[overlays.length - 1] : null;
	}

	private getOpenCalendarMobileSheet(): HTMLElement | null {
		return this.opts.studioRoot.querySelector<HTMLElement>(
			'.bc-cal-mob-sheet-backdrop[data-open="true"], .bc-cal-mob-sheet-backdrop.is-open',
		);
	}

	private hasDismissibleOverlay(): boolean {
		return (
			Boolean(this.getTopmostModalOverlay())
			|| hasOpenPopovers(this.opts.studioRoot)
			|| Boolean(this.getOpenCalendarMobileSheet())
			|| this.opts.isInspectorOpen()
			|| this.opts.isMobileNavDrawerOpen()
		);
	}
}
