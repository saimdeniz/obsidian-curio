import { attachModalEscape } from './Modal';
import { closeAllPopovers } from './Popover';

export type ModalLifecycleEvent = 'open' | 'close';
export type ModalLifecycleListener = (
	event: ModalLifecycleEvent,
	overlay: HTMLElement,
	studioRoot: HTMLElement,
) => void;

interface ActiveModalEntry {
	overlay: HTMLElement;
	studioRoot: HTMLElement;
	close: () => void;
}

const modalStack: ActiveModalEntry[] = [];
const modalLifecycleListeners = new Set<ModalLifecycleListener>();
let modalTitleSeq = 0;

export function registerModalLifecycleListener(cb: ModalLifecycleListener): () => void {
	modalLifecycleListeners.add(cb);
	return () => { modalLifecycleListeners.delete(cb); };
}

function notifyModalLifecycle(event: ModalLifecycleEvent, overlay: HTMLElement, studioRoot: HTMLElement): void {
	if (modalLifecycleListeners.size === 0) return;
	for (const cb of [...modalLifecycleListeners]) {
		try { cb(event, overlay, studioRoot); } catch { /* isolate modal lifecycle listener failure */ }
	}
}

export function closeModalByOverlay(overlay: HTMLElement): boolean {
	for (let i = modalStack.length - 1; i >= 0; i--) {
		const entry = modalStack[i];
		if (entry.overlay === overlay) {
			entry.close();
			return true;
		}
	}
	return false;
}

const FOCUSABLE_SELECTOR = [
	'a[href]',
	'button:not([disabled])',
	'input:not([disabled]):not([type="hidden"])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])',
	'[contenteditable="true"]',
].join(',');

export interface EditorialModalOptions {
	studioRoot: HTMLElement;
	/** Extra CSS class(es) appended to `.bc-modal-box` (e.g. `'bc-modal-builder bc-wb-v2'`). */
	boxClass?: string;
	/** Optional inline `maxWidth` on `.bc-modal-box` (e.g. `'460px'`). */
	maxWidth?: string;
	/** Modal heading rendered inside `.bc-modal-head`. */
	title?: string;
	/** Optional monospace subtitle rendered beside `title` inside `.bc-modal-head`. */
	subtitle?: string;
	/** Optional font size for the title element (defaults to `'17px'`). */
	titleFontSize?: string;
	/** Optional hook to mount additional header controls inside `.bc-modal-head` before the ESC button. */
	headerExtra?: (headEl: HTMLElement) => void;
	/** Explicitly control whether `.bc-modal-head` is created. Defaults to `Boolean(title || headerExtra)`. */
	showHead?: boolean;
	/** Explicitly control whether the `ESC` close button is rendered in `.bc-modal-head`. Default: `true`. */
	showEscButton?: boolean;
	/** Accessible dialog label (defaults to `title`). */
	ariaLabel?: string;
	/** Whether mousedown directly on `.bc-modal-overlay` closes the modal. Default: `true`. */
	closeOnBackdrop?: boolean;
	/** Optional cleanup/notification callback invoked when the modal closes. */
	onClose?: () => void;
}

export interface EditorialModalHandle {
	overlay: HTMLElement;
	box: HTMLElement;
	head: HTMLElement | null;
	titleEl: HTMLElement | null;
	close: () => void;
	/** Registers a cleanup callback invoked automatically when `close()` runs. */
	onDispose: (fn: () => void) => void;
	/** Returns `true` while the modal remains open. */
	isOpen: () => boolean;
}

/**
 * Shared accessible in-studio Editorial modal shell:
 * - Creates `.bc-modal-overlay` + `.bc-modal-box` (+ optional `boxClass`) + optional `.bc-modal-head`
 * - Binds backdrop `mousedown` close and `attachModalEscape`
 * - Captures `previouslyFocused` element on open and restores focus on close
 * - Traps `Tab` / `Shift+Tab` keyboard focus inside the modal box
 */
export function createEditorialModal(opts: EditorialModalOptions): EditorialModalHandle {
	const {
		studioRoot,
		boxClass,
		maxWidth,
		title,
		subtitle,
		titleFontSize = '17px',
		headerExtra,
		showHead = Boolean(title || headerExtra),
		showEscButton = true,
		ariaLabel,
		closeOnBackdrop = true,
		onClose,
	} = opts;

	const doc = studioRoot.ownerDocument ?? activeDocument;
	const previouslyFocused = doc.activeElement && doc.activeElement.nodeType === 1
		? (doc.activeElement as HTMLElement)
		: null;

	const overlay = studioRoot.createDiv('bc-modal-overlay');
	const box = overlay.createDiv(boxClass ? `bc-modal-box ${boxClass}` : 'bc-modal-box');
	box.setAttribute('role', 'dialog');
	box.setAttribute('aria-modal', 'true');
	box.tabIndex = -1;
	if (maxWidth) {
		box.style.maxWidth = maxWidth;
	}

	let closed = false;
	const disposers: (() => void)[] = [];
	let detachEsc: () => void = () => {};

	const getFocusableElements = (): HTMLElement[] => {
		const nodes = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
		return nodes.filter(el => el.offsetParent !== null || el.getClientRects().length > 0);
	};

	const onTabTrap = (e: KeyboardEvent) => {
		if (closed || e.key !== 'Tab') return;
		if (!overlay.isConnected) {
			close();
			return;
		}
		const overlays = doc.querySelectorAll('.bc-modal-overlay');
		if (overlays.length > 1 && overlays[overlays.length - 1] !== overlay) return;

		const focusables = getFocusableElements();
		if (focusables.length === 0) {
			e.preventDefault();
			box.focus();
			return;
		}
		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		const active = doc.activeElement as HTMLElement | null;

		if (!active || !box.contains(active)) {
			e.preventDefault();
			(e.shiftKey ? last : first).focus();
			return;
		}
		if (e.shiftKey) {
			if (active === first || active === box) {
				e.preventDefault();
				last.focus();
			}
		} else if (active === last) {
			e.preventDefault();
			first.focus();
		}
	};

	const close = () => {
		if (closed) return;
		closed = true;
		const stackIdx = modalStack.findIndex(entry => entry.overlay === overlay);
		if (stackIdx !== -1) {
			modalStack.splice(stackIdx, 1);
		}
		detachEsc();
		doc.removeEventListener('keydown', onTabTrap);
		for (const fn of disposers) {
			try {
				fn();
			} catch {
				// Ignore cleanup errors during modal teardown
			}
		}
		disposers.length = 0;
		closeAllPopovers();
		overlay.remove();
		onClose?.();
		notifyModalLifecycle('close', overlay, studioRoot);
		if (previouslyFocused && previouslyFocused.isConnected) {
			try {
				previouslyFocused.focus();
			} catch {
				// Ignore focus restoration errors
			}
		}
	};

	detachEsc = attachModalEscape(overlay, close);
	doc.addEventListener('keydown', onTabTrap);

	if (closeOnBackdrop) {
		overlay.addEventListener('mousedown', (e) => {
			if (e.target === overlay) close();
		});
	}

	let head: HTMLElement | null = null;
	let titleEl: HTMLElement | null = null;

	if (showHead) {
		head = box.createDiv('bc-modal-head');
		if (title && subtitle) {
			const headLeft = head.createDiv();
			headLeft.classList.add('bc-s-142');
			titleEl = headLeft.createSpan({ text: title, cls: 'bc-display' });
			titleEl.style.fontSize = titleFontSize;
			const subEl = headLeft.createSpan({ text: subtitle, cls: 'bc-mono' });
			subEl.classList.add('bc-u-faint-xs');
		} else if (title) {
			titleEl = head.createDiv({ text: title, cls: 'bc-display' });
			titleEl.style.fontSize = titleFontSize;
		}

		if (titleEl) {
			const titleId = `bc-modal-title-${++modalTitleSeq}`;
			titleEl.id = titleId;
			box.setAttribute('aria-labelledby', titleId);
		} else if (ariaLabel) {
			const srId = `bc-modal-title-${++modalTitleSeq}`;
			const srTitle = box.createSpan({ text: ariaLabel, cls: 'bc-sr-only' });
			srTitle.id = srId;
			box.setAttribute('aria-labelledby', srId);
		}

		headerExtra?.(head);

		if (showEscButton) {
			const escBtn = head.createEl('button', { type: 'button', text: 'ESC', cls: 'bc-btn bc-mono' });
			escBtn.onclick = close;
		}
	} else if (ariaLabel || title) {
		const srId = `bc-modal-title-${++modalTitleSeq}`;
		const srTitle = box.createSpan({ text: ariaLabel ?? title!, cls: 'bc-sr-only' });
		srTitle.id = srId;
		box.setAttribute('aria-labelledby', srId);
	}

	modalStack.push({ overlay, studioRoot, close });
	notifyModalLifecycle('open', overlay, studioRoot);

	return {
		overlay,
		box,
		head,
		titleEl,
		close,
		onDispose: (fn: () => void) => {
			if (closed) {
				try { fn(); } catch { /* ignore */ }
				return;
			}
			disposers.push(fn);
		},
		isOpen: () => !closed && overlay.isConnected,
	};
}

export interface LivePreviewModalController {
	/** Immediately cancels any pending timer, empties `previewHost`, and renders the preview. */
	renderNow: () => void;
	/** Schedules a debounced preview redraw after `delayMs`. */
	schedule: () => void;
	/** Cancels any pending debounced timer without disposing the controller. */
	cancel: () => void;
	/** Cancels timers and disables future renders (register with `modal.onDispose(preview.dispose)`). */
	dispose: () => void;
}

/**
 * Shared debounced live-preview timer lifecycle controller for builder modals
 * (`WidgetBuilderModal`, `IndexMetricModal`, etc.).
 */
export function createLivePreviewModalController(
	previewHost: HTMLElement,
	renderPreview: (host: HTMLElement) => void,
	delayMs = 90,
): LivePreviewModalController {
	const win = previewHost.ownerDocument?.defaultView ?? window;
	let timer: number | null = null;
	let disposed = false;

	const cancel = () => {
		if (timer !== null) {
			win.clearTimeout(timer);
			timer = null;
		}
	};

	const renderNow = () => {
		cancel();
		if (disposed || !previewHost.isConnected) return;
		previewHost.empty();
		renderPreview(previewHost);
	};

	const schedule = () => {
		cancel();
		if (disposed) return;
		timer = win.setTimeout(() => {
			timer = null;
			if (!disposed && previewHost.isConnected) {
				previewHost.empty();
				renderPreview(previewHost);
			}
		}, delayMs);
	};

	const dispose = () => {
		disposed = true;
		cancel();
	};

	return { renderNow, schedule, cancel, dispose };
}
