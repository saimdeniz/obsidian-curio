import { Component, MarkdownRenderer, type App } from 'obsidian';
import { createEditorialSegmented, createIcon } from '../../ui/primitives';
import { createEditorialModal } from '../../ui/primitives/ModalShell';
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

interface EditorSnapshot {
	value: string;
	start: number;
	end: number;
}

const MAX_UNDO_HISTORY = 100;
const UNDO_DEBOUNCE_MS = 350;
const UNDO_LARGE_DELTA = 24;

type MarkdownFormatId =
	| 'bold'
	| 'italic'
	| 'strikethrough'
	| 'heading-3'
	| 'quote'
	| 'code'
	| 'link'
	| 'list'
	| 'list-ordered'
	| 'list-checks';

interface FormatButtonDef {
	id: MarkdownFormatId;
	icon: string;
	label: string;
}

const TOOLBAR_GROUPS: readonly (readonly FormatButtonDef[])[] = [
	[
		{ id: 'bold', icon: 'bold', label: 'Bold' },
		{ id: 'italic', icon: 'italic', label: 'Italic' },
		{ id: 'strikethrough', icon: 'strikethrough', label: 'Strikethrough' },
	],
	[
		{ id: 'heading-3', icon: 'heading-3', label: 'Heading' },
		{ id: 'quote', icon: 'quote', label: 'Quote' },
		{ id: 'code', icon: 'code', label: 'Inline code' },
	],
	[
		{ id: 'link', icon: 'link', label: 'Link' },
		{ id: 'list', icon: 'list', label: 'Bulleted list' },
		{ id: 'list-ordered', icon: 'list-ordered', label: 'Numbered list' },
		{ id: 'list-checks', icon: 'list-checks', label: 'Checklist' },
	],
];

function applyInlineWrap(
	ta: HTMLTextAreaElement,
	marker: string,
	placeholder: string,
): void {
	const value = ta.value;
	const start = ta.selectionStart;
	const end = ta.selectionEnd;
	const selected = value.slice(start, end);
	const mLen = marker.length;

	// Unwrap if the marker sits immediately around the current selection
	if (
		start >= mLen
		&& value.slice(start - mLen, start) === marker
		&& value.slice(end, end + mLen) === marker
	) {
		ta.value = value.slice(0, start - mLen) + selected + value.slice(end + mLen);
		ta.focus();
		ta.setSelectionRange(start - mLen, end - mLen);
		return;
	}

	// Unwrap if the selection itself starts and ends with the marker
	if (
		selected.length >= mLen * 2
		&& selected.startsWith(marker)
		&& selected.endsWith(marker)
	) {
		const inner = selected.slice(mLen, selected.length - mLen);
		ta.value = value.slice(0, start) + inner + value.slice(end);
		ta.focus();
		ta.setSelectionRange(start, start + inner.length);
		return;
	}

	const inner = selected || placeholder;
	const wrapped = `${marker}${inner}${marker}`;
	ta.value = value.slice(0, start) + wrapped + value.slice(end);
	ta.focus();
	ta.setSelectionRange(start + mLen, start + mLen + inner.length);
}

function applyLinkFormat(ta: HTMLTextAreaElement): void {
	const value = ta.value;
	const start = ta.selectionStart;
	const end = ta.selectionEnd;
	const selected = value.slice(start, end);

	if (/^https?:\/\/\S+$/i.test(selected.trim())) {
		const url = selected.trim();
		const label = 'text';
		const inserted = `[${label}](${url})`;
		ta.value = value.slice(0, start) + inserted + value.slice(end);
		ta.focus();
		ta.setSelectionRange(start + 1, start + 1 + label.length);
		return;
	}

	if (selected) {
		const urlPlaceholder = 'url';
		const inserted = `[${selected}](${urlPlaceholder})`;
		ta.value = value.slice(0, start) + inserted + value.slice(end);
		const urlStart = start + selected.length + 3;
		ta.focus();
		ta.setSelectionRange(urlStart, urlStart + urlPlaceholder.length);
		return;
	}

	const label = 'text';
	const inserted = `[${label}](url)`;
	ta.value = value.slice(0, start) + inserted + value.slice(end);
	ta.focus();
	ta.setSelectionRange(start + 1, start + 1 + label.length);
}

function applyLinePrefix(
	ta: HTMLTextAreaElement,
	prefix: string,
	ordered = false,
): void {
	const value = ta.value;
	const start = ta.selectionStart;
	const end = ta.selectionEnd;

	const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
	const nextBreak = value.indexOf('\n', end);
	const lineEnd = nextBreak === -1 ? value.length : nextBreak;

	const block = value.slice(lineStart, lineEnd);
	const lines = block.split('\n');
	const nonEmpty = lines.filter(l => l.trim().length > 0);

	let transformed: string[];
	if (ordered) {
		const orderedRe = /^\d+\.\s+/;
		const allOrdered = nonEmpty.length > 0 && nonEmpty.every(l => orderedRe.test(l));
		if (allOrdered) {
			transformed = lines.map(l => l.replace(orderedRe, ''));
		} else {
			let idx = 1;
			transformed = lines.map((l) => {
				if (lines.length > 1 && l.trim().length === 0) return l;
				return `${idx++}. ${l}`;
			});
		}
	} else {
		const allPrefixed = nonEmpty.length > 0 && nonEmpty.every(l => l.startsWith(prefix));
		if (allPrefixed) {
			transformed = lines.map(l => (l.startsWith(prefix) ? l.slice(prefix.length) : l));
		} else {
			transformed = lines.map((l) => {
				if (lines.length > 1 && l.trim().length === 0) return l;
				return `${prefix}${l}`;
			});
		}
	}

	const nextBlock = transformed.join('\n');
	ta.value = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);
	ta.focus();

	if (start === end && block.length === 0) {
		const caret = lineStart + nextBlock.length;
		ta.setSelectionRange(caret, caret);
	} else {
		ta.setSelectionRange(lineStart, lineStart + nextBlock.length);
	}
}

function applyMarkdownFormat(ta: HTMLTextAreaElement, id: MarkdownFormatId): void {
	switch (id) {
		case 'bold':
			applyInlineWrap(ta, '**', 'text');
			break;
		case 'italic':
			applyInlineWrap(ta, '*', 'text');
			break;
		case 'strikethrough':
			applyInlineWrap(ta, '~~', 'text');
			break;
		case 'code':
			applyInlineWrap(ta, '`', 'code');
			break;
		case 'link':
			applyLinkFormat(ta);
			break;
		case 'heading-3':
			applyLinePrefix(ta, '### ');
			break;
		case 'quote':
			applyLinePrefix(ta, '> ');
			break;
		case 'list':
			applyLinePrefix(ta, '- ');
			break;
		case 'list-ordered':
			applyLinePrefix(ta, '1. ', true);
			break;
		case 'list-checks':
			applyLinePrefix(ta, '- [ ] ');
			break;
	}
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
	const fmtGroup = toolbar.createDiv('bc-note-fmt-group');
	fmtGroup.setAttribute('role', 'toolbar');
	fmtGroup.setAttribute('aria-label', t('notes_edit_title'));

	const fmtButtons: HTMLButtonElement[] = [];

	// Body: Textarea (Write) + Rendered Markdown Preview
	const mBody = modal.box.createDiv('bc-note-sheet-body');
	const ta = mBody.createEl('textarea', {
		cls: 'bc-note-textarea bc-note-sheet-textarea',
		attr: { placeholder: t('notes_edit_placeholder') },
	});
	ta.value = initialMarkdown;

	const previewEl = mBody.createDiv('bc-note-md bc-note-sheet-preview is-hidden');

	// Undo / Redo snapshot stack (captures initial state, debounced typing, and every toolbar edit)
	const history: EditorSnapshot[] = [
		{ value: initialMarkdown, start: initialMarkdown.length, end: initialMarkdown.length },
	];
	let historyIndex = 0;
	let activeMode: 'write' | 'preview' = 'write';
	let debounceTimer: number | null = null;
	let lastInputLen = initialMarkdown.length;

	const clearDebounceTimer = () => {
		if (debounceTimer !== null) {
			const win = modal.box.ownerDocument?.defaultView ?? window;
			win.clearTimeout(debounceTimer);
			debounceTimer = null;
		}
	};
	modal.onDispose(clearDebounceTimer);

	const undoBtn = fmtGroup.createEl('button', {
		type: 'button',
		cls: 'bc-note-fmt-btn',
		attr: { 'aria-label': t('notes_undo') },
	});
	createIcon(undoBtn, 'undo-2', 14);
	undoBtn.addEventListener('mousedown', (e) => {
		e.preventDefault();
	});

	const redoBtn = fmtGroup.createEl('button', {
		type: 'button',
		cls: 'bc-note-fmt-btn',
		attr: { 'aria-label': t('notes_redo') },
	});
	createIcon(redoBtn, 'redo-2', 14);
	redoBtn.addEventListener('mousedown', (e) => {
		e.preventDefault();
	});

	const historySep = fmtGroup.createSpan('bc-note-fmt-sep');
	historySep.setAttribute('aria-hidden', 'true');

	const canUndo = (): boolean =>
		historyIndex > 0 || ta.value !== history[historyIndex].value;

	const canRedo = (): boolean =>
		historyIndex < history.length - 1 && ta.value === history[historyIndex].value;

	const syncHistoryButtons = () => {
		const isPreview = activeMode === 'preview';
		undoBtn.disabled = isPreview || !canUndo();
		redoBtn.disabled = isPreview || !canRedo();
	};

	const captureSnapshot = (): EditorSnapshot => ({
		value: ta.value,
		start: ta.selectionStart ?? ta.value.length,
		end: ta.selectionEnd ?? ta.value.length,
	});

	const pushSnapshot = (snap: EditorSnapshot) => {
		const cur = history[historyIndex];
		if (cur && cur.value === snap.value) {
			cur.start = snap.start;
			cur.end = snap.end;
			syncHistoryButtons();
			return;
		}
		if (historyIndex < history.length - 1) {
			history.splice(historyIndex + 1);
		}
		history.push(snap);
		if (history.length > MAX_UNDO_HISTORY) {
			history.splice(0, history.length - MAX_UNDO_HISTORY);
		}
		historyIndex = history.length - 1;
		syncHistoryButtons();
	};

	const restoreSnapshot = (snap: EditorSnapshot) => {
		ta.value = snap.value;
		lastInputLen = snap.value.length;
		const maxPos = snap.value.length;
		const start = Math.max(0, Math.min(maxPos, snap.start));
		const end = Math.max(start, Math.min(maxPos, snap.end));
		ta.focus();
		ta.setSelectionRange(start, end);
		syncHistoryButtons();
	};

	const undo = () => {
		if (activeMode !== 'write') return;
		clearDebounceTimer();
		if (ta.value !== history[historyIndex].value) {
			pushSnapshot(captureSnapshot());
		}
		if (historyIndex <= 0) {
			syncHistoryButtons();
			return;
		}
		historyIndex--;
		restoreSnapshot(history[historyIndex]);
	};

	const redo = () => {
		if (activeMode !== 'write') return;
		clearDebounceTimer();
		if (ta.value !== history[historyIndex].value) {
			pushSnapshot(captureSnapshot());
			return;
		}
		if (historyIndex >= history.length - 1) {
			syncHistoryButtons();
			return;
		}
		historyIndex++;
		restoreSnapshot(history[historyIndex]);
	};

	const runFormatAction = (id: MarkdownFormatId) => {
		clearDebounceTimer();
		pushSnapshot(captureSnapshot());
		applyMarkdownFormat(ta, id);
		lastInputLen = ta.value.length;
		pushSnapshot(captureSnapshot());
	};

	undoBtn.onclick = (e) => {
		e.preventDefault();
		if (!undoBtn.disabled) undo();
	};

	redoBtn.onclick = (e) => {
		e.preventDefault();
		if (!redoBtn.disabled) redo();
	};

	ta.addEventListener('input', (e: Event) => {
		const ie = e as InputEvent;
		const inputType = typeof ie.inputType === 'string' ? ie.inputType : '';
		const data = typeof ie.data === 'string' ? ie.data : '';
		const delta = Math.abs(ta.value.length - lastInputLen);
		lastInputLen = ta.value.length;

		const isImmediate =
			delta >= UNDO_LARGE_DELTA
			|| data.includes('\n')
			|| inputType === 'insertLineBreak'
			|| inputType === 'insertParagraph'
			|| inputType === 'insertFromPaste'
			|| inputType === 'insertFromDrop'
			|| inputType === 'deleteByCut';

		clearDebounceTimer();
		if (isImmediate) {
			pushSnapshot(captureSnapshot());
			return;
		}

		syncHistoryButtons();
		const win = ta.ownerDocument?.defaultView ?? window;
		debounceTimer = win.setTimeout(() => {
			debounceTimer = null;
			pushSnapshot(captureSnapshot());
		}, UNDO_DEBOUNCE_MS);
	});

	TOOLBAR_GROUPS.forEach((group, groupIdx) => {
		if (groupIdx > 0) {
			const sep = fmtGroup.createSpan('bc-note-fmt-sep');
			sep.setAttribute('aria-hidden', 'true');
		}
		for (const def of group) {
			const btn = fmtGroup.createEl('button', {
				type: 'button',
				cls: 'bc-note-fmt-btn',
				attr: { 'aria-label': def.label },
			});
			createIcon(btn, def.icon, 14);
			btn.addEventListener('mousedown', (e) => {
				e.preventDefault();
			});
			btn.onclick = (e) => {
				e.preventDefault();
				if (btn.disabled) return;
				runFormatAction(def.id);
			};
			fmtButtons.push(btn);
		}
	});

	syncHistoryButtons();

	const setTabMode = (nextMode: 'write' | 'preview') => {
		activeMode = nextMode;
		const isPreview = nextMode === 'preview';
		fmtGroup.classList.toggle('is-preview', isPreview);
		for (const btn of fmtButtons) {
			btn.disabled = isPreview;
		}
		syncHistoryButtons();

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
		if (activeMode === 'write' && (e.ctrlKey || e.metaKey) && !e.altKey) {
			const low = e.key.toLowerCase();
			if (low === 'z' && !e.shiftKey) {
				e.preventDefault();
				e.stopPropagation();
				undo();
				return;
			}
			if ((low === 'y' && !e.shiftKey) || (low === 'z' && e.shiftKey)) {
				e.preventDefault();
				e.stopPropagation();
				redo();
				return;
			}
			if (!e.shiftKey) {
				if (low === 'b') {
					e.preventDefault();
					runFormatAction('bold');
				} else if (low === 'i') {
					e.preventDefault();
					runFormatAction('italic');
				} else if (low === 'k') {
					e.preventDefault();
					runFormatAction('link');
				}
			}
		}
	});

	ta.focus();
	ta.setSelectionRange(ta.value.length, ta.value.length);
}
