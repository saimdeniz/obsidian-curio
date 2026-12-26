import { createAnchoredPopover } from './Popover';
import { createIcon, setLucideIcon } from './Icon';
import { scrollElementInsideContainer } from '../../core/utils';
import { t } from '../../i18n';

export interface DropdownOption<T extends string = string> {
	value: T;
	label: string;
	meta?: string;
	icon?: string;
	mono?: boolean;
}

export function createEditorialDropdown<T extends string = string>(params: {
	parent: HTMLElement;
	options: DropdownOption<T>[];
	value: T;
	placeholder?: string;
	searchable?: boolean;
	align?: 'left' | 'right';
	fullWidth?: boolean;
	minWidth?: string;
	mono?: boolean;
	onChange: (value: T) => void | Promise<void>;
}): { wrap: HTMLElement; button: HTMLButtonElement } {
	const {
		parent,
		options,
		value,
		placeholder = '—',
		searchable = false,
		align = 'left',
		fullWidth = false,
		minWidth,
		mono = false,
		onChange,
	} = params;

	const doc = parent.ownerDocument;
	const win = doc.defaultView ?? window;

	const wrap = parent.createDiv({
		cls: `bc-dropdown ${fullWidth ? 'bc-dropdown-full' : ''}`,
	});

	let currentVal: T = value;
	const selected = options.find(o => o.value === currentVal);
	const button = wrap.createEl('button', {
		type: 'button',
		cls: `bc-btn ${mono ? 'bc-mono' : ''}`,
	});
	button.setAttribute('aria-haspopup', 'listbox');
	button.setAttribute('aria-expanded', 'false');
	button.classList.add('bc-s-133');
	if (fullWidth) button.classList.add('bc-w-full');
	if (minWidth) button.style.minWidth = minWidth;

	const triggerInner = button.createSpan();
	triggerInner.classList.add('bc-s-134');
	let triggerIco: HTMLElement | null = null;
	const syncTriggerIcon = (iconName?: string) => {
		if (iconName) {
			if (!triggerIco) {
				triggerIco = createIcon(triggerInner, iconName, 13, 'bc-dd-opt-ico');
				triggerIco.classList.add('bc-s-136');
				triggerInner.insertBefore(triggerIco, triggerInner.firstChild);
			} else {
				setLucideIcon(triggerIco, iconName, 13);
				triggerIco.classList.remove('bc-hidden');
			}
		} else if (triggerIco) {
			triggerIco.classList.add('bc-hidden');
		}
	};
	syncTriggerIcon(selected?.icon);

	const labelSpan = triggerInner.createSpan({
		text: selected?.label ?? (currentVal || placeholder),
	});
	labelSpan.classList.add('bc-u-ellipsis');
	const chev = createIcon(button, 'chevron-down', 13);
	chev.classList.add('bc-s-135');

	let openPop: { el: HTMLElement; close: () => void } | null = null;

	button.addEventListener('click', (e) => {
		e.stopPropagation();
		if (openPop) {
			openPop.close();
			openPop = null;
			return;
		}
		button.dataset.open = 'true';
		button.setAttribute('aria-expanded', 'true');

		let query = '';
		let filteredOptions: DropdownOption<T>[] = [];
		let itemEls: HTMLButtonElement[] = [];
		let highlightedIndex = -1;
		let listEl: HTMLElement | null = null;

		const selectOption = (opt: DropdownOption<T>, restoreFocus = false) => {
			currentVal = opt.value;
			labelSpan.setText(opt.label);
			syncTriggerIcon(opt.icon);
			openPop?.close();
			if (restoreFocus) button.focus();
			void onChange(opt.value);
		};

		const syncHighlight = (scrollIntoView: boolean, focusItem: boolean) => {
			for (let i = 0; i < itemEls.length; i++) {
				const item = itemEls[i];
				const opt = filteredOptions[i];
				const isHl = i === highlightedIndex;
				item.dataset.highlighted = String(isHl && opt?.value !== currentVal);
			}
			if (highlightedIndex >= 0 && highlightedIndex < itemEls.length) {
				const activeEl = itemEls[highlightedIndex];
				if (scrollIntoView) {
					scrollElementInsideContainer(listEl, activeEl, { block: 'nearest' });
				}
				if (focusItem) {
					activeEl.focus({ preventScroll: true });
				}
			}
		};

		const onKeydown = (ev: KeyboardEvent) => {
			if (!openPop || !openPop.el.isConnected) return;
			const target = ev.target as Node | null;
			const activeEl = doc.activeElement;
			const inDropdown = Boolean(
				(target && (wrap.contains(target) || openPop.el.contains(target)))
				|| (activeEl && (wrap.contains(activeEl) || openPop.el.contains(activeEl))),
			);
			if (!inDropdown) return;

			if (ev.key === 'ArrowDown') {
				ev.preventDefault();
				ev.stopPropagation();
				if (!filteredOptions.length) return;
				highlightedIndex = highlightedIndex < 0 ? 0 : (highlightedIndex + 1) % filteredOptions.length;
				syncHighlight(true, !searchable);
			} else if (ev.key === 'ArrowUp') {
				ev.preventDefault();
				ev.stopPropagation();
				if (!filteredOptions.length) return;
				highlightedIndex = highlightedIndex <= 0 ? filteredOptions.length - 1 : highlightedIndex - 1;
				syncHighlight(true, !searchable);
			} else if (ev.key === 'Enter') {
				if (highlightedIndex >= 0 && highlightedIndex < filteredOptions.length) {
					ev.preventDefault();
					ev.stopPropagation();
					selectOption(filteredOptions[highlightedIndex], true);
				}
			}
		};

		openPop = createAnchoredPopover({
			host: wrap,
			align,
			width: fullWidth ? '100%' : undefined,
			onClose: () => {
				doc.removeEventListener('keydown', onKeydown, true);
				button.dataset.open = 'false';
				button.setAttribute('aria-expanded', 'false');
				openPop = null;
			},
		});

		doc.addEventListener('keydown', onKeydown, true);

		if (searchable) {
			const searchInput = openPop.el.createEl('input', {
				type: 'text',
				cls: 'bc-input',
				placeholder: t('base_search'),
			});
			searchInput.classList.add('bc-s-137');
			searchInput.addEventListener('input', () => {
				query = searchInput.value.trim().toLowerCase();
				renderItems();
			});
			win.requestAnimationFrame(() => { if (searchInput.isConnected) searchInput.focus(); });
		}

		const list = openPop.el.createDiv('bc-dropdown-list bc-scroll');
		listEl = list;
		list.setAttribute('role', 'listbox');

		const renderItems = () => {
			list.empty();
			filteredOptions = query
				? options.filter(o =>
					o.label.toLowerCase().includes(query) ||
					o.value.toLowerCase().includes(query) ||
					(o.meta ?? '').toLowerCase().includes(query),
				)
				: options;
			itemEls = [];

			if (!filteredOptions.length) {
				highlightedIndex = -1;
				const empty = list.createDiv({ text: '—', cls: 'bc-mono' });
				empty.classList.add('bc-s-138');
				return;
			}

			filteredOptions.forEach((opt, idx) => {
				const item = list.createEl('button', {
					type: 'button',
					cls: `bc-dropdown-item ${opt.mono || mono ? 'bc-mono' : ''}`,
				});
				const isSelected = opt.value === currentVal;
				item.setAttribute('role', 'option');
				item.setAttribute('aria-selected', String(isSelected));
				item.dataset.active = String(isSelected);
				const leftWrap = item.createSpan();
				leftWrap.classList.add('bc-s-139');
				if (opt.icon) {
					const ico = createIcon(leftWrap, opt.icon, 13, 'bc-dd-opt-ico');
					ico.classList.add('bc-s-140');
				}
				const lbl = leftWrap.createSpan({ text: opt.label });
				lbl.classList.add('bc-u-ellipsis');
				if (opt.meta) {
					const metaEl = item.createSpan({ text: opt.meta, cls: 'bc-mono' });
					metaEl.classList.add('bc-s-141');
				}
				item.addEventListener('mouseenter', () => {
					highlightedIndex = idx;
					syncHighlight(false, false);
				});
				item.addEventListener('click', (ev) => {
					ev.stopPropagation();
					selectOption(opt, false);
				});
				itemEls.push(item);
			});

			const selectedIdx = query ? 0 : filteredOptions.findIndex(o => o.value === currentVal);
			highlightedIndex = selectedIdx >= 0 ? selectedIdx : 0;
			syncHighlight(false, false);
		};

		renderItems();
	});

	return { wrap, button };
}
