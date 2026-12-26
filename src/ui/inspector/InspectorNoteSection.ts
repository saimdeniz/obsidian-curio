import { Component, MarkdownRenderer, Notice, TFile, type App } from 'obsidian';
import type { SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { createEditorialSegmented, createIcon } from '../primitives';
import {
	createTextareaUndoController,
	renderMarkdownFormatToolbar,
	type MarkdownFormatToolbarHandle,
} from '../../views/notes/NoteMarkdownToolbar';
import {
	getSpaceNoteHeadings,
	readNoteHeadingsMap,
	readSingleNoteContent,
	writeNoteContent,
} from '../../core/NotesExtractor';
import { t } from '../../i18n';

export interface InspectorNoteSectionParams {
	app: App;
	spaceIndex: SpaceIndex;
	parent: HTMLElement;
	rec: VaultRecord;
	space: SpaceConfig;
	/** When true (dedicated Notes tab), renders a full-height editorial note workspace. */
	fullHeight?: boolean;
	/** Selected Markdown heading when `notesSourceMode === 'heading'` has multiple configured heading tabs. */
	activeHeading?: string;
	onSelectHeading?: (heading: string) => void;
	getLoadToken: () => number;
	setNoteComponent: (comp: Component) => void;
	unloadNoteComponent: () => void;
	enqueueFileWrite: (filePath: string, task: () => Promise<void>) => Promise<void>;
	isEditing: () => boolean;
	setEditing: (next: boolean) => void;
	registerCancelEdit: (fn: (() => void) | null) => void;
	onRecordMutated: () => void;
}

interface NoteStats {
	words: number;
	lines: number;
	chars: number;
}

function computeNoteStats(markdown: string): NoteStats {
	const trimmed = markdown.trim();
	if (!trimmed) return { words: 0, lines: 0, chars: markdown.length };
	const words = trimmed.split(/\s+/).length;
	const lines = trimmed.split(/\r?\n/).length;
	return { words, lines, chars: markdown.length };
}

async function copyMarkdownToClipboard(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// Fall through and return false cleanly
	}
	return false;
}

/**
 * Renders the Side Inspector Editorial Note Studio Card:
 * - Bounded Reading View with crisp top bar, mono metadata, Copy, Expand/Compact overflow toggle,
 *   bottom scroll-fade indicator, and polished empty state.
 * - 100% Inline Compact Studio Markdown Editor (NO popup modal) sharing the exact formatting
 *   engine and 100-step Undo/Redo history stack with `NoteEditorModal`.
 */
export function renderInspectorNoteSection(params: InspectorNoteSectionParams): void {
	const {
		app,
		spaceIndex,
		parent,
		rec,
		space,
		fullHeight = false,
		activeHeading,
		onSelectHeading,
		getLoadToken,
		setNoteComponent,
		unloadNoteComponent,
		enqueueFileWrite,
		isEditing,
		setEditing,
		registerCancelEdit,
		onRecordMutated,
	} = params;

	const section = parent.createDiv(
		fullHeight ? 'bc-insp-note-section is-full-tab' : 'bc-insp-note-section',
	);

	const notesMode = space.features.notesSourceMode ?? 'heading';
	const headingTabs = notesMode === 'heading' ? getSpaceNoteHeadings(space) : [];
	const hasMultiHeadings = notesMode === 'heading' && headingTabs.length > 1;
	let currentHeading = hasMultiHeadings
		? (headingTabs.find(h => h.toLowerCase() === (activeHeading ?? '').toLowerCase()) ?? headingTabs[0])
		: (headingTabs[0] ?? (space.features.notesHeading || 'Notes').trim());

	const getSourceBadgeText = (): string => {
		if (notesMode === 'heading') return `## ${currentHeading}`;
		if (notesMode === 'property') {
			return (space.features.notesProperty || '').trim() || t('set_notes_src_property');
		}
		return t('set_notes_src_body');
	};

	const card = section.createDiv('bc-insp-note-card');

	// Integrated multi-heading pill tabs strip (e.g. ## Notes · ## Summary)
	const headingTabBtns = new Map<string, HTMLButtonElement>();
	if (hasMultiHeadings) {
		const tabStrip = card.createDiv('bc-insp-note-tabs');
		for (const h of headingTabs) {
			const btn = tabStrip.createEl('button', {
				type: 'button',
				cls: 'bc-insp-note-tab bc-mono',
				text: `## ${h}`,
			});
			btn.dataset.active = String(h === currentHeading);
			headingTabBtns.set(h, btn);
		}
	}

	const cardStage = card.createDiv('bc-insp-note-stage');

	const abstract = app.vault.getAbstractFileByPath(rec.filePath);
	const missingPropTarget = notesMode === 'property' && !space.features.notesProperty?.trim();
	if (!(abstract instanceof TFile) || missingPropTarget) {
		card.classList.add('is-empty');
		const bar = cardStage.createDiv('bc-insp-note-bar');
		const barL = bar.createDiv('bc-insp-note-bar-l');
		barL.createSpan({ text: getSourceBadgeText(), cls: 'bc-mono bc-insp-note-source' });
		const emptyEl = cardStage.createDiv('bc-insp-note-empty-state');
		const ico = emptyEl.createDiv('bc-insp-note-empty-ico');
		createIcon(ico, 'file-text', 18);
		emptyEl.createDiv({ text: t('notes_empty_insp'), cls: 'bc-insp-note-empty-msg' });
		return;
	}

	const file = abstract;
	const loadToken = getLoadToken();
	const contentsByHeading = new Map<string, string>();
	let loadedText = '';
	let isExpanded = false;

	const syncTabDotsAndActive = () => {
		for (const [h, btn] of headingTabBtns.entries()) {
			btn.dataset.active = String(h === currentHeading);
			const content = contentsByHeading.get(h) ?? '';
			btn.classList.toggle('has-content', content.trim().length > 0);
		}
	};

	const paintNoteCard = (markdown: string) => {
		if (loadToken !== getLoadToken() || !cardStage.isConnected) return;
		loadedText = markdown;
		if (hasMultiHeadings) {
			contentsByHeading.set(currentHeading, markdown);
			syncTabDotsAndActive();
		}
		unloadNoteComponent();
		cardStage.empty();
		registerCancelEdit(null);

		const editing = isEditing();
		card.classList.toggle('is-editing', editing);

		// ── INLINE COMPACT STUDIO MARKDOWN EDITOR (NO POPUP!) ─────────────
		if (editing) {
			card.classList.remove('is-empty');
			card.classList.remove('is-expanded');

			const editComp = new Component();
			editComp.load();
			setNoteComponent(editComp);

			let previewComp: Component | null = null;
			const unloadPreview = () => {
				if (previewComp) {
					previewComp.unload();
					previewComp = null;
				}
			};
			editComp.register(unloadPreview);

			let activeMode: 'write' | 'preview' = 'write';

			// 1. Compact Top Control Bar: Write | Preview segmented + Undo / Redo
			const editTop = cardStage.createDiv('bc-insp-note-edit-top');
			const modeHost = editTop.createDiv('bc-insp-note-edit-mode');
			const editTopRight = editTop.createDiv('bc-insp-note-edit-top-r');

			if (!hasMultiHeadings) {
				editTopRight.createSpan({
					text: getSourceBadgeText(),
					cls: 'bc-mono bc-insp-note-source is-subtle',
				});
			}

			const historyCluster = editTopRight.createDiv('bc-insp-note-history-cluster');

			// 2. Compact Icon-Only Markdown Formatting Strip (horizontally scrollable)
			const fmtStrip = cardStage.createDiv('bc-insp-note-fmt-strip');

			// 3. Bounded Writing & Live Preview Body
			const editBody = cardStage.createDiv('bc-insp-note-edit-body');
			const textarea = editBody.createEl('textarea', {
				cls: fullHeight
					? 'bc-insp-note-editor-ta is-full-tab'
					: 'bc-insp-note-editor-ta',
				attr: { placeholder: t('notes_edit_placeholder') },
			});
			textarea.value = loadedText;

			const previewEl = editBody.createDiv(
				fullHeight
					? 'bc-note-md bc-insp-note-md bc-insp-note-edit-preview is-full-tab is-hidden'
					: 'bc-note-md bc-insp-note-md bc-insp-note-edit-preview is-hidden',
			);

			// 4. Pinned Bottom Action Bar inside the card
			const editFoot = cardStage.createDiv('bc-insp-note-edit-foot');
			const metaWrap = editFoot.createDiv('bc-insp-note-edit-meta');
			const statsEl = metaWrap.createSpan({ cls: 'bc-mono bc-insp-note-edit-stats' });
			const hintEl = metaWrap.createSpan({
				text: 'Ctrl+Enter',
				cls: 'bc-mono bc-insp-note-edit-hint',
				attr: { title: t('notes_save_hint') },
			});
			hintEl.setAttribute('aria-label', t('notes_save_hint'));

			const actionsWrap = editFoot.createDiv('bc-insp-note-edit-actions');
			const cancelBtn = actionsWrap.createEl('button', {
				type: 'button',
				text: t('cancel'),
				cls: 'bc-btn bc-btn-ghost bc-insp-note-foot-btn',
			});
			const saveBtn = actionsWrap.createEl('button', {
				type: 'button',
				text: t('save'),
				cls: 'bc-btn bc-btn-accent bc-insp-note-foot-btn',
			});

			const syncCounter = () => {
				const st = computeNoteStats(textarea.value);
				statsEl.setText(
					`${t('insp_note_words', { count: st.words })} · ${t('insp_note_chars', { count: st.chars })}`,
				);
			};

			let toolbarHandle: MarkdownFormatToolbarHandle | null = null;
			const undoCtrl = createTextareaUndoController({
				textarea,
				initialValue: loadedText,
				isActive: () => activeMode === 'write',
				onStateChange: () => {
					toolbarHandle?.syncState(activeMode === 'preview');
					syncCounter();
				},
			});
			editComp.register(() => undoCtrl.dispose());

			toolbarHandle = renderMarkdownFormatToolbar({
				parent: fmtStrip,
				historyParent: historyCluster,
				includeHistoryButtons: false,
				controller: undoCtrl,
				iconSize: 13,
				groupClass: 'bc-insp-note-fmt-group',
				buttonClass: 'bc-insp-note-fmt-btn',
				ariaLabel: t('notes_edit_title'),
			});
			syncCounter();

			const setTabMode = (nextMode: 'write' | 'preview') => {
				activeMode = nextMode;
				const isPreview = nextMode === 'preview';
				toolbarHandle?.syncState(isPreview);

				if (isPreview) {
					textarea.classList.add('is-hidden');
					previewEl.classList.remove('is-hidden');
					unloadPreview();
					previewEl.empty();
					previewComp = new Component();
					previewComp.load();
					const draft = textarea.value.trim();
					if (draft) {
						void MarkdownRenderer.render(app, textarea.value, previewEl, file.path, previewComp);
					} else {
						previewEl.createDiv({
							text: t('notes_empty_insp'),
							cls: 'bc-note-preview-empty',
						});
					}
				} else {
					unloadPreview();
					previewEl.classList.add('is-hidden');
					textarea.classList.remove('is-hidden');
					textarea.focus();
				}
			};

			createEditorialSegmented<'write' | 'preview'>({
				parent: modeHost,
				value: 'write',
				options: [
					{ value: 'write', label: t('notes_edit_write') },
					{ value: 'preview', label: t('notes_edit_preview') },
				],
				onChange: setTabMode,
			});

			const doCancel = () => {
				setEditing(false);
				paintNoteCard(loadedText);
			};
			registerCancelEdit(doCancel);

			let saving = false;
			const targetHeadingAtEdit = hasMultiHeadings ? currentHeading : undefined;
			const doSave = async () => {
				if (saving) return;
				saving = true;
				saveBtn.disabled = true;
				cancelBtn.disabled = true;
				const nextMd = textarea.value;
				const trimmed = nextMd.trim();
				try {
					await enqueueFileWrite(rec.filePath, async () => {
						await writeNoteContent(app, file, space, nextMd, targetHeadingAtEdit);
					});
					if (notesMode === 'property' && space.features.notesProperty?.trim()) {
						const propKey = space.features.notesProperty.trim();
						if (trimmed) rec.fields[propKey] = trimmed;
						else delete rec.fields[propKey];
						spaceIndex.invalidateFile(file);
					}
					setEditing(false);
					isExpanded = false;
					new Notice(t('notes_saved_notice'), 1400);
					onRecordMutated();
					paintNoteCard(trimmed);
				} catch (err) {
					console.error('[Curio] Failed to save note content:', err);
					new Notice(t('err_save_note_failed', { err: err instanceof Error ? err.message : String(err) }));
					saving = false;
					if (saveBtn.isConnected) saveBtn.disabled = false;
					if (cancelBtn.isConnected) cancelBtn.disabled = false;
				}
			};

			cancelBtn.onclick = (e) => {
				e.stopPropagation();
				doCancel();
			};
			saveBtn.onclick = (e) => {
				e.stopPropagation();
				void doSave();
			};

			const onKeydown = (e: KeyboardEvent) => {
				if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
					e.preventDefault();
					e.stopPropagation();
					void doSave();
					return;
				}
				if (e.key === 'Escape') {
					e.preventDefault();
					e.stopImmediatePropagation();
					e.stopPropagation();
					doCancel();
					return;
				}
				undoCtrl.handleKeydown(e);
			};
			cardStage.addEventListener('keydown', onKeydown);
			editComp.register(() => cardStage.removeEventListener('keydown', onKeydown));

			textarea.focus();
			textarea.setSelectionRange(textarea.value.length, textarea.value.length);
			return;
		}

		// ── BOUNDED EDITORIAL READING VIEW ────────────────────────────────
		const hasContent = loadedText.trim().length > 0;
		card.classList.toggle('is-empty', !hasContent);
		card.classList.toggle('is-expanded', hasContent && isExpanded);

		const readBar = cardStage.createDiv('bc-insp-note-bar');
		const barLeft = readBar.createDiv('bc-insp-note-bar-l');
		const barRight = readBar.createDiv('bc-insp-note-bar-r');

		if (!hasMultiHeadings || !hasContent) {
			barLeft.createSpan({
				text: getSourceBadgeText(),
				cls: 'bc-mono bc-insp-note-source',
			});
		}

		if (!hasContent) {
			const emptyEl = cardStage.createDiv('bc-insp-note-empty-state');
			const icoWrap = emptyEl.createDiv('bc-insp-note-empty-ico');
			createIcon(icoWrap, 'file-text', 18);
			emptyEl.createDiv({ text: t('notes_empty_insp'), cls: 'bc-insp-note-empty-msg' });

			const addLabel = t('notes_add_btn').replace(/^\+\s*/, '');
			const addBtn = emptyEl.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-accent bc-insp-note-empty-cta',
			});
			createIcon(addBtn, 'plus', 13);
			addBtn.createSpan({ text: addLabel });
			addBtn.onclick = (e) => {
				e.stopPropagation();
				setEditing(true);
				paintNoteCard(loadedText);
			};
			return;
		}

		const stats = computeNoteStats(loadedText);
		barLeft.createSpan({
			text: `${t('insp_note_words', { count: stats.words })} · ${t('insp_note_lines', { count: stats.lines })}`,
			cls: 'bc-mono bc-insp-note-meta',
		});

		const readComp = new Component();
		readComp.load();
		setNoteComponent(readComp);

		// Copy raw markdown icon button with checkmark feedback
		const copyBtn = barRight.createEl('button', {
			type: 'button',
			cls: 'bc-insp-note-ico-btn',
			attr: { 'aria-label': t('insp_note_copy'), title: t('insp_note_copy') },
		});
		createIcon(copyBtn, 'copy', 13);
		let copyResetTimer: number | null = null;
		const clearCopyTimer = () => {
			if (copyResetTimer !== null) {
				const win = copyBtn.ownerDocument?.defaultView ?? window;
				win.clearTimeout(copyResetTimer);
				copyResetTimer = null;
			}
		};
		readComp.register(clearCopyTimer);

		copyBtn.onclick = (e) => {
			e.stopPropagation();
			void copyMarkdownToClipboard(loadedText).then((ok) => {
				if (!ok || !copyBtn.isConnected) return;
				new Notice(t('insp_copied_notice'), 1200);
				copyBtn.empty();
				createIcon(copyBtn, 'check', 13);
				copyBtn.classList.add('is-copied');
				clearCopyTimer();
				const win = copyBtn.ownerDocument?.defaultView ?? window;
				copyResetTimer = win.setTimeout(() => {
					copyResetTimer = null;
					if (!copyBtn.isConnected) return;
					copyBtn.empty();
					createIcon(copyBtn, 'copy', 13);
					copyBtn.classList.remove('is-copied');
				}, 1400);
			});
		};

		// Expand / Compact height toggle (revealed ONLY when bounded reading pane overflows)
		const expandBtn = barRight.createEl('button', {
			type: 'button',
			cls: 'bc-insp-note-ico-btn bc-hidden',
			attr: {
				'aria-label': isExpanded ? t('insp_note_compact') : t('insp_note_expand'),
				title: isExpanded ? t('insp_note_compact') : t('insp_note_expand'),
				'aria-expanded': String(isExpanded),
			},
		});
		createIcon(expandBtn, isExpanded ? 'minimize-2' : 'maximize-2', 13);

		// Clean Edit button
		const editBtn = barRight.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono bc-insp-note-edit-btn',
		});
		createIcon(editBtn, 'pencil', 12);
		editBtn.createSpan({ text: t('notes_edit_btn') });
		editBtn.onclick = (e) => {
			e.stopPropagation();
			setEditing(true);
			paintNoteCard(loadedText);
		};

		// Bounded Reading Viewport + Bottom Fade Indicator
		const readWrap = cardStage.createDiv(
			isExpanded ? 'bc-insp-note-read-wrap is-expanded' : 'bc-insp-note-read-wrap',
		);
		const readScroll = readWrap.createDiv(
			isExpanded ? 'bc-insp-note-read-scroll is-expanded' : 'bc-insp-note-read-scroll',
		);
		const mdEl = readScroll.createDiv('bc-note-md bc-insp-note-md');
		const fadeEl = readWrap.createDiv('bc-insp-note-fade');
		fadeEl.setAttribute('aria-hidden', 'true');

		let everOverflowed = false;
		const syncReadOverflow = () => {
			if (!readScroll.isConnected) return;
			if (isExpanded) {
				readWrap.classList.remove('has-overflow-bottom');
				expandBtn.classList.remove('bc-hidden');
				return;
			}
			const overflows = readScroll.scrollHeight > readScroll.clientHeight + 8;
			if (overflows) everOverflowed = true;
			const hasMoreBelow =
				overflows && readScroll.scrollTop + readScroll.clientHeight < readScroll.scrollHeight - 8;
			readWrap.classList.toggle('has-overflow-bottom', hasMoreBelow);
			expandBtn.classList.toggle('bc-hidden', !overflows && !everOverflowed);
		};

		expandBtn.onclick = (e) => {
			e.stopPropagation();
			isExpanded = !isExpanded;
			card.classList.toggle('is-expanded', isExpanded);
			readWrap.classList.toggle('is-expanded', isExpanded);
			readScroll.classList.toggle('is-expanded', isExpanded);
			expandBtn.empty();
			createIcon(expandBtn, isExpanded ? 'minimize-2' : 'maximize-2', 13);
			const nextLbl = isExpanded ? t('insp_note_compact') : t('insp_note_expand');
			expandBtn.setAttribute('aria-label', nextLbl);
			expandBtn.setAttribute('title', nextLbl);
			expandBtn.setAttribute('aria-expanded', String(isExpanded));
			expandBtn.classList.toggle('is-active', isExpanded);
			const win = readScroll.ownerDocument?.defaultView ?? window;
			win.requestAnimationFrame(syncReadOverflow);
		};

		const onScroll = () => syncReadOverflow();
		readScroll.addEventListener('scroll', onScroll, { passive: true });
		readComp.register(() => readScroll.removeEventListener('scroll', onScroll));

		const ResizeObs = (readScroll.ownerDocument?.defaultView ?? window).ResizeObserver;
		if (typeof ResizeObs === 'function') {
			const ro = new ResizeObs(() => syncReadOverflow());
			ro.observe(readScroll);
			ro.observe(mdEl);
			readComp.register(() => ro.disconnect());
		}

		void MarkdownRenderer.render(app, loadedText, mdEl, file.path, readComp).then(() => {
			if (loadToken !== getLoadToken() || !readScroll.isConnected) return;
			const win = readScroll.ownerDocument?.defaultView ?? window;
			win.requestAnimationFrame(syncReadOverflow);
		});
	};

	if (hasMultiHeadings) {
		for (const [h, btn] of headingTabBtns.entries()) {
			btn.onclick = (e) => {
				e.stopPropagation();
				if (h === currentHeading) return;
				currentHeading = h;
				isExpanded = false;
				setEditing(false);
				onSelectHeading?.(h);
				paintNoteCard(contentsByHeading.get(h) ?? '');
			};
		}
	}

	// Async load with stale-render token guard (single cachedRead for all configured heading tabs)
	if (hasMultiHeadings) {
		void readNoteHeadingsMap(app, file, headingTabs).then((map) => {
			if (loadToken !== getLoadToken() || !cardStage.isConnected) return;
			for (const [k, v] of map.entries()) contentsByHeading.set(k, v);
			syncTabDotsAndActive();
			paintNoteCard(contentsByHeading.get(currentHeading) ?? '');
		}).catch((err) => {
			console.error('[Curio] Failed to read note headings:', err);
			if (loadToken !== getLoadToken() || !cardStage.isConnected) return;
			paintNoteCard('');
		});
		return;
	}

	void readSingleNoteContent(app, file, space).then((text) => {
		if (loadToken !== getLoadToken() || !cardStage.isConnected) return;
		paintNoteCard(text ?? '');
	}).catch((err) => {
		console.error('[Curio] Failed to read note content:', err);
		if (loadToken !== getLoadToken() || !cardStage.isConnected) return;
		paintNoteCard('');
	});
}
