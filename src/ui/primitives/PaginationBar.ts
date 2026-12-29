import { formatLocaleNumber, t } from '../../i18n';
import { createIcon } from './Icon';

export interface PaginationBarParams {
	parent: HTMLElement;
	currentPage: number;
	totalItems: number;
	pageSize: number;
	onPageChange: (page: number) => void;
}

type PageToken = number | 'ellipsis';

function buildPageTokens(currentPage: number, totalPages: number): PageToken[] {
	if (totalPages <= 7) {
		return Array.from({ length: totalPages }, (_, i) => i + 1);
	}
	if (currentPage <= 4) {
		return [1, 2, 3, 4, 5, 'ellipsis', totalPages];
	}
	if (currentPage >= totalPages - 3) {
		return [1, 'ellipsis', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
	}
	return [1, 'ellipsis', currentPage - 1, currentPage, currentPage + 1, 'ellipsis', totalPages];
}

/**
 * Renders the bottom editorial pagination bar (`Showing X–Y of Z` + `< 1 2 3 … N >`).
 * Shared across Library (`RecordsPane`), History (`DiaryPane`), and Notes (`NotesPane`).
 */
export function renderPaginationBar(params: PaginationBarParams): void {
	const { parent, currentPage, totalItems, pageSize, onPageChange } = params;
	if (totalItems <= 0) return;

	const safeSize = Math.max(1, Math.floor(pageSize || 48));
	const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
	if (totalPages <= 1) return;

	const safePage = Math.min(totalPages, Math.max(1, Math.floor(currentPage || 1)));
	const start = (safePage - 1) * safeSize + 1;
	const end = Math.min(totalItems, safePage * safeSize);

	const bar = parent.createDiv('bc-pagination-bar');
	bar.setAttribute('role', 'navigation');
	bar.setAttribute('aria-label', t('set_list_nav_page'));

	bar.createSpan({
		cls: 'bc-pagination-meta bc-mono',
		text: t('page_showing', {
			start: formatLocaleNumber(start),
			end: formatLocaleNumber(end),
			total: formatLocaleNumber(totalItems),
		}),
	});

	const controls = bar.createDiv('bc-pagination-controls');

	const prevBtn = controls.createEl('button', {
		type: 'button',
		cls: 'bc-page-btn bc-page-nav',
		attr: {
			'aria-label': t('inspector_prev'),
		},
	});
	createIcon(prevBtn, 'chevron-left', 14);
	prevBtn.disabled = safePage <= 1;
	prevBtn.addEventListener('click', () => {
		if (safePage > 1) onPageChange(safePage - 1);
	});

	const tokens = buildPageTokens(safePage, totalPages);
	for (const tok of tokens) {
		if (tok === 'ellipsis') {
			controls.createSpan({ cls: 'bc-page-ellipsis bc-mono', text: '…' });
			continue;
		}
		const isActive = tok === safePage;
		const pageBtn = controls.createEl('button', {
			type: 'button',
			cls: `bc-page-btn bc-mono${isActive ? ' is-active' : ''}`,
			text: formatLocaleNumber(tok),
		});
		if (isActive) {
			pageBtn.setAttribute('aria-current', 'page');
		}
		pageBtn.addEventListener('click', () => {
			if (tok !== safePage) onPageChange(tok);
		});
	}

	const nextBtn = controls.createEl('button', {
		type: 'button',
		cls: 'bc-page-btn bc-page-nav',
		attr: {
			'aria-label': t('inspector_next'),
		},
	});
	createIcon(nextBtn, 'chevron-right', 14);
	nextBtn.disabled = safePage >= totalPages;
	nextBtn.addEventListener('click', () => {
		if (safePage < totalPages) onPageChange(safePage + 1);
	});
}
