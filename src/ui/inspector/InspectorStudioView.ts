import { Notice, type App, type TFile } from 'obsidian';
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
import { openDurationCalculatorPopover } from './DurationCalculatorPopover';
import { resolveHiddenFields, resolvePropertyType } from './InspectorFieldOrganizer';
import { isInspectorValueEmpty, resolveInspectorSections } from './InspectorLayoutDefaults';
import { t } from '../../i18n';

const TAG_ROW_CLAMP = 5;

export type InspectorDossierTab = 'overview' | 'properties' | 'notes';

const UPPER_TECH_TOKENS = new Set(['id', 'url', 'uri', 'api', 'uuid', 'isbn', 'doi', 'http', 'json', 'yaml', 'pdf']);

/**
 * Pure domain-agnostic key-to-label formatter for Studio View readability:
 * transforms `camelCase`, `snake_case`, and `kebab-case` keys into crisp Title Case
 * while keeping raw YAML keys intact on hover tooltips.
 */
export function formatInspectorFieldLabel(rawKey: string): string {
	const isFormula = rawKey.startsWith('formula.');
	const stripped = isFormula ? rawKey.slice('formula.'.length) : rawKey.replace(/^file\./, '');
	const spaced = stripped
		.replace(/[_-]+/g, ' ')
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
		.trim();
	if (!spaced) return rawKey;
	const formatted = spaced
		.split(/\s+/)
		.map((tok) => {
			const low = tok.toLowerCase();
			if (UPPER_TECH_TOKENS.has(low)) return low.toUpperCase();
			return tok.charAt(0).toUpperCase() + tok.slice(1);
		})
		.join(' ');
	return isFormula ? `ƒ ${formatted}` : formatted;
}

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
	/** Active Editorial Dossier tab ('overview' renders spotlight sections; 'properties' renders taxonomy, details & technical). */
	activeTab?: 'overview' | 'properties';
	propertySearch?: string;
	onPropertySearchChange?: (q: string) => void;
	technicalExpanded: boolean;
	onSetTechnicalExpanded: (expanded: boolean) => void;
	writeProp: (key: string, nextValue: unknown, rerenderSelf?: boolean) => Promise<void>;
	persistSpace: () => void;
	renderDrawer: () => void;
	closeInspector: () => void;
	onDrillToRecords?: (spaceId: string, field: string, value: string | null) => void;
	onOpenWikilink?: (file: TFile) => void;
	resolveWikilinkSpaceName?: (file: TFile) => string | null;
	renderOverviewExtras?: (stream: HTMLElement) => void;
}

const OVERVIEW_SECTION_STYLES = new Set(['action_bar', 'stats_strip', 'dates_strip']);

/** Counts metadata properties displayed inside the Properties tab (taxonomy + details + technical). */
export function countStudioPropertiesTabFields(
	space: SpaceConfig,
	schema: PropertyDescriptor[],
	valuePool: Map<string, string[]>,
	rec: VaultRecord,
): number {
	const sections = resolveInspectorSections(space, schema, valuePool, rec);
	const keys = new Set<string>();
	for (const sec of sections) {
		if (!OVERVIEW_SECTION_STYLES.has(sec.style)) {
			for (const k of sec.fields) keys.add(k);
		}
	}
	const allKeys = new Set<string>([
		...Object.keys(rec.fields),
		...schema.filter(p => p.kind === 'note').map(p => p.key),
	]);
	const hiddenSet = resolveHiddenFields(space, allKeys);
	for (const k of Object.keys(rec.fields)) {
		if (hiddenSet.has(k) && k !== space.roles.coverImage) keys.add(k);
	}
	return keys.size;
}

/**
 * Side Inspector v4 — Editorial Dossier Tabbed Studio View.
 * - Overview tab: Action Bar (multi-select dropdowns + flags), 2-col spacious Time & Scores,
 *   Timeline strip, collapsible Addon cards, and Quick Note preview.
 * - Properties tab: Searchable Classification rows, ruled Details grid, and clean key:value Technical drawer.
 */
export function renderInspectorStudioView(params: InspectorStudioViewParams): void {
	const {
		body,
		app,
		rec,
		space,
		schema,
		valuePool,
		activeTab = 'overview',
		propertySearch = '',
		onPropertySearchChange,
		technicalExpanded,
		onSetTechnicalExpanded,
		writeProp,
		persistSpace,
		renderDrawer,
		closeInspector,
		onDrillToRecords,
		onOpenWikilink,
		resolveWikilinkSpaceName,
		renderOverviewExtras,
	} = params;

	const schemaMap = new Map<string, PropertyDescriptor>(schema.map(p => [p.key, p]));
	const allSections = resolveInspectorSections(space, schema, valuePool, rec);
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

	const sections = allSections.filter(sec =>
		activeTab === 'overview'
			? OVERVIEW_SECTION_STYLES.has(sec.style)
			: !OVERVIEW_SECTION_STYLES.has(sec.style),
	);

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
			space.inspectorSections = allSections.map(s => ({ ...s, fields: [...s.fields] }));
		}
		const target = space.inspectorSections.find(s => s.id === sec.id);
		if (target) target.collapsed = collapsed;
		persistSpace();
	};

	let currentSearch = propertySearch.trim().toLowerCase();
	const matchesQuery = (k: string, raw: unknown): boolean => {
		if (!currentSearch) return true;
		if (k.toLowerCase().includes(currentSearch)) return true;
		if (formatInspectorFieldLabel(k).toLowerCase().includes(currentSearch)) return true;
		if (Array.isArray(raw)) {
			return raw.some(v => safeStr(v).toLowerCase().includes(currentSearch));
		}
		return safeStr(raw).toLowerCase().includes(currentSearch);
	};

	if (activeTab === 'properties') {
		const searchBar = stream.createDiv('bc-insp-prop-search-bar');
		const sWrap = searchBar.createDiv('bc-insp-prop-search-wrap');
		createIcon(sWrap, 'search', 12, 'bc-insp-prop-search-ico');
		const sIn = sWrap.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono bc-insp-prop-search-in',
			placeholder: t('insp_prop_search_ph'),
			value: propertySearch,
		});
		sIn.addEventListener('input', () => {
			currentSearch = sIn.value.trim().toLowerCase();
			onPropertySearchChange?.(sIn.value);
			drawSections();
		});
	}

	const sectionsHost = stream.createDiv('bc-insp-studio-sections');

	const drawSections = () => {
		sectionsHost.empty();
		for (const sec of sections) {
			const visibleFields = (hideEmpty
				? sec.fields.filter(k => !isInspectorValueEmpty(readValue(k)))
				: sec.fields
			)
				.filter(k => !(sec.style === 'meta_grid' && pinnedLinkSet.has(k)))
				.filter(k => activeTab !== 'properties' || matchesQuery(k, readValue(k)));
			if (visibleFields.length === 0) continue;

			const secEl = sectionsHost.createDiv('bc-insp-st-sec');
			const head = secEl.createDiv('bc-insp-st-sec-head');

			let isCollapsed = Boolean(sec.collapsed) && !currentSearch;
			const toggleBtn = head.createEl('button', { type: 'button', cls: 'bc-insp-st-sec-toggle bc-mono' });
			const chev = createIcon(toggleBtn, isCollapsed ? 'chevron-right' : 'chevron-down', 12);
			toggleBtn.createSpan({ text: sec.title });

			const headRight = head.createDiv('bc-insp-st-sec-right');
			const secMeta = headRight.createSpan('bc-insp-st-sec-meta bc-mono');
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
						slot.createSpan({ text: formatInspectorFieldLabel(k), cls: 'bc-insp-act-k bc-mono', attr: { title: k } });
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
						const btn = flags.createEl('button', { type: 'button', cls: 'bc-insp-flag-btn bc-mono', attr: { title: k } });
						btn.dataset.active = String(isTrue);
						btn.createSpan({ text: formatInspectorFieldLabel(k), cls: 'bc-ellipsis' });
						btn.createSpan({ text: isTrue ? 'ON' : 'OFF', cls: 'bc-insp-flag-ind' });
						btn.onclick = () => { void writeProp(k, !isTrue); };
					}
				}
			} else if (sec.style === 'stats_strip') {
				const strip = secBody.createDiv('bc-insp-stats-strip is-dossier');
				strip.dataset.cols = String(visibleFields.length === 1 ? 1 : 2);
				visibleFields.forEach((k) => {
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
						cls: `bc-insp-stat-cell is-editorial${!hasVal && isInspectorValueEmpty(raw) ? ' is-empty' : ''}`,
					});
					const mainCol = cell.createDiv('bc-insp-stat-main');
					mainCol.createSpan({ text: formatInspectorFieldLabel(k), cls: 'bc-insp-stat-k bc-mono', attr: { title: k } });
					mainCol.createSpan({ text: displayVal, cls: 'bc-insp-stat-v bc-display' });

					if (isDuration) {
						const subWrap = cell.createSpan('bc-insp-stat-sub bc-mono');
						subWrap.createSpan({ text: hasVal ? `${Math.round(numVal)}${fmt?.mode === 'duration_sec' ? 's' : 'm'}` : '—' });
						createIcon(subWrap, 'calculator', 11, 'bc-insp-stat-calc-ico');
					} else if (isFormula) {
						cell.createSpan({ text: 'formula', cls: 'bc-insp-stat-sub bc-mono' });
					}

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
							const inp = mainCol.createEl('input', {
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
					cell.createSpan({ text: formatInspectorFieldLabel(k), cls: 'bc-insp-tl-k bc-mono', attr: { title: k } });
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
					row.createSpan({ text: formatInspectorFieldLabel(k), cls: 'bc-insp-tax-k bc-mono', attr: { title: k } });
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
							text: '+',
							attr: { title: t('insp_add_tag_ph'), 'aria-label': t('insp_add_tag_ph') },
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
					cell.createDiv({ text: formatInspectorFieldLabel(k), cls: 'bc-insp-meta-k bc-mono', attr: { title: k } });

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
								openSelectDropdown(valBtn, k, readValue(k), true, valBtn);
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

		// Overview tab extras (Collapsible Addon/Lootar Cards + Quick Note Preview + Backlinks)
		if (activeTab === 'overview') {
			renderOverviewExtras?.(sectionsHost);
			return;
		}

		// Properties tab: Clean key:value Technical & Links Accordion (click-to-edit + copy + pin URL)
		const hiddenKeys = Object.keys(rec.fields)
			.filter(k => hiddenSet.has(k) && k !== space.roles.coverImage)
			.filter(k => matchesQuery(k, rec.fields[k]));

		if (hiddenKeys.length > 0) {
			const techSec = sectionsHost.createDiv('bc-insp-tech-section is-clean');
			const isOpen = technicalExpanded || Boolean(currentSearch);
			const techBtn = techSec.createEl('button', {
				type: 'button',
				cls: 'bc-insp-tech-toggle',
				attr: { 'aria-expanded': String(isOpen) },
			});
			techBtn.createSpan({ text: `${t('insp_technical')} (${hiddenKeys.length})` });
			const chevWrap = techBtn.createSpan();
			chevWrap.classList.add('bc-s-103');
			createIcon(chevWrap, isOpen ? 'chevron-down' : 'chevron-right', 13);

			const techBody = techSec.createDiv('bc-insp-tech-body is-clean');
			techBody.classList.toggle('bc-hidden', !isOpen);

			const populateTech = () => {
				techBody.empty();
				for (const k of hiddenKeys) {
					const raw = rec.fields[k];
					const strVal = Array.isArray(raw) ? raw.map(v => safeStr(v)).join(', ') : safeStr(raw).trim();
					const safeUrl = isExternalLinkValue(strVal);
					const isPinned = pinnedLinkSet.has(k);

					const row = techBody.createDiv('bc-insp-tech-row-clean');
					row.createSpan({ text: k, cls: 'bc-insp-tech-k bc-mono', attr: { title: k } });

					const valBtn = row.createEl('button', {
						type: 'button',
						cls: `bc-insp-tech-v bc-mono${strVal ? '' : ' bc-text-faint'}`,
						text: strVal || '—',
						attr: { title: strVal || k },
					});
					valBtn.onclick = () => {
						valBtn.classList.add('bc-hidden');
						const inp = row.createEl('input', { type: 'text', cls: 'bc-input bc-mono bc-insp-tech-in' });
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

					const acts = row.createDiv('bc-insp-tech-acts');
					if (safeUrl) {
						const pinBtn = acts.createEl('button', {
							type: 'button',
							cls: `bc-insp-tech-ico${isPinned ? ' is-active' : ''}`,
							attr: { title: isPinned ? t('insp_unpin_link') : t('insp_pin_link') },
						});
						createIcon(pinBtn, 'pin', 11);
						pinBtn.onclick = (e) => {
							e.stopPropagation();
							const cur = normalizePinnedLinks(space.pinnedLinkProperties);
							const idx = cur.findIndex(x => x.property === k);
							if (idx >= 0) cur.splice(idx, 1);
							else if (cur.length < 6) cur.push({ property: k });
							space.pinnedLinkProperties = cur;
							persistSpace();
							renderDrawer();
						};
						const openUrlBtn = acts.createEl('button', {
							type: 'button',
							cls: 'bc-insp-tech-ico',
							attr: { title: safeUrl },
						});
						createIcon(openUrlBtn, 'external-link', 11);
						openUrlBtn.onclick = (e) => {
							e.stopPropagation();
							window.open(safeUrl, '_blank', 'noopener,noreferrer');
						};
					} else if (strVal) {
						const copyBtn = acts.createEl('button', {
							type: 'button',
							cls: 'bc-insp-tech-ico',
							attr: { title: t('insp_copy_value') },
						});
						createIcon(copyBtn, 'copy', 11);
						copyBtn.onclick = (e) => {
							e.stopPropagation();
							if (navigator.clipboard?.writeText) {
								void navigator.clipboard.writeText(strVal).then(() => {
									new Notice(t('insp_copied_notice'), 1000);
								});
							}
						};
					}
				}
			};

			if (isOpen) populateTech();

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
	};

	drawSections();
}
