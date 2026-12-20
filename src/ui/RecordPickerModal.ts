import type { SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { FormulaEngine } from '../core/FormulaEngine';
import { createIcon } from './primitives';
import { t } from '../i18n';

export interface RecordPickerModalOptions {
	studioRoot: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	title: string;
	subtitle?: string;
	/** Primary candidate records (e.g. year-eligible records for Awards, or full Space records for Lists). */
	records: VaultRecord[];
	/** Optional full Space records pool unlocked when user toggles "Show all years". */
	fallbackAllRecords?: VaultRecord[];
	fallbackToggleLabel?: string;
	/** File paths to exclude (e.g. items already in the static list). */
	excludePaths?: Set<string>;
	/** Currently selected path (shows "Remove current entry" button when supplied). */
	currentPath?: string;
	onSelect: (rec: VaultRecord) => void | Promise<void>;
	onRemove?: () => void | Promise<void>;
}

/**
 * Shared Backloggd-inspired 6-Column Visual Poster Picker Modal:
 * Reused cleanly by BOTH Awards (picking Main/Category Winners) and Lists (+ Add Item).
 */
export function openRecordPickerModal(opts: RecordPickerModalOptions): void {
	const {
		studioRoot,
		space,
		spaceIndex,
		title,
		subtitle,
		records,
		fallbackAllRecords,
		fallbackToggleLabel,
		excludePaths,
		currentPath,
		onSelect,
		onRemove,
	} = opts;

	const coverKey = space.roles.coverImage;
	const backdrop = studioRoot.createDiv('bc-rec-picker-backdrop bc-modal-overlay');
	const modal = backdrop.createDiv('bc-rec-picker-modal');

	const close = () => {
		doc.removeEventListener('keydown', onKey);
		backdrop.remove();
	};
	const doc = studioRoot.ownerDocument;
	const onKey = (e: KeyboardEvent) => {
		if (!backdrop.isConnected) {
			doc.removeEventListener('keydown', onKey);
			return;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
		}
	};
	doc.addEventListener('keydown', onKey);
	backdrop.addEventListener('click', (e) => {
		if (e.target === backdrop) close();
	});

	// Header
	const head = modal.createDiv('bc-rec-picker-head');
	head.createDiv({ text: title, cls: 'bc-rec-picker-title' });
	const closeBtn = head.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': t('cancel') } });
	createIcon(closeBtn, 'x', 14);
	closeBtn.onclick = close;

	let showAll = records.length === 0 && Boolean(fallbackAllRecords?.length);

	if (subtitle || (fallbackAllRecords && fallbackAllRecords.length > records.length)) {
		const subRow = modal.createDiv('bc-rec-picker-sub');
		subRow.createSpan({ text: subtitle ?? '' });
		if (fallbackAllRecords && fallbackAllRecords.length > 0 && fallbackToggleLabel) {
			const lbl = subRow.createEl('label', { cls: 'bc-rec-picker-chk bc-mono' });
			const chk = lbl.createEl('input', { type: 'checkbox' });
			chk.checked = showAll;
			lbl.createSpan({ text: fallbackToggleLabel });
			chk.onchange = () => {
				showAll = chk.checked;
				paintGrid();
			};
		}
	}

	// Search input
	const searchWrap = modal.createDiv('bc-rec-picker-search-wrap');
	createIcon(searchWrap, 'search', 14, 'bc-rec-picker-search-ico');
	const searchIn = searchWrap.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-rec-picker-search',
		placeholder: t('base_search'),
	});

	const scrollHost = modal.createDiv('bc-rec-picker-scroll bc-scroll');
	const gridHost = scrollHost.createDiv('bc-rec-picker-grid');

	const paintGrid = () => {
		gridHost.empty();
		const q = searchIn.value.trim().toLowerCase();
		const pool = showAll && fallbackAllRecords ? fallbackAllRecords : records;
		const filtered = pool
			.filter(r => !excludePaths?.has(r.filePath))
			.filter(r => !q || r.title.toLowerCase().includes(q))
			.slice(0, 72);

		if (!filtered.length) {
			gridHost.createDiv({ text: t('empty_records'), cls: 'bc-rec-picker-empty bc-mono' });
			return;
		}

		for (const rec of filtered) {
			const card = gridHost.createDiv({
				cls: `bc-rec-picker-card${rec.filePath === currentPath ? ' is-current' : ''}`,
				attr: { role: 'button', tabindex: '0', title: rec.title },
			});
			const media = card.createDiv('bc-rec-picker-media');
			const rawImg = coverKey ? FormulaEngine.getRecordValue(rec, coverKey, space.formulas) : null;
			const src = rawImg ? spaceIndex.resolveImageSrc(rawImg) : null;
			if (src) {
				media.createEl('img', { attr: { src, alt: rec.title, loading: 'lazy', decoding: 'async' } });
			} else {
				media.createDiv({ text: rec.title.slice(0, 2).toUpperCase(), cls: 'bc-rec-picker-ph bc-display' });
			}
			card.createDiv({ text: rec.title, cls: 'bc-rec-picker-lbl' });
			const choose = () => {
				close();
				void onSelect(rec);
			};
			card.onclick = choose;
			card.onkeydown = (ev) => {
				if (ev.key === 'Enter' || ev.key === ' ') {
					ev.preventDefault();
					choose();
				}
			};
		}
	};

	searchIn.addEventListener('input', paintGrid);
	paintGrid();

	// Footer
	const foot = modal.createDiv('bc-rec-picker-foot');
	if (currentPath && onRemove) {
		const rmBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-danger bc-mono', text: t('aw_remove_pick') });
		rmBtn.onclick = () => {
			close();
			void onRemove();
		};
	} else {
		foot.createSpan();
	}
	const cancelBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-mono', text: t('cancel') });
	cancelBtn.onclick = close;

	searchIn.focus();
}
