import { createIcon } from '../../ui/primitives';
import { t } from '../../i18n';

export interface EditorSnapshot {
	value: string;
	start: number;
	end: number;
}

export const MAX_UNDO_HISTORY = 100;
const UNDO_DEBOUNCE_MS = 350;
const UNDO_LARGE_DELTA = 24;

export type MarkdownFormatId =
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

export interface FormatButtonDef {
	id: MarkdownFormatId;
	icon: string;
	label: string;
}

export const TOOLBAR_GROUPS: readonly (readonly FormatButtonDef[])[] = [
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

export function applyInlineWrap(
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

export function applyLinkFormat(ta: HTMLTextAreaElement): void {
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

export function applyLinePrefix(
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

export function applyMarkdownFormat(ta: HTMLTextAreaElement, id: MarkdownFormatId): void {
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

export interface TextareaUndoControllerOptions {
	textarea: HTMLTextAreaElement;
	initialValue: string;
	/** Return false (e.g. while in Preview mode) to block undo/redo/format shortcuts. Defaults to true. */
	isActive?: () => boolean;
	/** Called whenever textarea content or undo/redo availability changes. */
	onStateChange?: () => void;
}

export interface TextareaUndoController {
	canUndo: () => boolean;
	canRedo: () => boolean;
	undo: () => boolean;
	redo: () => boolean;
	runFormat: (id: MarkdownFormatId) => void;
	/** Handles Ctrl/Cmd + Z / Y / Shift+Z / B / I / K when active. Returns true if consumed. */
	handleKeydown: (e: KeyboardEvent) => boolean;
	dispose: () => void;
}

/**
 * 100-step debounced Undo/Redo snapshot stack + Markdown formatting action dispatcher
 * shared across both `NoteEditorModal` and `InspectorNoteSection`.
 */
export function createTextareaUndoController(
	opts: TextareaUndoControllerOptions,
): TextareaUndoController {
	const { textarea: ta, initialValue, isActive = () => true, onStateChange } = opts;

	const history: EditorSnapshot[] = [
		{ value: initialValue, start: initialValue.length, end: initialValue.length },
	];
	let historyIndex = 0;
	let debounceTimer: number | null = null;
	let lastInputLen = initialValue.length;

	const notify = () => {
		onStateChange?.();
	};

	const clearDebounceTimer = () => {
		if (debounceTimer !== null) {
			const win = ta.ownerDocument?.defaultView ?? window;
			win.clearTimeout(debounceTimer);
			debounceTimer = null;
		}
	};

	const canUndo = (): boolean =>
		historyIndex > 0 || ta.value !== history[historyIndex].value;

	const canRedo = (): boolean =>
		historyIndex < history.length - 1 && ta.value === history[historyIndex].value;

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
			notify();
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
		notify();
	};

	const restoreSnapshot = (snap: EditorSnapshot) => {
		ta.value = snap.value;
		lastInputLen = snap.value.length;
		const maxPos = snap.value.length;
		const start = Math.max(0, Math.min(maxPos, snap.start));
		const end = Math.max(start, Math.min(maxPos, snap.end));
		ta.focus();
		ta.setSelectionRange(start, end);
		notify();
	};

	const undo = (): boolean => {
		if (!isActive()) return false;
		clearDebounceTimer();
		if (ta.value !== history[historyIndex].value) {
			pushSnapshot(captureSnapshot());
		}
		if (historyIndex <= 0) {
			notify();
			return false;
		}
		historyIndex--;
		restoreSnapshot(history[historyIndex]);
		return true;
	};

	const redo = (): boolean => {
		if (!isActive()) return false;
		clearDebounceTimer();
		if (ta.value !== history[historyIndex].value) {
			pushSnapshot(captureSnapshot());
			return false;
		}
		if (historyIndex >= history.length - 1) {
			notify();
			return false;
		}
		historyIndex++;
		restoreSnapshot(history[historyIndex]);
		return true;
	};

	const runFormat = (id: MarkdownFormatId) => {
		if (!isActive()) return;
		clearDebounceTimer();
		pushSnapshot(captureSnapshot());
		applyMarkdownFormat(ta, id);
		lastInputLen = ta.value.length;
		pushSnapshot(captureSnapshot());
	};

	const onInput = (e: Event) => {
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

		notify();
		const win = ta.ownerDocument?.defaultView ?? window;
		debounceTimer = win.setTimeout(() => {
			debounceTimer = null;
			pushSnapshot(captureSnapshot());
		}, UNDO_DEBOUNCE_MS);
	};

	ta.addEventListener('input', onInput);

	const handleKeydown = (e: KeyboardEvent): boolean => {
		if (!isActive() || !(e.ctrlKey || e.metaKey) || e.altKey) return false;
		const low = e.key.toLowerCase();
		if (low === 'z' && !e.shiftKey) {
			e.preventDefault();
			e.stopPropagation();
			undo();
			return true;
		}
		if ((low === 'y' && !e.shiftKey) || (low === 'z' && e.shiftKey)) {
			e.preventDefault();
			e.stopPropagation();
			redo();
			return true;
		}
		if (!e.shiftKey) {
			if (low === 'b') {
				e.preventDefault();
				runFormat('bold');
				return true;
			}
			if (low === 'i') {
				e.preventDefault();
				runFormat('italic');
				return true;
			}
			if (low === 'k') {
				e.preventDefault();
				runFormat('link');
				return true;
			}
		}
		return false;
	};

	const dispose = () => {
		clearDebounceTimer();
		ta.removeEventListener('input', onInput);
	};

	return {
		canUndo,
		canRedo,
		undo,
		redo,
		runFormat,
		handleKeydown,
		dispose,
	};
}

export interface RenderMarkdownFormatToolbarOptions {
	parent: HTMLElement;
	controller: TextareaUndoController;
	/** When true (default), places Undo/Redo + separator at the start of the formatting group. */
	includeHistoryButtons?: boolean;
	/** Optional separate host for Undo/Redo buttons when `includeHistoryButtons` is false. */
	historyParent?: HTMLElement;
	iconSize?: number;
	groupClass?: string;
	buttonClass?: string;
	ariaLabel?: string;
}

export interface MarkdownFormatToolbarHandle {
	groupEl: HTMLElement;
	undoBtn: HTMLButtonElement | null;
	redoBtn: HTMLButtonElement | null;
	fmtButtons: HTMLButtonElement[];
	syncState: (isPreview: boolean) => void;
}

/**
 * Renders the icon-only Reddit-inspired Markdown formatting bar and optional Undo/Redo controls,
 * preserving textarea selection on mousedown so toolbar clicks never lose caret state.
 */
export function renderMarkdownFormatToolbar(
	opts: RenderMarkdownFormatToolbarOptions,
): MarkdownFormatToolbarHandle {
	const {
		parent,
		controller,
		includeHistoryButtons = true,
		historyParent,
		iconSize = 14,
		groupClass,
		buttonClass,
		ariaLabel = t('notes_edit_title'),
	} = opts;

	const btnCls = buttonClass ? `bc-note-fmt-btn ${buttonClass}` : 'bc-note-fmt-btn';
	const grpCls = groupClass ? `bc-note-fmt-group ${groupClass}` : 'bc-note-fmt-group';

	const groupEl = parent.createDiv(grpCls);
	groupEl.setAttribute('role', 'toolbar');
	groupEl.setAttribute('aria-label', ariaLabel);

	let undoBtn: HTMLButtonElement | null = null;
	let redoBtn: HTMLButtonElement | null = null;

	const historyHost = includeHistoryButtons ? groupEl : historyParent;
	if (historyHost) {
		undoBtn = historyHost.createEl('button', {
			type: 'button',
			cls: btnCls,
			attr: { 'aria-label': t('notes_undo'), title: `${t('notes_undo')} (Ctrl+Z)` },
		});
		createIcon(undoBtn, 'undo-2', iconSize);
		undoBtn.addEventListener('mousedown', (e) => {
			e.preventDefault();
		});
		undoBtn.onclick = (e) => {
			e.preventDefault();
			if (undoBtn && !undoBtn.disabled) controller.undo();
		};

		redoBtn = historyHost.createEl('button', {
			type: 'button',
			cls: btnCls,
			attr: { 'aria-label': t('notes_redo'), title: `${t('notes_redo')} (Ctrl+Y)` },
		});
		createIcon(redoBtn, 'redo-2', iconSize);
		redoBtn.addEventListener('mousedown', (e) => {
			e.preventDefault();
		});
		redoBtn.onclick = (e) => {
			e.preventDefault();
			if (redoBtn && !redoBtn.disabled) controller.redo();
		};

		if (includeHistoryButtons) {
			const historySep = groupEl.createSpan('bc-note-fmt-sep');
			historySep.setAttribute('aria-hidden', 'true');
		}
	}

	const fmtButtons: HTMLButtonElement[] = [];
	TOOLBAR_GROUPS.forEach((group, groupIdx) => {
		if (groupIdx > 0) {
			const sep = groupEl.createSpan('bc-note-fmt-sep');
			sep.setAttribute('aria-hidden', 'true');
		}
		for (const def of group) {
			const btn = groupEl.createEl('button', {
				type: 'button',
				cls: btnCls,
				attr: { 'aria-label': def.label, title: def.label },
			});
			createIcon(btn, def.icon, iconSize);
			btn.addEventListener('mousedown', (e) => {
				e.preventDefault();
			});
			btn.onclick = (e) => {
				e.preventDefault();
				if (btn.disabled) return;
				controller.runFormat(def.id);
			};
			fmtButtons.push(btn);
		}
	});

	const syncState = (isPreview: boolean) => {
		groupEl.classList.toggle('is-preview', isPreview);
		for (const btn of fmtButtons) {
			btn.disabled = isPreview;
		}
		if (undoBtn) undoBtn.disabled = isPreview || !controller.canUndo();
		if (redoBtn) redoBtn.disabled = isPreview || !controller.canRedo();
	};

	syncState(false);

	return {
		groupEl,
		undoBtn,
		redoBtn,
		fmtButtons,
		syncState,
	};
}
