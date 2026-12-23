import type { App, TFile } from 'obsidian';
import type { InspectorSectionConfig, PropertyDescriptor, SpaceConfig, VaultRecord } from '../../types';
import { daysBetweenInclusive, extractDate, formatDateUTC, toNumber } from '../../core/DateUtils';
import { FormulaEngine } from '../../core/FormulaEngine';
import { formatScaledNumber, resolvePropertyFormat } from '../../core/NumberFormat';
import { safeStr } from '../../core/utils';
import { resolveExistingWikilink, resolveWikilinkClickAction } from '../../core/WikilinkResolver';
import {
	attachEditorialSuggester,
	closePopoverForHost,
	createAnchoredPopover,
	createIcon,
	openEditorialDatePicker,
} from '../primitives';
import { isExternalLinkValue, normalizePinnedLinks } from '../InspectorLinksBar';
import { renderInspectorFieldEditor } from '../InspectorEditors';
import { openDurationCalculatorPopover } from './DurationCalculatorPopover';
import { resolveHiddenFields, resolvePropertyType } from './InspectorFieldOrganizer';
import { isInspectorValueEmpty, resolveInspectorSections } from './InspectorLayoutDefaults';
import { t } from '../../i18n';

const TAG_ROW_CLAMP = 5;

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

export interface InspectorStudioViewParams {
	body: HTMLElement;
	app: App;
	rec: VaultRecord;
	space: SpaceConfig;
	schema: PropertyDescriptor[];
	valuePool: Map<string, string[]>;
	technicalExpanded: boolean;
	customizeOpen?: boolean;
	onToggleCustomize?: () => void;
	onSetTechnicalExpanded: (expanded: boolean) => void;
	writeProp: (key: string, nextValue: unknown, rerenderSelf?: boolean) => Promise<void>;
	persistSpace: () => void;
	renderDrawer: () => void;
	closeInspector: () => void;
	onDrillToRecords?: (spaceId: string, field: string, value: string | null) => void;
	onOpenWikilink?: (file: TFile) => void;
	resolveWikilinkSpaceName?: (file: TFile) => string | null;
}

/**
 * Side Inspector v3 — Modular Section-Based Studio View (Curio Sharp Editorial Language).
 * - Zero hardcoding: renders user-customizable Space sections (`action_bar`, `stats_strip`,
 *   `dates_strip`, `tag_rows`, `meta_grid`) with 1-click collapse & Hide Empty reading mode.
 * - Real searchable dropdown popovers on Action Bar status slots (never blind click-to-cycle).
 * - Built-in Duration Calculator on formatted duration stats, hover-clean taxonomy editing,
 *   and strict single-key YAML safety via `writeProp`.
 */
export function renderInspectorStudioView(params: InspectorStudioViewParams): void {
	const {
		body,
		app,
		rec,
		space,
		schema,
		valuePool,
		technicalExpanded,
		customizeOpen = false,
		onToggleCustomize,
		onSetTechnicalExpanded,
		writeProp,
		persistSpace,
		renderDrawer,
		closeInspector,
		onDrillToRecords,
		onOpenWikilink,
		resolveWikilinkSpaceName,
	} = params;

	const schemaMap = new Map<string, PropertyDescriptor>(schema.map(p => [p.key, p]));
	const sections = resolveInspectorSections(space, schema, valuePool, rec);
	const hideEmpty = space.inspectorHideEmpty !== false;

	const allKeys = new Set<string>([
		...Object.keys(rec.fields),
		...schema.filter(p => p.kind === 'note').map(p => p.key),
	]);
	const hiddenSet = resolveHiddenFields(space, allKeys);
	const pinnedLinks = normalizePinnedLinks(space.pinnedLinkProperties);
	const pinnedLinkSet = new Set(pinnedLinks.map(l => l.property));

	const drillValue = (field: string, value: string) => {
		if (!onDrillToRecords) return;
		closeInspector();
		onDrillToRecords(space.id, field, value);
	};

	const readValue = (key: string): unknown => {
		if (key.startsWith('formula.')) return FormulaEngine.getRecordValue(rec, key, space.formulas);
		if (key.startsWith('file.')) return rec.fileFields[key];
		return rec.fields[key];
	};

	const countHiddenEmpty = (): number => {
		let cnt = 0;
		for (const sec of sections) {
			for (const k of sec.fields) {
				if (isInspectorValueEmpty(readValue(k))) cnt++;
			}
		}
		return cnt;
	};
	const totalEmpty = countHiddenEmpty();

	const openSelectDropdown = (
		host: HTMLElement,
		field: string,
		currentVal: unknown,
		isListType: boolean,
		valueLabelEl?: HTMLElement,
	) => {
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
	};

	const stream = body.createDiv('bc-insp-studio');

	const persistSectionCollapse = (sec: InspectorSectionConfig, collapsed: boolean) => {
		if (!Array.isArray(space.inspectorSections) || space.inspectorSections.length === 0) {
			space.inspectorSections = sections.map(s => ({ ...s, fields: [...s.fields] }));
		}
		const target = space.inspectorSections.find(s => s.id === sec.id);
		if (target) target.collapsed = collapsed;
		persistSpace();
	};

	let firstSectionRendered = false;
	for (const sec of sections) {
		const visibleFields = (hideEmpty
			? sec.fields.filter(k => !isInspectorValueEmpty(readValue(k)))
			: sec.fields
		).filter(k => !(sec.style === 'meta_grid' && pinnedLinkSet.has(k)));
		if (visibleFields.length === 0) continue;

		const secEl = stream.createDiv('bc-insp-st-sec');
		const head = secEl.createDiv('bc-insp-st-sec-head');

		let isCollapsed = Boolean(sec.collapsed);
		const toggleBtn = head.createEl('button', { type: 'button', cls: 'bc-insp-st-sec-toggle bc-mono' });
		const chev = createIcon(toggleBtn, isCollapsed ? 'chevron-right' : 'chevron-down', 12);
		toggleBtn.createSpan({ text: sec.title });

		const headRight = head.createDiv('bc-insp-st-sec-right');
		const secMeta = headRight.createSpan('bc-insp-st-sec-meta bc-mono');
		if (!firstSectionRendered) {
			firstSectionRendered = true;
			if (totalEmpty > 0) {
				const emptyBtn = headRight.createEl('button', {
					type: 'button',
					cls: 'bc-insp-st-quiet-btn bc-mono',
					text: hideEmpty ? t('insp_show_empty', { n: totalEmpty }) : t('insp_hide_empty'),
				});
				emptyBtn.onclick = (e) => {
					e.stopPropagation();
					space.inspectorHideEmpty = !hideEmpty;
					persistSpace();
					renderDrawer();
				};
			}
			if (onToggleCustomize) {
				const custBtn = headRight.createEl('button', {
					type: 'button',
					cls: `bc-insp-st-cust-btn${customizeOpen ? ' is-active' : ''}`,
					attr: { 'aria-label': t('insp_layout_builder') },
				});
				createIcon(custBtn, 'sliders-horizontal', 12);
				custBtn.onclick = (e) => {
					e.stopPropagation();
					onToggleCustomize();
				};
			}
		}
		const secBody = secEl.createDiv('bc-insp-st-sec-body');
		secBody.classList.toggle('bc-hidden', isCollapsed);

		toggleBtn.onclick = () => {
			isCollapsed = !isCollapsed;
			secBody.classList.toggle('bc-hidden', isCollapsed);
			chev.empty();
			createIcon(chev, isCollapsed ? 'chevron-right' : 'chevron-down', 12);
			persistSectionCollapse(sec, isCollapsed);
		};

		if (sec.style === 'action_bar') {
			const selectKeys: string[] = [];
			const flagKeys: string[] = [];
			for (const k of visibleFields) {
				const pType = resolvePropertyType(readValue(k), schemaMap.get(k));
				if (pType === 'boolean') flagKeys.push(k);
				else selectKeys.push(k);
			}

			if (selectKeys.length > 0) {
				const grid = secBody.createDiv('bc-insp-act-grid');
				grid.dataset.cols = String(Math.min(3, selectKeys.length));
				for (const k of selectKeys) {
					const raw = readValue(k);
					const pType = resolvePropertyType(raw, schemaMap.get(k));
					const isList = pType === 'list' || Array.isArray(raw);
					const display = Array.isArray(raw)
						? raw.map(v => safeStr(v).trim()).filter(Boolean).join(', ')
						: safeStr(raw).trim();
					const slot = grid.createEl('button', { type: 'button', cls: 'bc-insp-act-slot' });
					slot.createSpan({ text: k, cls: 'bc-insp-act-k bc-mono' });
					const vRow = slot.createSpan('bc-insp-act-v');
					const valLbl = vRow.createSpan({ text: display || '—', cls: display ? 'bc-ellipsis' : 'bc-ellipsis bc-text-faint' });
					createIcon(vRow, 'chevron-down', 12, 'bc-insp-act-chev');
					slot.onclick = (e) => {
						e.stopPropagation();
						openSelectDropdown(slot, k, readValue(k), isList, valLbl);
					};
				}
			}

			if (flagKeys.length > 0) {
				const flags = secBody.createDiv('bc-insp-flags-row');
				for (const k of flagKeys) {
					const raw = readValue(k);
					const isTrue = raw === true || safeStr(raw).toLowerCase() === 'true';
					const btn = flags.createEl('button', { type: 'button', cls: 'bc-insp-flag-btn bc-mono' });
					btn.dataset.active = String(isTrue);
					btn.createSpan({ text: k, cls: 'bc-ellipsis' });
					btn.createSpan({ text: isTrue ? 'ON' : 'OFF', cls: 'bc-insp-flag-ind' });
					btn.onclick = () => { void writeProp(k, !isTrue); };
				}
			}
		} else if (sec.style === 'stats_strip') {
			const strip = secBody.createDiv('bc-insp-stats-strip');
			strip.dataset.cols = String(Math.min(4, Math.max(2, visibleFields.length)));
			visibleFields.forEach((k, idx) => {
				const raw = readValue(k);
				const isFormula = k.startsWith('formula.');
				const numVal = toNumber(raw, NaN);
				const fmt = resolvePropertyFormat(space, k);
				const isDuration = !isFormula && Boolean(fmt && (fmt.mode === 'duration_min' || fmt.mode === 'duration_sec'));
				const hasVal = Number.isFinite(numVal);
				const displayVal = hasVal
					? (fmt ? formatScaledNumber(numVal, fmt) : String(numVal))
					: (isInspectorValueEmpty(raw) ? '—' : safeStr(raw));

				const cell = strip.createEl('button', {
					type: 'button',
					cls: `bc-insp-stat-cell bc-insp-stat-hue-${(idx % 4) + 1}${!hasVal && isInspectorValueEmpty(raw) ? ' is-empty' : ''}`,
				});
				cell.createSpan({ text: k.replace(/^formula\./, 'ƒ '), cls: 'bc-insp-stat-k bc-mono', attr: { title: k } });
				cell.createSpan({ text: displayVal, cls: 'bc-insp-stat-v bc-display' });

				const subText = isDuration
					? `${hasVal ? `${Math.round(numVal)}${fmt?.mode === 'duration_sec' ? 's' : 'm'}` : '—'} · ⊞`
					: (isFormula ? 'formula' : '');
				if (subText) cell.createSpan({ text: subText, cls: 'bc-insp-stat-sub bc-mono' });

				if (!isFormula) {
					cell.onclick = (e) => {
						e.stopPropagation();
						if (isDuration && fmt) {
							openDurationCalculatorPopover({
								host: cell,
								propKey: k,
								currentRaw: hasVal ? numVal : 0,
								format: fmt,
								onApply: (nextRaw) => { void writeProp(k, nextRaw); },
							});
							return;
						}
						cell.classList.add('is-editing');
						const valSpan = cell.querySelector<HTMLElement>('.bc-insp-stat-v');
						valSpan?.classList.add('bc-hidden');
						const inp = cell.createEl('input', {
							type: 'number',
							cls: 'bc-input bc-mono bc-insp-st-inline-num',
							attr: { step: 'any' },
						});
						inp.value = hasVal ? String(numVal) : '';
						inp.onclick = (ev) => ev.stopPropagation();
						inp.focus();
						inp.select();
						const commit = () => {
							const trimmed = inp.value.trim();
							inp.remove();
							valSpan?.classList.remove('bc-hidden');
							cell.classList.remove('is-editing');
							if (trimmed === '') {
								if (hasVal) void writeProp(k, '');
								return;
							}
							const parsed = Number(trimmed);
							if (Number.isFinite(parsed) && parsed !== numVal) void writeProp(k, parsed);
						};
						inp.addEventListener('blur', commit);
						inp.addEventListener('keydown', (ev) => {
							if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
							else if (ev.key === 'Escape') { inp.value = hasVal ? String(numVal) : ''; inp.blur(); }
						});
					};
				}
			});
		} else if (sec.style === 'dates_strip') {
			const sKey = space.features.diaryStartDate;
			const eKey = space.features.diaryEndDate;
			if (sKey && eKey) {
				const ds = extractDate(readValue(sKey));
				const de = extractDate(readValue(eKey));
				if (ds && de && de.getTime() >= ds.getTime()) {
					secMeta.setText(`${daysBetweenInclusive(ds, de)}${t('unit_day_short')}`);
				}
			}
			const bar = secBody.createDiv('bc-insp-tl-bar');
			bar.dataset.cols = String(Math.min(3, visibleFields.length));
			for (const k of visibleFields) {
				const parsed = extractDate(readValue(k));
				const iso = parsed ? formatDateUTC(parsed) : safeStr(readValue(k)).trim();
				const cell = bar.createEl('button', { type: 'button', cls: 'bc-insp-tl-cell' });
				cell.createSpan({ text: k, cls: 'bc-insp-tl-k bc-mono' });
				cell.createSpan({ text: iso || '—', cls: `bc-insp-tl-v bc-mono${iso ? '' : ' bc-text-faint'}` });
				cell.onclick = (e) => {
					e.stopPropagation();
					openEditorialDatePicker({
						host: cell,
						value: iso,
						align: 'left',
						onSelect: (nextIso) => { void writeProp(k, nextIso); },
					});
				};
			}
		} else if (sec.style === 'tag_rows') {
			const table = secBody.createDiv('bc-insp-tax-table');
			for (const k of visibleFields) {
				const raw = readValue(k);
				const arr = Array.isArray(raw)
					? raw.map(v => safeStr(v).trim()).filter(Boolean)
					: (safeStr(raw).trim() ? [safeStr(raw).trim()] : []);
				const pool = valuePool.get(k) ?? [];

				const row = table.createDiv('bc-insp-tax-row');
				row.createSpan({ text: k, cls: 'bc-insp-tax-k bc-mono', attr: { title: k } });
				const valsEl = row.createDiv('bc-insp-tax-vals');

				let expanded = false;
				const drawChips = () => {
					valsEl.empty();
					const shown = expanded || arr.length <= TAG_ROW_CLAMP ? arr : arr.slice(0, TAG_ROW_CLAMP);
					for (const item of shown) {
						const chip = valsEl.createSpan('bc-insp-tax-chip');
						const resolved = onOpenWikilink ? resolveExistingWikilink(app, item, rec.filePath) : null;
						const btn = chip.createEl('button', {
							type: 'button',
							cls: resolved ? 'bc-insp-tax-btn is-link' : 'bc-insp-tax-btn',
						});
						if (resolved) {
							const spName = resolveWikilinkSpaceName?.(resolved.file);
							btn.setAttribute('aria-label', `${spName ? t('wikilink_open_in_space', { space: spName }) : t('wikilink_open_note')}: ${resolved.display}`);
							createIcon(btn, 'link-2', 11, '', true);
							btn.createSpan({ text: resolved.display });
							btn.onclick = (e) => {
								e.stopPropagation();
								if (resolveWikilinkClickAction(e, space) === 'filter' && onDrillToRecords) drillValue(k, item);
								else onOpenWikilink?.(resolved.file);
							};
						} else {
							btn.setText(item);
							btn.onclick = (e) => { e.stopPropagation(); drillValue(k, item); };
						}
						const xBtn = chip.createEl('button', { type: 'button', cls: 'bc-insp-tax-x' });
						createIcon(xBtn, 'x', 10, '', true);
						xBtn.onclick = (e) => {
							e.stopPropagation();
							void writeProp(k, arr.filter(v => v !== item));
						};
					}

					if (!expanded && arr.length > TAG_ROW_CLAMP) {
						const moreBtn = valsEl.createEl('button', {
							type: 'button',
							cls: 'bc-insp-tax-more bc-mono',
							text: `+${arr.length - TAG_ROW_CLAMP}`,
						});
						moreBtn.onclick = (e) => { e.stopPropagation(); expanded = true; drawChips(); };
					}

					const addTrigger = valsEl.createEl('button', {
						type: 'button',
						cls: 'bc-insp-tax-add bc-mono',
						text: t('insp_add_short'),
					});
					addTrigger.onclick = (e) => {
						e.stopPropagation();
						addTrigger.classList.add('bc-hidden');
						const addIn = valsEl.createEl('input', {
							type: 'text',
							cls: 'bc-insp-inline-input bc-insp-st-add-tag',
							placeholder: t('insp_add_tag_ph'),
						});
						const commit = (val: string) => {
							const clean = val.trim();
							addIn.remove();
							addTrigger.classList.remove('bc-hidden');
							if (clean && !arr.includes(clean)) void writeProp(k, [...arr, clean]);
						};
						attachEditorialSuggester({
							input: addIn,
							anchor: valsEl,
							getCandidates: () => pool.filter(v => !arr.includes(v)),
							onSelect: (picked) => commit(picked),
						});
						addIn.addEventListener('keydown', (ev) => {
							if (ev.key === 'Enter') { ev.preventDefault(); commit(addIn.value); }
							else if (ev.key === 'Escape') { ev.preventDefault(); commit(''); }
						});
						addIn.addEventListener('blur', () => {
							window.setTimeout(() => {
								if (addIn.isConnected) commit(addIn.value);
							}, 120);
						});
						addIn.focus();
					};
				};
				drawChips();
			}
		} else {
			// meta_grid: 1px-ruled crisp 2-column read-first grid
			secMeta.setText(String(visibleFields.length));
			const grid = secBody.createDiv('bc-insp-meta-grid');
			for (const k of visibleFields) {
				const raw = readValue(k);
				const isList = Array.isArray(raw);
				const strVal = isList
					? raw.map(v => safeStr(v).trim()).filter(Boolean).join(', ')
					: safeStr(raw).trim();
				const resolved = !isList && onOpenWikilink ? resolveExistingWikilink(app, strVal, rec.filePath) : null;

				const cell = grid.createDiv('bc-insp-meta-cell');
				cell.createDiv({ text: k, cls: 'bc-insp-meta-k bc-mono' });

				if (resolved) {
					const btn = cell.createEl('button', { type: 'button', cls: 'bc-wikilink-chip' });
					createIcon(btn, 'link-2', 11, '', true);
					btn.createSpan({ text: resolved.display });
					btn.onclick = (e) => {
						e.stopPropagation();
						if (resolveWikilinkClickAction(e, space) === 'filter' && onDrillToRecords) drillValue(k, strVal);
						else onOpenWikilink?.(resolved.file);
					};
				} else {
					const valBtn = cell.createEl('button', {
						type: 'button',
						cls: `bc-insp-meta-v${strVal ? '' : ' bc-text-faint'}`,
						text: strVal || '—',
						attr: { title: strVal },
					});
					valBtn.onclick = () => {
						if (isList) {
							openSelectDropdown(valBtn, k, raw, true);
							return;
						}
						valBtn.classList.add('bc-hidden');
						const inp = cell.createEl('input', { type: 'text', cls: 'bc-input bc-mono bc-w-full' });
						inp.value = strVal;
						inp.focus();
						inp.select();
						const commit = () => {
							const next = inp.value.trim();
							inp.remove();
							valBtn.classList.remove('bc-hidden');
							if (next !== strVal) void writeProp(k, next);
						};
						inp.addEventListener('blur', commit);
						inp.addEventListener('keydown', (ev) => {
							if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
							else if (ev.key === 'Escape') { inp.value = strVal; inp.blur(); }
						});
					};
				}
			}
		}
	}

	// Collapsible Technical & Links Drawer (for hidden/URL/ID properties)
	const hiddenKeys = Object.keys(rec.fields).filter(k => hiddenSet.has(k) && k !== space.roles.coverImage);
	if (hiddenKeys.length > 0) {
		const techSec = stream.createDiv('bc-insp-tech-section');
		const techBtn = techSec.createEl('button', {
			type: 'button',
			cls: 'bc-insp-tech-toggle',
			attr: { 'aria-expanded': String(technicalExpanded) },
		});
		techBtn.createSpan({ text: `${t('insp_technical')} (${hiddenKeys.length})` });
		const chevWrap = techBtn.createSpan();
		chevWrap.classList.add('bc-s-103');
		createIcon(chevWrap, technicalExpanded ? 'chevron-down' : 'chevron-right', 13);

		const techBody = techSec.createDiv('bc-insp-tech-body');
		techBody.classList.toggle('bc-hidden', !technicalExpanded);

		const populateTech = () => {
			techBody.empty();
			for (const k of hiddenKeys) {
				const row = techBody.createDiv('bc-inspector-prop-row');
				row.createDiv({ cls: 'bc-insp-key-col bc-mono' }).createSpan({ text: k, attr: { title: k } });
				const valCol = row.createDiv('bc-insp-val-col');
				const raw = rec.fields[k];
				const pType = resolvePropertyType(raw, schemaMap.get(k));
				const isPinned = pinnedLinkSet.has(k);
				const isUrl = isExternalLinkValue(safeStr(raw)) !== null;
				renderInspectorFieldEditor({
					valCol,
					propKey: k,
					propType: pType,
					val: raw,
					valuePool,
					writeProp,
					space,
					isLinkPinned: isPinned,
					pinLimitReached: !isPinned && pinnedLinks.length >= 6,
					onTogglePinLink: isUrl ? () => {
						const cur = normalizePinnedLinks(space.pinnedLinkProperties);
						const idx = cur.findIndex(x => x.property === k);
						if (idx >= 0) cur.splice(idx, 1);
						else if (cur.length < 6) cur.push({ property: k });
						space.pinnedLinkProperties = cur;
						persistSpace();
						renderDrawer();
					} : undefined,
					app,
					sourcePath: rec.filePath,
					onOpenWikilink,
					onFilterValue: onDrillToRecords ? (val) => drillValue(k, val) : undefined,
					resolveWikilinkSpaceName,
				});
			}
		};

		if (technicalExpanded) populateTech();

		techBtn.onclick = () => {
			const willOpen = techBody.classList.contains('bc-hidden');
			onSetTechnicalExpanded(willOpen);
			techBtn.setAttribute('aria-expanded', String(willOpen));
			techBody.classList.toggle('bc-hidden', !willOpen);
			chevWrap.empty();
			createIcon(chevWrap, willOpen ? 'chevron-down' : 'chevron-right', 13);
			if (willOpen && !techBody.childElementCount) populateTech();
		};
	}
}
