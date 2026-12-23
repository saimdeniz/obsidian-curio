import { safeStr } from '../../core/utils';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createIcon,
} from '../primitives';
import { t } from '../../i18n';

/** Normalizes a property value into a deduplicated, order-preserving string array for multi-select editing. */
export function normalizeMultiSelectValues(raw: unknown): string[] {
	if (raw === null || raw === undefined) return [];
	const items = Array.isArray(raw) ? raw : [raw];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const item of items) {
		const clean = safeStr(item).trim();
		if (!clean) continue;
		const low = clean.toLowerCase();
		if (seen.has(low)) continue;
		seen.add(low);
		out.push(clean);
	}
	return out;
}

/** Toggles a value in/out of a multi-select list (case-insensitive match, order-preserving). */
export function toggleMultiSelectValue(current: string[], value: string): string[] {
	const clean = value.trim();
	if (!clean) return [...current];
	const low = clean.toLowerCase();
	const exists = current.some(v => v.toLowerCase() === low);
	if (exists) {
		return current.filter(v => v.toLowerCase() !== low);
	}
	return [...current, clean];
}

/** Adds a custom value to a multi-select list if not already present (case-insensitive). */
export function addMultiSelectValue(current: string[], value: string): string[] {
	const clean = value.trim();
	if (!clean) return [...current];
	const low = clean.toLowerCase();
	if (current.some(v => v.toLowerCase() === low)) return [...current];
	return [...current, clean];
}

export interface InspectorSelectPopoverParams {
	host: HTMLElement;
	field: string;
	currentVal: unknown;
	isListType: boolean;
	valuePool: Map<string, string[]>;
	valueLabelEl?: HTMLElement;
	writeProp: (key: string, nextValue: unknown, rerenderSelf?: boolean) => Promise<void>;
	renderDrawer: () => void;
}

/**
 * Anchored searchable dropdown popover for Side Inspector Studio View fields.
 * Supports both multi-select `list` properties (checkboxes, live count, custom add, Done/Clear)
 * and single-select text properties.
 */
export function openInspectorSelectPopover(params: InspectorSelectPopoverParams): void {
	const {
		host,
		field,
		currentVal,
		isListType,
		valuePool,
		valueLabelEl,
		writeProp,
		renderDrawer,
	} = params;

	const popKey = `insp-sel-${field}`;
	if (closePopoverForHost(host, popKey)) return;

	if (isListType) {
		let selected = normalizeMultiSelectValues(currentVal);
		let dirty = false;
		const pool: string[] = [...(valuePool.get(field) ?? [])];
		for (const s of selected) {
			if (!pool.some(v => v.toLowerCase() === s.toLowerCase())) pool.unshift(s);
		}

		const syncSlotLabel = () => {
			if (!valueLabelEl) return;
			const txt = selected.join(', ');
			valueLabelEl.setText(txt || '—');
			valueLabelEl.classList.toggle('bc-text-faint', !txt);
		};

		const pop = createAnchoredPopover({
			host,
			key: popKey,
			align: 'left',
			width: '236px',
			onClose: () => {
				if (dirty) renderDrawer();
			},
		});

		const commitList = (nextList: string[]) => {
			selected = nextList;
			dirty = true;
			syncSlotLabel();
			void writeProp(field, nextList, false);
		};

		const searchWrap = pop.el.createDiv('bc-views-search-wrap');
		createIcon(searchWrap, 'search', 12, 'bc-views-search-ico');
		const searchIn = searchWrap.createEl('input', {
			type: 'text',
			cls: 'bc-views-search-in',
			placeholder: t('insp_select_or_type'),
		});

		const listEl = pop.el.createDiv('bc-dropdown-list bc-scroll');
		const foot = pop.el.createDiv('bc-insp-ms-foot');
		const countEl = foot.createSpan('bc-insp-ms-count bc-mono');
		const footActs = foot.createDiv('bc-insp-ms-acts');
		const clrBtn = footActs.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono',
			text: t('dp_clear'),
		});
		const doneBtn = footActs.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-accent bc-mono',
			text: t('done'),
		});

		const drawOpts = () => {
			listEl.empty();
			const q = searchIn.value.trim().toLowerCase();
			const filtered = q ? pool.filter(v => v.toLowerCase().includes(q)) : pool;
			const selectedLow = new Set(selected.map(v => v.toLowerCase()));

			for (const opt of filtered) {
				const active = selectedLow.has(opt.toLowerCase());
				const item = listEl.createEl('button', {
					type: 'button',
					cls: 'bc-dropdown-item bc-insp-ms-item',
				});
				item.dataset.active = String(active);
				item.createSpan({ text: opt, cls: 'bc-ellipsis' });
				createIcon(item, active ? 'check-square' : 'square', 13, 'bc-insp-ms-ck');
				item.onclick = () => {
					commitList(toggleMultiSelectValue(selected, opt));
					drawOpts();
				};
			}

			if (q && !pool.some(v => v.toLowerCase() === q)) {
				const rawCustom = searchIn.value.trim();
				const customBtn = listEl.createEl('button', {
					type: 'button',
					cls: 'bc-dropdown-item bc-mono',
					text: `+ "${rawCustom}"`,
				});
				customBtn.onclick = () => {
					if (!pool.some(v => v.toLowerCase() === q)) pool.unshift(rawCustom);
					commitList(addMultiSelectValue(selected, rawCustom));
					searchIn.value = '';
					drawOpts();
				};
			}

			countEl.setText(t('insp_selected_count', { n: selected.length }));
			clrBtn.classList.toggle('bc-hidden', selected.length === 0);
		};

		clrBtn.onclick = () => {
			commitList([]);
			drawOpts();
		};
		doneBtn.onclick = () => pop.close();

		searchIn.addEventListener('input', drawOpts);
		searchIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && searchIn.value.trim()) {
				e.preventDefault();
				const rawCustom = searchIn.value.trim();
				const qLow = rawCustom.toLowerCase();
				const exactPool = pool.find(v => v.toLowerCase() === qLow);
				if (exactPool) {
					commitList(toggleMultiSelectValue(selected, exactPool));
				} else {
					pool.unshift(rawCustom);
					commitList(addMultiSelectValue(selected, rawCustom));
				}
				searchIn.value = '';
				drawOpts();
			}
		});
		drawOpts();
		searchIn.focus();
		return;
	}

	const pop = createAnchoredPopover({ host, key: popKey, align: 'left', width: '220px' });
	const pool = valuePool.get(field) ?? [];
	const curText = Array.isArray(currentVal) ? safeStr(currentVal[0]).trim() : safeStr(currentVal).trim();

	const commitChoice = (nextText: string) => {
		pop.close();
		const clean = nextText.trim();
		void writeProp(field, clean);
	};

	const searchWrap = pop.el.createDiv('bc-views-search-wrap');
	createIcon(searchWrap, 'search', 12, 'bc-views-search-ico');
	const searchIn = searchWrap.createEl('input', {
		type: 'text',
		cls: 'bc-views-search-in',
		placeholder: t('insp_select_or_type'),
	});

	const listEl = pop.el.createDiv('bc-dropdown-list bc-scroll');
	const drawOpts = () => {
		listEl.empty();
		const q = searchIn.value.trim().toLowerCase();
		const filtered = q ? pool.filter(v => v.toLowerCase().includes(q)) : pool;

		for (const opt of filtered) {
			const item = listEl.createEl('button', {
				type: 'button',
				cls: 'bc-dropdown-item',
				text: opt,
			});
			item.dataset.active = String(opt === curText);
			item.onclick = () => commitChoice(opt);
		}

		if (q && !pool.some(v => v.toLowerCase() === q)) {
			const customBtn = listEl.createEl('button', {
				type: 'button',
				cls: 'bc-dropdown-item bc-mono',
				text: `+ "${searchIn.value.trim()}"`,
			});
			customBtn.onclick = () => commitChoice(searchIn.value.trim());
		}

		if (curText) {
			const clrBtn = listEl.createEl('button', {
				type: 'button',
				cls: 'bc-dropdown-item bc-mono bc-text-faint',
				text: t('dp_clear'),
			});
			clrBtn.onclick = () => commitChoice('');
		}
	};

	searchIn.addEventListener('input', drawOpts);
	searchIn.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && searchIn.value.trim()) {
			e.preventDefault();
			commitChoice(searchIn.value.trim());
		}
	});
	drawOpts();
	searchIn.focus();
}
