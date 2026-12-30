import { createAnchoredPopover } from './Popover';
import { createEditorialToggle } from './Toggle';
import { createIcon } from './Icon';
import { getPropertyTypeIcon } from './PropertyIcon';
import { t } from '../../i18n';

export interface PropertyPickerItem {
	key: string;
	label?: string;
	type?: string;
}

export interface PropertyPickerPopoverOptions {
	host: HTMLElement;
	key?: string;
	title: string;
	align?: 'left' | 'right';
	width?: string;
	items: PropertyPickerItem[] | (() => PropertyPickerItem[]);
	getSelected: () => readonly string[];
	maxSelected?: number;
	onToggle: (propKey: string, nextChecked: boolean) => void | Promise<void>;
	onReset?: () => void | Promise<void>;
	isResetDisabled?: () => boolean;
}

/**
 * Shared searchable, scroll-stable property picker popover (used by Tags & Calendar).
 * Uses Curio's native `createAnchoredPopover` and `createEditorialToggle` primitives.
 */
export function openPropertyPickerPopover(opts: PropertyPickerPopoverOptions): { el: HTMLElement; close: () => void } {
	const {
		host, key, title, align = 'left', width = '264px',
		items, getSelected, maxSelected, onToggle, onReset, isResetDisabled,
	} = opts;

	const popHandle = createAnchoredPopover({ host, key, align, width });
	const pop = popHandle.el;
	pop.addClass('bc-prop-picker-pop');

	const head = pop.createDiv('bc-prop-picker-head');
	head.createSpan({ text: title, cls: 'bc-prop-picker-title bc-mono', attr: { 'aria-label': title } });
	const headRight = head.createDiv('bc-prop-picker-head-right');

	const countBadge = maxSelected !== undefined
		? headRight.createSpan({ cls: 'bc-prop-picker-count bc-mono' })
		: null;

	const resetBtn = onReset
		? headRight.createEl('button', {
			type: 'button',
			text: t('hdr_reset'),
			cls: 'bc-btn bc-btn-ghost bc-mono bc-prop-picker-reset',
		})
		: null;

	const searchWrap = pop.createDiv('bc-prop-picker-search-wrap');
	const searchInput = searchWrap.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-prop-picker-search',
		placeholder: t('prop_search_ph'),
	});
	const clearBtn = searchWrap.createEl('button', {
		type: 'button',
		cls: 'bc-prop-picker-clear',
		attr: { 'aria-label': t('dp_clear') },
	});
	createIcon(clearBtn, 'x', 11);
	clearBtn.classList.add('bc-hidden');

	const list = pop.createDiv('bc-prop-picker-list bc-scroll');
	const rowControls = new Map<string, { row: HTMLElement; toggle: HTMLButtonElement }>();
	let currentItems: PropertyPickerItem[] = typeof items === 'function' ? items() : items;

	const syncState = () => {
		const sel = new Set(getSelected());
		if (countBadge && maxSelected !== undefined) {
			countBadge.textContent = `${sel.size}/${maxSelected}`;
			countBadge.dataset.active = String(sel.size > 0);
		}
		if (resetBtn) {
			resetBtn.disabled = isResetDisabled ? isResetDisabled() : false;
		}
		const limitReached = maxSelected !== undefined && sel.size >= maxSelected;
		for (const [k, ctrl] of rowControls.entries()) {
			const isOn = sel.has(k);
			const disabled = limitReached && !isOn;
			ctrl.toggle.disabled = disabled;
			ctrl.row.classList.toggle('is-disabled', disabled);
		}
	};

	const renderList = (preserveScroll: boolean) => {
		const savedTop = preserveScroll ? list.scrollTop : 0;
		list.empty();
		rowControls.clear();

		const q = searchInput.value.trim().toLowerCase();
		const filtered = q
			? currentItems.filter(it =>
				it.key.toLowerCase().includes(q)
				|| (it.label ?? '').toLowerCase().includes(q)
				|| (it.type ?? '').toLowerCase().includes(q),
			)
			: currentItems;

		if (!filtered.length) {
			list.createDiv({ text: '—', cls: 'bc-prop-picker-empty bc-mono' });
			syncState();
			return;
		}

		const sel = new Set(getSelected());
		for (const item of filtered) {
			const label = item.label || item.key;
			const row = list.createDiv('bc-prop-picker-row');
			const lblWrap = row.createDiv('bc-prop-picker-lbl');
			const ico = createIcon(lblWrap, getPropertyTypeIcon({ type: item.type }), 13, 'bc-prop-type-ico');
			ico.classList.add('bc-s-135');
			lblWrap.createSpan({ text: label, cls: 'bc-mono bc-prop-picker-key', attr: { 'aria-label': label } });
			const toggle = createEditorialToggle({
				parent: row,
				checked: sel.has(item.key),
				ariaLabel: label,
				onChange: (nextChecked) => {
					const res = onToggle(item.key, nextChecked);
					syncState();
					if (res && typeof res.then === 'function') {
						void res.then(() => {
							if (pop.isConnected) syncState();
						});
					}
				},
			});
			rowControls.set(item.key, { row, toggle });
		}

		syncState();
		if (preserveScroll) list.scrollTop = savedTop;
	};

	searchInput.addEventListener('input', () => {
		clearBtn.classList.toggle('bc-hidden', !searchInput.value);
		renderList(false);
	});
	clearBtn.onclick = (e) => {
		e.stopPropagation();
		searchInput.value = '';
		clearBtn.classList.add('bc-hidden');
		renderList(false);
		searchInput.focus({ preventScroll: true });
	};
	if (resetBtn && onReset) {
		resetBtn.onclick = async (e) => {
			e.stopPropagation();
			await onReset();
			if (!pop.isConnected) return;
			currentItems = typeof items === 'function' ? items() : items;
			renderList(true);
		};
	}

	renderList(false);
	const win = pop.ownerDocument.defaultView ?? window;
	win.requestAnimationFrame(() => {
		if (searchInput.isConnected) searchInput.focus({ preventScroll: true });
	});

	return popHandle;
}
