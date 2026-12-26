import { Scope, type App, type KeymapEventHandler } from 'obsidian';
import { isEditableFocused } from '../core/utils';

const SEARCH_INPUT_SELECTOR =
	'input[type="search"], input[type="text"].bc-search-input, .bc-bases-search-input, .bc-cal-side-search, .bc-notes-search, .bc-rec-search, .bc-tags-search, .lr-ov-search, input[type="text"].bc-input';

export interface StudioShortcutsHost {
	app: App;
	contentEl: HTMLElement;
	getScope: () => Scope | null;
	setScope: (scope: Scope) => void;
	getStudioRoot: () => HTMLElement | null;
	getActiveSearchContainer: () => HTMLElement | null;
	isActiveView: () => boolean;
	canToggleEditMode: () => boolean;
	onOpenQuickSwitcher: () => void;
	onGoBack: () => void;
	onGoForward: () => void;
	onStepPeriod: (delta: -1 | 1) => boolean;
	onJumpToToday: () => boolean;
	onToggleEditMode: () => void;
}

/**
 * Owns keyboard and mouse navigation shortcuts for a CurioStudioView leaf,
 * including native Obsidian Scope hotkeys (Mod+F / Mod+K) and clean teardown.
 */
export class StudioShortcutsController {
	private readonly doc: Document;
	private readonly contentEl: HTMLElement;
	private readonly scope: Scope;
	private readonly scopeHandlers: KeymapEventHandler[];
	private readonly keyHandler: (e: KeyboardEvent) => void;
	private readonly mouseHandler: (e: MouseEvent) => void;
	private disposed = false;

	constructor(host: StudioShortcutsHost) {
		this.contentEl = host.contentEl;
		const doc = host.contentEl.ownerDocument ?? (typeof activeDocument !== 'undefined' ? activeDocument : document);
		this.doc = doc;

		const hasOpenOverlay = (): boolean => Boolean(
			host.getStudioRoot()?.querySelector('.bc-modal-overlay, .bc-inspector-overlay') ||
			doc.querySelector('.modal-container'),
		);

		const focusActiveSearch = (): boolean => {
			const activeSlot = host.getActiveSearchContainer();
			if (!activeSlot) return false;
			const searchHost = activeSlot.querySelector<HTMLElement>('[data-curio-search-host="true"]');
			if (searchHost && searchHost.offsetParent !== null) {
				searchHost.dispatchEvent(new CustomEvent('curio:focus-search'));
				return true;
			}
			const candidates = activeSlot.querySelectorAll<HTMLInputElement>(SEARCH_INPUT_SELECTOR);
			for (const el of Array.from(candidates)) {
				if (el.offsetParent !== null && !el.disabled) {
					el.focus();
					el.select();
					return true;
				}
			}
			return false;
		};

		// Register native Obsidian Scope hotkeys so Ctrl+F / Cmd+F is intercepted BEFORE Obsidian's Find bar
		let scope = host.getScope();
		if (!scope) {
			scope = new Scope(host.app.scope);
			host.setScope(scope);
		}
		this.scope = scope;
		this.scopeHandlers = [
			scope.register(['Mod'], 'f', () => {
				if (hasOpenOverlay()) return true;
				return focusActiveSearch() ? false : true;
			}),
			scope.register(['Mod'], 'k', () => {
				if (hasOpenOverlay()) return true;
				host.onOpenQuickSwitcher();
				return false;
			}),
		];

		this.keyHandler = (e: KeyboardEvent) => {
			if (!host.contentEl.contains(doc.activeElement) && !host.isActiveView()) return;
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
				if (hasOpenOverlay()) return;
				e.preventDefault();
				e.stopPropagation();
				host.onOpenQuickSwitcher();
				return;
			}
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
				if (hasOpenOverlay()) return;
				if (focusActiveSearch()) {
					e.preventDefault();
					e.stopPropagation();
					e.stopImmediatePropagation();
				}
				return;
			}
			if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
				if (hasOpenOverlay() || isEditableFocused(doc)) return;
				e.preventDefault();
				if (e.key === 'ArrowLeft') host.onGoBack();
				else host.onGoForward();
				return;
			}
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (hasOpenOverlay() || isEditableFocused(doc)) return;

			if (e.key === '/') {
				if (focusActiveSearch()) e.preventDefault();
				return;
			}

			if (!e.shiftKey && (e.key === '[' || e.key === ']')) {
				if (host.onStepPeriod(e.key === ']' ? 1 : -1)) e.preventDefault();
				return;
			}

			if (!e.shiftKey && e.key === 't') {
				if (host.onJumpToToday()) e.preventDefault();
				return;
			}

			if (e.key === 'e' && !e.shiftKey && host.canToggleEditMode()) {
				e.preventDefault();
				host.onToggleEditMode();
			}
		};

		this.mouseHandler = (e: MouseEvent) => {
			if (e.button !== 3 && e.button !== 4) return;
			if (hasOpenOverlay()) return;
			e.preventDefault();
			if (e.button === 3) host.onGoBack();
			else host.onGoForward();
		};

		doc.addEventListener('keydown', this.keyHandler, true);
		this.contentEl.addEventListener('mouseup', this.mouseHandler);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		for (const handler of this.scopeHandlers) {
			this.scope.unregister(handler);
		}
		this.doc.removeEventListener('keydown', this.keyHandler, true);
		this.contentEl.removeEventListener('mouseup', this.mouseHandler);
	}
}

export function bindStudioShortcuts(host: StudioShortcutsHost): StudioShortcutsController {
	return new StudioShortcutsController(host);
}
