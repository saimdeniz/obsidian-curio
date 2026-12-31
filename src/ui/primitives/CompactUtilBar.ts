import { closePopoverForHost, createAnchoredPopover } from './Popover';
import { createIcon, setLucideIcon } from './Icon';

export interface CompactUtilSearchOptions {
	parent: HTMLElement;
	placeholder: string;
	value: string;
	ariaLabel?: string;
	cls?: string;
	debounceMs?: number;
	onInput: (value: string) => void;
	registerCleanup?: (cleanup: () => void) => void;
}

export interface CompactUtilButtonOptions {
	parent: HTMLElement;
	icon: string;
	label: string;
	tooltip?: string;
	active?: boolean;
	accent?: boolean;
	pressed?: boolean;
	hasMenu?: boolean;
	cls?: string;
	onClick?: (e: MouseEvent, handle: CompactUtilButtonHandle) => void;
}

export interface CompactUtilButtonHandle {
	el: HTMLButtonElement;
	iconEl: HTMLElement;
	setIcon: (icon: string) => void;
	setTooltip: (tooltip: string, ariaLabel?: string) => void;
	setActive: (active: boolean) => void;
	setOpen: (open: boolean) => void;
	setPressed: (pressed: boolean) => void;
}

export interface CompactUtilMenuItem<T extends string = string> {
	value: T;
	label: string;
	icon?: string;
	meta?: string;
	active?: boolean;
	disabled?: boolean;
	sectionBefore?: string;
}

export interface CompactUtilMenuOptions<T extends string = string> {
	host: HTMLElement;
	key: string;
	title?: string;
	items: readonly CompactUtilMenuItem<T>[];
	selectedValue?: T;
	align?: 'left' | 'right' | 'center';
	width?: string;
	mono?: boolean;
	onSelect: (value: T) => void;
	onOpenChange?: (open: boolean) => void;
}

export interface CompactUtilMenuButtonOptions<T extends string = string> {
	parent: HTMLElement;
	key: string;
	icon: string;
	label: string;
	menuTitle?: string;
	options: readonly CompactUtilMenuItem<T>[] | (() => readonly CompactUtilMenuItem<T>[]);
	getValue?: () => T;
	defaultValue?: T;
	accent?: boolean;
	align?: 'left' | 'right' | 'center';
	width?: string;
	mono?: boolean;
	cls?: string;
	onSelect: (value: T) => void;
}

export interface CompactUtilMenuButtonHandle extends CompactUtilButtonHandle {
	sync: () => void;
}

/**
 * Creates a uniform `.bc-util-row` flex container for compact icon-button toolbars
 * shared across both Desktop and Mobile non-Library panes.
 */
export function createCompactUtilRow(parent: HTMLElement, extraCls?: string): HTMLElement {
	const cls = extraCls ? `bc-util-row ${extraCls}` : 'bc-util-row';
	return parent.createDiv(cls);
}

/**
 * Creates a sleek compact toolbar search input (`34px` desktop / `36px` mobile)
 * with built-in Escape-to-clear and optional debounce or animation-frame batching.
 */
export function createCompactUtilSearch(opts: CompactUtilSearchOptions): HTMLInputElement {
	const cls = opts.cls ? `bc-input bc-util-search ${opts.cls}` : 'bc-input bc-util-search';
	const input = opts.parent.createEl('input', {
		type: 'text',
		cls,
		placeholder: opts.placeholder,
		value: opts.value,
		attr: { 'aria-label': opts.ariaLabel ?? opts.placeholder },
	});

	const win = opts.parent.ownerDocument.defaultView ?? window;
	let timerId: number | null = null;
	let rafId: number | null = null;

	const cancelPending = () => {
		if (timerId !== null) {
			win.clearTimeout(timerId);
			timerId = null;
		}
		if (rafId !== null) {
			win.cancelAnimationFrame(rafId);
			rafId = null;
		}
	};

	opts.registerCleanup?.(cancelPending);

	input.addEventListener('input', () => {
		const nextVal = input.value;
		if (opts.debounceMs !== undefined && opts.debounceMs > 0) {
			cancelPending();
			timerId = win.setTimeout(() => {
				timerId = null;
				if (!input.isConnected) return;
				opts.onInput(nextVal);
			}, opts.debounceMs);
			return;
		}
		if (opts.debounceMs === 0) {
			cancelPending();
			rafId = win.requestAnimationFrame(() => {
				rafId = null;
				if (!input.isConnected) return;
				opts.onInput(nextVal);
			});
			return;
		}
		opts.onInput(nextVal);
	});

	input.addEventListener('keydown', (e: KeyboardEvent) => {
		if (e.key !== 'Escape' || input.value.length === 0) return;
		e.preventDefault();
		e.stopPropagation();
		cancelPending();
		input.value = '';
		opts.onInput('');
	});

	return input;
}

/**
 * Creates a crisp square icon-only `.bc-util-btn` (`34×34` desktop / `36×36` mobile)
 * with `aria-label`, dynamic tooltip, optional `.is-active` corner accent dot, and optional accent styling.
 */
export function createCompactUtilButton(opts: CompactUtilButtonOptions): CompactUtilButtonHandle {
	const classes = ['bc-util-btn'];
	if (opts.accent) classes.push('bc-util-btn-accent');
	if (opts.active) classes.push('is-active');
	if (opts.cls) classes.push(opts.cls);

	const tip = opts.tooltip ?? opts.label;
	const el = opts.parent.createEl('button', {
		type: 'button',
		cls: classes.join(' '),
		attr: {
			'aria-label': tip,
		},
	});

	if (opts.hasMenu) {
		el.setAttribute('aria-haspopup', 'menu');
		el.setAttribute('aria-expanded', 'false');
	}
	if (opts.pressed !== undefined) {
		el.setAttribute('aria-pressed', String(opts.pressed));
	}

	const iconEl = createIcon(el, opts.icon, 15);

	const handle: CompactUtilButtonHandle = {
		el,
		iconEl,
		setIcon(nextIcon: string) {
			setLucideIcon(iconEl, nextIcon, 15);
		},
		setTooltip(nextTooltip: string, nextAriaLabel?: string) {
			el.setAttribute('aria-label', nextAriaLabel ?? nextTooltip);
		},
		setActive(isActive: boolean) {
			el.classList.toggle('is-active', isActive);
		},
		setOpen(isOpen: boolean) {
			el.dataset.open = String(isOpen);
			if (opts.hasMenu) {
				el.setAttribute('aria-expanded', String(isOpen));
			}
		},
		setPressed(isPressed: boolean) {
			el.setAttribute('aria-pressed', String(isPressed));
		},
	};

	if (opts.onClick) {
		el.onclick = (e) => opts.onClick?.(e, handle);
	}

	return handle;
}

/**
 * Opens a lightweight anchored popover menu with optional section header, icons,
 * active checkmark, meta counters, arrow-key navigation, and Escape + outside-click close.
 */
export function openCompactUtilMenu<T extends string = string>(
	opts: CompactUtilMenuOptions<T>,
): { close: () => void } | null {
	if (closePopoverForHost(opts.host, opts.key)) return null;

	opts.host.dataset.open = 'true';
	opts.host.setAttribute('aria-expanded', 'true');
	opts.onOpenChange?.(true);

	const pop = createAnchoredPopover({
		host: opts.host,
		key: opts.key,
		align: opts.align ?? 'right',
		width: opts.width ?? '204px',
		onClose: () => {
			opts.host.dataset.open = 'false';
			opts.host.setAttribute('aria-expanded', 'false');
			opts.onOpenChange?.(false);
		},
	});

	pop.el.classList.add('bc-util-menu');
	if (opts.title) {
		pop.el.createDiv({ text: opts.title, cls: 'bc-util-menu-head bc-mono' });
	}

	const listEl = pop.el.createDiv('bc-util-menu-list bc-scroll');
	listEl.setAttribute('role', 'menu');
	const isSelectable = opts.selectedValue !== undefined;
	const itemButtons: HTMLButtonElement[] = [];

	for (const item of opts.items) {
		if (item.sectionBefore) {
			listEl.createDiv({ text: item.sectionBefore, cls: 'bc-util-menu-sec bc-mono' });
		}
		const isActive = item.active ?? (isSelectable && item.value === opts.selectedValue);
		const btn = listEl.createEl('button', {
			type: 'button',
			cls: `bc-util-menu-item${opts.mono ? ' bc-mono' : ''}`,
			attr: {
				role: isSelectable ? 'menuitemradio' : 'menuitem',
				...(isSelectable ? { 'aria-checked': String(isActive) } : {}),
			},
		});
		if (item.disabled) btn.disabled = true;
		btn.dataset.active = String(isActive);

		const left = btn.createSpan('bc-util-menu-l');
		if (item.icon) {
			createIcon(left, item.icon, 14, 'bc-util-menu-ico');
		}
		left.createSpan({ text: item.label, cls: 'bc-util-menu-lbl' });

		if (item.meta || isActive) {
			const right = btn.createSpan('bc-util-menu-r');
			if (item.meta) {
				right.createSpan({ text: item.meta, cls: 'bc-util-menu-meta bc-mono' });
			}
			if (isActive) {
				createIcon(right, 'check', 13, 'bc-util-menu-check');
			}
		}

		btn.onclick = () => {
			if (item.disabled) return;
			pop.close();
			opts.onSelect(item.value);
		};

		if (!item.disabled) itemButtons.push(btn);
	}

	listEl.addEventListener('keydown', (e: KeyboardEvent) => {
		if (!itemButtons.length) return;
		const doc = listEl.ownerDocument;
		const curIdx = itemButtons.indexOf(doc.activeElement as HTMLButtonElement);
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			const next = itemButtons[(curIdx + 1) % itemButtons.length];
			next.focus();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			const prev = itemButtons[(curIdx - 1 + itemButtons.length) % itemButtons.length];
			prev.focus();
		} else if (e.key === 'Home') {
			e.preventDefault();
			itemButtons[0].focus();
		} else if (e.key === 'End') {
			e.preventDefault();
			itemButtons[itemButtons.length - 1].focus();
		}
	});

	return pop;
}

/**
 * Convenience helper combining `createCompactUtilButton` + `openCompactUtilMenu`:
 * automatically syncs dynamic tooltip (`Label: Current`) and `.is-active` corner dot
 * whenever the selected value differs from `defaultValue`.
 */
export function createCompactUtilMenuButton<T extends string = string>(
	opts: CompactUtilMenuButtonOptions<T>,
): CompactUtilMenuButtonHandle {
	const resolveOptions = (): readonly CompactUtilMenuItem<T>[] =>
		typeof opts.options === 'function' ? opts.options() : opts.options;

	const handle = createCompactUtilButton({
		parent: opts.parent,
		icon: opts.icon,
		label: opts.label,
		accent: opts.accent,
		hasMenu: true,
		cls: opts.cls,
		onClick: (e) => {
			e.stopPropagation();
			const items = resolveOptions();
			openCompactUtilMenu({
				host: handle.el,
				key: opts.key,
				title: opts.menuTitle,
				items,
				selectedValue: opts.getValue?.(),
				align: opts.align,
				width: opts.width,
				mono: opts.mono,
				onSelect: (val) => {
					opts.onSelect(val);
					sync();
				},
			});
		},
	});

	const sync = () => {
		if (!opts.getValue) {
			handle.setTooltip(opts.label);
			handle.setActive(false);
			return;
		}
		const curVal = opts.getValue();
		const items = resolveOptions();
		const curItem = items.find(o => o.value === curVal);
		const tip = curItem && curItem.label !== opts.label
			? `${opts.label}: ${curItem.label}`
			: opts.label;
		handle.setTooltip(tip);
		handle.setActive(opts.defaultValue !== undefined && curVal !== opts.defaultValue);
	};

	sync();
	return { ...handle, sync };
}
