import { Component, MarkdownRenderer, Notice, type App } from 'obsidian';
import type { CurioSettings, NotesLayoutMode, PosterDisplayConfig, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { formatDateUTC } from '../core/DateUtils';
import { appendStarRating } from '../core/RatingUtils';
import { clamp, HEX_COLOR_RE } from '../core/utils';
import {
	attachBatchLoader,
	closePopoverForHost,
	createAnchoredPopover,
	createCompactUtilButton,
	createCompactUtilMenuButton,
	createCompactUtilRow,
	createCompactUtilSearch,
	createIcon,
	openColorPickerPopover,
	renderPaginationBar,
} from '../ui/primitives';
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
const BOARD_TABLET_MAX_WIDTH = 920;
const BOARD_MIN_TWO_COL_WIDTH = 280;
const MASONRY_BATCH_SIZE = 24;
const CLAMP_MAX_VISIBLE_HEIGHT = 132;
const CLAMP_OVERFLOW_TRIGGER = 148;
const BOARD_COMPACT_CLAMP_MAX_HEIGHT = 78;
const BOARD_COMPACT_CLAMP_TRIGGER = 92;

const NOTES_CARD_SIZE_RANGES: Record<NotesLayoutMode, PosterCardSizeRange> = {
	feed:  { min: 48,  max: 160, step: 2, defaultVal: 72 },
	grid:  { min: 48,  max: 160, step: 2, defaultVal: 56 },
	board: { min: 160, max: 360, step: 4, defaultVal: 236 },
};

type NoteCardColorPreset = 'coral' | 'amber' | 'sage' | 'sky' | 'lavender' | 'rose' | 'slate';

interface NoteColorPresetDef {
	key: NoteCardColorPreset;
	label: string;
	fallbackHex: string;
}

const NOTE_COLOR_PRESETS: readonly NoteColorPresetDef[] = [
	{ key: 'coral', label: 'Coral', fallbackHex: '#D96B52' },
	{ key: 'amber', label: 'Amber', fallbackHex: '#D49538' },
	{ key: 'sage', label: 'Sage', fallbackHex: '#4E9A6E' },
	{ key: 'sky', label: 'Sky', fallbackHex: '#428BB8' },
	{ key: 'lavender', label: 'Lavender', fallbackHex: '#8C62B8' },
	{ key: 'rose', label: 'Rose', fallbackHex: '#C95D7A' },
	{ key: 'slate', label: 'Slate', fallbackHex: '#64748B' },
];

const NOTE_COLOR_PRESET_SET = new Set<string>(NOTE_COLOR_PRESETS.map(p => p.key));

function applyNoteCardColor(card: HTMLElement, rawColor?: string): void {
	const val = rawColor?.trim() ?? '';
	if (!val) {
		delete card.dataset.noteColor;
		card.style.removeProperty('--bc-note-custom-bg');
		return;
	}
	if (NOTE_COLOR_PRESET_SET.has(val)) {
		card.dataset.noteColor = val;
		card.style.removeProperty('--bc-note-custom-bg');
		return;
	}
	if (HEX_COLOR_RE.test(val)) {
		card.dataset.noteColor = 'custom';
		card.style.setProperty('--bc-note-custom-bg', val);
		return;
	}
	delete card.dataset.noteColor;
	card.style.removeProperty('--bc-note-custom-bg');
}

function getSavedNoteColor(space: SpaceConfig, filePath: string): string {
	return space.features.noteCardColors?.[filePath]?.trim() ?? '';
}

function setSavedNoteColor(space: SpaceConfig, filePath: string, nextColor: string | null): void {
	const clean = nextColor?.trim() ?? '';
	if (!clean) {
		if (space.features.noteCardColors) {
			delete space.features.noteCardColors[filePath];
			if (Object.keys(space.features.noteCardColors).length === 0) {
				space.features.noteCardColors = undefined;
			}
		}
		return;
	}
	if (!space.features.noteCardColors) {
		space.features.noteCardColors = {};
	}
	space.features.noteCardColors[filePath] = clean;
}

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

function isLongNote(markdown: string, compactBoard = false): boolean {
	const nonEmptyLines = markdown.split(/\r?\n/).filter(l => l.trim().length > 0).length;
	if (compactBoard) {
		return markdown.length > 130 || nonEmptyLines >= 4;
	}
	return markdown.length > 260 || nonEmptyLines >= 5;
}

function estimateCardWeight(
	item: ExtractedNoteEntry,
	showCovers: boolean,
	expanded: boolean,
	isBoard = false,
	hasCover = false,
): number {
	const headerBase = isBoard
		? ((showCovers && hasCover ? 124 : 0) + 92)
		: (showCovers ? 108 : 88);
	const md = item.markdown || '';
	if (!expanded && isLongNote(md)) {
		return headerBase + 166;
	}
	const lineCount = md.split(/\r?\n/).length;
	const charsPerLine = isBoard ? 30 : 46;
	const approxLines = Math.max(lineCount, Math.ceil(md.length / charsPerLine));
	const bodyEstimate = Math.min(420, Math.max(28, approxLines * 22));
	return headerBase + bodyEstimate;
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

		const applyLiveDisplayVars = () => {
			const lay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			const st = resolveNotesDisplayStyle(space, lay);
			const showCovers = space.features.notesShowCovers !== false;
			if (lay === 'board') {
				const boardCoverH = Math.round(clamp(st.cardSize * 0.42 * st.aspectRatio, 76, 260));
				listHost.style.setProperty('--bc-board-card-w', `${st.cardSize}px`);
				listHost.style.setProperty('--bc-board-cover-h', `${boardCoverH}px`);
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
				if ((space.features.notesLayout ?? 'feed') === 'board' && resolveActiveCols() !== lastRenderedCols) {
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

		createCompactUtilMenuButton<NotesSortMode>({
			parent: utilRow,
			key: 'notes-sort',
			icon: 'arrow-up-down',
			label: t('base_sort'),
			menuTitle: t('base_sort'),
			width: '216px',
			mono: true,
			options: sortOpts,
			getValue: () => this.sortMode,
			defaultValue: 'mtime',
			onSelect: (val) => {
				this.sortMode = val;
				this.currentPage = 1;
				renderFiltered();
			},
		});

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
					if (activeLay === 'board' && resolveActiveCols() !== lastRenderedCols) {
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
						if (activeLay === 'board' && resolveActiveCols() !== lastRenderedCols) {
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

		const resolveActiveCols = (): number => {
			const lay: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			if (lay === 'feed') return 1;
			const availW = getAvailWidth();
			if (lay === 'grid') {
				return availW >= GRID_TABLET_MIN_WIDTH ? 2 : 1;
			}
			// Board: true 2-col Google Keep masonry on phones (<560px), 3-4 cols on tablets (560-920px),
			// and fluid 2..6 cols driven by true Board card width (160-360px) on desktop or when customized.
			if (availW < BOARD_MIN_TWO_COL_WIDTH) return 1;
			if (availW < BOARD_MOBILE_MAX_WIDTH) return 2;
			if (availW < BOARD_TABLET_MAX_WIDTH && !space.features.notesDisplayByLayout?.board) {
				return availW >= 780 ? 4 : 3;
			}
			const st = resolveNotesDisplayStyle(space, 'board');
			const gap = availW < 760 ? 12 : 14;
			const cardW = clamp(st.cardSize, 160, 360);
			return clamp(Math.floor((availW + gap) / (cardW + gap)), 2, 6);
		};

		const openCardColorPopover = (
			host: HTMLButtonElement,
			card: HTMLElement,
			filePath: string,
		) => {
			const popKey = `notes-card-color:${filePath}`;
			if (closePopoverForHost(host, popKey)) return;
			card.classList.add('has-palette-open');

			const pop = createAnchoredPopover({
				host,
				key: popKey,
				align: 'left',
				width: '252px',
				onClose: () => {
					card.classList.remove('has-palette-open');
				},
			});
			pop.el.classList.add('bc-note-color-pop');

			pop.el.createDiv({ text: t('notes_card_color'), cls: 'bc-note-color-pop-head bc-mono' });

			const swatchRow = pop.el.createDiv('bc-note-color-grid');
			const curColor = getSavedNoteColor(space, filePath);
			const isCustomActive = Boolean(curColor) && !NOTE_COLOR_PRESET_SET.has(curColor) && HEX_COLOR_RE.test(curColor);
			const allSwatchBtns: HTMLButtonElement[] = [];

			const markActive = (activeVal: string) => {
				for (const btn of allSwatchBtns) {
					btn.dataset.active = String((btn.dataset.swatchVal ?? '') === activeVal);
				}
			};

			const commitColor = (nextColor: string | null, closeAfter = true) => {
				applyNoteCardColor(card, nextColor ?? '');
				host.dataset.colored = String(Boolean(nextColor));
				setSavedNoteColor(space, filePath, nextColor);
				void this.cb.onSave?.(false);
				if (closeAfter) pop.close();
			};

			// Default (clear) swatch
			const defBtn = swatchRow.createEl('button', {
				type: 'button',
				cls: 'bc-note-color-swatch is-default',
				attr: { 'aria-label': t('notes_color_default') },
			});
			defBtn.dataset.swatchVal = '';
			defBtn.dataset.active = String(!curColor);
			createIcon(defBtn, 'ban', 13);
			defBtn.onclick = (e) => {
				e.stopPropagation();
				commitColor(null, true);
			};
			allSwatchBtns.push(defBtn);

			// 7 curated editorial presets
			for (const preset of NOTE_COLOR_PRESETS) {
				const btn = swatchRow.createEl('button', {
					type: 'button',
					cls: 'bc-note-color-swatch',
					attr: { 'aria-label': preset.label },
				});
				btn.dataset.swatch = preset.key;
				btn.dataset.swatchVal = preset.key;
				btn.dataset.active = String(curColor === preset.key);
				btn.onclick = (e) => {
					e.stopPropagation();
					commitColor(preset.key, true);
				};
				allSwatchBtns.push(btn);
			}

			// Custom color row -> Curio's 2D HSV ColorPicker popover
			const customRow = pop.el.createDiv('bc-note-color-custom-row');
			const customBtn = customRow.createEl('button', {
				type: 'button',
				cls: 'bc-note-color-custom-btn bc-mono',
				attr: { 'aria-label': t('notes_color_custom') },
			});
			customBtn.dataset.active = String(isCustomActive);

			const customDot = customBtn.createSpan('bc-note-color-custom-dot');
			if (isCustomActive) {
				customDot.style.setProperty('--bc-note-custom-swatch', curColor);
				customDot.dataset.hasCustom = 'true';
			}
			customBtn.createSpan({ text: t('notes_color_custom') });
			createIcon(customBtn, 'pipette', 12);

			customBtn.onclick = (e) => {
				e.stopPropagation();
				const savedNow = getSavedNoteColor(space, filePath);
				const matchedPreset = NOTE_COLOR_PRESETS.find(p => p.key === savedNow);
				const startHex = HEX_COLOR_RE.test(savedNow)
					? savedNow
					: (matchedPreset?.fallbackHex ?? '#58A6D6');

				openColorPickerPopover({
					host: customBtn,
					key: `notes-card-custom-color:${filePath}`,
					hex: startHex,
					themeMode: settings.themeMode,
					align: 'right',
					onLiveChange: (hex) => {
						applyNoteCardColor(card, hex);
						host.dataset.colored = 'true';
						customDot.style.setProperty('--bc-note-custom-swatch', hex);
						customDot.dataset.hasCustom = 'true';
						customBtn.dataset.active = 'true';
						markActive('__custom__');
					},
					onCommit: (hex) => {
						applyNoteCardColor(card, hex);
						host.dataset.colored = 'true';
						customDot.style.setProperty('--bc-note-custom-swatch', hex);
						customDot.dataset.hasCustom = 'true';
						customBtn.dataset.active = 'true';
						markActive('__custom__');
						setSavedNoteColor(space, filePath, hex);
						void this.cb.onSave?.(false);
					},
					onReset: () => {
						applyNoteCardColor(card, '');
						host.dataset.colored = 'false';
						customDot.style.removeProperty('--bc-note-custom-swatch');
						delete customDot.dataset.hasCustom;
						customBtn.dataset.active = 'false';
						markActive('');
						setSavedNoteColor(space, filePath, null);
						void this.cb.onSave?.(false);
					},
				});
			};
		};

		const renderFiltered = () => {
			this.clearObservers();
			this.clearFlashTimers();
			this.listComponent?.unload();
			this.listComponent = null;
			listHost.empty();

			const q = this.searchQuery.trim().toLowerCase();
			const filtered = q ? allEntries.filter(e => e.haystack.includes(q)) : [...allEntries];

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

			updateHeaderCount(filtered.length, allEntries.length);
			this.lastSelection = {
				spaceId: space.id,
				records: filtered.map(e => e.rec),
				srcLabel,
			};

			if (!filtered.length) {
				listHost.createDiv('bc-empty-state').createDiv({ text: t('notes_empty'), cls: 'bc-empty-desc' });
				return;
			}

			const orderedRecs = filtered.map(e => e.rec);
			const coverKey = space.roles.coverImage;
			const showCovers = space.features.notesShowCovers !== false;
			const layout: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			const availW = getAvailWidth();
			const activeCols = resolveActiveCols();
			lastRenderedCols = activeCols;
			const isBoard = layout === 'board';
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

			const persistNoteEdit = async (
				item: ExtractedNoteEntry,
				nextRaw: string,
			): Promise<NoteSaveResult> => {
				const file = app.vault.getAbstractFileByPath(item.rec.filePath);
				if (!isVaultFile(file)) return 'error';
				try {
					await writeNoteContent(app, file, effectiveSpace, nextRaw);
					const cleaned = cleanExtractedMarkdown(nextRaw);
					const nextMtime = file.stat.mtime || Date.now();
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
					return 'saved';
				} catch (err) {
					console.error('[Curio] Failed to save note:', err);
					new Notice(t('err_save_note_failed', { err: err instanceof Error ? err.message : String(err) }));
					return 'error';
				}
			};

			const buildNoteCard = (item: ExtractedNoteEntry): HTMLElement => {
				const expandKey = `${this.activeHeadingTab}::${item.rec.filePath}`;
				const coverSrc = coverKey ? spaceIndex.resolveImageSrc(item.rec.fields[coverKey]) : null;
				const savedColor = getSavedNoteColor(space, item.rec.filePath);
				const hasRating = Boolean(ratingKey && item.ratingRaw !== null && Number.isFinite(item.ratingRaw));
				const hasDate = Boolean(item.entryDate);

				const cardCls = isBoard
					? `bc-note-card is-board${showCovers && coverSrc ? ' has-banner' : ' no-cover'}`
					: `bc-note-card${showCovers ? '' : ' no-cover'}`;
				const card = createEl('article', { cls: cardCls });
				applyNoteCardColor(card, savedColor);

				let body: HTMLElement;
				let editBtn: HTMLButtonElement;

				if (isBoard) {
					// Google Keep-style Pinboard card: optional full-bleed top banner + clean body + subtle bottom action bar
					if (showCovers && coverSrc) {
						const bannerBtn = card.createEl('button', {
							type: 'button',
							cls: 'bc-note-banner-btn',
							attr: { 'aria-label': item.rec.title },
						});
						bannerBtn.onclick = () => this.cb.onOpenInspector(space, orderedRecs, item.rec.filePath);
						const img = bannerBtn.createEl('img', { cls: 'bc-poster-img bc-note-banner-img' });
						img.loading = 'lazy';
						img.decoding = 'async';
						img.alt = item.rec.title;
						img.src = coverSrc;
					}

					const boardInner = card.createDiv('bc-note-board-content');
					const ttlBtn = boardInner.createEl('button', {
						type: 'button',
						text: item.rec.title,
						cls: 'bc-display bc-note-title is-board-title',
					});
					ttlBtn.onclick = () => this.cb.onOpenInspector(space, orderedRecs, item.rec.filePath);

					if (hasRating || hasDate) {
						const subRow = boardInner.createDiv('bc-note-subrow is-board-meta');
						if (hasRating && item.ratingRaw !== null) {
							appendStarRating(subRow, item.ratingRaw, ratingScale, 11);
						}
						if (hasRating && hasDate) {
							const sep = subRow.createSpan({ text: '·', cls: 'bc-note-subsep' });
							sep.setAttribute('aria-hidden', 'true');
						}
						if (item.entryDate) {
							subRow.createSpan({ text: formatDateUTC(item.entryDate), cls: 'bc-mono bc-note-date' });
						}
					}

					body = boardInner.createDiv('bc-note-body is-board-body');

					const foot = card.createDiv('bc-note-board-foot');
					const colorBtn = foot.createEl('button', {
						type: 'button',
						cls: 'bc-rec-icon-btn bc-note-open-btn is-palette',
						attr: { 'aria-label': t('notes_card_color') },
					});
					colorBtn.dataset.colored = String(Boolean(savedColor));
					createIcon(colorBtn, 'palette', 13);
					colorBtn.onclick = (e) => {
						e.stopPropagation();
						openCardColorPopover(colorBtn, card, item.rec.filePath);
					};

					editBtn = foot.createEl('button', {
						type: 'button',
						cls: 'bc-rec-icon-btn bc-note-open-btn is-edit',
						attr: { 'aria-label': t('notes_edit_btn') },
					});
					createIcon(editBtn, 'pencil', 13);

					const openBtn = foot.createEl('button', {
						type: 'button',
						cls: 'bc-rec-icon-btn bc-note-open-btn',
						attr: { 'aria-label': t('notes_open_heading') },
					});
					createIcon(openBtn, 'arrow-up-right', 13);
					openBtn.onclick = (e) => {
						e.stopPropagation();
						this.cb.onOpenFile(item.rec.filePath, item.headingTarget);
					};
				} else {
					// Top Header Row: [Compact 44×64 cover thumb] + [Title & Rating/Date] + [Pinned Palette, Edit & Open cluster]
					const head = card.createDiv('bc-note-head');

					if (showCovers) {
						const thumbBtn = head.createEl('button', {
							type: 'button',
							cls: 'bc-note-cover-btn',
							attr: { 'aria-label': item.rec.title },
						});
						thumbBtn.onclick = () => this.cb.onOpenInspector(space, orderedRecs, item.rec.filePath);
						if (coverSrc) {
							const img = thumbBtn.createEl('img', { cls: 'bc-poster-img' });
							img.loading = 'lazy';
							img.decoding = 'async';
							img.alt = item.rec.title;
							img.src = coverSrc;
						} else {
							const ph = thumbBtn.createDiv('bc-poster-ph');
							createIcon(ph, 'file-text', 16);
						}
					}

					const metaCol = head.createDiv('bc-note-meta-col');
					const ttlBtn = metaCol.createEl('button', {
						type: 'button',
						text: item.rec.title,
						cls: 'bc-display bc-note-title',
					});
					ttlBtn.onclick = () => this.cb.onOpenInspector(space, orderedRecs, item.rec.filePath);

					if (hasRating || hasDate) {
						const subRow = metaCol.createDiv('bc-note-subrow');
						if (hasRating && item.ratingRaw !== null) {
							appendStarRating(subRow, item.ratingRaw, ratingScale, 12);
						}
						if (hasRating && hasDate) {
							const sep = subRow.createSpan({ text: '·', cls: 'bc-note-subsep' });
							sep.setAttribute('aria-hidden', 'true');
						}
						if (item.entryDate) {
							subRow.createSpan({ text: formatDateUTC(item.entryDate), cls: 'bc-mono bc-note-date' });
						}
					}

					const headActions = head.createDiv('bc-note-head-actions');
					const colorBtn = headActions.createEl('button', {
						type: 'button',
						cls: 'bc-rec-icon-btn bc-note-open-btn is-palette',
						attr: { 'aria-label': t('notes_card_color') },
					});
					colorBtn.dataset.colored = String(Boolean(savedColor));
					createIcon(colorBtn, 'palette', 13);
					colorBtn.onclick = (e) => {
						e.stopPropagation();
						openCardColorPopover(colorBtn, card, item.rec.filePath);
					};

					editBtn = headActions.createEl('button', {
						type: 'button',
						cls: 'bc-rec-icon-btn bc-note-open-btn is-edit',
						attr: { 'aria-label': t('notes_edit_btn') },
					});
					createIcon(editBtn, 'pencil', 13);

					const openBtn = headActions.createEl('button', {
						type: 'button',
						cls: 'bc-rec-icon-btn bc-note-open-btn',
						attr: { 'aria-label': t('notes_open_heading') },
					});
					createIcon(openBtn, 'arrow-up-right', 13);
					openBtn.onclick = (e) => {
						e.stopPropagation();
						this.cb.onOpenFile(item.rec.filePath, item.headingTarget);
					};

					// Hairline-Separated Rendered Markdown Body
					body = card.createDiv('bc-note-body');
				}

				const detachCardComp = () => {
					const prev = activeCardComps.get(item.rec.filePath);
					if (prev) {
						comp.removeChild(prev);
						activeCardComps.delete(item.rec.filePath);
					}
				};

				const renderReadMode = () => {
					detachCardComp();
					body.empty();
					const cardComp = new Component();
					comp.addChild(cardComp);
					activeCardComps.set(item.rec.filePath, cardComp);

					const mdEl = body.createDiv('bc-note-md');
					const expanded = this.expandedKeys.has(expandKey);
					const initiallyLong = isLongNote(item.markdown, isCompactBoard);
					const clampTrigger = isCompactBoard ? BOARD_COMPACT_CLAMP_TRIGGER : CLAMP_OVERFLOW_TRIGGER;
					const clampMax = isCompactBoard ? BOARD_COMPACT_CLAMP_MAX_HEIGHT : CLAMP_MAX_VISIBLE_HEIGHT;
					if (initiallyLong && !expanded) {
						mdEl.classList.add('is-clamped');
					}

					let moreBtn: HTMLButtonElement | null = null;
					const paintMoreBtn = (btn: HTMLButtonElement, clamped: boolean) => {
						btn.empty();
						btn.createSpan({ text: clamped ? t('notes_show_more') : t('notes_show_less') });
						createIcon(btn, clamped ? 'chevron-down' : 'chevron-up', 12);
					};

					const mountMoreBtn = (clamped: boolean) => {
						if (moreBtn) {
							paintMoreBtn(moreBtn, clamped);
							return;
						}
						moreBtn = body.createEl('button', {
							type: 'button',
							cls: 'bc-note-more-btn bc-mono',
						});
						paintMoreBtn(moreBtn, clamped);
						moreBtn.onclick = (e) => {
							e.stopPropagation();
							const nowClamped = !mdEl.classList.contains('is-clamped');
							mdEl.classList.toggle('is-clamped', nowClamped);
							if (nowClamped) {
								this.expandedKeys.delete(expandKey);
							} else {
								this.expandedKeys.add(expandKey);
							}
							if (moreBtn) paintMoreBtn(moreBtn, nowClamped);
						};
					};

					if (initiallyLong) {
						mountMoreBtn(!expanded);
					}

					void MarkdownRenderer.render(app, item.markdown, mdEl, item.rec.filePath, cardComp).then(() => {
						if (!mdEl.isConnected) return;
						const win = mdEl.ownerDocument?.defaultView ?? window;
						win.requestAnimationFrame(() => {
							if (!mdEl.isConnected) return;
							const fullHeight = mdEl.scrollHeight;
							if (!expanded && fullHeight > clampTrigger && !moreBtn) {
								mdEl.classList.add('is-clamped');
								mountMoreBtn(true);
							} else if (initiallyLong && !expanded && fullHeight > 0 && fullHeight <= clampMax && moreBtn) {
								mdEl.classList.remove('is-clamped');
								moreBtn.remove();
								moreBtn = null;
							}
						});
					});
				};

				editBtn.onclick = (e) => {
					e.stopPropagation();
					const studioRoot = container.closest<HTMLElement>('.curio-studio')
						?? container.closest<HTMLElement>('.curio-root')
						?? container;
					openNoteEditorModal({
						app,
						studioRoot,
						title: item.rec.title,
						filePath: item.rec.filePath,
						srcLabel,
						initialMarkdown: item.markdown,
						coverSrc,
						onSave: (nextRaw) => persistNoteEdit(item, nextRaw),
						onSaved: (result) => {
							if (result === 'removed') {
								renderFiltered();
								return;
							}
							renderReadMode();
							card.classList.add('is-saved-flash');
							const win = card.ownerDocument?.defaultView ?? window;
							const timerId = win.setTimeout(() => {
								this.flashTimers.delete(timerId);
								card.classList.remove('is-saved-flash');
							}, 1400);
							this.flashTimers.add(timerId);
						},
					});
				};

				renderReadMode();
				return card;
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
						const hasCover = Boolean(coverKey && spaceIndex.resolveImageSrc(entry.rec.fields[coverKey]));
						const weight = estimateCardWeight(
							entry,
							showCovers,
							this.expandedKeys.has(expandKey),
							isBoard,
							hasCover,
						);
						const cardEl = buildNoteCard(entry);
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
						frag.appendChild(buildNoteCard(filtered[i]));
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
						const nextCols = resolveActiveCols();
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
		const records = spaceIndex.getBaseRecords(space);
		void this.extractor.extractForSpace(app, effectiveSpace, records).then((entries) => {
			if (token !== this.renderToken || !listHost.isConnected) return;
			allEntries = entries;
			renderFiltered();
		});
	}
}
