import { createIcon, setButtonContent } from '../../ui/primitives';
import { t } from '../../i18n';

export interface BasesSearchControlOptions {
	toolbarRight: HTMLElement;
	searchRowHost: HTMLElement;
	initialQuery: string;
	initialOpen: boolean;
	placeholder?: string;
	onQueryChange: (query: string) => void;
	onOpenChange: (open: boolean) => void;
}

export interface BasesSearchControlHandle {
	openAndFocus: () => void;
	syncState: (query: string, open: boolean) => void;
}

/**
 * Shared Obsidian Bases-style Search toggle button + inline borderless Find row.
 * Used identically by Library (`RecordsPane`) and Addon views (`CollectionViewHost`).
 */
export function mountBasesSearchControl(opts: BasesSearchControlOptions): BasesSearchControlHandle {
	let isOpen = opts.initialOpen || opts.initialQuery.length > 0;
	let currentQuery = opts.initialQuery;

	const toggleBtn = opts.toolbarRight.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-tb-signal-btn',
	});
	setButtonContent(toggleBtn, 'search', t('base_search_btn'), 14);

	opts.searchRowHost.dataset.curioSearchHost = 'true';
	const row = opts.searchRowHost.createDiv('bc-bases-search-row');
	createIcon(row, 'search', 14, 'bc-bases-find-icon');

	const placeholderText = opts.placeholder ?? t('base_search');
	const input = row.createEl('input', {
		type: 'text',
		cls: 'bc-bases-find-input',
		placeholder: placeholderText,
		attr: { 'aria-label': placeholderText },
	});
	input.value = currentQuery;

	const clearBtn = row.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-bases-find-clear',
		attr: { 'aria-label': t('base_clear_search') },
	});
	createIcon(clearBtn, 'x', 13);

	const applyVisualState = () => {
		const hasQuery = currentQuery.trim().length > 0;
		const visible = isOpen || hasQuery;
		row.classList.toggle('bc-hidden', !visible);
		clearBtn.classList.toggle('bc-hidden', !hasQuery);
		toggleBtn.dataset.signal = String(visible);
	};

	const openAndFocus = () => {
		isOpen = true;
		opts.onOpenChange(true);
		applyVisualState();
		input.focus();
		input.select();
	};

	toggleBtn.onclick = () => {
		if (isOpen && currentQuery.trim().length === 0) {
			isOpen = false;
			opts.onOpenChange(false);
			applyVisualState();
			return;
		}
		openAndFocus();
	};

	clearBtn.onclick = () => {
		currentQuery = '';
		input.value = '';
		opts.onQueryChange('');
		applyVisualState();
		input.focus();
	};

	input.addEventListener('input', () => {
		currentQuery = input.value;
		applyVisualState();
		opts.onQueryChange(currentQuery);
	});

	input.addEventListener('keydown', (e) => {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		if (input.value.length > 0) {
			currentQuery = '';
			input.value = '';
			opts.onQueryChange('');
			applyVisualState();
		} else {
			isOpen = false;
			opts.onOpenChange(false);
			applyVisualState();
			input.blur();
		}
	});

	opts.searchRowHost.addEventListener('curio:focus-search', () => {
		openAndFocus();
	});

	applyVisualState();

	return {
		openAndFocus,
		syncState: (query: string, open: boolean) => {
			currentQuery = query;
			isOpen = open || query.length > 0;
			if (input.value !== query) input.value = query;
			applyVisualState();
		},
	};
}
