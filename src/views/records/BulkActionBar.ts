import { Notice } from 'obsidian';
import type { PropertyDescriptor, SpaceConfig, SpaceListConfig, VaultRecord } from '../../types';
import type { BatchPropertyOp, SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import { safeStr, uid } from '../../core/utils';
import {
	attachEditorialSuggester,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
	getPropertyTypeIcon,
	openEditorialDatePicker,
} from '../../ui/primitives';
import { isWritableField, parseCellInput } from './RecordsRenderer';
import { t } from '../../i18n';

export interface BulkActionBarParams {
	parent: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	getItems: () => VaultRecord[];
	getAllRecords: () => VaultRecord[];
	selectedPaths: ReadonlySet<string>;
	onSelectAll: () => void;
	onClearSelection: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onAfterBatchApplied: () => void;
}

type ListEditMode = 'append' | 'replace' | 'remove';

const SUGGEST_POOL_CAP = 1200;

function collectValuePool(records: VaultRecord[], field: string, formulas: SpaceConfig['formulas']): string[] {
	const seen = new Set<string>();
	const add = (v: unknown) => {
		if (v === undefined || v === null || typeof v === 'object' || typeof v === 'boolean') return;
		const s = safeStr(v).trim();
		if (s && seen.size < SUGGEST_POOL_CAP) seen.add(s);
	};
	for (let i = 0; i < records.length; i++) {
		const raw = FormulaEngine.getRecordValue(records[i], field, formulas);
		if (Array.isArray(raw)) raw.forEach(add);
		else add(raw);
		if (seen.size >= SUGGEST_POOL_CAP) break;
	}
	return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

/**
 * Floating Editorial Bottom Action Pill for Curio Library Bulk Multi-Select & Batch Edit.
 * Mounts into the Records pane ONLY when `selectedPaths.size > 0` (zero idle toolbar clutter).
 */
export class BulkActionBar {
	private dockEl: HTMLElement | null = null;
	private countEl: HTMLElement | null = null;
	private selectAllBtn: HTMLButtonElement | null = null;
	private setPropBtn: HTMLButtonElement | null = null;
	private addListBtn: HTMLButtonElement | null = null;
	private toggleFavBtn: HTMLButtonElement | null = null;
	private clearBtn: HTMLButtonElement | null = null;
	private progressEl: HTMLElement | null = null;
	private busy = false;
	private destroyed = false;

	constructor(private params: BulkActionBarParams) {}

	public sync(): void {
		if (this.destroyed) return;
		const count = this.params.selectedPaths.size;
		if (count === 0 && !this.busy) {
			this.unmount();
			return;
		}
		if (!this.dockEl || !this.dockEl.isConnected) {
			this.mount();
		}
		this.updateBarState();
	}

	public destroy(): void {
		this.destroyed = true;
		this.unmount();
	}

	private unmount(): void {
		if (this.setPropBtn) closePopoverForHost(this.setPropBtn, 'bulk-set-prop');
		if (this.addListBtn) closePopoverForHost(this.addListBtn, 'bulk-add-list');
		this.dockEl?.remove();
		this.params.parent.classList.remove('has-bulk-dock');
		this.dockEl = null;
		this.countEl = null;
		this.selectAllBtn = null;
		this.setPropBtn = null;
		this.addListBtn = null;
		this.toggleFavBtn = null;
		this.clearBtn = null;
		this.progressEl = null;
	}

	private mount(): void {
		const dock = this.params.parent.createDiv('bc-bulk-dock');
		this.params.parent.classList.add('has-bulk-dock');
		const bar = dock.createDiv('bc-bulk-bar');
		bar.setAttribute('role', 'toolbar');
		bar.setAttribute('aria-label', t('bulk_set_prop'));

		const left = bar.createDiv('bc-bulk-left');
		const countEl = left.createSpan({ cls: 'bc-bulk-count bc-mono' });
		const selectAllBtn = left.createEl('button', {
			type: 'button',
			text: t('bulk_select_all'),
			cls: 'bc-bulk-link-btn',
		});
		selectAllBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			if (this.busy) return;
			this.params.onSelectAll();
		});

		bar.createSpan('bc-bulk-sep');

		const actions = bar.createDiv('bc-bulk-actions');

		const setPropBtn = actions.createEl('button', {
			type: 'button',
			cls: 'bc-bulk-btn bc-bulk-btn-primary',
		});
		createIcon(setPropBtn, 'sliders-horizontal', 13);
		setPropBtn.createSpan({ text: t('bulk_set_prop') });
		setPropBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			if (this.busy) return;
			this.openSetPropertyPopover(setPropBtn);
		});

		const addListBtn = actions.createEl('button', {
			type: 'button',
			cls: 'bc-bulk-btn',
		});
		createIcon(addListBtn, 'list-plus', 13);
		addListBtn.createSpan({ text: t('bulk_add_list') });
		addListBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			if (this.busy) return;
			this.openAddToListPopover(addListBtn);
		});

		const toggleFavBtn = actions.createEl('button', {
			type: 'button',
			cls: 'bc-bulk-btn bc-bulk-fav-btn',
		});
		createIcon(toggleFavBtn, 'heart', 13);
		toggleFavBtn.createSpan({ text: t('bulk_toggle_fav') });
		toggleFavBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			if (this.busy) return;
			void this.runToggleFavorites();
		});

		const progressEl = bar.createSpan('bc-bulk-progress bc-mono bc-hidden');

		bar.createSpan('bc-bulk-sep');

		const clearBtn = bar.createEl('button', {
			type: 'button',
			cls: 'bc-bulk-clear-btn',
			attr: {
				'aria-label': t('bulk_clear'),
				title: `${t('bulk_clear')} (Esc)`,
			},
		});
		createIcon(clearBtn, 'x', 14);
		clearBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			if (this.busy) return;
			this.params.onClearSelection();
		});

		this.dockEl = dock;
		this.countEl = countEl;
		this.selectAllBtn = selectAllBtn;
		this.setPropBtn = setPropBtn;
		this.addListBtn = addListBtn;
		this.toggleFavBtn = toggleFavBtn;
		this.progressEl = progressEl;
		this.clearBtn = clearBtn;
	}

	private updateBarState(): void {
		const { selectedPaths, space, getItems, getAllRecords } = this.params;
		const count = selectedPaths.size;
		if (this.countEl) {
			this.countEl.setText(t('bulk_selected', { count }));
		}
		if (this.selectAllBtn) {
			const items = getItems();
			const allSelected = items.length > 0 && items.every(r => selectedPaths.has(r.filePath));
			this.selectAllBtn.classList.toggle('bc-hidden', allSelected || this.busy);
			this.selectAllBtn.disabled = this.busy;
		}
		if (this.setPropBtn) this.setPropBtn.disabled = this.busy;
		if (this.addListBtn) {
			this.addListBtn.classList.toggle('bc-hidden', space.features.listsEnabled === false);
			this.addListBtn.disabled = this.busy;
		}
		if (this.toggleFavBtn) {
			this.toggleFavBtn.disabled = this.busy;
			const allFav = this.areAllSelectedFavorites(getAllRecords(), getItems());
			this.toggleFavBtn.dataset.active = String(allFav && count > 0);
		}
		if (this.clearBtn) this.clearBtn.disabled = this.busy;
		if (this.progressEl) {
			this.progressEl.classList.toggle('bc-hidden', !this.busy);
		}
	}

	private resolveSelectedRecords(allRecords: VaultRecord[], items: VaultRecord[]): VaultRecord[] {
		const byPath = new Map<string, VaultRecord>();
		for (let i = 0; i < allRecords.length; i++) byPath.set(allRecords[i].filePath, allRecords[i]);
		for (let i = 0; i < items.length; i++) {
			if (!byPath.has(items[i].filePath)) byPath.set(items[i].filePath, items[i]);
		}
		const out: VaultRecord[] = [];
		for (const fp of this.params.selectedPaths) {
			const rec = byPath.get(fp);
			if (rec) out.push(rec);
		}
		return out;
	}

	private areAllSelectedFavorites(allRecords: VaultRecord[], items: VaultRecord[]): boolean {
		const recs = this.resolveSelectedRecords(allRecords, items);
		if (!recs.length) return false;
		return recs.every(r => isRecordFavorite(this.params.space, r));
	}

	private setProgress(done: number, total: number): void {
		if (!this.progressEl) return;
		this.progressEl.setText(`${done}/${total}`);
	}

	private async executeBatchPropertyOp(key: string, op: BatchPropertyOp): Promise<void> {
		const paths = Array.from(this.params.selectedPaths);
		if (!paths.length || this.busy) return;

		this.busy = true;
		this.updateBarState();
		this.setProgress(0, paths.length);

		try {
			const res = await this.params.spaceIndex.batchUpdateNoteProperty(paths, key, op, {
				onProgress: (done, total) => {
					this.setProgress(done, total);
				},
			});
			new Notice(t('bulk_applied', { count: res.updated }), 2200);
			this.busy = false;
			this.params.onAfterBatchApplied();
		} finally {
			this.busy = false;
			if (!this.destroyed) this.sync();
		}
	}

	private openSetPropertyPopover(host: HTMLButtonElement): void {
		const popKey = 'bulk-set-prop';
		if (closePopoverForHost(host, popKey)) return;

		const { space, spaceIndex, getAllRecords, getItems } = this.params;
		const writableProps = spaceIndex
			.getSchema(space)
			.filter(p => p.kind === 'note' && isWritableField(p.key));

		const { el: pop, close } = createAnchoredPopover({
			host,
			key: popKey,
			align: 'center',
			width: '308px',
			maxHeight: 380,
		});
		pop.addClass('bc-bulk-pop');

		let selectedProp: PropertyDescriptor | null = null;
		let searchQuery = '';

		const drawPicker = () => {
			pop.empty();
			const head = pop.createDiv('bc-bulk-pop-head');
			const headL = head.createDiv('bc-bulk-pop-head-l');
			createIcon(headL, 'sliders-horizontal', 13);
			headL.createSpan({ text: t('bulk_set_prop'), cls: 'bc-bulk-pop-title bc-mono' });
			head.createSpan({ text: String(this.params.selectedPaths.size), cls: 'bc-bulk-pop-badge bc-mono' });

			const searchWrap = pop.createDiv('bc-bulk-pop-search-wrap');
			const searchIn = searchWrap.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-bulk-pop-search',
				placeholder: t('prop_search_ph'),
				value: searchQuery,
			});

			const listEl = pop.createDiv('bc-bulk-pop-list bc-scroll');

			const renderRows = () => {
				listEl.empty();
				const q = searchQuery.trim().toLowerCase();
				const matches = q
					? writableProps.filter(p => p.key.toLowerCase().includes(q) || p.type.toLowerCase().includes(q))
					: writableProps;

				if (!matches.length) {
					const rawTyped = searchQuery.trim();
					if (rawTyped && isWritableField(rawTyped)) {
						const customRow = listEl.createEl('button', { type: 'button', cls: 'bc-bulk-prop-row' });
						createIcon(customRow, 'plus', 13, 'bc-prop-type-ico');
						customRow.createSpan({ text: rawTyped, cls: 'bc-mono bc-bulk-prop-key' });
						customRow.addEventListener('click', () => {
							selectedProp = {
								key: rawTyped,
								kind: 'note',
								type: 'text',
								coverage: 0,
								sampleValues: [],
							};
							drawEditor(selectedProp);
						});
					} else {
						listEl.createDiv({ text: '—', cls: 'bc-bulk-pop-empty bc-mono' });
					}
					return;
				}

				for (let i = 0; i < matches.length; i++) {
					const desc = matches[i];
					const row = listEl.createEl('button', { type: 'button', cls: 'bc-bulk-prop-row' });
					createIcon(row, getPropertyTypeIcon(desc), 13, 'bc-prop-type-ico');
					row.createSpan({ text: desc.key, cls: 'bc-mono bc-bulk-prop-key', attr: { title: desc.key } });
					row.createSpan({ text: desc.type, cls: 'bc-bulk-prop-type bc-mono' });
					row.addEventListener('click', () => {
						selectedProp = desc;
						drawEditor(desc);
					});
				}
			};

			searchIn.addEventListener('input', () => {
				searchQuery = searchIn.value;
				renderRows();
			});
			renderRows();
			searchIn.focus({ preventScroll: true });
		};

		const drawEditor = (desc: PropertyDescriptor) => {
			pop.empty();
			const head = pop.createDiv('bc-bulk-pop-head');
			const backBtn = head.createEl('button', {
				type: 'button',
				cls: 'bc-bulk-pop-back',
				attr: { 'aria-label': t('bulk_set_prop') },
			});
			createIcon(backBtn, 'arrow-left', 13);
			createIcon(backBtn, getPropertyTypeIcon(desc), 13, 'bc-prop-type-ico');
			backBtn.createSpan({ text: desc.key, cls: 'bc-mono bc-bulk-pop-key', attr: { title: desc.key } });
			backBtn.addEventListener('click', () => {
				selectedProp = null;
				drawPicker();
			});
			head.createSpan({ text: String(this.params.selectedPaths.size), cls: 'bc-bulk-pop-badge bc-mono' });

			const body = pop.createDiv('bc-bulk-pop-body');
			let boolValue = true;
			let listMode: ListEditMode = 'append';
			let valueInput: HTMLInputElement | null = null;

			const recordsForPool = (() => {
				const all = getAllRecords();
				return all.length ? all : getItems();
			})();

			const submitApply = () => {
				if (desc.type === 'boolean') {
					close();
					void this.executeBatchPropertyOp(desc.key, { mode: 'set', value: boolValue });
					return;
				}
				const rawStr = valueInput?.value ?? '';
				if (desc.type === 'list') {
					const parsed = parseCellInput(rawStr, 'list');
					const tokens = parsed.ok && Array.isArray(parsed.value) ? (parsed.value as string[]) : [];
					if (listMode === 'append') {
						if (!tokens.length) {
							valueInput?.focus();
							return;
						}
						close();
						void this.executeBatchPropertyOp(desc.key, { mode: 'list_append', values: tokens });
						return;
					}
					if (listMode === 'remove') {
						if (!tokens.length) {
							valueInput?.focus();
							return;
						}
						close();
						void this.executeBatchPropertyOp(desc.key, { mode: 'list_remove', values: tokens });
						return;
					}
					close();
					void this.executeBatchPropertyOp(
						desc.key,
						tokens.length ? { mode: 'set', value: tokens } : { mode: 'clear' },
					);
					return;
				}

				const parsed = parseCellInput(rawStr, desc.type);
				if (!parsed.ok) {
					valueInput?.classList.add('is-invalid');
					new Notice(t('inline_edit_invalid'));
					return;
				}
				close();
				if (parsed.value === undefined) {
					void this.executeBatchPropertyOp(desc.key, { mode: 'clear' });
				} else {
					void this.executeBatchPropertyOp(desc.key, { mode: 'set', value: parsed.value });
				}
			};

			if (desc.type === 'boolean') {
				const boolRow = body.createDiv('bc-bulk-bool-row');
				const stateLbl = boolRow.createSpan({ text: t('edit_bool_true'), cls: 'bc-bulk-bool-lbl' });
				createEditorialToggle({
					parent: boolRow,
					checked: boolValue,
					ariaLabel: desc.key,
					onChange: (checked) => {
						boolValue = checked;
						stateLbl.setText(checked ? t('edit_bool_true') : t('edit_bool_false'));
					},
				});
			} else if (desc.type === 'date') {
				const dateRow = body.createDiv('bc-bulk-date-row');
				valueInput = dateRow.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-bulk-val-in bc-mono',
					placeholder: 'YYYY-MM-DD',
				});
				const calBtn = dateRow.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-icon bc-bulk-date-btn',
					attr: { 'aria-label': desc.key },
				});
				createIcon(calBtn, 'calendar', 14);
				calBtn.addEventListener('click', (e) => {
					e.stopPropagation();
					openEditorialDatePicker({
						host: calBtn,
						value: valueInput?.value ?? '',
						align: 'right',
						onSelect: (iso) => {
							if (valueInput) {
								valueInput.value = iso;
								valueInput.classList.remove('is-invalid');
							}
						},
					});
				});
			} else {
				if (desc.type === 'list') {
					createEditorialSegmented<ListEditMode>({
						parent: body,
						fullWidth: true,
						value: listMode,
						options: [
							{ value: 'append', label: t('bulk_list_mode_append') },
							{ value: 'replace', label: t('bulk_list_mode_replace') },
							{ value: 'remove', label: t('bulk_list_mode_remove') },
						],
						onChange: (m) => { listMode = m; },
					});
				}

				valueInput = body.createEl('input', {
					type: 'text',
					cls: `bc-input bc-bulk-val-in${desc.type === 'number' ? ' bc-mono' : ''}`,
					placeholder: t('bulk_value_ph'),
				});

				const pool = collectValuePool(recordsForPool, desc.key, space.formulas);
				if (pool.length > 0 && (desc.type === 'text' || desc.type === 'list' || desc.type === 'number')) {
					const isList = desc.type === 'list';
					attachEditorialSuggester({
						input: valueInput,
						anchor: valueInput,
						maxItems: 14,
						getCandidates: () => {
							if (!isList) return pool;
							const typed = valueInput?.value ?? '';
							const prefix = /^[\s\S]*,\s*/.exec(typed)?.[0] ?? '';
							const already = new Set(typed.split(',').slice(0, -1).map(s => s.trim().toLowerCase()));
							const tail = typed.slice(prefix.length).trim().toLowerCase();
							return pool
								.filter(v => !already.has(v.toLowerCase()) && v.toLowerCase().includes(tail))
								.map(v => prefix + v);
						},
						onSelect: (val) => {
							if (!valueInput) return;
							valueInput.value = val;
							valueInput.classList.remove('is-invalid');
							if (isList) valueInput.setSelectionRange(val.length, val.length);
						},
					});
				}
			}

			if (valueInput) {
				const inp = valueInput;
				inp.addEventListener('input', () => inp.classList.remove('is-invalid'));
				inp.addEventListener('keydown', (ke) => {
					if (ke.key === 'Enter') {
						ke.preventDefault();
						ke.stopPropagation();
						submitApply();
					}
				});
				inp.focus({ preventScroll: true });
			}

			const foot = pop.createDiv('bc-bulk-pop-foot');
			const clrBtn = foot.createEl('button', {
				type: 'button',
				text: t('bulk_clear_value'),
				cls: 'bc-btn bc-btn-ghost bc-bulk-clear-val-btn',
			});
			clrBtn.addEventListener('click', () => {
				close();
				void this.executeBatchPropertyOp(desc.key, { mode: 'clear' });
			});

			const applyBtn = foot.createEl('button', {
				type: 'button',
				text: t('bulk_apply'),
				cls: 'bc-btn bc-btn-accent bc-bulk-apply-btn',
			});
			applyBtn.addEventListener('click', submitApply);
		};

		drawPicker();
	}

	private openAddToListPopover(host: HTMLButtonElement): void {
		const popKey = 'bulk-add-list';
		if (closePopoverForHost(host, popKey)) return;

		const { space } = this.params;
		const { el: pop, close } = createAnchoredPopover({
			host,
			key: popKey,
			align: 'center',
			width: '272px',
			maxHeight: 360,
		});
		pop.addClass('bc-bulk-pop');

		const staticLists = (space.lists ?? []).filter(l => l.kind === 'static');
		const selected = this.params.selectedPaths;

		const head = pop.createDiv('bc-bulk-pop-head');
		const headL = head.createDiv('bc-bulk-pop-head-l');
		createIcon(headL, 'list-plus', 13);
		headL.createSpan({ text: t('bulk_add_list'), cls: 'bc-bulk-pop-title bc-mono' });
		head.createSpan({ text: String(selected.size), cls: 'bc-bulk-pop-badge bc-mono' });

		const listEl = pop.createDiv('bc-bulk-pop-list bc-scroll');
		if (!staticLists.length) {
			listEl.createDiv({ text: t('insp_lists_empty'), cls: 'bc-bulk-pop-empty bc-mono' });
		} else {
			for (let i = 0; i < staticLists.length; i++) {
				const lst = staticLists[i];
				const existingSet = new Set(lst.itemPaths ?? []);
				let alreadyIn = 0;
				for (const fp of selected) {
					if (existingSet.has(fp)) alreadyIn++;
				}
				const allIn = selected.size > 0 && alreadyIn === selected.size;
				const row = listEl.createEl('button', { type: 'button', cls: 'bc-bulk-prop-row' });
				row.dataset.active = String(allIn);

				const box = row.createSpan('bc-bulk-list-chk');
				if (allIn) createIcon(box, 'check', 11);
				else if (alreadyIn > 0) createIcon(box, 'minus', 11);

				row.createSpan({ text: lst.name, cls: 'bc-bulk-prop-key', attr: { title: lst.name } });
				row.createSpan({ text: String(lst.itemPaths?.length ?? 0), cls: 'bc-bulk-prop-type bc-mono' });

				row.addEventListener('click', () => {
					const nextPaths = [...(lst.itemPaths ?? [])];
					let added = 0;
					for (const fp of selected) {
						if (!existingSet.has(fp)) {
							existingSet.add(fp);
							nextPaths.push(fp);
							added++;
						}
					}
					lst.itemPaths = nextPaths;
					close();
					void this.params.onSave(false).then(() => {
						new Notice(t('bulk_applied', { count: added > 0 ? added : selected.size }), 2000);
					});
				});
			}
		}

		const createRow = pop.createDiv('bc-bulk-list-create');
		const newIn = createRow.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-bulk-list-new-in',
			placeholder: t('insp_new_list_ph'),
		});
		const addOk = createRow.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-accent bc-bulk-list-new-btn',
			attr: { 'aria-label': t('bulk_add_list') },
		});
		createIcon(addOk, 'plus', 13);

		const commitNew = () => {
			const name = newIn.value.trim();
			if (!name) return;
			if (!space.lists) space.lists = [];
			const paths = Array.from(selected);
			const nl: SpaceListConfig = {
				id: uid('list'),
				name,
				kind: 'static',
				itemPaths: paths,
				createdAt: Date.now(),
			};
			space.lists.unshift(nl);
			close();
			void this.params.onSave(false).then(() => {
				new Notice(t('bulk_applied', { count: paths.length }), 2000);
			});
		};
		addOk.addEventListener('click', commitNew);
		newIn.addEventListener('keydown', (ke) => {
			if (ke.key === 'Enter') {
				ke.preventDefault();
				commitNew();
			}
		});
	}

	private async runToggleFavorites(): Promise<void> {
		const { space, spaceIndex, selectedPaths, getAllRecords, getItems } = this.params;
		const paths = Array.from(selectedPaths);
		if (!paths.length || this.busy) return;

		const recs = this.resolveSelectedRecords(getAllRecords(), getItems());
		const shouldFavorite = recs.some(r => !isRecordFavorite(space, r));
		const favProp = space.features.favoriteProperty?.trim();
		const favValRaw = space.features.favoriteValue?.trim();

		if (favProp && isWritableField(favProp)) {
			const schemaMap = spaceIndex.getSchemaMap(space);
			const favDesc = schemaMap.get(favProp);
			let op: BatchPropertyOp;

			if (!favValRaw) {
				op = { mode: 'set', value: shouldFavorite };
			} else {
				const low = favValRaw.toLowerCase();
				if (low === 'true' || low === 'false') {
					const targetBool = low === 'true';
					op = { mode: 'set', value: shouldFavorite ? targetBool : !targetBool };
				} else if (favDesc?.type === 'list' || recs.some(r => Array.isArray(r.fields[favProp]))) {
					op = shouldFavorite
						? { mode: 'list_append', values: [favValRaw] }
						: { mode: 'list_remove', values: [favValRaw] };
				} else {
					const num = Number(favValRaw);
					const scalar = Number.isFinite(num) && favValRaw !== '' ? num : favValRaw;
					op = shouldFavorite ? { mode: 'set', value: scalar } : { mode: 'clear' };
				}
			}

			// Clear any overlapping zero-YAML pinnedFavorites entries so unfavorite is clean and there is no drift
			const prevPinned = space.pinnedFavorites ?? [];
			const nextPinned = prevPinned.filter(fp => !selectedPaths.has(fp));
			const pinnedChanged = nextPinned.length !== prevPinned.length;
			if (pinnedChanged) {
				space.pinnedFavorites = nextPinned;
			}

			this.busy = true;
			this.updateBarState();
			this.setProgress(0, paths.length);
			try {
				const res = await spaceIndex.batchUpdateNoteProperty(paths, favProp, op, {
					onProgress: (done, total) => this.setProgress(done, total),
				});
				if (pinnedChanged) await this.params.onSave(false);
				new Notice(t('bulk_applied', { count: res.updated }), 2200);
				this.busy = false;
				this.params.onAfterBatchApplied();
			} finally {
				this.busy = false;
				if (!this.destroyed) this.sync();
			}
			return;
		}

		// Pure zero-YAML pinnedFavorites toggle
		const pinnedSet = new Set(space.pinnedFavorites ?? []);
		if (shouldFavorite) {
			const nextPinned = [...(space.pinnedFavorites ?? [])];
			for (let i = 0; i < paths.length; i++) {
				if (!pinnedSet.has(paths[i])) {
					pinnedSet.add(paths[i]);
					nextPinned.push(paths[i]);
				}
			}
			space.pinnedFavorites = nextPinned;
		} else {
			space.pinnedFavorites = (space.pinnedFavorites ?? []).filter(fp => !selectedPaths.has(fp));
		}

		for (let i = 0; i < recs.length; i++) {
			recs[i].fileFields['file.favorite'] = isRecordFavorite(space, recs[i]);
		}
		await this.params.onSave(false);
		new Notice(t('bulk_applied', { count: paths.length }), 2000);
		this.params.onAfterBatchApplied();
	}
}
