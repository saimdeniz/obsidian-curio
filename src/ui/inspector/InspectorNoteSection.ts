import { Component, MarkdownRenderer, Notice, TFile, type App } from 'obsidian';
import type { SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { createIcon } from '../primitives';
import {
	getSpaceNoteHeadings,
	readNoteHeadingsMap,
	readSingleNoteContent,
	writeNoteContent,
} from '../../views/notes/NotesExtractor';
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

/** Renders Note Section (Async Read via MarkdownRenderer + Multi-Heading Tabs + Inline Edit via writeNoteContent). */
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

	const section = parent.createDiv(fullHeight ? 'bc-insp-note-section is-full-tab' : 'bc-insp-note-section');
	const notesMode = space.features.notesSourceMode ?? 'heading';
	const headingTabs = notesMode === 'heading' ? getSpaceNoteHeadings(space) : [];
	const hasMultiHeadings = notesMode === 'heading' && headingTabs.length > 1;
	let currentHeading = hasMultiHeadings
		? (headingTabs.find(h => h.toLowerCase() === (activeHeading ?? '').toLowerCase()) ?? headingTabs[0])
		: (headingTabs[0] ?? (space.features.notesHeading || 'Notes').trim());

	const noteHead = section.createDiv('bc-insp-note-head');

	const headLeft = noteHead.createDiv();
	headLeft.classList.add('bc-s-110');

	const headingLbl = headLeft.createSpan({ text: t('insp_note_heading'), cls: 'bc-mono' });
	headingLbl.classList.add('bc-s-92');

	if (!hasMultiHeadings) {
		const sourceBadgeText = notesMode === 'heading'
			? `## ${currentHeading}`
			: notesMode === 'property'
				? ((space.features.notesProperty || '').trim() || t('set_notes_src_property'))
				: t('set_notes_src_body');

		const sourceBadge = headLeft.createSpan({ text: sourceBadgeText, cls: 'bc-mono bc-insp-note-source' });
		sourceBadge.classList.add('bc-s-111');
	}

	const actionBtn = noteHead.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono',
	});
	actionBtn.classList.add('bc-s-112');

	// Multi-heading sub-tabs pill strip (e.g. ## Notes · ## Summary) synced with Space Notes settings
	const headingTabBtns = new Map<string, HTMLButtonElement>();
	if (hasMultiHeadings) {
		const tabStrip = section.createDiv('bc-insp-note-tabs');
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

	const noteBox = section.createDiv('bc-insp-note-box');
	const abstract = app.vault.getAbstractFileByPath(rec.filePath);
	const missingPropTarget = notesMode === 'property' && !space.features.notesProperty?.trim();
	if (!(abstract instanceof TFile) || missingPropTarget) {
		actionBtn.classList.add('bc-hidden');
		noteBox.classList.add('is-empty');
		noteBox.createDiv({ text: t('notes_empty_insp') });
		return;
	}

	const file = abstract;
	const loadToken = getLoadToken();
	const contentsByHeading = new Map<string, string>();
	let loadedText = '';

	const syncTabDotsAndActive = () => {
		for (const [h, btn] of headingTabBtns.entries()) {
			btn.dataset.active = String(h === currentHeading);
			const content = contentsByHeading.get(h) ?? '';
			btn.classList.toggle('has-content', content.trim().length > 0);
		}
	};

	const paintNoteBox = (markdown: string) => {
		if (loadToken !== getLoadToken() || !noteBox.isConnected) return;
		loadedText = markdown;
		if (hasMultiHeadings) {
			contentsByHeading.set(currentHeading, markdown);
			syncTabDotsAndActive();
		}
		unloadNoteComponent();
		noteBox.empty();
		registerCancelEdit(null);

		if (isEditing()) {
			actionBtn.classList.add('bc-hidden');
			noteBox.classList.remove('is-empty');

			const textarea = noteBox.createEl('textarea', {
				cls: fullHeight ? 'bc-input bc-mono bc-insp-note-textarea is-full-tab' : 'bc-input bc-mono bc-insp-note-textarea',
			});
			textarea.value = loadedText;
			textarea.rows = fullHeight ? 14 : 6;
			textarea.classList.add('bc-s-113');

			const editFoot = noteBox.createDiv();
			editFoot.classList.add('bc-s-114');

			const hintEl = editFoot.createSpan({ text: t('notes_save_hint'), cls: 'bc-mono' });
			hintEl.classList.add('bc-u-faint-xxs');

			const btnRow = editFoot.createDiv();
			btnRow.classList.add('bc-s-115');

			const cancelBtn = btnRow.createEl('button', {
				type: 'button',
				text: t('cancel'),
				cls: 'bc-btn bc-mono',
			});
			cancelBtn.classList.add('bc-u-h-26');

			const saveBtn = btnRow.createEl('button', {
				type: 'button',
				text: t('save'),
				cls: 'bc-btn bc-btn-accent bc-mono',
			});
			saveBtn.classList.add('bc-u-h-26');

			const doCancel = () => {
				setEditing(false);
				paintNoteBox(loadedText);
			};
			registerCancelEdit(doCancel);

			let saving = false;
			const targetHeadingAtEdit = hasMultiHeadings ? currentHeading : undefined;
			const doSave = async () => {
				if (saving) return;
				saving = true;
				saveBtn.disabled = true;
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
						spaceIndex.invalidate(space.id);
					}
					setEditing(false);
					new Notice(t('notes_saved_notice'), 1400);
					onRecordMutated();
					paintNoteBox(trimmed);
				} catch (err) {
					console.error('[Curio] Failed to save note content:', err);
					new Notice(t('err_save_note_failed', { err: err instanceof Error ? err.message : String(err) }));
					saving = false;
					if (saveBtn.isConnected) saveBtn.disabled = false;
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

			textarea.addEventListener('keydown', (e) => {
				if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
					e.preventDefault();
					e.stopPropagation();
					void doSave();
				} else if (e.key === 'Escape') {
					e.preventDefault();
					e.stopImmediatePropagation();
					e.stopPropagation();
					doCancel();
				}
			});

			textarea.focus();
			textarea.setSelectionRange(textarea.value.length, textarea.value.length);
			return;
		}

		// Read mode
		actionBtn.classList.remove('bc-hidden');
		actionBtn.empty();
		const hasContent = loadedText.trim().length > 0;
		createIcon(actionBtn, hasContent ? 'pencil' : 'plus', 12);
		const addLabel = t('notes_add_btn').replace(/^\+\s*/, '');
		actionBtn.createSpan({ text: hasContent ? t('notes_edit_btn') : addLabel });
		actionBtn.onclick = () => {
			setEditing(true);
			paintNoteBox(loadedText);
		};

		if (hasContent) {
			noteBox.classList.remove('is-empty');
			const comp = new Component();
			comp.load();
			setNoteComponent(comp);
			const mdEl = noteBox.createDiv('bc-note-md bc-insp-note-md');
			void MarkdownRenderer.render(app, loadedText, mdEl, file.path, comp);
		} else {
			noteBox.classList.add('is-empty');
			noteBox.createDiv({ text: t('notes_empty_insp'), cls: 'bc-insp-note-empty' });
		}
	};

	if (hasMultiHeadings) {
		for (const [h, btn] of headingTabBtns.entries()) {
			btn.onclick = (e) => {
				e.stopPropagation();
				if (h === currentHeading) return;
				currentHeading = h;
				setEditing(false);
				onSelectHeading?.(h);
				paintNoteBox(contentsByHeading.get(h) ?? '');
			};
		}
	}

	// Async load with stale-render token guard (single cachedRead for all configured heading tabs)
	actionBtn.classList.add('bc-hidden');
	if (hasMultiHeadings) {
		void readNoteHeadingsMap(app, file, headingTabs).then((map) => {
			if (loadToken !== getLoadToken() || !noteBox.isConnected) return;
			for (const [k, v] of map.entries()) contentsByHeading.set(k, v);
			syncTabDotsAndActive();
			paintNoteBox(contentsByHeading.get(currentHeading) ?? '');
		}).catch((err) => {
			console.error('[Curio] Failed to read note headings:', err);
			if (loadToken !== getLoadToken() || !noteBox.isConnected) return;
			paintNoteBox('');
		});
		return;
	}

	void readSingleNoteContent(app, file, space).then((text) => {
		if (loadToken !== getLoadToken() || !noteBox.isConnected) return;
		paintNoteBox(text ?? '');
	}).catch((err) => {
		console.error('[Curio] Failed to read note content:', err);
		if (loadToken !== getLoadToken() || !noteBox.isConnected) return;
		paintNoteBox('');
	});
}
