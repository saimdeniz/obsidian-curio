import { Component, Notice, TFile, type App } from 'obsidian';
import type { InspectorSortMode, InspectorViewMode, PropertyDescriptor, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { extractDate } from '../core/DateUtils';
import { clamp, isEditableFocused } from '../core/utils';
import { closeAllPopovers, createIcon } from './primitives';
import { renderInspectorHeader, renderInspectorHero } from './inspector/InspectorHeroSection';
import { renderInspectorReadoutsSection } from './inspector/InspectorReadoutsSection';
import { renderInspectorNoteSection } from './inspector/InspectorNoteSection';
import { buildSpaceValuePool, renderInspectorFieldSections } from './inspector/InspectorFieldOrganizer';
import { renderInspectorLayoutBuilder } from './inspector/InspectorLayoutBuilder';
import { renderInspectorStudioView } from './inspector/InspectorStudioView';
import { curioExtensions } from '../core/ExtensionRegistry';
import { executeSpaceQuickAction, resolveCommandName } from '../core/QuickActions';
import { getIncomingBacklinks } from '../core/WikilinkResolver';
import { t } from '../i18n';

export interface SideInspectorCallbacks {
	studioRoot: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	index: number;
	schema: PropertyDescriptor[];
	sortMode: InspectorSortMode;
	viewMode?: InspectorViewMode;
	onChangeSortMode: (mode: InspectorSortMode) => void;
	onChangeViewMode?: (mode: InspectorViewMode) => void;
	onOpenHistory?: (space: SpaceConfig, rec: VaultRecord) => void;
	onRecordMutated: () => void;
	onSpaceUpdated?: () => void;
	onSave?: () => void | Promise<void>;
	onDrillToRecords?: (spaceId: string, field: string, value: string | null) => void;
	onOpenWikilink?: (file: TFile) => void;
	resolveWikilinkSpaceName?: (file: TFile) => string | null;
	/** Serendipity: when provided, the Inspector shows a quiet "Pick another" button. */
	onPickAnother?: () => void;
	/** All configured Spaces for the "Referenced by" section (falls back to the current Space only). */
	spaces?: SpaceConfig[];
}

interface InspectorBackEntry {
	space: SpaceConfig;
	record: VaultRecord;
	records: VaultRecord[];
	callbacks: SideInspectorCallbacks;
}

/**
 * Full-height right-docked Editorial Dossier Side Inspector (`440px` wide).
 * 4-Layer Architecture (100% Zero-Hardcoding):
 * 1. Atmospheric Mini-Hero + Interactive 5★ Rating Control + Pinned Quick-Link Strip
 * 2. Quick Fields 2-Column Editorial Spotlight Grid + Inline Organize Tiering (`Quick | Details | Hidden`)
 * 3. Clean Details (Note/Type/A–Z + `+ Property` + Formulas) + Collapsible `Technical & Links (N)` Accordion
 * 4. Bottom Note Section (Async Read via `MarkdownRenderer` + Inline Edit via `writeNoteContent`)
 */
export class SideInspector {
	private overlayEl: HTMLElement | null = null;
	private escHandler: ((e: KeyboardEvent) => void) | null = null;
	private boundDoc: Document | null = null;
	private previousFocus: HTMLElement | null = null;
	private writeQueues = new Map<string, Promise<void>>();
	private noteComponent: Component | null = null;
	private noteLoadToken = 0;
	private backStack: InspectorBackEntry[] = [];
	/** Context captured synchronously around a wikilink/backlink jump so the nested `open()` pushes it. */
	private pendingPush: InspectorBackEntry | null = null;
	private restoringBack = false;
	private addonCleanups: (() => void)[] = [];
	private valuePoolCache = new WeakMap<VaultRecord[], Map<string, string[]>>();

	constructor(private app: App, private spaceIndex: SpaceIndex) {}

	private runAddonCleanups(): void {
		for (const fn of this.addonCleanups) {
			try { fn(); } catch { /* ignore addon inspector teardown failure */ }
		}
		this.addonCleanups = [];
	}

	private enqueueFileWrite(filePath: string, task: () => Promise<void>): Promise<void> {
		const prev = this.writeQueues.get(filePath) ?? Promise.resolve();
		const next = prev.catch(() => undefined).then(task);
		const tracked = next.finally(() => {
			if (this.writeQueues.get(filePath) === tracked) {
				this.writeQueues.delete(filePath);
			}
		});
		this.writeQueues.set(filePath, tracked);
		return tracked;
	}

	private unloadNoteComponent(): void {
		if (this.noteComponent) {
			this.noteComponent.unload();
			this.noteComponent = null;
		}
	}

	isOpen(): boolean {
		return Boolean(this.overlayEl && this.overlayEl.isConnected);
	}

	open(params: SideInspectorCallbacks): void {
		const doc = params.studioRoot.ownerDocument ?? (typeof activeDocument !== 'undefined' ? activeDocument : document);
		const preservedFocus = this.isOpen() ? this.previousFocus : null;
		const pushed = this.pendingPush;
		const keepStack = this.restoringBack;
		this.pendingPush = null;
		this.restoringBack = false;
		this.teardown();
		if (pushed) this.backStack.push(pushed);
		else if (!keepStack) this.backStack = [];

		const {
			studioRoot,
			space,
			records,
			schema,
			onChangeSortMode,
			onRecordMutated,
			onSpaceUpdated,
			onSave,
			onDrillToRecords,
			resolveWikilinkSpaceName,
		} = params;
		if (!records.length) {
			this.backStack = [];
			return;
		}

		/** Opens `next` while remembering the current record on the back stack (wikilink / backlink jumps). */
		const jumpWith = (action: () => void) => {
			const current = records[curIdx];
			if (!current) { action(); return; }
			this.pendingPush = { space, record: current, records, callbacks: { ...params, index: curIdx } };
			try {
				action();
			} finally {
				this.pendingPush = null;
			}
		};
		const onOpenWikilink = params.onOpenWikilink
			? (file: TFile) => jumpWith(() => params.onOpenWikilink?.(file))
			: undefined;

		const activeEl = doc.activeElement && doc.activeElement.nodeType === 1
			? (doc.activeElement as HTMLElement)
			: null;
		this.previousFocus = preservedFocus ?? activeEl;

		const persistSpace = () => {
			onSpaceUpdated?.();
			void onSave?.();
		};

		let curIdx = clamp(params.index, 0, records.length - 1);
		let curSortMode: InspectorSortMode = params.sortMode || 'note';
		let curViewMode: InspectorViewMode = params.viewMode ?? 'studio';
		let customizeOpen = false;
		let organizeOpen = false;
		let organizeSearch = '';
		let organizeScrollTop = 0;
		let technicalExpanded = false;
		let editingNoteForPath: string | null = null;
		let cancelActiveNoteEdit: (() => void) | null = null;
		let lastRenderedPath: string | null = null;

		const baseSpaceRecs = this.spaceIndex.getBaseRecords(space);
		let valuePool = this.valuePoolCache.get(baseSpaceRecs);
		if (!valuePool) {
			valuePool = buildSpaceValuePool(baseSpaceRecs);
			this.valuePoolCache.set(baseSpaceRecs, valuePool);
		}
		const draftKeysByFile = new Map<string, Set<string>>();

		const overlay = studioRoot.createDiv('bc-inspector-overlay');
		this.overlayEl = overlay;
		const drawer = overlay.createDiv('bc-inspector-drawer');

		overlay.addEventListener('click', (e) => {
			if (e.target === overlay) this.close();
		});

		this.boundDoc = doc;

		const stepRecord = (delta: number) => {
			curIdx = (curIdx + delta + records.length) % records.length;
			editingNoteForPath = null;
			cancelActiveNoteEdit = null;
			renderDrawer();
		};

		const renderDrawer = () => {
			closeAllPopovers();
			this.runAddonCleanups();
			this.noteLoadToken++;
			this.unloadNoteComponent();
			cancelActiveNoteEdit = null;

			const rec = records[curIdx];
			if (!rec) return;
			const absFile = this.app.vault.getAbstractFileByPath(rec.filePath);
			const inspectedTFile = absFile instanceof TFile ? absFile : null;
			curioExtensions.setInspectedFile(inspectedTFile);

			const prevBody = drawer.querySelector<HTMLElement>('.bc-inspector-body');
			const isSameRecord = lastRenderedPath === rec.filePath;
			const prevScroll = isSameRecord && prevBody ? prevBody.scrollTop : 0;
			if (!isSameRecord) {
				editingNoteForPath = null;
				organizeSearch = '';
				organizeScrollTop = 0;
			}
			lastRenderedPath = rec.filePath;

			drawer.empty();

			// ── Fixed Header (0px shift across Studio <-> YAML) ────────────
			const hasHistoryEntry = Boolean(
				params.onOpenHistory &&
				space.features.diaryEnabled &&
				(
					(space.features.diaryStartDate && extractDate(rec.fields[space.features.diaryStartDate])) ||
					(space.features.diaryEndDate && extractDate(rec.fields[space.features.diaryEndDate]))
				),
			);
			renderInspectorHeader({
				drawer,
				rec,
				space,
				viewMode: curViewMode,
				onChangeViewMode: (nextMode) => {
					curViewMode = nextMode;
					if (nextMode !== 'studio') customizeOpen = false;
					params.onChangeViewMode?.(nextMode);
					renderDrawer();
				},
				onOpenNote: () => {
					this.close();
					void this.app.workspace.openLinkText(rec.filePath, '', true);
				},
				onPickAnother: params.onPickAnother,
				onClose: () => this.close(),
			});

			// ── Shared Frontmatter Writer (Per-File Queue) ─────────────────
			const writeProp = async (key: string, nextValue: unknown, rerenderSelf = true): Promise<void> => {
				const targetPath = rec.filePath;
				await this.enqueueFileWrite(targetPath, async () => {
					const abstract = this.app.vault.getAbstractFileByPath(targetPath);
					if (!(abstract instanceof TFile)) {
						new Notice(t('err_save_prop_not_found', { key }));
						return;
					}
					try {
						await this.app.fileManager.processFrontMatter(abstract, (fm: Record<string, unknown>) => {
							if (nextValue === '' || nextValue === undefined) delete fm[key];
							else fm[key] = nextValue;
						});
					} catch (err) {
						console.error('[Curio] Failed to update frontmatter:', err);
						new Notice(t('err_save_prop_failed', { key, err: err instanceof Error ? err.message : String(err) }));
						return;
					}
					if (nextValue === '' || nextValue === undefined) delete rec.fields[key];
					else rec.fields[key] = nextValue;
					draftKeysByFile.get(targetPath)?.delete(key);
					this.spaceIndex.invalidate(space.id);
					new Notice(t('inspector_saved'), 1200);
					onRecordMutated();
					if (rerenderSelf && this.isOpen() && records[curIdx]?.filePath === targetPath) {
						renderDrawer();
					}
				});
			};

			// ── Scrollable Body ────────────────────────────────────────────
			const body = drawer.createDiv('bc-inspector-body bc-scroll');

			const prevEntry = this.backStack[this.backStack.length - 1];
			if (prevEntry) {
				const backBtn = body.createEl('button', { type: 'button', cls: 'bc-insp-back-btn' });
				createIcon(backBtn, 'arrow-left', 12);
				backBtn.createSpan({ text: t('insp_back_to', { title: prevEntry.record.title }) });
				backBtn.onclick = () => {
					const entry = this.backStack.pop();
					if (!entry) return;
					const idx = entry.records.findIndex(r => r.filePath === entry.record.filePath);
					this.restoringBack = true;
					try {
						this.open({
							...entry.callbacks,
							space: entry.space,
							records: entry.records,
							index: idx >= 0 ? idx : entry.callbacks.index,
						});
					} finally {
						this.restoringBack = false;
					}
				};
			}

			// ── LAYER 1: Atmospheric Mini-Hero + Pinned Quick-Link Strip ───
			const inspectorQuickActions = (space.quickActions?.inspector ?? []).map(action => ({
				action,
				label: action.label || resolveCommandName(this.app, action.commandId),
			}));
			const heroEl = renderInspectorHero({
				body,
				rec,
				space,
				spaceIndex: this.spaceIndex,
				writeProp,
				onToggleFavorite: persistSpace,
				onListsChanged: persistSpace,
				onLinksChanged: () => {
					persistSpace();
					renderDrawer();
				},
				quickActions: inspectorQuickActions,
				onRunQuickAction: (action) => {
					void executeSpaceQuickAction(this.app, action, {
						file: inspectedTFile,
						onAfterRun: () => {
							this.spaceIndex.invalidate(space.id);
							onRecordMutated();
						},
					});
				},
				onOpenHistory: hasHistoryEntry
					? () => {
						this.close();
						params.onOpenHistory?.(space, rec);
					}
					: undefined,
			});

			// ── LAYER 1.5: Pinned Formatted Readouts Strip (YAML mode; Studio uses customizable stats_strip!) ─
			if (curViewMode === 'yaml') {
				renderInspectorReadoutsSection({
					body,
					rec,
					space,
					schema,
					persistSpace,
					renderDrawer,
				});
			}

			// ── Inline Studio Layout Builder (when Customize is toggled) ───
			if (curViewMode === 'studio' && customizeOpen) {
				renderInspectorLayoutBuilder({
					parent: body,
					space,
					schema,
					valuePool,
					rec,
					onPersist: () => {
						persistSpace();
					},
					onDone: () => {
						customizeOpen = false;
						renderDrawer();
					},
				});
			}

			// ── LAYER 1.75: Opt-in Addon Inspector Sections & Hero Badges (0 addons = 0 DOM) ─
			const addonSections = curioExtensions.getInspectorSectionsFor(
				rec,
				space,
				this.spaceIndex.getBaseRecords(space),
			);
			const heroAddonSections = addonSections.filter(ext => ext.slot === 'hero');
			if (heroAddonSections.length > 0) {
				const badgesHost = heroEl.createDiv('bc-insp-hero-badges');
				for (const ext of heroAddonSections) {
					const slotEl = badgesHost.createDiv('bc-insp-hero-badge-group');
					slotEl.dataset.addonId = ext.addonId;
					try {
						const cleanup = ext.render({
							container: slotEl,
							studioRoot,
							space,
							record: rec,
							schema,
							ui: curioExtensions.sharedUI,
							onRecordMutated,
						});
						if (typeof cleanup === 'function') this.addonCleanups.push(cleanup);
						if (!slotEl.childElementCount) slotEl.remove();
					} catch (err) {
						console.error(`[Curio] Addon hero inspector badge "${ext.id}" failed:`, err);
						slotEl.remove();
					}
				}
				if (!badgesHost.childElementCount) badgesHost.remove();
			}

			for (const ext of addonSections) {
				if (ext.slot === 'hero') continue;
				const addonHost = body.createDiv('bc-insp-addon-host');
				addonHost.dataset.addonId = ext.addonId;
				try {
					const cleanup = ext.render({
						container: addonHost,
						studioRoot,
						space,
						record: rec,
						schema,
						ui: curioExtensions.sharedUI,
						onRecordMutated,
					});
					if (typeof cleanup === 'function') this.addonCleanups.push(cleanup);
				} catch (err) {
					console.error(`[Curio] Addon inspector section "${ext.id}" failed:`, err);
					addonHost.remove();
				}
			}

			// ── LAYERS 2 & 3: Studio View OR Classic YAML Properties ───────
			let orgListEl: HTMLElement | null = null;
			if (curViewMode === 'studio') {
				renderInspectorStudioView({
					body,
					app: this.app,
					rec,
					space,
					schema,
					valuePool,
					technicalExpanded,
					customizeOpen,
					onToggleCustomize: () => {
						customizeOpen = !customizeOpen;
						renderDrawer();
					},
					onSetTechnicalExpanded: (expanded) => { technicalExpanded = expanded; },
					writeProp,
					persistSpace,
					renderDrawer,
					closeInspector: () => this.close(),
					onDrillToRecords,
					onOpenWikilink,
					resolveWikilinkSpaceName,
				});
			} else {
				orgListEl = renderInspectorFieldSections({
					body,
					app: this.app,
					rec,
					space,
					schema,
					valuePool,
					draftKeysByFile,
					curSortMode,
					organizeOpen,
					technicalExpanded,
					getOrganizeSearch: () => organizeSearch,
					setOrganizeSearch: (q) => { organizeSearch = q; },
					setOrganizeScrollTop: (top) => { organizeScrollTop = top; },
					onToggleOrganize: () => {
						organizeOpen = !organizeOpen;
						if (!organizeOpen) {
							organizeSearch = '';
							organizeScrollTop = 0;
						}
						renderDrawer();
					},
					onChangeSortMode: (nextMode) => {
						curSortMode = nextMode;
						onChangeSortMode(nextMode);
						renderDrawer();
					},
					onSetTechnicalExpanded: (expanded) => { technicalExpanded = expanded; },
					writeProp,
					persistSpace,
					renderDrawer,
					closeInspector: () => this.close(),
					onDrillToRecords,
					onOpenWikilink,
					resolveWikilinkSpaceName,
				});
			}

			// ── Bidirectional Graph: "Referenced by" (incoming backlinks grouped by Space) ──
			const backlinkGroups = getIncomingBacklinks(this.app, rec.filePath, params.spaces ?? [space], this.spaceIndex);
			if (backlinkGroups.length) {
				const section = body.createDiv('bc-insp-backlinks');
				section.createDiv({ cls: 'bc-insp-backlinks-head', text: t('insp_referenced_by') });
				for (const group of backlinkGroups) {
					const groupEl = section.createDiv('bc-insp-backlinks-group');
					groupEl.createDiv({ cls: 'bc-insp-backlinks-space', text: group.space.name });
					const groupRecords = this.spaceIndex.getBaseRecords(group.space);
					for (const src of group.records) {
						const item = groupEl.createEl('button', { type: 'button', cls: 'bc-insp-backlinks-item', text: src.title });
						item.title = src.filePath;
						item.onclick = () => {
							const list = groupRecords.some(r => r.filePath === src.filePath) ? groupRecords : [src];
							const idx = Math.max(0, list.findIndex(r => r.filePath === src.filePath));
							jumpWith(() => this.open({
								...params,
								space: group.space,
								records: list,
								index: idx,
								schema: this.spaceIndex.getSchema(group.space),
							}));
						};
					}
				}
			}

			// ── LAYER 4: Bottom Note Section ───────────────────────────────
			renderInspectorNoteSection({
				app: this.app,
				spaceIndex: this.spaceIndex,
				parent: body,
				rec,
				space,
				getLoadToken: () => this.noteLoadToken,
				setNoteComponent: (comp) => { this.noteComponent = comp; },
				unloadNoteComponent: () => this.unloadNoteComponent(),
				enqueueFileWrite: (fp, task) => this.enqueueFileWrite(fp, task),
				isEditing: () => editingNoteForPath === rec.filePath,
				setEditing: (next) => { editingNoteForPath = next ? rec.filePath : null; },
				registerCancelEdit: (fn) => { cancelActiveNoteEdit = fn; },
				onRecordMutated,
			});

			// ── Fixed Footer (Prev / Next Navigation) ──────────────────────
			const foot = drawer.createDiv('bc-inspector-foot');
			foot.createSpan({ text: `${curIdx + 1} / ${records.length}` });
			const navBtns = foot.createDiv();
			navBtns.classList.add('bc-s-115');

			const prevBtn = navBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			createIcon(prevBtn, 'chevron-left', 13);
			prevBtn.createSpan({ text: t('inspector_prev') });
			prevBtn.classList.add('bc-s-116');
			prevBtn.onclick = () => stepRecord(-1);

			const nextBtn = navBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			nextBtn.createSpan({ text: t('inspector_next') });
			createIcon(nextBtn, 'chevron-right', 13);
			nextBtn.classList.add('bc-s-116');
			nextBtn.onclick = () => stepRecord(1);

			if (prevScroll > 0) body.scrollTop = prevScroll;
			if (orgListEl && organizeScrollTop > 0) orgListEl.scrollTop = organizeScrollTop;
		};

		this.escHandler = (e: KeyboardEvent) => {
			if (doc.querySelector('.bc-popover')) return;
			if (doc.querySelector('.bc-modal-overlay')) return;
			if (e.key === 'Escape') {
				e.stopImmediatePropagation();
				e.preventDefault();
				if (editingNoteForPath !== null && cancelActiveNoteEdit) {
					cancelActiveNoteEdit();
					return;
				}
				this.close();
				return;
			}
			if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
				if (records.length <= 1 || isEditableFocused(doc)) return;
				e.stopImmediatePropagation();
				e.preventDefault();
				stepRecord(e.key === 'ArrowLeft' ? -1 : 1);
			}
		};
		doc.addEventListener('keydown', this.escHandler);

		renderDrawer();
	}

	close(): void {
		this.backStack = [];
		this.pendingPush = null;
		this.teardown();
	}

	private teardown(): void {
		curioExtensions.setInspectedFile(null);
		closeAllPopovers();
		this.runAddonCleanups();
		this.noteLoadToken++;
		this.unloadNoteComponent();
		if (this.escHandler && this.boundDoc) {
			this.boundDoc.removeEventListener('keydown', this.escHandler);
			this.escHandler = null;
			this.boundDoc = null;
		}
		if (this.overlayEl) {
			this.overlayEl.remove();
			this.overlayEl = null;
		}
		const toFocus = this.previousFocus;
		this.previousFocus = null;
		if (toFocus && toFocus.isConnected) {
			try {
				toFocus.focus({ preventScroll: true });
			} catch {
				// Ignore focus errors if element is not focusable
			}
		}
	}
}
