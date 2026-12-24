import { Notice } from 'obsidian';
import type {
	GroupByConfig,
	PropertyDescriptor,
	PropertyType,
	SavedBaseView,
	SpaceConfig,
	TableSummaryType,
	VaultRecord,
} from '../../types';
import { FormulaEngine } from '../../core/FormulaEngine';
import { QueryEngine, isValueEmpty } from '../../core/QueryEngine';
import { formatRecordCellValue, resolvePropertyFormat } from '../../core/NumberFormat';
import { safeStr, stripWikilinkSyntax } from '../../core/utils';
import {
	attachEditorialSuggester,
	closePopoverForHost,
	createAnchoredPopover,
	createIcon,
	createVirtualList,
	getPropertyTypeIcon,
	openEditorialDatePicker,
	type VirtualListHandle,
	type VirtualListRow,
} from '../../ui/primitives';
import { isWritableField, parseCellInput } from './RecordsRenderer';
import { t, type I18nKey } from '../../i18n';

export interface VirtualTableGroup {
	key: string;
	records: VaultRecord[];
	totalInGroup?: number;
}

export interface VirtualTableRenderParams {
	parent: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	groups: VirtualTableGroup[];
	effectiveGroupBy?: GroupByConfig;
	collapsedGroups: Set<string>;
	schema: PropertyDescriptor[];
	schemaTypes: Map<string, PropertyType>;
	baseRecords: VaultRecord[];
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	registerObserver: (obs: { disconnect(): void }) => void;
	onInlineEdit?: (item: VaultRecord, field: string, nextValue: unknown) => Promise<void>;
	onUpdateSummary?: (prop: string, type: TableSummaryType | 'none') => void;
	onToggleColumnSort?: (prop: string) => void;
	onResizeColumn?: (colKey: string, widthPx: number | undefined) => void;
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

const SUGGEST_POOL_CAP = 1500;
const TABLE_ROW_HEIGHT = 34;
const TABLE_GROUP_HEIGHT = 36;
const MIN_COL_WIDTH = 76;
const MAX_COL_WIDTH = 640;

/** Pure column width resolver (px defaults by property type + user-resized overrides). */
export function resolveTableColumnWidth(
	colKey: string,
	propType: PropertyType | 'unknown',
	savedWidths?: Record<string, number>,
): { minPx: number; track: string } {
	const custom = savedWidths?.[colKey];
	if (typeof custom === 'number' && Number.isFinite(custom) && custom >= MIN_COL_WIDTH) {
		const clamped = Math.round(Math.min(MAX_COL_WIDTH, custom));
		return { minPx: clamped, track: `${clamped}px` };
	}
	if (colKey === '__title__') return { minPx: 240, track: 'minmax(240px, 1.85fr)' };
	switch (propType) {
		case 'boolean': return { minPx: 92, track: 'minmax(92px, 0.55fr)' };
		case 'number':  return { minPx: 112, track: 'minmax(112px, 0.7fr)' };
		case 'date':    return { minPx: 128, track: 'minmax(128px, 0.8fr)' };
		case 'list':    return { minPx: 210, track: 'minmax(210px, 1.35fr)' };
		default:        return { minPx: 156, track: 'minmax(156px, 1fr)' };
	}
}

/** Builds the unified CSS Grid column template & total minimum width for Bases-style table alignment. */
export function buildTableGridTemplate(
	cols: readonly string[],
	schemaTypes: Map<string, PropertyType>,
	savedWidths?: Record<string, number>,
): { gridTemplate: string; minWidthPx: number } {
	const tracks: string[] = [];
	let minWidthPx = 0;
	for (const c of cols) {
		const pType: PropertyType | 'unknown' = c === '__title__' ? 'text' : (schemaTypes.get(c) ?? 'unknown');
		const spec = resolveTableColumnWidth(c, pType, savedWidths);
		tracks.push(spec.track);
		minWidthPx += spec.minPx;
	}
	return { gridTemplate: tracks.join(' '), minWidthPx };
}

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
		const a = Array.isArray(prev)
			? prev.map(v => String(v ?? '').trim()).filter(Boolean)
			: (isValueEmpty(prev) ? [] : [String(prev).trim()].filter(Boolean));
		const b = Array.isArray(next) ? next.map(v => String(v ?? '').trim()).filter(Boolean) : [];
		if (a.length !== b.length) return false;
		return a.every((v, idx) => v === b[idx]);
	}
	const prevEmpty = prev === undefined || prev === null || prev === '';
	const nextEmpty = next === undefined || next === null || next === '';
	if (prevEmpty && nextEmpty) return true;
	return prev === next;
}

function extractListTokens(raw: unknown): string[] {
	if (raw === null || raw === undefined) return [];
	if (Array.isArray(raw)) {
		return raw
			.map(v => stripWikilinkSyntax(safeStr(v)).trim())
			.filter(Boolean);
	}
	const single = stripWikilinkSyntax(safeStr(raw)).trim();
	return single ? [single] : [];
}

/**
 * Obsidian Bases-grade Unified Virtual Table View:
 * - Single sticky column header with property-type icons, sort indicators, and live drag-resize handles
 * - Pixel-aligned unified CSS Grid across ALL groups (zero repeating headers or drifting column edges)
 * - Compact Bases-style inline group dividers, list tag chips, 1-click boolean checkboxes, inline editing
 * - Windowed VirtualList rendering (3,000+ rows at 60fps with zero "Scroll for more")
 * - Single unified bottom Summaries bar across the entire filtered view
 */
export function renderVirtualTableView(params: VirtualTableRenderParams): void {
	const {
		parent,
		space,
		view,
		items,
		groups,
		effectiveGroupBy,
		collapsedGroups,
		schema,
		schemaTypes,
		baseRecords,
		onOpenInspector,
		registerObserver,
		onInlineEdit,
		onUpdateSummary,
		onToggleColumnSort,
		onResizeColumn,
	} = params;

	const win = parent.ownerDocument.defaultView ?? window;
	const isGrouped = Boolean(effectiveGroupBy?.property);
	const cols = ['__title__', ...view.visibleProperties.filter(p => p !== 'title')];
	const descByKey = new Map<string, PropertyDescriptor>(schema.map(d => [d.key, d]));

	const schemaTypeLookup = (field: string): PropertyType =>
		schemaTypes.get(field) ?? descByKey.get(field)?.type ?? 'text';

	const valuePools = new Map<string, string[]>();
	const getValuePool = (field: string): string[] => {
		let pool = valuePools.get(field);
		if (!pool) {
			pool = collectFieldValuePool(baseRecords.length ? baseRecords : items, field, space.formulas);
			valuePools.set(field, pool);
		}
		return pool;
	};

	const shell = parent.createDiv('bc-bt-shell');
	const scrollWrap = shell.createDiv('bc-bt-scroll bc-scroll');
	const inner = scrollWrap.createDiv('bc-bt-inner');

	const applyGridVars = () => {
		const { gridTemplate, minWidthPx } = buildTableGridTemplate(cols, schemaTypes, view.columnWidths);
		inner.style.setProperty('--bc-bt-grid', gridTemplate);
		inner.style.setProperty('--bc-bt-min-w', `${minWidthPx}px`);
		const avail = shell.clientWidth;
		scrollWrap.classList.toggle('has-x-scroll', avail > 0 && minWidthPx > avail + 2);
	};
	applyGridVars();

	// ── 1. Single Sticky Column Header Row ──
	const primarySort = view.sorts[0];
	const headRow = inner.createDiv('bc-bt-head');
	headRow.setAttribute('role', 'row');

	for (const c of cols) {
		const isTitle = c === '__title__';
		const desc = isTitle ? { type: 'text' as const, kind: 'note' as const } : descByKey.get(c);
		const colLabel = isTitle ? t('rec_col_title') : c;
		const sortKey = isTitle ? 'file.name' : c;
		const isSorted = Boolean(primarySort && primarySort.property === sortKey);
		const sortDir = isSorted && primarySort ? primarySort.direction : null;

		const th = headRow.createDiv('bc-bt-th');
		th.setAttribute('role', 'columnheader');
		th.setAttribute('aria-sort', isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');

		if (onToggleColumnSort) {
			const hint = t('rec_sort_col_hint', { col: colLabel });
			const sortBtn = th.createEl('button', {
				type: 'button',
				cls: 'bc-bt-th-btn',
				attr: { 'aria-label': hint, title: colLabel },
			});
			sortBtn.dataset.sorted = String(isSorted);
			if (sortDir) sortBtn.dataset.dir = sortDir;

			createIcon(sortBtn, getPropertyTypeIcon(desc), 12, 'bc-bt-th-type-ico');
			sortBtn.createSpan({ text: colLabel, cls: 'bc-bt-th-label' });
			if (isSorted) {
				createIcon(sortBtn, sortDir === 'desc' ? 'arrow-down' : 'arrow-up', 12, 'bc-bt-th-sort-ico is-active');
			} else {
				createIcon(sortBtn, 'arrow-up-down', 11, 'bc-bt-th-sort-ico is-idle');
			}
			sortBtn.onclick = () => onToggleColumnSort(sortKey);
		} else {
			const labelBox = th.createDiv('bc-bt-th-static');
			createIcon(labelBox, getPropertyTypeIcon(desc), 12, 'bc-bt-th-type-ico');
			labelBox.createSpan({ text: colLabel, cls: 'bc-bt-th-label' });
		}

		// Live column width resize handle (double-click resets to auto)
		const resizer = th.createDiv('bc-bt-col-resizer');
		resizer.addEventListener('dblclick', (e) => {
			e.stopPropagation();
			if (view.columnWidths) {
				delete view.columnWidths[c];
				applyGridVars();
				onResizeColumn?.(c, undefined);
			}
		});
		resizer.addEventListener('mousedown', (e) => {
			e.preventDefault();
			e.stopPropagation();
			const startX = e.clientX;
			const startW = Math.max(MIN_COL_WIDTH, Math.round(th.getBoundingClientRect().width));
			resizer.classList.add('is-resizing');
			if (!view.columnWidths) view.columnWidths = {};
			let latestW = startW;

			const onMove = (ev: MouseEvent) => {
				latestW = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.round(startW + (ev.clientX - startX))));
				view.columnWidths![c] = latestW;
				applyGridVars();
			};
			const onUp = () => {
				resizer.classList.remove('is-resizing');
				win.removeEventListener('mousemove', onMove);
				win.removeEventListener('mouseup', onUp);
				onResizeColumn?.(c, latestW);
			};
			win.addEventListener('mousemove', onMove);
			win.addEventListener('mouseup', onUp);
		});
	}

	// ── 2. Virtualized Rows Body (Group Headers + Data Rows in ONE Stream) ──
	const bodyHost = inner.createDiv('bc-bt-body');
	let virt: VirtualListHandle | null = null;

	const renderCellDisplay = (
		cell: HTMLElement,
		c: string,
		raw: unknown,
		propType: PropertyType,
	) => {
		cell.empty();
		const fmt = resolvePropertyFormat(space, c);
		if (propType === 'boolean') {
			const checked = Boolean(raw);
			const box = cell.createSpan(`bc-bt-bool${checked ? ' is-checked' : ''}`);
			if (checked) createIcon(box, 'check', 11);
			return;
		}
		if (propType === 'list' || Array.isArray(raw)) {
			const tokens = extractListTokens(raw);
			if (!tokens.length) return;
			const chips = cell.createDiv('bc-bt-chips');
			const maxShow = 3;
			for (let i = 0; i < Math.min(maxShow, tokens.length); i++) {
				chips.createSpan({ text: tokens[i], cls: 'bc-bt-chip', attr: { title: tokens[i] } });
			}
			if (tokens.length > maxShow) {
				chips.createSpan({
					text: `+${tokens.length - maxShow}`,
					cls: 'bc-bt-chip is-more',
					attr: { title: tokens.join(', ') },
				});
			}
			return;
		}
		const formatted = formatRecordCellValue(raw, fmt);
		if (!formatted || formatted === '—') return;
		const txt = cell.createSpan({ text: formatted, cls: 'bc-bt-val', attr: { title: formatted } });
		if (c.startsWith('formula.')) txt.classList.add('is-formula');
	};

	const renderRecordRow = (rec: VaultRecord): HTMLElement => {
		const row = createDiv('bc-bt-row');
		row.setAttribute('role', 'row');

		let openTimer: number | null = null;
		const cancelPendingOpen = () => {
			if (openTimer !== null) {
				win.clearTimeout(openTimer);
				openTimer = null;
			}
		};

		row.addEventListener('dblclick', cancelPendingOpen);
		row.onclick = (e) => {
			const target = e.target as HTMLElement | null;
			if (target?.closest('input, button, .is-editing')) return;
			const editableCell = target?.closest('.bc-bt-cell.is-editable');
			if (editableCell && onInlineEdit) {
				cancelPendingOpen();
				if (e.detail >= 2) return;
				openTimer = win.setTimeout(() => {
					openTimer = null;
					if (!row.isConnected) return;
					if (!editableCell.classList.contains('is-editing')) {
						onOpenInspector(space, items, rec.filePath);
					}
				}, 220);
				return;
			}
			onOpenInspector(space, items, rec.filePath);
		};

		for (const c of cols) {
			const cell = row.createDiv('bc-bt-cell');
			cell.setAttribute('role', 'cell');

			if (c === '__title__') {
				cell.classList.add('is-title');
				cell.createSpan({ text: rec.title, cls: 'bc-bt-title-txt', attr: { title: rec.title } });
				continue;
			}

			const propType = schemaTypeLookup(c);
			const raw = FormulaEngine.getRecordValue(rec, c, space.formulas);
			if (propType === 'number' || propType === 'date' || c.startsWith('formula.')) {
				cell.classList.add('is-tabular');
			}
			if (propType === 'boolean') cell.classList.add('is-bool');
			if (propType === 'list' || Array.isArray(raw)) cell.classList.add('is-list');

			renderCellDisplay(cell, c, raw, propType);

			if (onInlineEdit && isWritableField(c)) {
				cell.classList.add('is-editable');
				cell.title = t('inline_edit_hint');

				if (propType === 'boolean') {
					let boolState = Boolean(raw);
					cell.onclick = (e) => {
						e.stopPropagation();
						cancelPendingOpen();
						boolState = !boolState;
						renderCellDisplay(cell, c, boolState, 'boolean');
						void onInlineEdit(rec, c, boolState);
					};
					cell.ondblclick = (e) => {
						e.stopPropagation();
						cancelPendingOpen();
					};
					continue;
				}

				cell.ondblclick = (e) => {
					e.stopPropagation();
					cancelPendingOpen();
					if (cell.classList.contains('is-editing')) return;

					const currentRaw = FormulaEngine.getRecordValue(rec, c, space.formulas);
					if (propType === 'date') {
						openEditorialDatePicker({
							host: cell,
							value: formatInputPrefill(currentRaw, 'date'),
							align: 'left',
							onSelect: (isoDate) => {
								const parsed = parseCellInput(isoDate, 'date');
								if (!parsed.ok) return;
								if (areCellValuesEqual(currentRaw, parsed.value, 'date')) return;
								renderCellDisplay(cell, c, parsed.value, 'date');
								void onInlineEdit(rec, c, parsed.value);
							},
						});
						return;
					}

					cell.classList.add('is-editing');
					cell.empty();

					const input = cell.createEl('input', {
						type: 'text',
						cls: 'bc-bt-inline-input',
						value: formatInputPrefill(currentRaw, propType),
					});
					input.onclick = (ev) => ev.stopPropagation();
					input.ondblclick = (ev) => ev.stopPropagation();
					input.focus();
					input.select();

					let finished = false;
					const restore = () => {
						cell.classList.remove('is-editing');
						renderCellDisplay(cell, c, FormulaEngine.getRecordValue(rec, c, space.formulas), propType);
					};

					const commit = () => {
						if (finished) return;
						finished = true;
						const parsed = parseCellInput(input.value, propType);
						if (!parsed.ok) {
							input.classList.add('is-invalid');
							new Notice(t('inline_edit_invalid'));
							win.setTimeout(() => {
								if (cell.isConnected) restore();
							}, 380);
							return;
						}
						cell.classList.remove('is-editing');
						if (areCellValuesEqual(currentRaw, parsed.value, propType)) {
							renderCellDisplay(cell, c, currentRaw, propType);
							return;
						}
						renderCellDisplay(cell, c, parsed.value, propType);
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
							anchor: cell,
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

		return row;
	};

	const buildVirtualRows = (): VirtualListRow[] => {
		const out: VirtualListRow[] = [];
		for (let gIdx = 0; gIdx < groups.length; gIdx++) {
			const grp = groups[gIdx];
			const groupKey = `${view.id}|${effectiveGroupBy?.property ?? ''}|${grp.key}`;
			const isCollapsed = isGrouped && collapsedGroups.has(groupKey);

			if (isGrouped && effectiveGroupBy?.property) {
				const propName = effectiveGroupBy.property;
				const countLbl = grp.totalInGroup && grp.totalInGroup > grp.records.length
					? `${grp.records.length} / ${grp.totalInGroup}`
					: String(grp.records.length);

				out.push({
					key: `tgh:${gIdx}:${grp.key}:${isCollapsed ? 'c' : 'o'}`,
					estimatedHeight: TABLE_GROUP_HEIGHT,
					heightGroup: 'tgh',
					render: () => {
						const gRow = createEl('button', {
							type: 'button',
							cls: `bc-bt-group-row${gIdx === 0 ? ' is-first' : ''}`,
						});
						gRow.dataset.collapsed = String(isCollapsed);
						createIcon(gRow, isCollapsed ? 'chevron-right' : 'chevron-down', 13, 'bc-bt-group-chev');
						gRow.createSpan({ text: propName, cls: 'bc-bt-group-prop' });
						gRow.createSpan({ text: grp.key, cls: 'bc-bt-group-val' });
						gRow.createSpan({ text: countLbl, cls: 'bc-bt-group-cnt bc-mono' });
						gRow.onclick = () => {
							if (collapsedGroups.has(groupKey)) collapsedGroups.delete(groupKey);
							else collapsedGroups.add(groupKey);
							virt?.setRows(buildVirtualRows(), true);
						};
						return gRow;
					},
				});
			}

			if (isCollapsed) continue;

			for (let i = 0; i < grp.records.length; i++) {
				const rec = grp.records[i];
				out.push({
					key: `tr:${gIdx}:${rec.filePath}`,
					estimatedHeight: TABLE_ROW_HEIGHT,
					heightGroup: 'tr',
					render: () => renderRecordRow(rec),
				});
			}
		}
		return out;
	};

	virt = createVirtualList({
		parent: bodyHost,
		rows: buildVirtualRows(),
		overscanBefore: 360,
		overscanAfter: 620,
		stageClass: 'bc-bt-virt-stage',
	});

	// Refresh virtual window & horizontal overflow state on resize or keep-alive tab return
	let wasHidden = !shell.isConnected || shell.clientWidth === 0;
	let ro: ResizeObserver | null = null;
	if (typeof win.ResizeObserver === 'function') {
		ro = new win.ResizeObserver(() => {
			if (!virt || !virt.stage.isConnected) return;
			const liveW = shell.clientWidth;
			if (liveW === 0) {
				wasHidden = true;
				return;
			}
			applyGridVars();
			if (wasHidden) {
				wasHidden = false;
				virt.refresh();
			}
		});
		ro.observe(shell);
	}

	registerObserver({
		disconnect: () => {
			ro?.disconnect();
			ro = null;
			virt?.disconnect();
			virt = null;
		},
	});

	// ── 3. Single Unified Bottom Summaries Bar (Zero per-group footer clutter!) ──
	const footRow = inner.createDiv('bc-bt-foot');
	footRow.setAttribute('role', 'row');
	for (const c of cols) {
		const fCell = footRow.createDiv('bc-bt-fcell');
		if (c === '__title__') {
			fCell.createSpan({ text: t('sum_rows', { count: items.length }), cls: 'bc-bt-fcount bc-mono' });
			continue;
		}
		const desc = descByKey.get(c);
		const summaryType: TableSummaryType = view.summaries?.[c] ?? (desc?.type === 'number' ? 'sum' : 'none');
		const val = QueryEngine.computeSummary(items, c, summaryType, space.formulas);
		const sumBtn = fCell.createEl('button', {
			type: 'button',
			cls: `bc-bt-sum-btn bc-mono${summaryType === 'none' ? ' is-empty' : ''}`,
		});
		if (summaryType === 'none') {
			sumBtn.createSpan({ text: '—' });
		} else {
			const optMeta = SUMMARY_OPTIONS.find(o => o.type === summaryType);
			const lbl = optMeta ? t(optMeta.key) : summaryType;
			sumBtn.createSpan({ text: `${lbl} ${val}` });
		}
		createIcon(sumBtn, 'chevron-down', 11, 'bc-bt-sum-chev');

		sumBtn.onclick = (e) => {
			e.stopPropagation();
			const popKey = `table-sum-${c}`;
			if (closePopoverForHost(sumBtn, popKey)) return;
			const pop = createAnchoredPopover({ host: sumBtn, key: popKey, align: 'left', width: '176px' });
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
