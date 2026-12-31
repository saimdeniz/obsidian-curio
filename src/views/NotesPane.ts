import { Component, Notice, type App } from 'obsidian';
import type { CurioSettings, NotesLayoutMode, PosterDisplayConfig, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { clamp } from '../core/utils';
import { resolveRecordCoverSrc } from '../core/CoverResolver';
import { extractDate, toNumber } from '../core/DateUtils';
import { FormulaEngine } from '../core/FormulaEngine';
import { countFilterRules, QueryEngine } from '../core/QueryEngine';
import { renderFilterPopoverButton } from './records/RecordsToolbarPopovers';
import { renderViewSwitcherButton, resolveCollectionViewState } from './records/RecordsViewConfig';
import {
	attachBatchLoader,
	closePopoverForHost,
	createAnchoredPopover,
	createCompactUtilButton,
	createCompactUtilRow,
	createCompactUtilSearch,
	createIcon,
	renderPaginationBar,
	setButtonContent,
} from '../ui/primitives';
import { openRecordPickerModal } from '../ui/RecordPickerModal';
import {
	applyPosterDisplayVars,
	openPosterDisplayPopover,
	type PosterCardSizeRange,
} from '../ui/primitives/PosterDisplayPopover';
import { renderPageHeroBand } from '../ui/PageHeroBand';
import type { CurioActiveSelectionSource } from '../core/ExtensionRegistry';
import { formatLocaleNumber, t } from '../i18n';
import {
	cleanExtractedMarkdown,
	isVaultFile,
	NotesExtractor,
	writeNoteContent,
	type ExtractedNoteEntry,
} from '../core/NotesExtractor';
import { openNoteEditorModal, type NoteSaveResult } from './notes/NoteEditorModal';
import {
	buildNoteCard,
	estimateCardWeight,
	type NoteCardRenderContext,
} from './notes/NoteCardRenderer';

export type NotesSortMode = 'mtime' | 'date' | 'rating' | 'title';

export interface NotesPaneCallbacks {
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave?: (fullRefresh?: boolean) => Promise<void>;
	onOpenSettings: () => void;
	onOpenFile: (filePath: string, heading?: string) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
}

const GRID_TABLET_MIN_WIDTH = 560;
const BOARD_MOBILE_MAX_WIDTH = 560;
const BOARD_MIN_TWO_COL_WIDTH = 280;
const MASONRY_BATCH_SIZE = 24;

const NOTES_CARD_SIZE_RANGES: Record<NotesLayoutMode, PosterCardSizeRange> = {
	feed:  { min: 48,  max: 160, step: 2, defaultVal: 72 },
	grid:  { min: 48,  max: 160, step: 2, defaultVal: 56 },
	board: { min: 160, max: 360, step: 4, defaultVal: 236 },
};

function resolveNotesDisplayStyle(space: SpaceConfig, layout: NotesLayoutMode): PosterDisplayConfig {
	const range = NOTES_CARD_SIZE_RANGES[layout];
	const perLayout = space.features.notesDisplayByLayout?.[layout];
	if (perLayout) {
		return {
			cardSize: clamp(Math.round(perLayout.cardSize), range.min, range.max),
			imageFit: perLayout.imageFit,
			aspectRatio: clamp(perLayout.aspectRatio, 0.65, 1.75),
		};
	}
	const legacy = space.features.notesPosterStyle;
	if (legacy) {
		const cardSize = layout === 'board'
			? (legacy.cardSize >= range.min ? clamp(Math.round(legacy.cardSize), range.min, range.max) : range.defaultVal)
			: clamp(Math.round(legacy.cardSize), range.min, range.max);
		return {
			cardSize,
			imageFit: legacy.imageFit,
			aspectRatio: clamp(legacy.aspectRatio, 0.65, 1.75),
		};
	}
	const base = space.baseViews[0];
	return {
		cardSize: range.defaultVal,
		imageFit: base?.imageFit ?? 'cover',
		aspectRatio: base ? clamp(base.aspectRatio, 0.65, 1.75) : (layout === 'board' ? 1.35 : 1.45),
	};
}

function setNotesDisplayStyle(space: SpaceConfig, layout: NotesLayoutMode, next: PosterDisplayConfig): void {
	if (!space.features.notesDisplayByLayout) {
		space.features.notesDisplayByLayout = {};
	}
	space.features.notesDisplayByLayout[layout] = { ...next };
}

function hasNotesDisplayOverride(space: SpaceConfig, layout: NotesLayoutMode): boolean {
	if (space.features.notesDisplayByLayout?.[layout]) return true;
	return layout !== 'board' && Boolean(space.features.notesPosterStyle);
}

function clearNotesDisplayStyle(space: SpaceConfig, layout: NotesLayoutMode): void {
	if (space.features.notesDisplayByLayout) {
		delete space.features.notesDisplayByLayout[layout];
		if (Object.keys(space.features.notesDisplayByLayout).length === 0) {
			space.features.notesDisplayByLayout = undefined;
		}
	}
	if (layout !== 'board' && space.features.notesPosterStyle) {
		const sibling: NotesLayoutMode = layout === 'feed' ? 'grid' : 'feed';
		if (!space.features.notesDisplayByLayout?.[sibling]) {
			const siblingStyle = resolveNotesDisplayStyle(space, sibling);
			setNotesDisplayStyle(space, sibling, siblingStyle);
		}
		space.features.notesPosterStyle = undefined;
	}
}

/**
 * Universal Opt-In Notes Feed & True 2-Column Editorial Masonry (Notes v3):
 * Renders non-empty personal notes/reviews extracted from a Space's chosen Markdown Heading,
 * Frontmatter Property, or Full Note Body with balanced 2-column masonry, centered reading stream,
 * smart 5-line fade clamping, and a unified Quick Markdown Editor modal/sheet.
 */
export class NotesPane {
	private extractor = new NotesExtractor();
	private sortMode: NotesSortMode = 'mtime';
	private searchQuery = '';
	private currentPage = 1;
	private lastSpaceId = '';
	private activeHeadingTab = '';
	private lastSelection: { spaceId: string; records: VaultRecord[]; srcLabel: string } | null = null;
	private expandedKeys = new Set<string>();
	private observers: { disconnect(): void }[] = [];
	private flashTimers = new Set<number>();
	private listComponent: Component | null = null;
	private cancelSearch: (() => void) | null = null;
	private boardResizeRaf: number | null = null;
	private renderToken = 0;

	constructor(private cb: NotesPaneCallbacks) {}

	updateCallbacks(partial: Partial<NotesPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	destroy(): void {
		this.renderToken++;
		this.clearBoardResizeRaf();
		this.clearSearchTimer();
		this.clearObservers();
		this.clearFlashTimers();
		this.listComponent?.unload();
		this.listComponent = null;
		this.extractor.clearCache();
	}

	public getActiveSelection(space: SpaceConfig): { records: VaultRecord[]; label: string; source: CurioActiveSelectionSource } | null {
		if (!this.lastSelection || this.lastSelection.spaceId !== space.id) return null;
		const q = this.searchQuery.trim();
		const parts: string[] = [];
		if (this.lastSelection.srcLabel) parts.push(this.lastSelection.srcLabel);
		if (q) parts.push(`"${q}"`);
		const suffix = parts.length > 0 ? ` (${parts.join(' · ')})` : '';
		return {
			records: this.lastSelection.records,
			label: `${space.name} · ${t('nav_notes')}${suffix}`,
			source: 'notes',
		};
	}

	private clearSearchTimer(): void {
		this.cancelSearch?.();
		this.cancelSearch = null;
	}

	private clearObservers(): void {
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
	}

	private clearFlashTimers(): void {
		for (const id of this.flashTimers) {
			window.clearTimeout(id);
		}
		this.flashTimers.clear();
	}

	private clearBoardResizeRaf(): void {
		if (this.boardResizeRaf !== null) {
			window.cancelAnimationFrame(this.boardResizeRaf);
			this.boardResizeRaf = null;
		}
	}

	render(container: HTMLElement, heroRightHost?: HTMLElement): void {
		this.clearBoardResizeRaf();
		this.clearSearchTimer();
		this.clearObservers();
		this.clearFlashTimers();
		this.listComponent?.unload();
		this.listComponent = null;

		const { app, settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId);
		if (!space) return;

		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			this.searchQuery = '';
			this.currentPage = 1;
			this.activeHeadingTab = '';
			this.expandedKeys.clear();
		}

		const mode = space.features.notesSourceMode ?? 'heading';
		const primaryHeading = (space.features.notesHeading || 'Notes').trim();
		const headingList = Array.from(
			new Set([
				primaryHeading,
				...(space.features.notesHeadings ?? []).map(h => h.trim()).filter(Boolean),
			]),
		);
		if (!this.activeHeadingTab || !headingList.includes(this.activeHeadingTab)) {
			this.activeHeadingTab = headingList[0] ?? 'Notes';
		}
		const effectiveSpace: SpaceConfig = mode === 'heading'
			? { ...space, features: { ...space.features, notesHeading: this.activeHeadingTab } }
			: space;

		const propKey = (space.features.notesProperty ?? '').trim();
		const srcLabel = mode === 'heading'
			? `## ${this.activeHeadingTab}`
			: mode === 'property'
			? (propKey || '—')
			: t('set_notes_src_body');

		const wrap = container.createDiv('bc-notes-container');
		let metaEl: HTMLElement | null = null;
		let subRight!: HTMLElement;
		if (heroRightHost) {
			heroRightHost.empty();
			subRight = heroRightHost;
		} else {
			renderPageHeroBand({
				parent: wrap,
				title: t('nav_notes'),
				subtitle: t('notes_source_tag', { source: srcLabel }),
				accentColor: 'var(--bc-hue-4)',
				renderRight: (r) => {
					metaEl = r.createSpan({ text: t('notes_source_tag', { source: srcLabel }), cls: 'bc-subbar-meta' });
				},
			});
			const subbar = wrap.createDiv('bc-subbar bc-diary-subbar');
			subRight = subbar.createDiv('bc-subbar-right bc-diary-tools');
		}
		const ratingKey = space.features.diaryRatingField;
		const ratingScale = space.features.diaryRatingScale ?? 10;

		const sortOpts: { value: NotesSortMode; label: string }[] = [
			{ value: 'mtime', label: t('notes_sort_mtime') },
			{ value: 'date',  label: t('notes_sort_date') },
			...(ratingKey ? [{ value: 'rating' as NotesSortMode, label: t('notes_sort_rating') }] : []),
			{ value: 'title', label: t('notes_sort_title') },
		];
		if (!ratingKey && this.sortMode === 'rating') this.sortMode = 'mtime';

		const listHost = wrap.createDiv('bc-notes-list-host');
		if (mode === 'heading') {
			const tabsBar = wrap.createDiv('bc-notes-heading-tabs');
			wrap.insertBefore(tabsBar, listHost);
			for (const hName of headingList) {
				const tb = tabsBar.createEl('button', { type: 'button', cls: 'bc-notes-htab bc-mono' });
				tb.dataset.active = String(hName === this.activeHeadingTab);
				tb.createSpan({ text: `## ${hName}` });
				tb.onclick = () => {
					this.activeHeadingTab = hName;
					this.currentPage = 1;
					container.empty();
					this.render(container, heroRightHost);
				};
			}
			const addTabBtn = tabsBar.createEl('button', {
				type: 'button',
				cls: 'bc-notes-htab-add bc-mono',
				attr: { 'aria-label': t('notes_add_tab') },
			});
			createIcon(addTabBtn, 'plus', 11);
			addTabBtn.createSpan({ text: t('notes_add_tab') });
			addTabBtn.onclick = (ev) => {
				ev.stopPropagation();
				if (closePopoverForHost(addTabBtn, 'notes-add-htab')) return;
				const pop = createAnchoredPopover({ host: addTabBtn, key: 'notes-add-htab', align: 'left', width: '230px' });
				const sec = pop.el.createDiv('bc-pop-section');
				const inp = sec.createEl('input', { type: 'text', cls: 'bc-input bc-mono bc-w-full', placeholder: t('notes_tab_ph') });
				const ok = sec.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono bc-w-full', text: t('save') });
				const commit = async () => {
					const clean = inp.value.trim();
					if (!clean) return;
					const next = Array.from(new Set([...(space.features.notesHeadings ?? []), clean]));
					space.features.notesHeadings = next;
					this.activeHeadingTab = clean;
					pop.close();
					await this.cb.onSave?.(false);
					container.empty();
					this.render(container, heroRightHost);
				};
				ok.onclick = () => void commit();
				inp.addEventListener('keydown', (ke) => { if (ke.key === 'Enter') void commit(); });
				inp.focus();
			};
		}

		let allEntries: ExtractedNoteEntry[] = [];
		let lastRenderedCols = 1;
		let lastFilteredCount = 0;
		const records = spaceIndex.getBaseRecords(space);
		const dateKey = space.features.diaryEndDate ?? space.roles.primaryDate;
		const canAddNote = records.length > 0 && (mode !== 'property' || Boolean(propKey));

		const buildEntryForRecord = (rec: VaultRecord, markdown: string, mtime: number): ExtractedNoteEntry => {
			const entryDate = dateKey ? extractDate(FormulaEngine.getRecordValue(rec, dateKey, space.formulas)) : null;
			const ratingNum = ratingKey ? toNumber(FormulaEngine.getRecordValue(rec, ratingKey, space.formulas)) : NaN;
			const ratingRaw = Number.isFinite(ratingNum) ? ratingNum : null;
			return {
				rec,
				markdown,
				mtime,
				entryDate,
				ratingRaw,
				headingTarget: mode === 'heading' ? this.activeHeadingTab : undefined,
				haystack: `${rec.title} ${markdown}`.toLowerCase(),
			};
		};

		const persistNoteEdit = async (
			item: ExtractedNoteEntry,
			nextRaw: string,
		): Promise<NoteSaveResult> => {
			const file = app.vault.getAbstractFileByPath(item.rec.filePath);
			if (!isVaultFile(file)) return 'error';
			try {
				await writeNoteContent(app, file, effectiveSpace, nextRaw);
				const cleaned = cleanExtractedMarkdown(nextRaw);
				const nextMtime = Date.now();
				this.extractor.updateCacheEntry(item.rec.filePath, nextMtime, effectiveSpace, cleaned);
				item.markdown = cleaned;
				item.mtime = nextMtime;
				item.haystack = `${item.rec.title} ${cleaned}`.toLowerCase();
				if (mode === 'property' && propKey) {
					item.rec.fields[propKey] = cleaned || undefined;
				}
				new Notice(t('notes_saved_notice'));
				if (!cleaned) {
					allEntries = allEntries.filter(e => e.rec.filePath !== item.rec.filePath);
					return 'removed';
				}
				if (!allEntries.some(e => e.rec.filePath === item.rec.filePath)) {
					allEntries.unshift(item);
				}
				return 'saved';
			} catch (err) {
				console.error('[Curio] Failed to save note:', err);
				new Notice(t('err_save_note_failed', { err: err instanceof Error ? err.message : String(err) }));
				return 'error';
			}
		};

		const openAddNoteFlow = () => {
			if (!canAddNote) return;
			const studioRoot = container.closest<HTMLElement>('.curio-root') ?? container.ownerDocument.body;
			const existingMap = new Map(allEntries.map(e => [e.rec.filePath, e]));
			const withoutNote = records.filter(r => !existingMap.has(r.filePath));
			openRecordPickerModal({
				studioRoot,
				space,
				spaceIndex,
				title: t('notes_add_pick_title', { source: srcLabel }),
				subtitle: t('notes_add_pick_sub', {
					count: formatLocaleNumber(withoutNote.length),
					source: srcLabel,
				}),
				records: withoutNote,
				fallbackAllRecords: records,
				fallbackToggleLabel: t('notes_add_show_all'),
				onSelect: (pickedRec) => {
					const existing = existingMap.get(pickedRec.filePath);
					const file = app.vault.getAbstractFileByPath(pickedRec.filePath);
					const mtime = isVaultFile(file) ? file.stat.mtime : Date.now();
					const targetEntry = existing ?? buildEntryForRecord(pickedRec, '', mtime);
					openNoteEditorModal({
						app,
						studioRoot,
						title: pickedRec.title,
						filePath: pickedRec.filePath,
						srcLabel,
						initialMarkdown: existing?.markdown ?? '',
						coverSrc: resolveRecordCoverSrc(space, pickedRec, spaceIndex),
						onSave: (nextRaw) => persistNoteEdit(targetEntry, nextRaw),
						onSaved: () => {
							this.currentPage = 1;
							renderFiltered();
						},
					});
				},
			});
		};

		const computeBoardCoverHeight = (st: PosterDisplayConfig): number =>
			Math.round(clamp(32 + st.cardSize * 0.34 * st.aspectRatio, 68, 260));

		const applyLiveDisplayVars = () => {
			const lay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			const st = resolveNotesDisplayStyle(space, lay);
			const showCovers = space.features.notesShowCovers !== false;
			if (lay === 'board') {
				const boardRange = NOTES_CARD_SIZE_RANGES.board;
				const sizeRatio = clamp(
					(st.cardSize - boardRange.min) / (boardRange.max - boardRange.min),
					0,
					1,
				);
				const boardCoverH = computeBoardCoverHeight(st);
				const padX = (11 + sizeRatio * 7).toFixed(1);
				const padY = (10 + sizeRatio * 7).toFixed(1);
				const titleSize = (13.5 + sizeRatio * 3.5).toFixed(2);
				const bodySize = (12.2 + sizeRatio * 2).toFixed(2);
				listHost.style.setProperty('--bc-board-card-w', `${st.cardSize}px`);
				listHost.style.setProperty('--bc-board-cover-h', `${boardCoverH}px`);
				listHost.style.setProperty('--bc-board-pad-x', `${padX}px`);
				listHost.style.setProperty('--bc-board-pad-y', `${padY}px`);
				listHost.style.setProperty('--bc-board-title-size', `${titleSize}px`);
				listHost.style.setProperty('--bc-board-body-size', `${bodySize}px`);
				listHost.style.setProperty('--bc-note-cover-fit', st.imageFit);
				listHost.style.setProperty('--bc-note-banner-scale', st.aspectRatio.toFixed(2));
			} else {
				applyPosterDisplayVars(listHost, 'note-cover', st, {
					width: '--bc-note-cover-w',
					ratio: '--bc-note-cover-ar',
					fit: '--bc-note-cover-fit',
				});
				listHost.style.setProperty('--bc-note-banner-scale', st.aspectRatio.toFixed(2));
			}
			const feedEl = listHost.querySelector('.bc-notes-feed');
			if (feedEl) {
				feedEl.classList.toggle('no-covers', !showCovers);
			}
		};

		const scheduleBoardColsSync = () => {
			if (this.boardResizeRaf !== null) return;
			const win = listHost.ownerDocument?.defaultView ?? window;
			this.boardResizeRaf = win.requestAnimationFrame(() => {
				this.boardResizeRaf = null;
				if (!listHost.isConnected) return;
				if (
					(space.features.notesLayout ?? 'feed') === 'board'
					&& lastFilteredCount > 0
					&& resolveActiveCols(lastFilteredCount) !== lastRenderedCols
				) {
					renderFiltered();
				}
			});
		};

		const updateHeaderCount = (shownCount: number, totalCount: number) => {
			if (!metaEl) return;
			const baseTag = t('notes_source_tag', { source: srcLabel });
			const countText = this.searchQuery.trim()
				? `${formatLocaleNumber(shownCount)} / ${formatLocaleNumber(totalCount)}`
				: formatLocaleNumber(totalCount);
			metaEl.setText(`${baseTag} · ${countText}`);
		};

		const isDisplayCustomized = (): boolean =>
			(space.features.notesLayout ?? 'feed') !== 'feed'
			|| this.sortMode !== 'mtime'
			|| space.features.notesShowCovers === false
			|| Boolean(space.features.notesPosterStyle)
			|| Boolean(space.features.notesDisplayByLayout && Object.keys(space.features.notesDisplayByLayout).length > 0);

		const getDisplayTooltip = (): string => {
			const lay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			const layLbl = lay === 'board'
				? t('notes_layout_board')
				: lay === 'grid'
					? t('notes_layout_grid')
					: t('notes_layout_feed');
			return `${t('hist_display_btn')}: ${layLbl}`;
		};

		const utilRow = createCompactUtilRow(subRight);

		const notesSchema = spaceIndex.getSchema(space);
		const { views: colViews, globalFilters: colGlobalFilters, activeView: notesActiveView } = resolveCollectionViewState(space, 'notesActiveViewId');

		createCompactUtilSearch({
			parent: utilRow,
			placeholder: t('notes_search_ph'),
			value: this.searchQuery,
			debounceMs: 150,
			onInput: (val) => {
				this.searchQuery = val;
				this.currentPage = 1;
				if (listHost.isConnected) renderFiltered();
			},
			registerCleanup: (fn) => {
				this.cancelSearch = fn;
			},
		});

		renderViewSwitcherButton({
			parent: utilRow,
			space,
			activeView: notesActiveView,
			schema: notesSchema,
			views: colViews,
			hideLayoutConfig: true,
			compactIcon: true,
			popKey: `notes-view-${space.id}`,
			onSelectViewId: (id) => {
				space.features.notesActiveViewId = id;
				this.currentPage = 1;
			},
			onSave: async (fullRefresh) => {
				await this.cb.onSave?.(fullRefresh);
			},
			rerender: () => {
				container.empty();
				this.render(container, heroRightHost);
			},
		});

		renderFilterPopoverButton(
			utilRow,
			space,
			notesActiveView,
			notesSchema,
			records,
			async () => {
				await this.cb.onSave?.(false);
				this.currentPage = 1;
				if (listHost.isConnected) renderFiltered();
			},
			{ globalFiltersOverride: colGlobalFilters, compactIcon: true, key: `notes-filter-${space.id}` },
		);

		const dispBtn = createCompactUtilButton({
			parent: utilRow,
			icon: 'sliders-horizontal',
			label: t('hist_display_btn'),
			tooltip: getDisplayTooltip(),
			active: isDisplayCustomized(),
			hasMenu: true,
			onClick: (e) => {
				e.stopPropagation();
				openDisplayPopover(dispBtn.el);
			},
		});

		if (canAddNote) {
			createCompactUtilButton({
				parent: utilRow,
				icon: 'plus',
				accent: true,
				label: t('notes_add_new_btn'),
				tooltip: t('notes_add_pick_title', { source: srcLabel }),
				onClick: () => openAddNoteFlow(),
			});
		}

		const syncDisplayBtn = () => {
			dispBtn.setActive(isDisplayCustomized());
			dispBtn.setTooltip(getDisplayTooltip());
		};

		const openDisplayPopover = (host: HTMLElement) => {
			const curLayout: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			const cur = resolveNotesDisplayStyle(space, curLayout);
			openPosterDisplayPopover<NotesLayoutMode>({
				host,
				align: 'right',
				width: '280px',
				value: cur,
				cardSizeRange: NOTES_CARD_SIZE_RANGES[curLayout],
				resolveForLayout: (nextLay) => ({
					value: resolveNotesDisplayStyle(space, nextLay),
					cardSizeRange: NOTES_CARD_SIZE_RANGES[nextLay],
					resetVisible: hasNotesDisplayOverride(space, nextLay),
				}),
				layoutMode: {
					label: t('base_layout'),
					value: curLayout,
					options: [
						{ value: 'feed', label: t('notes_layout_feed') },
						{ value: 'grid', label: t('notes_layout_grid') },
						{ value: 'board', label: t('notes_layout_board') },
					],
					onChange: async (nextLay) => {
						space.features.notesLayout = nextLay;
						applyLiveDisplayVars();
						syncDisplayBtn();
						renderFiltered();
						await this.cb.onSave?.(false);
					},
				},
				cardSize: {
					label: t('card_size'),
				},
				imageFit: {
					label: t('image_fit'),
					coverLabel: t('image_fit_cover'),
					containLabel: t('image_fit_contain'),
				},
				aspectRatio: {
					label: t('image_aspect_ratio'),
					min: 0.65,
					max: 1.75,
					step: 0.05,
				},
				extraDropdowns: [
					{
						label: t('base_sort'),
						value: this.sortMode,
						options: sortOpts,
						onChange: (val) => {
							this.sortMode = val as NotesSortMode;
							this.currentPage = 1;
							syncDisplayBtn();
							renderFiltered();
						},
					},
				],
				extraToggles: [
					{
						label: t('notes_show_covers'),
						checked: space.features.notesShowCovers !== false,
						ariaLabel: t('notes_show_covers'),
						onChange: async (checked) => {
							space.features.notesShowCovers = checked;
							syncDisplayBtn();
							renderFiltered();
							await this.cb.onSave?.(false);
						},
					},
				],
				onLiveChange: (next) => {
					const activeLay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
					setNotesDisplayStyle(space, activeLay, next);
					applyLiveDisplayVars();
					syncDisplayBtn();
					if (activeLay === 'board') {
						scheduleBoardColsSync();
					}
				},
				onChange: async (next) => {
					const activeLay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
					setNotesDisplayStyle(space, activeLay, next);
					applyLiveDisplayVars();
					syncDisplayBtn();
					if (activeLay === 'board' && lastFilteredCount > 0 && resolveActiveCols(lastFilteredCount) !== lastRenderedCols) {
						renderFiltered();
					}
					await this.cb.onSave?.(false);
				},
				resetToDefault: {
					label: t('hist_display_inherit'),
					visible: hasNotesDisplayOverride(space, curLayout),
					onReset: async () => {
						const activeLay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
						clearNotesDisplayStyle(space, activeLay);
						applyLiveDisplayVars();
						syncDisplayBtn();
						if (activeLay === 'board' && lastFilteredCount > 0 && resolveActiveCols(lastFilteredCount) !== lastRenderedCols) {
							renderFiltered();
						}
						await this.cb.onSave?.(false);
					},
				},
			});
		};

		const getAvailWidth = (): number => {
			const measured = listHost.clientWidth || wrap.clientWidth || container.clientWidth;
			const win = container.ownerDocument?.defaultView ?? window;
			return measured > 0 ? measured : win.innerWidth;
		};

		const resolveActiveCols = (itemCount?: number): number => {
			const lay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			if (lay === 'feed') return 1;
			const availW = getAvailWidth();
			if (lay === 'grid') {
				return availW >= GRID_TABLET_MIN_WIDTH ? 2 : 1;
			}
			// Board: true 2-col Google Keep masonry on phones (<560px) and fluid edge-to-edge
			// multi-column masonry on desktop/tablet (>=560px) driven by cardSize (160-360px).
			if (availW < BOARD_MIN_TWO_COL_WIDTH) return 1;
			if (availW < BOARD_MOBILE_MAX_WIDTH) {
				return itemCount !== undefined && itemCount > 0 ? Math.min(2, itemCount) : 2;
			}
			const st = resolveNotesDisplayStyle(space, 'board');
			const gap = availW < 760 ? 12 : 14;
			const boardRange = NOTES_CARD_SIZE_RANGES.board;
			const cardW = clamp(st.cardSize, boardRange.min, boardRange.max);
			const rawCols = Math.max(2, Math.floor((availW + gap) / (cardW + gap)));
			return itemCount !== undefined && itemCount > 0 ? Math.min(rawCols, itemCount) : rawCols;
		};

		const renderFiltered = () => {
			this.clearObservers();
			this.clearFlashTimers();
			this.listComponent?.unload();
			this.listComponent = null;
			listHost.empty();

			const hasPropFilter = (countFilterRules(colGlobalFilters) + countFilterRules(notesActiveView.filters)) > 0;
			let baseEntries = allEntries;
			if (hasPropFilter) {
				const matchedPaths = new Set(
					QueryEngine.filterRecords(allEntries.map(e => e.rec), {
						globalFilters: colGlobalFilters,
						viewFilters: notesActiveView.filters,
						formulas: space.formulas,
					}).map(r => r.filePath),
				);
				baseEntries = allEntries.filter(e => matchedPaths.has(e.rec.filePath));
			}
			const q = this.searchQuery.trim().toLowerCase();
			const filtered = q ? baseEntries.filter(e => e.haystack.includes(q)) : [...baseEntries];

			if (this.sortMode === 'mtime') {
				filtered.sort((a, b) => b.mtime - a.mtime);
			} else if (this.sortMode === 'date') {
				filtered.sort((a, b) => (b.entryDate?.getTime() ?? b.mtime) - (a.entryDate?.getTime() ?? a.mtime));
			} else if (this.sortMode === 'rating') {
				filtered.sort((a, b) => {
					const av = a.ratingRaw !== null && Number.isFinite(a.ratingRaw) ? a.ratingRaw : -Infinity;
					const bv = b.ratingRaw !== null && Number.isFinite(b.ratingRaw) ? b.ratingRaw : -Infinity;
					if (bv !== av) return bv - av;
					return b.mtime - a.mtime;
				});
			} else {
				filtered.sort((a, b) => a.rec.title.localeCompare(b.rec.title));
			}

			lastFilteredCount = filtered.length;
			updateHeaderCount(filtered.length, allEntries.length);
			this.lastSelection = {
				spaceId: space.id,
				records: filtered.map(e => e.rec),
				srcLabel,
			};

			if (!filtered.length) {
				const emptyEl = listHost.createDiv('bc-empty-state');
				emptyEl.createDiv({ text: t('notes_empty'), cls: 'bc-empty-desc' });
				if (canAddNote && !q) {
					const emptyAddBtn = emptyEl.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-accent',
					});
					setButtonContent(emptyAddBtn, 'plus', t('notes_add_new_btn'), 14);
					emptyAddBtn.onclick = () => openAddNoteFlow();
				}
				return;
			}

			const orderedRecs = filtered.map(e => e.rec);
			const coverKey = space.roles.coverImage;
			const showCovers = space.features.notesShowCovers !== false;
			const layout: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			const availW = getAvailWidth();
			const activeCols = resolveActiveCols(filtered.length);
			lastRenderedCols = activeCols;
			const isBoard = layout === 'board';
			const boardCoverH = isBoard ? computeBoardCoverHeight(resolveNotesDisplayStyle(space, 'board')) : 124;
			const isCompactBoard = isBoard && availW < BOARD_MOBILE_MAX_WIDTH;
			const useMultiColMasonry = (layout === 'grid' || isBoard) && activeCols >= 2;

			const comp = new Component();
			comp.load();
			this.listComponent = comp;
			const activeCardComps = new Map<string, Component>();

			const usePagination = settings.listNavigationMode === 'pagination';
			const feedCls = isBoard
				? (useMultiColMasonry ? 'bc-notes-feed is-board' : 'bc-notes-feed is-board is-single-col')
				: layout === 'grid'
					? (useMultiColMasonry ? 'bc-notes-feed is-masonry' : 'bc-notes-feed is-masonry is-single-col')
					: 'bc-notes-feed is-feed';
			const cardsHost = listHost.createDiv(feedCls);
			applyLiveDisplayVars();

			const cardCtx: NoteCardRenderContext = {
				app,
				container,
				space,
				spaceIndex,
				orderedRecs,
				activeHeadingTab: this.activeHeadingTab,
				srcLabel,
				coverKey,
				showCovers,
				isBoard,
				isCompactBoard,
				ratingKey,
				ratingScale,
				themeMode: settings.themeMode,
				expandedKeys: this.expandedKeys,
				parentComp: comp,
				activeCardComps,
				flashTimers: this.flashTimers,
				onOpenInspector: (sp, recs, fp) => this.cb.onOpenInspector(sp, recs, fp),
				onOpenFile: (fp, heading) => this.cb.onOpenFile(fp, heading),
				onSaveSettings: (fullRefresh) => this.cb.onSave?.(fullRefresh),
				onPersistEdit: persistNoteEdit,
				onNoteRemoved: renderFiltered,
			};

			// Multi-column height-balanced masonry (2 cols for Journal Grid, 2..5 cols for Pinboard) or 1-column stack
			const colEls: HTMLElement[] = [];
			const colWeights: number[] = [];

			if (useMultiColMasonry) {
				const boardCls = isCompactBoard ? 'bc-notes-board is-compact-board' : 'bc-notes-board';
				const masonryGrid = cardsHost.createDiv(isBoard ? boardCls : 'bc-notes-masonry');
				if (isBoard) {
					masonryGrid.style.setProperty('--bc-notes-board-cols', String(activeCols));
				}
				const colCls = isBoard ? 'bc-notes-board-col' : 'bc-notes-masonry-col';
				for (let c = 0; c < activeCols; c++) {
					colEls.push(masonryGrid.createDiv(colCls));
					colWeights.push(0);
				}
			}

			const appendSlice = (startIdx: number, endIdx: number) => {
				if (useMultiColMasonry && colEls.length > 0) {
					// Sync to real measured column heights before placing subsequent batches
					if (startIdx > 0 && colEls.some(col => col.offsetHeight > 0)) {
						for (let c = 0; c < colEls.length; c++) {
							colWeights[c] = colEls[c].offsetHeight;
						}
					}
					const colFrags = colEls.map(() => createFragment());
					for (let i = startIdx; i < endIdx; i++) {
						const entry = filtered[i];
						const expandKey = `${this.activeHeadingTab}::${entry.rec.filePath}`;
						const hasCover = Boolean(resolveRecordCoverSrc(space, entry.rec, spaceIndex));
						const weight = estimateCardWeight(
							entry,
							showCovers,
							this.expandedKeys.has(expandKey),
							isBoard,
							hasCover,
							boardCoverH,
						);
						const cardEl = buildNoteCard(entry, cardCtx);
						let minIdx = 0;
						for (let c = 1; c < colWeights.length; c++) {
							if (colWeights[c] < colWeights[minIdx]) minIdx = c;
						}
						colFrags[minIdx].appendChild(cardEl);
						colWeights[minIdx] += weight;
					}
					for (let c = 0; c < colEls.length; c++) {
						colEls[c].appendChild(colFrags[c]);
					}
				} else {
					const frag = createFragment();
					for (let i = startIdx; i < endIdx; i++) {
						frag.appendChild(buildNoteCard(filtered[i], cardCtx));
					}
					cardsHost.appendChild(frag);
				}
			};

			if (usePagination) {
				const pageSize = Math.max(1, settings.listPageSize ?? 48);
				const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
				if (this.currentPage > totalPages) this.currentPage = totalPages;
				if (this.currentPage < 1) this.currentPage = 1;
				const startIdx = (this.currentPage - 1) * pageSize;
				const endIdx = Math.min(filtered.length, startIdx + pageSize);
				appendSlice(startIdx, endIdx);
				renderPaginationBar({
					parent: listHost,
					currentPage: this.currentPage,
					totalItems: filtered.length,
					pageSize,
					onPageChange: (nextPage) => {
						this.currentPage = nextPage;
						renderFiltered();
						const scrollRoot = wrap.closest<HTMLElement>('.bc-workspace');
						if (scrollRoot) scrollRoot.scrollTop = 0;
					},
				});
			} else {
				attachBatchLoader({
					parent: cardsHost,
					total: filtered.length,
					batchSize: MASONRY_BATCH_SIZE,
					rootMargin: '640px',
					onRenderBatch: appendSlice,
					registerObserver: (obs) => this.observers.push(obs),
				});
			}

			// Re-balance masonry cleanly if pane resizes across column thresholds
			if (layout === 'grid' || isBoard) {
				const win = listHost.ownerDocument?.defaultView ?? window;
				const RO = win.ResizeObserver ?? ResizeObserver;
				if (typeof RO === 'function') {
					const ro = new RO(() => {
						if (!listHost.isConnected) return;
						const nextCols = resolveActiveCols(lastFilteredCount);
						const nextCompactBoard = isBoard && getAvailWidth() < BOARD_MOBILE_MAX_WIDTH;
						if (nextCols !== activeCols || nextCompactBoard !== isCompactBoard) {
							renderFiltered();
						}
					});
					ro.observe(listHost);
					this.observers.push(ro);
				}
			}
		};

		const token = ++this.renderToken;
		void this.extractor.extractForSpace(app, effectiveSpace, records).then((entries) => {
			if (token !== this.renderToken || !listHost.isConnected) return;
			allEntries = entries;
			renderFiltered();
		});
	}
}
