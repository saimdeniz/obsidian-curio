import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/ui/primitives', () => ({
	createIcon: () => {},
}));

import {
	MAX_UNDO_HISTORY,
	TOOLBAR_GROUPS,
	applyInlineWrap,
	applyLinePrefix,
	applyLinkFormat,
	applyMarkdownFormat,
	createTextareaUndoController,
} from '../src/views/notes/NoteMarkdownToolbar';

interface FakeTextareaHandle {
	ta: HTMLTextAreaElement;
	focusCount: () => number;
	dispatchInput: (nextValue: string, caret: number, opts?: { inputType?: string; data?: string }) => void;
	listenerCount: (type: string) => number;
}

function createFakeTextarea(initialValue = '', start = initialValue.length, end = start): FakeTextareaHandle {
	const listeners = new Map<string, Set<(e: Event) => void>>();
	let focuses = 0;

	const taObj = {
		value: initialValue,
		selectionStart: start,
		selectionEnd: end,
		ownerDocument: { defaultView: globalThis },
		focus() {
			focuses += 1;
		},
		setSelectionRange(s: number, e: number) {
			taObj.selectionStart = s;
			taObj.selectionEnd = e;
		},
		addEventListener(type: string, fn: (e: Event) => void) {
			let set = listeners.get(type);
			if (!set) {
				set = new Set();
				listeners.set(type, set);
			}
			set.add(fn);
		},
		removeEventListener(type: string, fn: (e: Event) => void) {
			listeners.get(type)?.delete(fn);
		},
	};
	const ta = taObj as unknown as HTMLTextAreaElement;

	return {
		ta,
		focusCount: () => focuses,
		dispatchInput(nextValue, caret, opts = {}) {
			ta.value = nextValue;
			ta.selectionStart = caret;
			ta.selectionEnd = caret;
			const evt = {
				inputType: opts.inputType ?? 'insertText',
				data: opts.data ?? '',
			} as unknown as Event;
			for (const fn of listeners.get('input') ?? []) {
				fn(evt);
			}
		},
		listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
	};
}

function makeKeyEvent(
	key: string,
	mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {},
) {
	let prevented = false;
	let stopped = false;
	const event = {
		key,
		ctrlKey: Boolean(mods.ctrlKey),
		metaKey: Boolean(mods.metaKey),
		shiftKey: Boolean(mods.shiftKey),
		altKey: Boolean(mods.altKey),
		preventDefault: () => {
			prevented = true;
		},
		stopPropagation: () => {
			stopped = true;
		},
	} as unknown as KeyboardEvent;

	return {
		event,
		wasPrevented: () => prevented,
		wasStopped: () => stopped,
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe('NoteMarkdownToolbar: pure Markdown formatting helpers', () => {
	it('wraps and unwraps inline markers around selections and collapsed carets', () => {
		// Wrap selected text
		const f1 = createFakeTextarea('Hello world', 6, 11);
		applyInlineWrap(f1.ta, '**', 'text');
		expect(f1.ta.value).toBe('Hello **world**');
		expect([f1.ta.selectionStart, f1.ta.selectionEnd]).toEqual([8, 13]);
		expect(f1.focusCount()).toBe(1);

		// Unwrap when markers immediately surround the selection
		applyInlineWrap(f1.ta, '**', 'text');
		expect(f1.ta.value).toBe('Hello world');
		expect([f1.ta.selectionStart, f1.ta.selectionEnd]).toEqual([6, 11]);

		// Unwrap when selection itself includes the markers
		const f2 = createFakeTextarea('Use `code` here', 4, 10);
		applyInlineWrap(f2.ta, '`', 'code');
		expect(f2.ta.value).toBe('Use code here');
		expect([f2.ta.selectionStart, f2.ta.selectionEnd]).toEqual([4, 8]);

		// Collapsed caret inserts placeholder and selects it
		const f3 = createFakeTextarea('Start ', 6, 6);
		applyMarkdownFormat(f3.ta, 'italic');
		expect(f3.ta.value).toBe('Start *text*');
		expect([f3.ta.selectionStart, f3.ta.selectionEnd]).toEqual([7, 11]);

		const f4 = createFakeTextarea('Done', 0, 4);
		applyMarkdownFormat(f4.ta, 'strikethrough');
		expect(f4.ta.value).toBe('~~Done~~');
	});

	it('formats links smartly for empty selection, label selection, and URL selection', () => {
		const empty = createFakeTextarea('', 0, 0);
		applyLinkFormat(empty.ta);
		expect(empty.ta.value).toBe('[text](url)');
		expect([empty.ta.selectionStart, empty.ta.selectionEnd]).toEqual([1, 5]);

		const label = createFakeTextarea('Read Dune now', 5, 9);
		applyLinkFormat(label.ta);
		expect(label.ta.value).toBe('Read [Dune](url) now');
		expect([label.ta.selectionStart, label.ta.selectionEnd]).toEqual([12, 15]);

		const url = createFakeTextarea('See https://obsidian.md today', 4, 23);
		applyLinkFormat(url.ta);
		expect(url.ta.value).toBe('See [text](https://obsidian.md) today');
		expect([url.ta.selectionStart, url.ta.selectionEnd]).toEqual([5, 9]);
	});

	it('toggles unordered, heading, quote, checklist, and numbered line prefixes cleanly', () => {
		// Single empty line places caret after prefix
		const empty = createFakeTextarea('', 0, 0);
		applyMarkdownFormat(empty.ta, 'heading-3');
		expect(empty.ta.value).toBe('### ');
		expect([empty.ta.selectionStart, empty.ta.selectionEnd]).toEqual([4, 4]);

		// Multi-line block skips blank lines and toggles cleanly
		const multi = createFakeTextarea('First\n\nSecond', 0, 13);
		applyLinePrefix(multi.ta, '- ');
		expect(multi.ta.value).toBe('- First\n\n- Second');

		applyLinePrefix(multi.ta, '- ');
		expect(multi.ta.value).toBe('First\n\nSecond');

		// Ordered list numbers non-empty lines sequentially and toggles back off
		applyMarkdownFormat(multi.ta, 'list-ordered');
		expect(multi.ta.value).toBe('1. First\n\n2. Second');

		applyMarkdownFormat(multi.ta, 'list-ordered');
		expect(multi.ta.value).toBe('First\n\nSecond');

		// Quote and checklist
		const single = createFakeTextarea('Remember', 0, 8);
		applyMarkdownFormat(single.ta, 'quote');
		expect(single.ta.value).toBe('> Remember');
		applyMarkdownFormat(single.ta, 'quote');
		expect(single.ta.value).toBe('Remember');
		applyMarkdownFormat(single.ta, 'list-checks');
		expect(single.ta.value).toBe('- [ ] Remember');

		expect(TOOLBAR_GROUPS.flat().length).toBe(10);
	});
});

describe('NoteMarkdownToolbar: createTextareaUndoController', () => {
	it('tracks format edits with undo/redo, restores selection, and discards redo branch on new edit', () => {
		const fake = createFakeTextarea('Hello world', 6, 11);
		const onStateChange = vi.fn();
		const ctrl = createTextareaUndoController({
			textarea: fake.ta,
			initialValue: 'Hello world',
			onStateChange,
		});

		expect(ctrl.canUndo()).toBe(false);
		expect(ctrl.canRedo()).toBe(false);

		ctrl.runFormat('bold');
		expect(fake.ta.value).toBe('Hello **world**');
		expect(ctrl.canUndo()).toBe(true);
		expect(ctrl.canRedo()).toBe(false);

		expect(ctrl.undo()).toBe(true);
		expect(fake.ta.value).toBe('Hello world');
		expect([fake.ta.selectionStart, fake.ta.selectionEnd]).toEqual([6, 11]);
		expect(ctrl.canRedo()).toBe(true);

		expect(ctrl.redo()).toBe(true);
		expect(fake.ta.value).toBe('Hello **world**');
		expect(ctrl.canRedo()).toBe(false);

		// Undo then perform a new format -> redo history is pruned
		ctrl.undo();
		ctrl.runFormat('italic');
		expect(fake.ta.value).toBe('Hello *world*');
		expect(ctrl.canRedo()).toBe(false);
		expect(onStateChange).toHaveBeenCalled();

		ctrl.dispose();
		expect(fake.listenerCount('input')).toBe(0);
	});

	it('debounces small typing edits, snapshots paste/newline immediately, and enforces MAX_UNDO_HISTORY', () => {
		vi.useFakeTimers();
		const fake = createFakeTextarea('a', 1, 1);
		const ctrl = createTextareaUndoController({
			textarea: fake.ta,
			initialValue: 'a',
		});

		// Small rapid keystrokes coalesce into a single debounced snapshot
		fake.dispatchInput('ab', 2, { data: 'b' });
		fake.dispatchInput('abc', 3, { data: 'c' });
		expect(ctrl.canUndo()).toBe(true);
		vi.advanceTimersByTime(360);

		expect(ctrl.undo()).toBe(true);
		expect(fake.ta.value).toBe('a');
		expect(ctrl.redo()).toBe(true);
		expect(fake.ta.value).toBe('abc');

		// Paste pushes immediately without waiting for debounce
		fake.dispatchInput('abc pasted', 10, { inputType: 'insertFromPaste', data: ' pasted' });
		expect(ctrl.undo()).toBe(true);
		expect(fake.ta.value).toBe('abc');

		// Push beyond MAX_UNDO_HISTORY (100) via immediate line-break edits
		for (let i = 0; i < MAX_UNDO_HISTORY + 15; i++) {
			fake.dispatchInput(`line-${i}\n`, `line-${i}\n`.length, { data: '\n' });
		}
		let undoSteps = 0;
		while (ctrl.undo()) {
			undoSteps += 1;
		}
		expect(undoSteps).toBe(MAX_UNDO_HISTORY - 1);

		ctrl.dispose();
	});

	it('handles keyboard shortcuts (Ctrl/Cmd + Z/Y/Shift+Z/B/I/K) and blocks all actions when inactive (Preview mode)', () => {
		let active = true;
		const fake = createFakeTextarea('Note', 0, 4);
		const ctrl = createTextareaUndoController({
			textarea: fake.ta,
			initialValue: 'Note',
			isActive: () => active,
		});

		const boldKey = makeKeyEvent('b', { ctrlKey: true });
		expect(ctrl.handleKeydown(boldKey.event)).toBe(true);
		expect(boldKey.wasPrevented()).toBe(true);
		expect(fake.ta.value).toBe('**Note**');

		const undoKey = makeKeyEvent('z', { metaKey: true });
		expect(ctrl.handleKeydown(undoKey.event)).toBe(true);
		expect(undoKey.wasStopped()).toBe(true);
		expect(fake.ta.value).toBe('Note');

		const redoShiftZ = makeKeyEvent('Z', { ctrlKey: true, shiftKey: true });
		expect(ctrl.handleKeydown(redoShiftZ.event)).toBe(true);
		expect(fake.ta.value).toBe('**Note**');

		// Alt-modified or bare key is ignored
		expect(ctrl.handleKeydown(makeKeyEvent('b', { ctrlKey: true, altKey: true }).event)).toBe(false);
		expect(ctrl.handleKeydown(makeKeyEvent('b').event)).toBe(false);

		// Preview mode guard blocks shortcuts, undo, redo, and runFormat
		active = false;
		expect(ctrl.handleKeydown(makeKeyEvent('z', { ctrlKey: true }).event)).toBe(false);
		expect(ctrl.undo()).toBe(false);
		expect(ctrl.redo()).toBe(false);
		ctrl.runFormat('italic');
		expect(fake.ta.value).toBe('**Note**');

		ctrl.dispose();
	});
});
