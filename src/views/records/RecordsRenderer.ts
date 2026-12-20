import { Notice } from 'obsidian';
import type { NumberFormatConfig, PropertyDescriptor, PropertyType, SavedBaseView, SpaceConfig, TableSummaryType, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { beaconExtensions } from '../../core/ExtensionRegistry';
import { QueryEngine, isValueEmpty } from '../../core/QueryEngine';
import { safeStr } from '../../core/utils';
import { renderCoverStudioOverlays } from '../../core/CoverStudio';
import { formatScaledNumber, resolvePropertyFormat } from '../../core/NumberFormat';
import { toNumber } from '../../core/DateUtils';
import { attachBatchLoader, attachEditorialSuggester, closePopoverForHost, createAnchoredPopover, createIcon, openEditorialDatePicker } from '../../ui/primitives';
import { t, type I18nKey } from '../../i18n';

const RECORDS_BATCH_SIZE = 60;
const BLOCKED_FIELDS = new Set(['__proto__', 'constructor', 'prototype']);

export function isWritableField(field: string): boolean {
	if (typeof field !== 'string') return false;
	const f = field.trim();
	return Boolean(f) && !f.startsWith('file.') && !f.startsWith('formula.') && !BLOCKED_FIELDS.has(f) && !beaconExtensions.isAddonFieldKey(f);
}

function isValidIsoDate(raw: string): boolean {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(raw);
	if (!m) return false;
	const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
	if (mo < 1 || mo > 12 || d < 1) return false;
	const dt = new Date(Date.UTC(y, mo - 1, d));
	return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function parseCellInput(
	raw: string,
	propType: PropertyType | 'unknown' = 'text',
): { ok: true; value: unknown } | { ok: false } {
	const trimmed = (raw ?? '').trim();
	switch (propType) {
		case 'number': {
			if (!trimmed) return { ok: true, value: undefined };
			const n = Number(trimmed);
			return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
		}
		case 'boolean': {
			if (!trimmed) return { ok: true, value: undefined };
			const lower = trimmed.toLowerCase();
			if (lower === 'true' || lower === '1' || lower === 'yes') return { ok: true, value: true };
			if (lower === 'false' || lower === '0' || lower === 'no') return { ok: true, value: false };
			return { ok: false };
		}
		case 'date':
			if (!trimmed) return { ok: true, value: undefined };
			return isValidIsoDate(trimmed) ? { ok: true, value: trimmed } : { ok: false };
		case 'list': {
			const seen = new Set<string>();
			const out: string[] = [];
			for (const part of trimmed.split(',')) {
				const p = part.trim();
				if (p && !seen.has(p)) { seen.add(p); out.push(p); }
			}
			return { ok: true, value: out };
		}
		default:
			return { ok: true, value: trimmed ? trimmed : undefined };
	}
}

const SUMMARY_OPTIONS: readonly { type: TableSummaryType; key: I18nKey }[] = [
	{ type: 'none',   key: 'sum_none' },
	{ type: 'count',  key: 'sum_count' },
	{ type: 'sum',    key: 'sum_sum' },
	{ type: 'avg',    key: 'sum_avg' },
	{ type: 'min',    key: 'sum_min' },
	{ type: 'max',    key: 'sum_max' },
	{ type: 'filled', key: 'sum_filled' },
	{ type: 'empty',  key: 'sum_empty' },
];

export interface RecordsRenderParams {
	parent: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	allSorted: VaultRecord[];
	schema: PropertyDescriptor[];
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	registerObserver: (obs: IntersectionObserver) => void;
	onUpdateSummary?: (prop: string, type: TableSummaryType | 'none') => void;
	onToggleColumnSort?: (prop: string) => void;
	onInlineEdit?: (item: VaultRecord, field: string, nextValue: unknown) => Promise<void>;
	schemaTypes?: Map<string, PropertyType>;
	/** Unfiltered Space records used to build inline-edit autocomplete pools (falls back to `allSorted`). */
	baseRecords?: VaultRecord[];
}

const SUGGEST_POOL_CAP = 1500;

function collectFieldValuePool(records: VaultRecord[], field: string, formulas: SpaceConfig['formulas']): string[] {
	const seen = new Set<string>();
	const add = (v: unknown) => {
		if (v === undefined || v === null || typeof v === 'object' || typeof v === 'boolean') return;
		const s = safeStr(v).trim();
		if (s && seen.size < SUGGEST_POOL_CAP) seen.add(s);
	};
	for (const rec of records) {
		const raw = FormulaEngine.getRecordValue(rec, field, formulas);
		if (Array.isArray(raw)) raw.forEach(add);
		else add(raw);
		if (seen.size >= SUGGEST_POOL_CAP) break;
	}
	return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

function formatInputPrefill(raw: unknown, propType: PropertyType): string {
	if (raw === undefined || raw === null) return '';
	if (propType === 'list' || Array.isArray(raw)) {
		return Array.isArray(raw)
			? raw.map(v => safeStr(v).trim()).filter(Boolean).join(', ')
			: safeStr(raw);
	}
	if (propType === 'date') {
		const s = safeStr(raw).trim();
		const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
		return m ? m[1] : s;
	}
	return safeStr(raw);
}

function areCellValuesEqual(prev: unknown, next: unknown, propType: PropertyType): boolean {
	if (propType === 'list') {
		const a = Array.isArray(prev) ? prev.map(v => String(v ?? '').trim()).filter(Boolean) : (isValueEmpty(prev) ? [] : [String(prev).trim()].filter(Boolean));
		const b = Array.isArray(next) ? next.map(v => String(v ?? '').trim()).filter(Boolean) : [];
		if (a.length !== b.length) return false;
		return a.every((v, idx) => v === b[idx]);
	}
	const prevEmpty = prev === undefined || prev === null || prev === '';
	const nextEmpty = next === undefined || next === null || next === '';
	if (prevEmpty && nextEmpty) return true;
	return prev === next;
}

export function formatRecordCellValue(raw: unknown, fmt?: NumberFormatConfig): string {
	if (isValueEmpty(raw)) return '—';
	if (Array.isArray(raw)) return raw.map(v => String(v ?? '')).join(', ');
	if (typeof raw === 'boolean') return raw ? t('inspector_yes') : t('inspector_no');
	if (fmt && (fmt.mode !== 'raw' || fmt.unit)) {
		const n = toNumber(raw, NaN);
		if (!isNaN(n)) return formatScaledNumber(n, fmt);
	}
	return String(raw);
}

/** Progressive-batched Editorial Cards Grid renderer (uses shared BatchLoader). */
export function renderCardsGrid(params: {
	parent: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	registerObserver: (obs: IntersectionObserver) => void;
}): void {
	const {
		parent,
		space,
		view,
		items,
		allSorted,
		spaceIndex,
		onOpenInspector,
		registerObserver,
	} = params;

	const grid = parent.createDiv('bc-cards-grid');
	const imgProp = view.imageProperty;

	attachBatchLoader({
		parent,
		total: items.length,
		batchSize: RECORDS_BATCH_SIZE,
		rootMargin: '420px',
		registerObserver,
		onRenderBatch: (start, end) => {
			const frag = createFragment();
			for (let i = start; i < end; i++) {
				const rec = items[i];
				const card = createEl('article');
				card.className = 'bc-card';
				card.onclick = () => onOpenInspector(space, allSorted, rec.filePath);

				if (imgProp) {
					const rawImg = FormulaEngine.getRecordValue(rec, imgProp, space.formulas);
					const src = spaceIndex.resolveImageSrc(rawImg);
					if (src) {
						const media = createDiv();
						media.className = 'bc-card-media';
						const img = createEl('img');
						img.src = src;
						img.loading = 'lazy';
						img.decoding = 'async';
						media.appendChild(img);
						renderCoverStudioOverlays(media, rec, space, spaceIndex);
						card.appendChild(media);
					}
				}

				const body = createDiv();
				body.className = 'bc-card-body';
				const titleEl = createDiv();
				titleEl.className = 'bc-card-title';
				titleEl.textContent = rec.title;
				titleEl.title = rec.title;
				body.appendChild(titleEl);

				const visibleKeys = view.visibleProperties.filter(pk => pk !== 'title');
				if (visibleKeys.length > 0) {
					const propsEl = createDiv();
					propsEl.className = 'bc-card-props';
					let addedProps = 0;
					for (const pk of visibleKeys) {
						const raw = FormulaEngine.getRecordValue(rec, pk, space.formulas);
						const formatted = formatRecordCellValue(raw, resolvePropertyFormat(space, pk));
						if (!formatted || formatted === '—') continue;
						const row = createDiv();
						row.className = 'bc-card-prop-row';

						const kEl = createSpan();
						kEl.className = 'bc-card-prop-k';
						kEl.textContent = pk;

						const vEl = createSpan();
						vEl.className = pk.startsWith('formula.')
							? 'bc-card-prop-v bc-mono is-formula'
							: 'bc-card-prop-v';
						vEl.textContent = formatted;
						vEl.title = formatted;

						row.appendChild(kEl);
						row.appendChild(vEl);
						propsEl.appendChild(row);
						addedProps++;
					}
					if (addedProps > 0) body.appendChild(propsEl);
				}
				card.appendChild(body);
				frag.appendChild(card);
			}
			grid.appendChild(frag);
		},
	});
}

/** Progressive-batched Editorial Ruled Table + Interactive Obsidian Bases Summaries Footer. */
export function renderRuledTable(params: RecordsRenderParams): void {
	const {
		parent,
		space,
		view,
		items,
		allSorted,
		schema,
		onOpenInspector,
		registerObserver,
		onUpdateSummary,
		onToggleColumnSort,
		onInlineEdit,
		schemaTypes,
		baseRecords,
	} = params;

	const doc = parent.ownerDocument;
	const win = doc.defaultView ?? window;
	const valuePools = new Map<string, string[]>();
	const getValuePool = (field: string): string[] => {
		let pool = valuePools.get(field);
		if (!pool) {
			pool = collectFieldValuePool(baseRecords ?? allSorted, field, space.formulas);
			valuePools.set(field, pool);
		}
		return pool;
	};
	const wrap = parent.createDiv('bc-table-wrap bc-scroll');
	const table = wrap.createEl('table', { cls: 'bc-table' });
	const cols = ['__title__', ...view.visibleProperties.filter(p => p !== 'title')];

	const primarySort = view.sorts[0];
	const thead = table.createEl('thead');
	const hRow = thead.createEl('tr');
	for (const c of cols) {
		const colLabel = c === '__title__' ? t('rec_col_title') : c;
		const sortKey = c === '__title__' ? 'file.name' : c;
		const isSorted = Boolean(primarySort && primarySort.property === sortKey);
		const sortDir = isSorted && primarySort ? primarySort.direction : null;
		const th = hRow.createEl('th');

		if (onToggleColumnSort) {
			th.addClass('bc-th-sortable');
			th.setAttribute('aria-sort', isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
			const hint = t('rec_sort_col_hint', { col: colLabel });
			const sortBtn = th.createEl('button', {
				type: 'button',
				cls: 'bc-th-sort-btn',
				attr: { 'aria-label': hint },
			});
			sortBtn.dataset.sorted = String(isSorted);
			if (sortDir) sortBtn.dataset.dir = sortDir;
			sortBtn.createSpan({ text: colLabel, cls: 'bc-th-sort-label' });
			if (isSorted) {
				createIcon(sortBtn, sortDir === 'desc' ? 'arrow-down' : 'arrow-up', 13, 'bc-th-sort-icon is-active');
			} else {
				createIcon(sortBtn, 'arrow-up-down', 13, 'bc-th-sort-icon is-idle');
			}
			sortBtn.onclick = () => onToggleColumnSort(sortKey);
		} else {
			th.setText(colLabel);
		}
	}

	const tbody = table.createEl('tbody');

	// Ruled Interactive Summaries Footer
	const tfoot = table.createEl('tfoot');
	const fRow = tfoot.createEl('tr');
	for (const c of cols) {
		if (c === '__title__') {
			fRow.createEl('td', { text: t('sum_rows', { count: items.length }) });
		} else {
			const desc = schema.find(p => p.key === c);
			const summaryType: TableSummaryType = view.summaries?.[c] ?? (desc?.type === 'number' ? 'sum' : 'none');
			const val = QueryEngine.computeSummary(items, c, summaryType, space.formulas);
			const td = fRow.createEl('td');
			const sumBtn = td.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-mono bc-table-sum-btn',
			});
			sumBtn.classList.add('bc-s-213');
			if (summaryType === 'none') {
				sumBtn.classList.add('bc-s-31');
				sumBtn.createSpan({ text: '—' });
			} else {
				sumBtn.classList.add('bc-s-150');
				const optMeta = SUMMARY_OPTIONS.find(o => o.type === summaryType);
				const lbl = optMeta ? t(optMeta.key) : summaryType;
				sumBtn.createSpan({ text: `${lbl} ${val}` });
			}
			const chev = createIcon(sumBtn, 'chevron-down', 11);
			chev.classList.add('bc-s-214');

			sumBtn.onclick = (e) => {
				e.stopPropagation();
				const popKey = `table-sum-${c}`;
				if (closePopoverForHost(sumBtn, popKey)) return;
				const pop = createAnchoredPopover({ host: sumBtn, key: popKey, align: 'left', width: '172px' });
				const list = pop.el.createDiv('bc-dropdown-list');
				for (const opt of SUMMARY_OPTIONS) {
					const previewVal = opt.type === 'none'
						? ''
						: QueryEngine.computeSummary(items, c, opt.type, space.formulas);
					const item = list.createEl('button', { type: 'button', cls: 'bc-dropdown-item bc-mono' });
					item.dataset.active = String(summaryType === opt.type);
					item.createSpan({ text: t(opt.key) });
					if (previewVal) {
						const meta = item.createSpan({ text: previewVal });
						meta.classList.add('bc-s-204');
					}
					item.onclick = () => {
						pop.close();
						if (onUpdateSummary) {
							onUpdateSummary(c, opt.type);
						} else {
							if (!view.summaries) view.summaries = {};
							view.summaries[c] = opt.type;
						}
					};
				}
			};
		}
	}

	const schemaTypeLookup = (field: string): PropertyType =>
		schemaTypes?.get(field) ?? schema.find(p => p.key === field)?.type ?? 'text';

	attachBatchLoader({
		parent,
		total: items.length,
		batchSize: RECORDS_BATCH_SIZE,
		rootMargin: '420px',
		registerObserver,
		onRenderBatch: (start, end) => {
			const frag = createFragment();
			for (let i = start; i < end; i++) {
				const rec = items[i];
				const tr = createEl('tr');

				let openTimer: number | null = null;
				const cancelPendingOpen = () => {
					if (openTimer !== null) {
						win.clearTimeout(openTimer);
						openTimer = null;
					}
				};

				tr.addEventListener('dblclick', cancelPendingOpen);

				tr.onclick = (e) => {
					const target = e.target as HTMLElement | null;
					if (target?.closest('input, button, .is-editing')) return;
					const editableCell = target?.closest('td.bc-td-editable');
					if (editableCell && onInlineEdit) {
						cancelPendingOpen();
						if (e.detail >= 2) return;
						openTimer = win.setTimeout(() => {
							openTimer = null;
							if (!tr.isConnected) return;
							if (!editableCell.classList.contains('is-editing')) {
								onOpenInspector(space, allSorted, rec.filePath);
							}
						}, 220);
						return;
					}
					onOpenInspector(space, allSorted, rec.filePath);
				};

				for (const c of cols) {
					const td = createEl('td');
					if (c === '__title__') {
						td.className = 'bc-display';
						td.textContent = rec.title;
						td.classList.add('bc-s-215');
					} else {
						const raw = FormulaEngine.getRecordValue(rec, c, space.formulas);
						const fmt = resolvePropertyFormat(space, c);
						td.className = 'bc-mono';
						td.textContent = formatRecordCellValue(raw, fmt);
						if (c.startsWith('formula.')) td.classList.add('bc-text-accent');

						if (onInlineEdit && isWritableField(c)) {
							td.classList.add('bc-td-editable');
							td.title = t('inline_edit_hint');

							// 1-click inline toggle for boolean properties (no typing "true"/"false").
							if (schemaTypeLookup(c) === 'boolean') {
								let boolState = Boolean(raw);
								td.classList.add('bc-s-97');
								td.onclick = (e) => {
									e.stopPropagation();
									cancelPendingOpen();
									boolState = !boolState;
									td.textContent = formatRecordCellValue(boolState, fmt);
									void onInlineEdit(rec, c, boolState);
								};
								td.ondblclick = (e) => {
									e.stopPropagation();
									cancelPendingOpen();
								};
								tr.appendChild(td);
								continue;
							}

							td.ondblclick = (e) => {
								e.stopPropagation();
								cancelPendingOpen();
								if (td.classList.contains('is-editing')) return;

								const propType = schemaTypeLookup(c);
								const currentRaw = FormulaEngine.getRecordValue(rec, c, space.formulas);
								if (propType === 'date') {
									openEditorialDatePicker({
										host: td,
										value: formatInputPrefill(currentRaw, 'date'),
										align: 'left',
										onSelect: (isoDate) => {
											const parsed = parseCellInput(isoDate, 'date');
											if (!parsed.ok) return;
											if (areCellValuesEqual(currentRaw, parsed.value, 'date')) return;
											td.textContent = formatRecordCellValue(parsed.value, fmt);
											void onInlineEdit(rec, c, parsed.value);
										},
									});
									return;
								}

								const prevText = td.textContent ?? '';
								td.classList.add('is-editing');
								td.textContent = '';

								const input = createEl('input');
								input.type = 'text';
								input.className = 'bc-inline-cell-input';
								input.value = formatInputPrefill(currentRaw, propType);
								input.onclick = (ev) => ev.stopPropagation();
								input.ondblclick = (ev) => ev.stopPropagation();
								td.appendChild(input);
								input.focus();
								input.select();

								let finished = false;
								const restore = () => {
									td.classList.remove('is-editing');
									td.textContent = prevText;
								};

								const commit = () => {
									if (finished) return;
									finished = true;
									const parsed = parseCellInput(input.value, propType);
									if (!parsed.ok) {
										input.classList.add('is-invalid');
										new Notice(t('inline_edit_invalid'));
										win.setTimeout(() => {
											if (td.isConnected) restore();
										}, 380);
										return;
									}
									td.classList.remove('is-editing');
									if (areCellValuesEqual(currentRaw, parsed.value, propType)) {
										td.textContent = prevText;
										return;
									}
									td.textContent = formatRecordCellValue(parsed.value, fmt);
									void onInlineEdit(rec, c, parsed.value);
								};

								input.addEventListener('keydown', (ev) => {
									if (ev.key === 'Escape') {
										ev.preventDefault();
										ev.stopPropagation();
										if (finished) return;
										finished = true;
										restore();
									} else if (ev.key === 'Enter') {
										ev.preventDefault();
										ev.stopPropagation();
										commit();
									}
								});
								input.addEventListener('blur', () => commit());

								if (propType === 'text' || propType === 'list') {
									const isList = propType === 'list';
									attachEditorialSuggester({
										input,
										anchor: td,
										maxItems: 12,
										getCandidates: () => {
											const pool = getValuePool(c);
											if (!isList) return pool;
											const typed = input.value;
										const prefix = /^[\s\S]*,\s*/.exec(typed)?.[0] ?? '';
											const already = new Set(typed.split(',').slice(0, -1).map(s => s.trim().toLowerCase()));
											const tail = typed.slice(prefix.length).trim().toLowerCase();
											return pool
												.filter(v => !already.has(v.toLowerCase()) && v.toLowerCase().startsWith(tail))
												.map(v => prefix + v);
										},
										onSelect: (val) => {
											input.value = val;
											if (isList) input.setSelectionRange(val.length, val.length);
											else commit();
										},
									});
								}
							};
						}
					}
					tr.appendChild(td);
				}
				frag.appendChild(tr);
			}
			tbody.appendChild(frag);
		},
	});
}
