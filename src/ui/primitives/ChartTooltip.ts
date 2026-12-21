export interface ChartTooltipInfo {
	title: string;
	value: string;
	sub?: string;
	hint?: string;
}

export type ChartTooltipSource = ChartTooltipInfo | (() => ChartTooltipInfo | null);

interface TooltipInstance {
	doc: Document;
	el: HTMLElement;
	titleEl: HTMLElement;
	valueEl: HTMLElement;
	subEl: HTMLElement;
	hintEl: HTMLElement;
	visible: boolean;
	listenersAttached: boolean;
	onHideEvent: () => void;
}

const OFFSET_PX = 12;
const VIEWPORT_MARGIN_PX = 8;

const instances = new WeakMap<Document, TooltipInstance>();
const allInstances = new Set<TooltipInstance>();
const elementSources = new WeakMap<Element, ChartTooltipSource>();
let activeInstance: TooltipInstance | null = null;

function createTooltipInstance(doc: Document): TooltipInstance {
	const el = createDiv();
	el.className = 'curio-root bc-chart-tooltip';
	el.setAttribute('role', 'tooltip');
	el.setAttribute('aria-hidden', 'true');
	el.classList.add('bc-s-129');

	const titleEl = createDiv();
	titleEl.className = 'bc-ct-title';
	el.appendChild(titleEl);

	const rowEl = createDiv();
	rowEl.className = 'bc-ct-row';
	el.appendChild(rowEl);

	const valueEl = createSpan();
	valueEl.className = 'bc-ct-value bc-mono';
	rowEl.appendChild(valueEl);

	const subEl = createSpan();
	subEl.className = 'bc-ct-sub bc-mono';
	rowEl.appendChild(subEl);

	const hintEl = createDiv();
	hintEl.className = 'bc-ct-hint';
	el.appendChild(hintEl);

	doc.body.appendChild(el);

	const inst: TooltipInstance = {
		doc,
		el,
		titleEl,
		valueEl,
		subEl,
		hintEl,
		visible: false,
		listenersAttached: false,
		onHideEvent: () => hideInstance(inst),
	};

	instances.set(doc, inst);
	allInstances.add(inst);
	return inst;
}

function getTooltipInstance(doc: Document): TooltipInstance {
	const existing = instances.get(doc);
	if (existing && existing.el.isConnected) {
		return existing;
	}
	if (existing) {
		detachGlobalListeners(existing);
		allInstances.delete(existing);
	}
	return createTooltipInstance(doc);
}

function attachGlobalListeners(inst: TooltipInstance): void {
	if (inst.listenersAttached) return;
	inst.listenersAttached = true;
	inst.doc.addEventListener('scroll', inst.onHideEvent, true);
	inst.doc.addEventListener('pointerdown', inst.onHideEvent, true);
	inst.doc.defaultView?.addEventListener('blur', inst.onHideEvent);
}

function detachGlobalListeners(inst: TooltipInstance): void {
	if (!inst.listenersAttached) return;
	inst.listenersAttached = false;
	inst.doc.removeEventListener('scroll', inst.onHideEvent, true);
	inst.doc.removeEventListener('pointerdown', inst.onHideEvent, true);
	inst.doc.defaultView?.removeEventListener('blur', inst.onHideEvent);
}

function hideInstance(inst: TooltipInstance): void {
	if (!inst.visible) return;
	inst.visible = false;
	inst.el.classList.remove('is-visible');
	inst.el.setAttribute('aria-hidden', 'true');
	detachGlobalListeners(inst);
	if (activeInstance === inst) {
		activeInstance = null;
	}
}

function syncThemeFromTarget(inst: TooltipInstance, target: Element): void {
	const root = target.closest<HTMLElement>('.curio-root');
	const mode = root?.getAttribute('data-mode') || 'dark';
	if (inst.el.getAttribute('data-mode') !== mode) {
		inst.el.setAttribute('data-mode', mode);
	}
	if (root) {
		const accent = root.style.getPropertyValue('--bc-accent');
		const accentSoft = root.style.getPropertyValue('--bc-accent-soft');
		const accentFg = root.style.getPropertyValue('--bc-accent-fg');
		if (accent) inst.el.style.setProperty('--bc-accent', accent);
		else inst.el.style.removeProperty('--bc-accent');
		if (accentSoft) inst.el.style.setProperty('--bc-accent-soft', accentSoft);
		else inst.el.style.removeProperty('--bc-accent-soft');
		if (accentFg) inst.el.style.setProperty('--bc-accent-fg', accentFg);
		else inst.el.style.removeProperty('--bc-accent-fg');
	}
}

function positionTooltip(inst: TooltipInstance, clientX: number, clientY: number): void {
	const win = inst.doc.defaultView;
	const vw = win ? win.innerWidth : inst.doc.documentElement.clientWidth;
	const vh = win ? win.innerHeight : inst.doc.documentElement.clientHeight;
	const rect = inst.el.getBoundingClientRect();

	let x = clientX + OFFSET_PX;
	let y = clientY + OFFSET_PX;

	if (x + rect.width > vw - VIEWPORT_MARGIN_PX) {
		x = clientX - rect.width - OFFSET_PX;
	}
	if (y + rect.height > vh - VIEWPORT_MARGIN_PX) {
		y = clientY - rect.height - OFFSET_PX;
	}

	x = Math.max(VIEWPORT_MARGIN_PX, Math.min(x, vw - rect.width - VIEWPORT_MARGIN_PX));
	y = Math.max(VIEWPORT_MARGIN_PX, Math.min(y, vh - rect.height - VIEWPORT_MARGIN_PX));

	inst.el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

function showTooltip(target: Element, info: ChartTooltipInfo, clientX: number, clientY: number): void {
	const doc = target.ownerDocument;
	if (!doc || !doc.body) return;

	if (activeInstance && activeInstance.doc !== doc) {
		hideInstance(activeInstance);
	}

	const inst = getTooltipInstance(doc);
	syncThemeFromTarget(inst, target);

	inst.titleEl.textContent = info.title;
	inst.valueEl.textContent = info.value;

	if (info.sub) {
		inst.subEl.textContent = info.sub;
		inst.subEl.classList.remove('bc-hidden');
	} else {
		inst.subEl.textContent = '';
		inst.subEl.classList.add('bc-hidden');
	}

	if (info.hint) {
		inst.hintEl.textContent = info.hint;
		inst.hintEl.classList.remove('bc-hidden');
	} else {
		inst.hintEl.textContent = '';
		inst.hintEl.classList.add('bc-hidden');
	}

	inst.visible = true;
	inst.el.setAttribute('aria-hidden', 'false');
	inst.el.classList.add('is-visible');
	activeInstance = inst;
	attachGlobalListeners(inst);
	positionTooltip(inst, clientX, clientY);
}

function resolveInfo(source: ChartTooltipSource | undefined): ChartTooltipInfo | null {
	if (!source) return null;
	return typeof source === 'function' ? source() : source;
}

/** Hide the active editorial chart tooltip immediately. */
export function hideChartTooltip(): void {
	if (activeInstance) {
		hideInstance(activeInstance);
	}
}

/** Remove all mounted `.bc-chart-tooltip` elements and detach global listeners (call on plugin unload). */
export function destroyChartTooltip(): void {
	for (const inst of [...allInstances]) {
		detachGlobalListeners(inst);
		inst.visible = false;
		inst.el.remove();
		instances.delete(inst.doc);
		allInstances.delete(inst);
	}
	activeInstance = null;
}

/**
 * Bind a lightweight, zero-lag editorial tooltip to any HTML or SVG chart element.
 * Clamps inside viewport edges (12px pointer offset) and hides automatically on
 * mouseleave, pointerdown, or scroll.
 */
export function bindChartTooltip(el: Element, info: ChartTooltipSource): void {
	const alreadyBound = elementSources.has(el);
	elementSources.set(el, info);
	if (alreadyBound) return;

	el.addEventListener('mouseenter', (evt: Event) => {
		const e = evt as MouseEvent;
		const resolved = resolveInfo(elementSources.get(el));
		if (!resolved) {
			hideChartTooltip();
			return;
		}
		showTooltip(el, resolved, e.clientX, e.clientY);
	});

	el.addEventListener('mousemove', (evt: Event) => {
		const e = evt as MouseEvent;
		const doc = el.ownerDocument;
		const inst = doc ? instances.get(doc) : undefined;
		if (inst && inst.visible) {
			positionTooltip(inst, e.clientX, e.clientY);
			return;
		}
		const resolved = resolveInfo(elementSources.get(el));
		if (resolved) {
			showTooltip(el, resolved, e.clientX, e.clientY);
		}
	});

	el.addEventListener('mouseleave', () => {
		hideChartTooltip();
	});

	el.addEventListener('pointerdown', () => {
		hideChartTooltip();
	});
}
