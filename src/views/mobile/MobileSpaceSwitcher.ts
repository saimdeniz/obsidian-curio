import { DEFAULT_SPACE_ICON, type SpaceConfig } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { createIcon } from '../../ui/primitives';
import { formatLocaleNumber, t } from '../../i18n';

export interface MobileSpaceSwitcherRenderParams {
	spaces: SpaceConfig[];
	activeSpace: SpaceConfig | null;
	spaceIndex: SpaceIndex;
	onSelectSpace: (spaceId: string) => void;
}

const SEARCH_THRESHOLD = 5;

/**
 * Linear / Notion-style collapsible single-row Workspace Switcher for the Mobile Navigation Drawer.
 * - Collapsed: compact single row (`● Space · 2,971 ⌄`) so all Views remain visible without scrolling.
 * - Expanded: inline accordion list with accent dot, Space name, live note count, and active checkmark.
 * - Automatically displays a live search input when the user has > 5 Spaces.
 */
export class MobileSpaceSwitcher {
	private rootEl: HTMLElement;
	private triggerEl: HTMLButtonElement | null = null;
	private listEl: HTMLElement | null = null;
	private searchInputEl: HTMLInputElement | null = null;
	private searchClearBtn: HTMLButtonElement | null = null;

	private expanded = false;
	private searchQuery = '';
	private lastParams: MobileSpaceSwitcherRenderParams | null = null;

	constructor(parent: HTMLElement) {
		this.rootEl = parent.createDiv('bc-mob-space-sw');
		this.rootEl.dataset.expanded = 'false';
	}

	isExpanded(): boolean {
		return this.expanded;
	}

	collapse(): void {
		const hadQuery = this.searchQuery.length > 0;
		this.searchQuery = '';
		if (this.searchInputEl) this.searchInputEl.value = '';
		if (this.searchClearBtn) this.searchClearBtn.classList.add('bc-hidden');
		this.setExpanded(false);
		if (hadQuery && this.lastParams) {
			this.paintSpaceList(this.lastParams);
		}
	}

	render(params: MobileSpaceSwitcherRenderParams): void {
		this.lastParams = params;
		this.rootEl.empty();
		this.triggerEl = null;
		this.listEl = null;
		this.searchInputEl = null;
		this.searchClearBtn = null;

		const { spaces, activeSpace, spaceIndex } = params;
		if (spaces.length === 0) {
			this.expanded = false;
			this.rootEl.dataset.expanded = 'false';
			this.rootEl.classList.add('bc-hidden');
			return;
		}
		this.rootEl.classList.remove('bc-hidden');

		const isSingle = spaces.length <= 1;
		if (isSingle) {
			this.expanded = false;
		}
		this.rootEl.dataset.expanded = String(this.expanded);
		this.rootEl.dataset.single = String(isSingle);

		const currentSpace = activeSpace ?? spaces[0];
		const currentCount = spaceIndex.getBaseRecords(currentSpace).length;

		// ── Collapsed Single-Row Trigger (`● Games · 2,971 ⌄`) ─────────────
		const trigger = this.rootEl.createEl('button', {
			type: 'button',
			cls: 'bc-mob-space-trigger',
			attr: {
				'aria-expanded': String(this.expanded),
				'aria-label': `${t('mob_flyout_spaces')}: ${currentSpace.name}`,
			},
		});
		if (isSingle) {
			trigger.disabled = true;
		}
		this.triggerEl = trigger;

		const trigLeft = trigger.createSpan('bc-mob-space-trigger-l');
		const trigIco = trigLeft.createSpan('bc-space-picker-ico');
		createIcon(trigIco, currentSpace.icon || DEFAULT_SPACE_ICON, 14);
		trigLeft.createSpan({ text: currentSpace.name, cls: 'bc-mob-space-trigger-name' });
		trigLeft.createSpan({
			text: `· ${formatLocaleNumber(currentCount)}`,
			cls: 'bc-mob-space-trigger-cnt bc-mono',
		});

		if (!isSingle) {
			const chevWrap = trigger.createSpan('bc-mob-space-chev');
			createIcon(chevWrap, 'chevron-down', 15);
			trigger.onclick = () => {
				this.setExpanded(!this.expanded);
			};
		}

		// ── Expandable Inline Accordion Panel ──────────────────────────────
		if (!isSingle) {
			const panelOuter = this.rootEl.createDiv('bc-mob-space-panel-outer');
			const panelInner = panelOuter.createDiv('bc-mob-space-panel');

			if (spaces.length > SEARCH_THRESHOLD) {
				const searchWrap = panelInner.createDiv('bc-mob-space-search-wrap');
				const searchIco = searchWrap.createSpan('bc-mob-space-search-ico');
				createIcon(searchIco, 'search', 13);

				const searchIn = searchWrap.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mob-space-search-in',
					placeholder: t('base_search'),
					value: this.searchQuery,
					attr: { 'aria-label': t('base_search') },
				});
				this.searchInputEl = searchIn;

				const clearBtn = searchWrap.createEl('button', {
					type: 'button',
					cls: 'bc-mob-space-search-clear',
					attr: { 'aria-label': t('base_clear_search') },
				});
				createIcon(clearBtn, 'x', 12);
				clearBtn.classList.toggle('bc-hidden', !this.searchQuery);
				this.searchClearBtn = clearBtn;

				clearBtn.onclick = () => {
					this.searchQuery = '';
					searchIn.value = '';
					clearBtn.classList.add('bc-hidden');
					if (this.lastParams) this.paintSpaceList(this.lastParams);
					searchIn.focus();
				};

				searchIn.addEventListener('input', () => {
					this.searchQuery = searchIn.value;
					clearBtn.classList.toggle('bc-hidden', !this.searchQuery);
					if (this.lastParams) this.paintSpaceList(this.lastParams);
				});

				searchIn.addEventListener('keydown', (e: KeyboardEvent) => {
					if (e.key !== 'Escape') return;
					e.preventDefault();
					e.stopPropagation();
					if (this.searchQuery.length > 0) {
						this.searchQuery = '';
						searchIn.value = '';
						clearBtn.classList.add('bc-hidden');
						if (this.lastParams) this.paintSpaceList(this.lastParams);
					} else {
						this.setExpanded(false);
					}
				});
			}

			this.listEl = panelInner.createDiv('bc-mob-space-list bc-scroll');
			this.paintSpaceList(params);
		}
	}

	private setExpanded(next: boolean): void {
		if (this.expanded === next) return;
		this.expanded = next;
		this.rootEl.dataset.expanded = String(next);
		if (this.triggerEl) {
			this.triggerEl.setAttribute('aria-expanded', String(next));
		}
		if (!next && this.searchQuery.length > 0) {
			this.searchQuery = '';
			if (this.searchInputEl) this.searchInputEl.value = '';
			if (this.searchClearBtn) this.searchClearBtn.classList.add('bc-hidden');
			if (this.lastParams) this.paintSpaceList(this.lastParams);
		}
	}

	private paintSpaceList(params: MobileSpaceSwitcherRenderParams): void {
		const listEl = this.listEl;
		if (!listEl) return;
		listEl.empty();

		const { spaces, activeSpace, spaceIndex, onSelectSpace } = params;
		const q = this.searchQuery.trim().toLowerCase();
		const filtered = q
			? spaces.filter((sp) => sp.name.toLowerCase().includes(q))
			: spaces;

		if (filtered.length === 0) {
			listEl.createDiv({ text: t('empty_records'), cls: 'bc-mob-space-empty bc-mono' });
			return;
		}

		for (const sp of filtered) {
			const cnt = spaceIndex.getBaseRecords(sp).length;
			const isCurrent = activeSpace?.id === sp.id;
			const opt = listEl.createEl('button', {
				type: 'button',
				cls: 'bc-mob-space-opt',
			});
			opt.dataset.active = String(isCurrent);
			createIcon(
				opt,
				sp.icon || DEFAULT_SPACE_ICON,
				14,
				isCurrent ? 'bc-space-picker-ico' : 'bc-s-136',
			);
			opt.createSpan({ text: sp.name, cls: 'bc-mob-space-opt-name' });
			opt.createSpan({ text: formatLocaleNumber(cnt), cls: 'bc-mob-space-opt-cnt bc-mono' });

			const checkSlot = opt.createSpan('bc-mob-space-opt-check');
			if (isCurrent) {
				createIcon(checkSlot, 'check', 14);
			}

			opt.onclick = () => {
				this.collapse();
				if (!isCurrent) {
					onSelectSpace(sp.id);
				}
			};
		}
	}

	destroy(): void {
		this.rootEl.remove();
		this.triggerEl = null;
		this.listEl = null;
		this.searchInputEl = null;
		this.searchClearBtn = null;
		this.lastParams = null;
	}
}
