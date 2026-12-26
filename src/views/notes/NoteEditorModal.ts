import { Component, MarkdownRenderer, type App } from 'obsidian';
import { createEditorialSegmented, createIcon } from '../../ui/primitives';
import { createEditorialModal } from '../../ui/primitives/ModalShell';
import {
	createTextareaUndoController,
	renderMarkdownFormatToolbar,
	type MarkdownFormatToolbarHandle,
} from './NoteMarkdownToolbar';
import { t } from '../../i18n';

export type NoteSaveResult = 'saved' | 'removed' | 'error';

export interface NoteEditorModalOptions {
	app: App;
	studioRoot: HTMLElement;
	title: string;
	filePath: string;
	srcLabel: string;
	initialMarkdown: string;
	coverSrc?: string | null;
	onSave: (nextMarkdown: string) => Promise<NoteSaveResult>;
	onSaved?: (result: 'saved' | 'removed') => void;
}

/**
 * Unified Quick Markdown Editor Modal / Mobile Slide-Up Sheet.
 * Features a Reddit-inspired icon-only Markdown formatting bar, live Write/Preview
 * toggle powered by Obsidian's `MarkdownRenderer`, and safe YAML-preserving saves.
 */
export function openNoteEditorModal(opts: NoteEditorModalOptions): void {
	const {
		app,
		studioRoot,
		title,
		filePath,
		srcLabel,
		initialMarkdown,
		coverSrc,
		onSave,
		onSaved,
	} = opts;

	const modal = createEditorialModal({
		studioRoot,
		boxClass: 'bc-note-edit-modal',
		showHead: false,
		ariaLabel: `${t('notes_edit_title')}: ${title}`,
	});
	modal.overlay.classList.add('bc-note-edit-overlay');

	let previewComp: Component | null = null;
	const unloadPreview = () => {
		if (previewComp) {
			previewComp.unload();
			previewComp = null;
		}
	};
	modal.onDispose(unloadPreview);

	// Mobile slide-up grabber pill (hidden on desktop via CSS)
	modal.box.createDiv('bc-note-sheet-handle');

	// Header: Compact cover thumb + Title + subtle active heading badge + Close button
	const mHead = modal.box.createDiv('bc-note-sheet-head');
	const mHeadLeft = mHead.createDiv('bc-note-sheet-head-left');

	const coverSlot = mHeadLeft.createDiv('bc-note-sheet-cover');
	if (coverSrc) {
		coverSlot.createEl('img', {
			cls: 'bc-poster-img',
			attr: {
				loading: 'lazy',
				decoding: 'async',
				alt: title,
				src: coverSrc,
			},
		});
	} else {
		const ph = coverSlot.createDiv('bc-note-sheet-cover-ph');
		createIcon(ph, 'file-text', 15);
	}

	const titleWrap = mHeadLeft.createDiv('bc-note-sheet-title-wrap');
	titleWrap.createDiv({ text: title, cls: 'bc-display bc-note-sheet-title' });
	const badgeRow = titleWrap.createDiv('bc-note-sheet-badge-row');
	badgeRow.createSpan({ text: srcLabel, cls: 'bc-mono bc-note-sheet-src-badge' });

	const closeBtn = mHead.createEl('button', {
		type: 'button',
		cls: 'bc-rec-icon-btn bc-note-sheet-close',
		attr: { 'aria-label': t('cancel') },
	});
	createIcon(closeBtn, 'x', 15);
	closeBtn.onclick = () => modal.close();

	// Toolbar: Reddit-style icon-only Markdown buttons on left + Write | Preview toggle on right
	const toolbar = modal.box.createDiv('bc-note-fmt-toolbar');

	// Body: Textarea (Write) + Rendered Markdown Preview
	const mBody = modal.box.createDiv('bc-note-sheet-body');
	const ta = mBody.createEl('textarea', {
		cls: 'bc-note-textarea bc-note-sheet-textarea',
		attr: { placeholder: t('notes_edit_placeholder') },
	});
	ta.value = initialMarkdown;

	const previewEl = mBody.createDiv('bc-note-md bc-note-sheet-preview is-hidden');

	let activeMode: 'write' | 'preview' = 'write';
	let toolbarHandle: MarkdownFormatToolbarHandle | null = null;

	const undoCtrl = createTextareaUndoController({
		textarea: ta,
		initialValue: initialMarkdown,
		isActive: () => activeMode === 'write',
		onStateChange: () => {
			toolbarHandle?.syncState(activeMode === 'preview');
		},
	});
	modal.onDispose(() => undoCtrl.dispose());

	toolbarHandle = renderMarkdownFormatToolbar({
		parent: toolbar,
		controller: undoCtrl,
		includeHistoryButtons: true,
		iconSize: 14,
		ariaLabel: t('notes_edit_title'),
	});

	const setTabMode = (nextMode: 'write' | 'preview') => {
		activeMode = nextMode;
		const isPreview = nextMode === 'preview';
		toolbarHandle?.syncState(isPreview);

		if (isPreview) {
			ta.classList.add('is-hidden');
			previewEl.classList.remove('is-hidden');
			unloadPreview();
			previewEl.empty();
			previewComp = new Component();
			previewComp.load();
			const draft = ta.value.trim();
			if (draft) {
				void MarkdownRenderer.render(app, ta.value, previewEl, filePath, previewComp);
			} else {
				previewEl.createDiv({ text: t('notes_empty_insp'), cls: 'bc-note-preview-empty' });
			}
		} else {
			unloadPreview();
			previewEl.classList.add('is-hidden');
			ta.classList.remove('is-hidden');
			ta.focus();
		}
	};

	const modeWrap = toolbar.createDiv('bc-note-fmt-mode');
	createEditorialSegmented<'write' | 'preview'>({
		parent: modeWrap,
		value: 'write',
		options: [
			{ value: 'write', label: t('notes_edit_write') },
			{ value: 'preview', label: t('notes_edit_preview') },
		],
		onChange: setTabMode,
	});

	// Footer: Shortcut hint + Cancel / Save
	const mFoot = modal.box.createDiv('bc-note-sheet-foot');
	mFoot.createSpan({ text: t('notes_save_hint'), cls: 'bc-note-editor-hint bc-note-sheet-hint' });

	const mActions = mFoot.createDiv('bc-note-editor-actions bc-note-sheet-actions');
	const cancelBtn = mActions.createEl('button', {
		type: 'button',
		text: t('cancel'),
		cls: 'bc-btn bc-btn-ghost',
	});
	const saveBtn = mActions.createEl('button', {
		type: 'button',
		text: t('save'),
		cls: 'bc-btn bc-btn-accent',
	});

	let saving = false;
	const doSave = async () => {
		if (saving) return;
		saving = true;
		saveBtn.disabled = true;
		cancelBtn.disabled = true;
		const result = await onSave(ta.value);
		if (result === 'error') {
			saving = false;
			saveBtn.disabled = false;
			cancelBtn.disabled = false;
			return;
		}
		modal.close();
		onSaved?.(result);
	};

	cancelBtn.onclick = () => modal.close();
	saveBtn.onclick = () => { void doSave(); };

	modal.box.addEventListener('keydown', (e: KeyboardEvent) => {
		if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
			e.preventDefault();
			e.stopPropagation();
			void doSave();
			return;
		}
		undoCtrl.handleKeydown(e);
	});

	ta.focus();
	ta.setSelectionRange(ta.value.length, ta.value.length);
}
