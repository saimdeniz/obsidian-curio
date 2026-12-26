/**
 * Manages anchored Editorial popovers mounted into the nearest `.curio-root`
 * via `position: absolute` relative to `.curio-root`'s own bounding rect.
 * Subtracting `rootRect` from `hostRect` guarantees sub-pixel alignment even when
 * Obsidian's workspace leaf or Settings modal uses CSS transforms or `contain: layout`.
 */
interface PopoverEntry {
	el: HTMLElement;
	host: HTMLElement;
	doc: Document;
	key?: string;
	close: () => void;
}

interface DocListenerRecord {
	count: number;
	onClick: (e: MouseEvent) => void;
	onKeydown: (e: KeyboardEvent) => void;
	onScroll: (e: Event) => void;
}

export type PopoverLifecycleEvent = 'open' | 'close';
export type PopoverLifecycleListener = (
	event: PopoverLifecycleEvent,
	el: HTMLElement,
	host: HTMLElement,
) => void;

const popoverStack: PopoverEntry[] = [];
const docListeners = new Map<Document, DocListenerRecord>();
const drainedListeners = new Set<() => void>();
const lifecycleListeners = new Set<PopoverLifecycleListener>();

export function hasOpenPopovers(root?: HTMLElement | null): boolean {
	if (popoverStack.length === 0) return false;
	if (!root) return true;
	return popoverStack.some(entry => root.contains(entry.el) || root.contains(entry.host));
}

export function onPopoversDrained(cb: () => void): () => void {
	drainedListeners.add(cb);
	return () => { drainedListeners.delete(cb); };
}

export function registerPopoverLifecycleListener(cb: PopoverLifecycleListener): () => void {
	lifecycleListeners.add(cb);
	return () => { lifecycleListeners.delete(cb); };
}

function notifyPopoverLifecycle(event: PopoverLifecycleEvent, el: HTMLElement, host: HTMLElement): void {
	if (lifecycleListeners.size === 0) return;
	for (const cb of [...lifecycleListeners]) {
		try { cb(event, el, host); } catch { /* isolate lifecycle listener failure */ }
	}
}

function notifyPopoversDrained(): void {
	if (popoverStack.length !== 0 || drainedListeners.size === 0) return;
	for (const cb of [...drainedListeners]) {
		try { cb(); } catch { /* isolate drained listener failure */ }
	}
}

function detachDocListeners(doc: Document, rec: DocListenerRecord): void {
	doc.removeEventListener('click', rec.onClick);
	doc.removeEventListener('keydown', rec.onKeydown, true);
	doc.removeEventListener('scroll', rec.onScroll, true);
	docListeners.delete(doc);
}

function retainDocListeners(doc: Document): void {
	const existing = docListeners.get(doc);
	if (existing) {
		existing.count++;
		return;
	}

	const onClick = (e: MouseEvent) => {
		const target = e.target as Node | null;
		for (let i = popoverStack.length - 1; i >= 0; i--) {
			const entry = popoverStack[i];
			if (!entry || entry.doc !== doc) continue;
			if (target && (entry.el.contains(target) || entry.host.contains(target))) {
				break;
			}
			entry.close();
		}
	};

	const onKeydown = (e: KeyboardEvent) => {
		if (e.key === 'Escape' && popoverStack.length > 0) {
			for (let i = popoverStack.length - 1; i >= 0; i--) {
				const entry = popoverStack[i];
				if (entry && entry.doc === doc) {
					e.stopImmediatePropagation();
					e.preventDefault();
					entry.close();
					return;
				}
			}
		}
	};

	// Close open popovers whenever an outer scroll container scrolls (never when scrolling inside the popover itself)
	const onScroll = (e: Event) => {
		if (!popoverStack.length) return;
		const target = e.target as Node | null;
		for (let i = popoverStack.length - 1; i >= 0; i--) {
			const entry = popoverStack[i];
			if (!entry || entry.doc !== doc) continue;
			if (target && (entry.el === target || entry.el.contains(target) || entry.host === target || entry.host.contains(target))) {
				return;
			}
			entry.close();
		}
	};

	doc.addEventListener('click', onClick);
	doc.addEventListener('keydown', onKeydown, true);
	doc.addEventListener('scroll', onScroll, true);
	docListeners.set(doc, { count: 1, onClick, onKeydown, onScroll });
}

function releaseDocListeners(doc: Document): void {
	const rec = docListeners.get(doc);
	if (!rec) return;
	rec.count--;
	if (rec.count <= 0) {
		detachDocListeners(doc, rec);
	}
}

export function closeAllPopovers(): void {
	while (popoverStack.length > 0) {
		popoverStack[popoverStack.length - 1].close();
	}
}

export function destroyAllPopoverListeners(): void {
	closeAllPopovers();
	for (const [doc, rec] of [...docListeners.entries()]) {
		detachDocListeners(doc, rec);
	}
}

/**
 * If a popover anchored to `host` (or matching stable `key`) is already open,
 * closes it (along with any nested popovers above it) and returns `true`
 * so trigger buttons cleanly act as click-to-toggle controls.
 */
export function closePopoverForHost(host: HTMLElement, key?: string): boolean {
	for (let i = popoverStack.length - 1; i >= 0; i--) {
		const entry = popoverStack[i];
		if (entry.host === host || (key && entry.key === key)) {
			entry.close();
			return true;
		}
	}
	return false;
}

export function createAnchoredPopover(params: {
	host: HTMLElement;
	key?: string;
	align?: 'left' | 'right' | 'center';
	width?: string;
	maxHeight?: number;
	onClose?: () => void;
}): { el: HTMLElement; close: () => void } {
	const { host, key, align = 'left', width, maxHeight = 420, onClose } = params;
	const doc = host.ownerDocument ?? activeDocument;
	const win = doc.defaultView ?? window;

	// Close any open popovers that are NOT ancestors of this host (allows nested dropdowns!)
	for (let i = popoverStack.length - 1; i >= 0; i--) {
		const entry = popoverStack[i];
		if (!entry.el.contains(host)) {
			entry.close();
		} else {
			break;
		}
	}

	const portalRoot = host.closest<HTMLElement>('.curio-root') ?? doc.body;
	const el = portalRoot.createDiv('bc-popover bc-scroll');
	el.classList.add('bc-s-143');
	el.style.zIndex = String(9990 + popoverStack.length);
	el.classList.add('bc-s-144');

	const margin = 8;
	let rafId: number | null = null;
	let closed = false;
	let lastW = -1;
	let lastH = -1;

	const positionPopover = () => {
		rafId = null;
		if (closed || !el.isConnected || !host.isConnected) return;
		const hostRect = host.getBoundingClientRect();
		const rootRect = portalRoot.getBoundingClientRect();
		const vw = win.innerWidth;
		const vh = win.innerHeight;

		const hasRootBox = portalRoot !== doc.body && rootRect.width > 0 && rootRect.height > 0;
		const boundsLeft = hasRootBox ? Math.max(0, rootRect.left) : 0;
		const boundsRight = hasRootBox ? Math.min(vw, rootRect.right) : vw;
		const boundsTop = hasRootBox ? Math.max(0, rootRect.top) : 0;
		const boundsBottom = hasRootBox ? Math.min(vh, rootRect.bottom) : vh;
		const availW = Math.max(160, boundsRight - boundsLeft - margin * 2);

		if (width === '100%') {
			el.style.width = `${Math.max(180, Math.round(hostRect.width))}px`;
		} else if (width) {
			el.style.width = width;
		}
		el.style.maxWidth = `${Math.round(availW)}px`;

		const popW = el.offsetWidth || Math.max(180, hostRect.width);
		const popH = el.offsetHeight || 220;

		// Compute workspace/viewport-safe horizontal position, then convert to portalRoot-relative coordinates
		const idealViewportLeft = align === 'right'
			? hostRect.right - popW
			: align === 'center'
				? hostRect.left + (hostRect.width - popW) / 2
				: hostRect.left;
		const minViewportLeft = boundsLeft + margin;
		const maxViewportLeft = boundsRight - popW - margin;
		const clampedViewportLeft = maxViewportLeft >= minViewportLeft
			? Math.max(minViewportLeft, Math.min(idealViewportLeft, maxViewportLeft))
			: minViewportLeft;

		el.style.left = `${Math.round(clampedViewportLeft - rootRect.left + portalRoot.scrollLeft)}px`;
		el.classList.add('bc-s-145');

		// Compute vertical flip & clamp against visible workspace/viewport bounds
		const spaceBelow = Math.max(0, boundsBottom - hostRect.bottom - margin);
		const spaceAbove = Math.max(0, hostRect.top - boundsTop - margin);
		const minViewportTop = boundsTop + margin;

		if (spaceBelow >= Math.min(popH + 6, 200) || spaceBelow >= spaceAbove) {
			const maxH = Math.max(100, Math.min(maxHeight, spaceBelow - 4));
			const renderedH = Math.min(popH, maxH);
			const maxViewportTop = Math.max(minViewportTop, boundsBottom - renderedH - margin);
			const clampedTop = Math.max(minViewportTop, Math.min(hostRect.bottom + 4, maxViewportTop));
			el.style.top = `${Math.round(clampedTop - rootRect.top + portalRoot.scrollTop)}px`;
			el.classList.add('bc-s-147');
			el.style.maxHeight = `${Math.round(maxH)}px`;
		} else {
			const maxH = Math.max(100, Math.min(maxHeight, spaceAbove - 4));
			const renderedH = Math.min(popH, maxH);
			const maxViewportTop = Math.max(minViewportTop, boundsBottom - renderedH - margin);
			const clampedTop = Math.max(minViewportTop, Math.min(hostRect.top - renderedH - 4, maxViewportTop));
			el.style.top = `${Math.round(clampedTop - rootRect.top + portalRoot.scrollTop)}px`;
			el.classList.add('bc-s-147');
			el.style.maxHeight = `${Math.round(maxH)}px`;
		}
		el.classList.add('bc-s-146');
		lastW = el.offsetWidth;
		lastH = el.offsetHeight;
	};

	const schedulePosition = () => {
		if (closed || rafId !== null) return;
		rafId = win.requestAnimationFrame(positionPopover);
	};

	const onResize = () => schedulePosition();
	win.addEventListener('resize', onResize);

	let resizeObserver: ResizeObserver | null = null;
	const ResizeObsCtor = win.ResizeObserver
		?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
	if (ResizeObsCtor) {
		resizeObserver = new ResizeObsCtor(() => {
			if (closed || !el.isConnected) return;
			const w = el.offsetWidth;
			const h = el.offsetHeight;
			if (w === lastW && h === lastH) return;
			schedulePosition();
		});
		resizeObserver.observe(el);
	}

	schedulePosition();

	el.addEventListener('click', (e) => e.stopPropagation());

	const close = () => {
		if (closed) return;
		closed = true;
		if (resizeObserver) {
			resizeObserver.disconnect();
			resizeObserver = null;
		}
		win.removeEventListener('resize', onResize);
		if (rafId !== null) {
			win.cancelAnimationFrame(rafId);
			rafId = null;
		}
		const idx = popoverStack.findIndex(p => p.el === el);
		if (idx !== -1) {
			const above = popoverStack.splice(idx);
			for (let i = above.length - 1; i >= 1; i--) {
				above[i].close();
			}
		}
		el.remove();
		releaseDocListeners(doc);
		onClose?.();
		notifyPopoverLifecycle('close', el, host);
		notifyPopoversDrained();
	};

	retainDocListeners(doc);
	popoverStack.push({ el, host, doc, key, close });
	notifyPopoverLifecycle('open', el, host);
	return { el, close };
}
