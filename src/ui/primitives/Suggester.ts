import { createAnchoredPopover } from './Popover';

export interface EditorialSuggesterOptions {
	input: HTMLInputElement;
	anchor?: HTMLElement;
	getCandidates: () => string[];
	onSelect: (value: string) => void;
	maxItems?: number;
	cacheCandidates?: boolean;
}

/**
 * Reusable Editorial Archive autocomplete suggester backed by `.curio-root` Popover.
 * Shared across Settings (Vault Folder/Tag/Property) and Side Inspector (Space Smart Complete).
 */
export function attachEditorialSuggester(opts: EditorialSuggesterOptions): void {
	const {
		input,
		anchor = input,
		getCandidates,
		onSelect,
		maxItems = 35,
		cacheCandidates = false,
	} = opts;

	let pop: { el: HTMLElement; close: () => void } | null = null;
	let cached: string[] | null = null;
	let blurTimer: number | null = null;
	const win = input.ownerDocument?.defaultView ?? window;

	const clearBlurTimer = () => {
		if (blurTimer !== null) {
			win.clearTimeout(blurTimer);
			blurTimer = null;
		}
	};

	const closeMenu = () => {
		clearBlurTimer();
		pop?.close();
		pop = null;
	};

	const openMenu = () => {
		clearBlurTimer();
		const pool = cacheCandidates ? (cached ?? (cached = getCandidates())) : getCandidates();
		const q = input.value.trim().toLowerCase();
		const matches = (q ? pool.filter(v => v.toLowerCase().includes(q)) : pool).slice(0, maxItems);

		if (!matches.length) {
			closeMenu();
			return;
		}

		if (!pop) {
			pop = createAnchoredPopover({
				host: anchor,
				width: '100%',
				onClose: () => {
					clearBlurTimer();
					pop = null;
				},
			});
		}

		pop.el.empty();
		const list = pop.el.createDiv('bc-dropdown-list bc-scroll');
		for (const val of matches) {
			const item = list.createEl('button', {
				type: 'button',
				text: val,
				cls: 'bc-dropdown-item bc-mono',
			});
			item.dataset.active = String(val === input.value.trim());
			item.addEventListener('mousedown', (e) => {
				e.preventDefault(); // Keep click intact before input blur
				closeMenu();
				onSelect(val);
			});
		}
	};

	input.addEventListener('focus', openMenu);
	input.addEventListener('input', openMenu);
	input.addEventListener('click', (e) => {
		e.stopPropagation();
		openMenu();
	});
	input.addEventListener('blur', (e) => {
		const related = e.relatedTarget as Node | null;
		if (related && pop?.el.contains(related)) return;
		clearBlurTimer();
		blurTimer = win.setTimeout(() => {
			blurTimer = null;
			const active = input.ownerDocument?.activeElement;
			if (active === input || (active && pop?.el.contains(active))) return;
			closeMenu();
		}, 120);
	});
}
