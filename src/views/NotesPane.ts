import { Component, MarkdownRenderer, Notice, type App, type TFile } from 'obsidian';
import type { CurioSettings, NotesLayoutMode, PosterDisplayConfig, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { formatDateUTC } from '../core/DateUtils';
import { appendStarRating } from '../core/RatingUtils';
import { clamp } from '../core/utils';
import {
	attachBatchLoader,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createIcon,
	renderPaginationBar,
} from '../ui/primitives';
import {
	applyPosterDisplayVars,
	openPosterDisplayPopover,
} from '../ui/primitives/PosterDisplayPopover';
import { renderPageHeroBand } from '../ui/PageHeroBand';
import type { CurioActiveSelectionSource } from '../core/ExtensionRegistry';
import { formatLocaleNumber, t } from '../i18n';
import {
	cleanExtractedMarkdown,
	NotesExtractor,
	writeNoteContent,
	type ExtractedNoteEntry,
} from './notes/NotesExtractor';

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

function isVaultFile(f: unknown): f is TFile {
	return Boolean(f && typeof f === 'object' && 'stat' in f && 'extension' in f);
}

function resolveNotesCoverStyle(space: SpaceConfig): PosterDisplayConfig {
	const override = space.features.notesPosterStyle;
	if (override) {
		return {
			cardSize: clamp(Math.round(override.cardSize), 52, 170),
			imageFit: override.imageFit,
			aspectRatio: clamp(override.aspectRatio, 0.65, 1.75),
		};
	}
	const base = space.baseViews[0];
	return {
		cardSize: 78,
		imageFit: base?.imageFit ?? 'cover',
		aspectRatio: base ? clamp(base.aspectRatio, 0.65, 1.75) : 1.5,
	};
}

/**
 * Universal Opt-In Notes Feed & Journal Grid (Notes v2):
 * Renders non-empty personal notes/reviews extracted from a Space's chosen Markdown Heading,
 * Frontmatter Property, or Full Note Body with live Display customization, inline editing,
 * and Endless Scroll / Bottom Pagination support.
 */
export class NotesPane {
	private extractor = new NotesExtractor();
	private sortMode: NotesSortMode = 'mtime';
	private searchQuery = '';
	private currentPage = 1;
	private lastSpaceId = '';
	private activeHeadingTab = '';
	private lastSelection: { spaceId: string; records: VaultRecord[]; srcLabel: string } | null = null;
	private observers: IntersectionObserver[] = [];
	private listComponent: Component | null = null;
	private searchTimer: number | null = null;
	private timerWin: Window | null = null;
	private renderToken = 0;

	constructor(private cb: NotesPaneCallbacks) {}

	updateCallbacks(partial: Partial<NotesPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	destroy(): void {
		this.renderToken++;
		this.clearSearchTimer();
		this.clearObservers();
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
		if (this.searchTimer !== null) {
			(this.timerWin ?? window).clearTimeout(this.searchTimer);
			this.searchTimer = null;
		}
		this.timerWin = null;
	}

	private clearObservers(): void {
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
	}

	render(container: HTMLElement, heroRightHost?: HTMLElement): void {
		this.clearSearchTimer();
		this.clearObservers();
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

		const listHost = wrap.createDiv();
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

		const applyLiveDisplayVars = () => {
			const st = resolveNotesCoverStyle(space);
			const showCovers = space.features.notesShowCovers !== false;
			const layout: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			applyPosterDisplayVars(listHost, 'note-cover', st, {
				width: '--bc-note-cover-w',
				ratio: '--bc-note-cover-ar',
				fit: '--bc-note-cover-fit',
			});
			const feedEl = listHost.querySelector('.bc-notes-feed');
			if (feedEl) {
				feedEl.classList.toggle('is-grid', layout === 'grid');
				feedEl.classList.toggle('no-covers', !showCovers);
			}
		};

		const updateHeaderCount = (shownCount: number, totalCount: number) => {
			if (!metaEl) return;
			const baseTag = t('notes_source_tag', { source: srcLabel });
			const countText = this.searchQuery.trim()
				? `${formatLocaleNumber(shownCount)} / ${formatLocaleNumber(totalCount)}`
				: formatLocaleNumber(totalCount);
			metaEl.setText(`${baseTag} · ${countText}`);
		};

		createEditorialDropdown({
			parent: subRight,
			align: 'right',
			minWidth: '132px',
			mono: true,
			value: this.sortMode,
			options: sortOpts,
			onChange: (v) => {
				this.sortMode = v;
				this.currentPage = 1;
				renderFiltered();
			},
		});

		// Display Popover (Feed / Grid, Cover size, Image Fit, Aspect Ratio, Show covers, Inherit Library defaults)
		const dispBtn = subRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost' });
		createIcon(dispBtn, 'sliders-horizontal', 13);
		dispBtn.createSpan({ text: t('hist_display_btn') });
		dispBtn.onclick = () => {
			const curLayout: NotesLayoutMode = space.features.notesLayout ?? 'feed';
			const cur = resolveNotesCoverStyle(space);
			openPosterDisplayPopover<NotesLayoutMode>({
				host: dispBtn,
				align: 'right',
				width: '258px',
				value: cur,
				layoutMode: {
					label: t('base_layout'),
					value: curLayout,
					options: [
						{ value: 'feed', label: t('notes_layout_feed') },
						{ value: 'grid', label: t('notes_layout_grid') },
					],
					onChange: async (nextLay) => {
						space.features.notesLayout = nextLay;
						applyLiveDisplayVars();
						await this.cb.onSave?.(false);
					},
				},
				cardSize: {
					label: t('card_size'),
					min: 52,
					max: 170,
					step: 2,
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
							renderFiltered();
							await this.cb.onSave?.(false);
						},
					},
				],
				onInput: (next) => {
					space.features.notesPosterStyle = { ...next };
					applyLiveDisplayVars();
				},
				onChange: async (next) => {
					space.features.notesPosterStyle = { ...next };
					applyLiveDisplayVars();
					await this.cb.onSave?.(false);
				},
				resetToDefault: {
					label: t('hist_display_inherit'),
					visible: Boolean(space.features.notesPosterStyle),
					onReset: async () => {
						space.features.notesPosterStyle = undefined;
						applyLiveDisplayVars();
						await this.cb.onSave?.(false);
					},
				},
			});
		};

		// Search input always far-right (unified 200px alignment across Collection tabs)
		const win = container.ownerDocument.defaultView ?? window;
		const searchInput = subRight.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-notes-search',
			placeholder: t('notes_search_ph'),
			value: this.searchQuery,
		});
		searchInput.classList.add('bc-s-202');
		searchInput.addEventListener('input', () => {
			this.searchQuery = searchInput.value;
			this.clearSearchTimer();
			this.timerWin = win;
			this.searchTimer = win.setTimeout(() => {
				this.searchTimer = null;
				this.timerWin = null;
				if (!listHost.isConnected) return;
				this.currentPage = 1;
				renderFiltered();
			}, 150);
		});
		searchInput.addEventListener('keydown', (e) => {
			if (e.key !== 'Escape' || searchInput.value.length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			this.clearSearchTimer();
			searchInput.value = '';
			this.searchQuery = '';
			this.currentPage = 1;
			renderFiltered();
		});

		const renderFiltered = () => {
			this.clearObservers();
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
			const comp = new Component();
			comp.load();
			this.listComponent = comp;

			const cardsHost = listHost.createDiv('bc-notes-feed');
			applyLiveDisplayVars();

			const renderNoteCard = (item: ExtractedNoteEntry) => {
				const card = cardsHost.createEl('article', { cls: `bc-note-card${showCovers ? '' : ' no-cover'}` });

				// Left: Cover Thumb (when enabled)
				if (showCovers) {
					const thumbCol = card.createEl('button', { type: 'button', cls: 'bc-note-cover-btn' });
					thumbCol.onclick = () => this.cb.onOpenInspector(space, orderedRecs, item.rec.filePath);
					const src = coverKey ? spaceIndex.resolveImageSrc(item.rec.fields[coverKey]) : null;
					if (src) {
						thumbCol.createEl('img', {
							cls: 'bc-poster-img',
							attr: { src, loading: 'lazy', decoding: 'async', alt: item.rec.title },
						});
					} else {
						const ph = thumbCol.createDiv('bc-poster-ph');
						createIcon(ph, 'file-text', 18);
					}
				}

				// Right: Header + Rendered Markdown / Inline Editor
				const body = card.createDiv('bc-note-body');
				const head = body.createDiv('bc-note-head');
				const headLeft = head.createDiv('bc-note-head-left');

				const ttlBtn = headLeft.createEl('button', {
					type: 'button',
					text: item.rec.title,
					cls: 'bc-display bc-note-title',
				});
				ttlBtn.onclick = () => this.cb.onOpenInspector(space, orderedRecs, item.rec.filePath);

				if (ratingKey && item.ratingRaw !== null && Number.isFinite(item.ratingRaw)) {
					appendStarRating(headLeft, item.ratingRaw, ratingScale, 12);
				}
				if (item.entryDate) {
					headLeft.createSpan({ text: formatDateUTC(item.entryDate), cls: 'bc-mono bc-note-date' });
				}

				const headActions = head.createDiv('bc-note-head-actions');
				const editBtn = headActions.createEl('button', {
					type: 'button',
					cls: 'bc-rec-icon-btn bc-note-open-btn',
					attr: { 'aria-label': t('notes_edit_btn') },
				});
				createIcon(editBtn, 'pencil', 13);

				const openBtn = headActions.createEl('button', {
					type: 'button',
					cls: 'bc-rec-icon-btn bc-note-open-btn',
					attr: { 'aria-label': t('notes_open_heading') },
				});
				createIcon(openBtn, 'arrow-up-right', 13);
				openBtn.onclick = () => this.cb.onOpenFile(item.rec.filePath, item.headingTarget);

				const contentHost = body.createDiv();
				let isEditing = false;
				let cardComp: Component | null = null;

				const renderReadMode = () => {
					isEditing = false;
					editBtn.dataset.active = 'false';
					if (cardComp) {
						comp.removeChild(cardComp);
						cardComp = null;
					}
					contentHost.empty();
					cardComp = new Component();
					comp.addChild(cardComp);

					const mdEl = contentHost.createDiv('bc-note-md');
					const isLong = item.markdown.length > 520;
					if (isLong) mdEl.classList.add('is-clamped');
					void MarkdownRenderer.render(app, item.markdown, mdEl, item.rec.filePath, cardComp);

					if (isLong) {
						const moreBtn = contentHost.createEl('button', {
							type: 'button',
							cls: 'bc-note-more-btn bc-mono',
						});
						const paintMoreBtn = (clamped: boolean) => {
							moreBtn.empty();
							moreBtn.createSpan({ text: clamped ? t('notes_show_more') : t('notes_show_less') });
							createIcon(moreBtn, clamped ? 'chevron-down' : 'chevron-up', 12);
						};
						paintMoreBtn(true);
						moreBtn.onclick = () => {
							const nowClamped = !mdEl.classList.contains('is-clamped');
							mdEl.classList.toggle('is-clamped', nowClamped);
							paintMoreBtn(nowClamped);
						};
					}
				};

				const renderEditMode = () => {
					isEditing = true;
					editBtn.dataset.active = 'true';
					if (cardComp) {
						comp.removeChild(cardComp);
						cardComp = null;
					}
					contentHost.empty();

					const editorWrap = contentHost.createDiv('bc-note-inline-editor');
					const ta = editorWrap.createEl('textarea', { cls: 'bc-note-textarea' });
					ta.value = item.markdown;
					ta.rows = Math.max(4, Math.min(16, item.markdown.split(/\r?\n/).length + 2));

					const foot = editorWrap.createDiv('bc-note-editor-foot');
					foot.createSpan({ text: t('notes_save_hint'), cls: 'bc-note-editor-hint' });

					const actions = foot.createDiv('bc-note-editor-actions');
					const cancelBtn = actions.createEl('button', {
						type: 'button',
						text: t('cancel'),
						cls: 'bc-btn bc-btn-ghost',
					});
					const saveBtn = actions.createEl('button', {
						type: 'button',
						text: t('save'),
						cls: 'bc-btn bc-btn-accent',
					});

					let saving = false;
					const doSave = async () => {
						if (saving) return;
						const file = app.vault.getAbstractFileByPath(item.rec.filePath);
						if (!isVaultFile(file)) return;
						saving = true;
						saveBtn.disabled = true;
						cancelBtn.disabled = true;
						try {
							const nextRaw = ta.value;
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
								renderFiltered();
							} else {
								renderReadMode();
							}
						} catch (err) {
							saving = false;
							saveBtn.disabled = false;
							cancelBtn.disabled = false;
							console.error('[Curio] Failed to save note:', err);
							new Notice(t('err_save_note_failed', { err: err instanceof Error ? err.message : String(err) }));
						}
					};

					cancelBtn.onclick = () => renderReadMode();
					saveBtn.onclick = () => { void doSave(); };
					ta.addEventListener('keydown', (e: KeyboardEvent) => {
						if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
							e.preventDefault();
							e.stopPropagation();
							void doSave();
						} else if (e.key === 'Escape') {
							e.preventDefault();
							e.stopPropagation();
							renderReadMode();
						}
					});

					ta.focus();
					ta.setSelectionRange(ta.value.length, ta.value.length);
				};

				editBtn.onclick = () => {
					if (isEditing) renderReadMode();
					else renderEditMode();
				};

				renderReadMode();
			};

			if (settings.listNavigationMode === 'pagination') {
				const pageSize = Math.max(1, settings.listPageSize ?? 48);
				const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
				if (this.currentPage > totalPages) this.currentPage = totalPages;
				if (this.currentPage < 1) this.currentPage = 1;
				const startIdx = (this.currentPage - 1) * pageSize;
				const endIdx = Math.min(filtered.length, startIdx + pageSize);
				for (let i = startIdx; i < endIdx; i++) {
					renderNoteCard(filtered[i]);
				}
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
					parent: listHost,
					total: filtered.length,
					batchSize: 18,
					rootMargin: '600px',
					registerObserver: (obs) => this.observers.push(obs),
					onRenderBatch: (start, end) => {
						for (let i = start; i < end; i++) {
							renderNoteCard(filtered[i]);
						}
					},
				});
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
