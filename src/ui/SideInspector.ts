import { Component, Notice, TFile, type App } from 'obsidian';
import type { InspectorSortMode, InspectorViewMode, PropertyDescriptor, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { extractDate } from '../core/DateUtils';
import { clamp, isEditableFocused } from '../core/utils';
import { closeAllPopovers, createIcon } from './primitives';
import { renderInspectorHeader, renderInspectorHero } from './inspector/InspectorHeroSection';
import { mountInspectorSheetDragZone } from './inspector/InspectorSheetDrag';
import { renderInspectorReadoutsSection } from './inspector/InspectorReadoutsSection';
import { renderInspectorNoteSection } from './inspector/InspectorNoteSection';
import { buildSpaceValuePool, renderInspectorFieldSections } from './inspector/InspectorFieldOrganizer';
import { renderInspectorLayoutBuilder } from './inspector/InspectorLayoutBuilder';
import {
	countStudioPropertiesTabFields,
	renderInspectorStudioView,
	type InspectorDossierTab,
} from './inspector/InspectorStudioView';
import { readSingleNoteContent } from '../core/NotesExtractor';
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
const SHEET_CLOSE_DURATION_MS = 240;

export class SideInspector {
	private overlayEl: HTMLElement | null = null;
	private drawerEl: HTMLElement | null = null;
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
	private isMobileSheet = false;
	private isClosing = false;
	private closeTimer: number | null = null;
	private openRaf: number | null = null;
	private openRafInner: number | null = null;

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
		return Boolean(this.overlayEl && this.overlayEl.isConnected && !this.isClosing);
	}

	open(params: SideInspectorCallbacks): void {
		const doc = params.studioRoot.ownerDocument ?? (typeof activeDocument !== 'undefined' ? activeDocument : document);
		const wasAlreadyOpen = this.isOpen();
		const preservedFocus = wasAlreadyOpen ? this.previousFocus : null;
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
		let curDossierTab: InspectorDossierTab = 'overview';
		let animateNextTabContent = false;
		let curNoteHeading: string | undefined;
		let propertySearch = '';
		const collapsedAddonIds = new Set<string>();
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

		const isMobileMode = studioRoot.dataset.uiMode === 'mobile';
		this.isMobileSheet = isMobileMode;
		this.isClosing = false;

		const overlay = studioRoot.createDiv('bc-inspector-overlay');
		overlay.dataset.sheetMode = isMobileMode ? 'bottom-sheet' : 'drawer';
		overlay.dataset.sheetOpen = isMobileMode && !wasAlreadyOpen ? 'false' : 'true';
		this.overlayEl = overlay;
		const drawer = overlay.createDiv('bc-inspector-drawer');
		this.drawerEl = drawer;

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
				propertySearch = '';
			}
			lastRenderedPath = rec.filePath;

			drawer.empty();

			// ── Mobile Bottom-Sheet Drag Zone (Grab Handle + Fixed Header) ──
			const dragZone = mountInspectorSheetDragZone({
				drawer,
				overlay,
				isClosing: () => this.isClosing,
				onClose: () => this.close(),
			});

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
				drawer: dragZone,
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
					this.close(true);
					void this.app.workspace.openLinkText(rec.filePath, '', true);
				},
				onPickAnother: params.onPickAnother,
				onClose: () => this.close(),
			});

			const headEl = dragZone.querySelector<HTMLElement>('.bc-inspector-head');
			if (headEl) headEl.classList.add('bc-insp-topbar');

			// ── Shared Frontmatter Writer (Routed via SpaceIndex Per-File Queue) ──
			const writeProp = async (key: string, nextValue: unknown, rerenderSelf = true): Promise<void> => {
				const targetPath = rec.filePath;
				await this.enqueueFileWrite(targetPath, async () => {
					const abstract = this.app.vault.getAbstractFileByPath(targetPath);
					if (!(abstract instanceof TFile)) {
						new Notice(t('err_save_prop_not_found', { key }));
						return;
					}
					const ok = await this.spaceIndex.updateNoteProperty(targetPath, key, nextValue, { quiet: true });
					if (!ok) {
						new Notice(t('err_save_prop_failed', { key, err: 'write failed' }));
						return;
					}
					const shouldDelete =
						nextValue === ''
						|| nextValue === undefined
						|| nextValue === null
						|| (Array.isArray(nextValue) && nextValue.length === 0);
					if (shouldDelete) delete rec.fields[key];
					else rec.fields[key] = Array.isArray(nextValue) ? [...(nextValue as unknown[])] : nextValue;
					draftKeysByFile.get(targetPath)?.delete(key);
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
				file: inspectedTFile,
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
							if (inspectedTFile) this.spaceIndex.invalidateFile(inspectedTFile);
							else this.spaceIndex.invalidate(space.id);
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

			// ── LAYER 1.5: Editorial Dossier 3-Tab Subbar (Studio Mode) OR Readouts Strip (YAML Mode) ─
			const addonSections = curioExtensions.getInspectorSectionsFor(
				rec,
				space,
				this.spaceIndex.getBaseRecords(space),
			);
			const heroAddonSections = addonSections.filter(ext => ext.slot === 'hero');
			const bodyAddonSections = addonSections.filter(ext => ext.slot !== 'hero');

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

			const mountBodyAddonCards = (targetHost: HTMLElement) => {
				for (const ext of bodyAddonSections) {
					const isCollapsed = collapsedAddonIds.has(ext.id);
					const card = targetHost.createDiv('bc-insp-addon-card');
					card.dataset.addonId = ext.addonId;

					const headerBar = card.createDiv('bc-insp-addon-header');
					const headBtn = headerBar.createEl('button', {
						type: 'button',
						cls: 'bc-insp-addon-head bc-mono',
						attr: { 'aria-expanded': String(!isCollapsed) },
					});
					const headL = headBtn.createSpan('bc-insp-addon-head-l');
					const chev = createIcon(headL, isCollapsed ? 'chevron-right' : 'chevron-down', 12);
					headL.createSpan({ text: ext.addonName });
					if (ext.subtitle?.trim()) {
						headL.createSpan({ text: `· ${ext.subtitle.trim()}`, cls: 'bc-insp-addon-sub' });
					}

					const headRight = headerBar.createDiv('bc-insp-addon-head-r');
					const addonBody = card.createDiv('bc-insp-addon-host');
					addonBody.dataset.addonId = ext.addonId;
					addonBody.classList.toggle('bc-hidden', isCollapsed);

					headBtn.onclick = () => {
						const nextCollapsed = !addonBody.classList.contains('bc-hidden');
						if (nextCollapsed) collapsedAddonIds.add(ext.id);
						else collapsedAddonIds.delete(ext.id);
						addonBody.classList.toggle('bc-hidden', nextCollapsed);
						headBtn.setAttribute('aria-expanded', String(!nextCollapsed));
						chev.empty();
						createIcon(chev, nextCollapsed ? 'chevron-right' : 'chevron-down', 12);
					};

					const sectionCtx = {
						container: addonBody,
						studioRoot,
						space,
						record: rec,
						schema,
						ui: curioExtensions.sharedUI,
						onRecordMutated,
					};

					if (typeof ext.renderHeaderActions === 'function') {
						try {
							const actCleanup = ext.renderHeaderActions(headRight, sectionCtx);
							if (typeof actCleanup === 'function') this.addonCleanups.push(actCleanup);
						} catch (err) {
							console.error(`[Curio] Addon inspector header actions "${ext.id}" failed:`, err);
						}
					}
					if (!headRight.childElementCount) {
						headRight.createSpan({ text: t('insp_addon_badge'), cls: 'bc-insp-addon-pill bc-mono' });
					}

					try {
						const cleanup = ext.render(sectionCtx);
						if (typeof cleanup === 'function') this.addonCleanups.push(cleanup);
						if (!addonBody.childElementCount) card.remove();
					} catch (err) {
						console.error(`[Curio] Addon inspector section "${ext.id}" failed:`, err);
						card.remove();
					}
				}
			};

			const backlinkGroups = getIncomingBacklinks(this.app, rec.filePath, params.spaces ?? [space], this.spaceIndex);
			const mountBacklinks = (targetHost: HTMLElement) => {
				if (!backlinkGroups.length) return;
				const section = targetHost.createDiv('bc-insp-backlinks');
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
			};

			let orgListEl: HTMLElement | null = null;
			if (curViewMode === 'studio') {
				const propCount = countStudioPropertiesTabFields(space, schema, valuePool, rec);
				const hideEmpty = space.inspectorHideEmpty !== false;
				const tabBar = body.createDiv('bc-insp-dossier-tabs');
				const tabList = tabBar.createDiv('bc-insp-dossier-tab-list');

				const mkTab = (id: InspectorDossierTab, label: string, badge?: string) => {
					const btn = tabList.createEl('button', {
						type: 'button',
						cls: 'bc-insp-dossier-tab',
					});
					btn.dataset.active = String(curDossierTab === id);
					btn.createSpan({ text: label });
					if (badge) btn.createSpan({ text: badge, cls: 'bc-insp-dossier-badge bc-mono' });
					btn.onclick = () => {
						if (curDossierTab === id) return;
						curDossierTab = id;
						animateNextTabContent = true;
						if (id !== 'notes') editingNoteForPath = null;
						renderDrawer();
					};
					return btn;
				};

				mkTab('overview', t('insp_tab_overview'));
				mkTab('properties', t('insp_tab_properties'), propCount > 0 ? String(propCount) : undefined);
				const notesTabBtn = mkTab('notes', t('insp_tab_notes'));

				const tabActs = tabBar.createDiv('bc-insp-dossier-acts');
				if (curDossierTab !== 'notes') {
					const emptyBtn = tabActs.createEl('button', {
						type: 'button',
						cls: `bc-insp-st-quiet-btn bc-mono${hideEmpty ? '' : ' is-showing'}`,
						text: hideEmpty ? t('insp_hide_empty') : t('insp_show_all_short'),
						attr: { title: hideEmpty ? t('insp_hide_empty') : t('insp_show_all_short') },
					});
					emptyBtn.onclick = (e) => {
						e.stopPropagation();
						space.inspectorHideEmpty = !hideEmpty;
						persistSpace();
						renderDrawer();
					};

					const custBtn = tabActs.createEl('button', {
						type: 'button',
						cls: `bc-insp-st-cust-btn${customizeOpen ? ' is-active' : ''}`,
						attr: { 'aria-label': t('insp_layout_builder'), title: t('insp_layout_builder') },
					});
					createIcon(custBtn, 'sliders-horizontal', 12);
					custBtn.onclick = (e) => {
						e.stopPropagation();
						customizeOpen = !customizeOpen;
						renderDrawer();
					};
				}

				if (customizeOpen) {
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

				const tabPanel = body.createDiv(
					`bc-insp-tab-panel${curDossierTab === 'notes' ? ' is-full-tab' : ''}${animateNextTabContent ? ' is-tab-entering' : ''}`,
				);
				animateNextTabContent = false;

				if (curDossierTab === 'notes') {
					renderInspectorNoteSection({
						app: this.app,
						spaceIndex: this.spaceIndex,
						parent: tabPanel,
						rec,
						space,
						fullHeight: true,
						activeHeading: curNoteHeading,
						onSelectHeading: (h) => { curNoteHeading = h; },
						getLoadToken: () => this.noteLoadToken,
						setNoteComponent: (comp) => { this.noteComponent = comp; },
						unloadNoteComponent: () => this.unloadNoteComponent(),
						enqueueFileWrite: (fp, task) => this.enqueueFileWrite(fp, task),
						isEditing: () => editingNoteForPath === rec.filePath,
						setEditing: (next) => { editingNoteForPath = next ? rec.filePath : null; },
						registerCancelEdit: (fn) => { cancelActiveNoteEdit = fn; },
						onRecordMutated,
					});
				} else {
					const loadTok = this.noteLoadToken;
					renderInspectorStudioView({
						body: tabPanel,
						app: this.app,
						rec,
						space,
						schema,
						valuePool,
						activeTab: curDossierTab,
						propertySearch,
						onPropertySearchChange: (q) => { propertySearch = q; },
						technicalExpanded,
						onSetTechnicalExpanded: (expanded) => { technicalExpanded = expanded; },
						writeProp,
						persistSpace,
						renderDrawer,
						closeInspector: () => this.close(),
						onDrillToRecords,
						onOpenWikilink,
						resolveWikilinkSpaceName,
						renderOverviewExtras: (stream) => {
							mountBodyAddonCards(stream);

							// Compact Quick-Note Preview Card -> 1-click jumps to Notes tab
							if (inspectedTFile) {
								const previewCard = stream.createDiv('bc-insp-note-preview');
								const pHead = previewCard.createDiv('bc-insp-note-preview-head');
								const notesMode = space.features.notesSourceMode ?? 'heading';
								const srcLbl = notesMode === 'heading'
									? `## ${(space.features.notesHeading || 'Notes').trim()}`
									: notesMode === 'property'
										? ((space.features.notesProperty || '').trim() || t('set_notes_src_property'))
										: t('set_notes_src_body');
								pHead.createSpan({ text: `${t('insp_note_heading')} · ${srcLbl}`, cls: 'bc-mono bc-insp-note-preview-k' });

								const jumpBtn = pHead.createEl('button', {
									type: 'button',
									cls: 'bc-insp-note-preview-jump bc-mono',
									text: t('insp_note_edit_jump'),
								});
								jumpBtn.onclick = () => {
									curNoteHeading = undefined;
									curDossierTab = 'notes';
									animateNextTabContent = true;
									editingNoteForPath = rec.filePath;
									renderDrawer();
								};

								const snippetEl = previewCard.createDiv('bc-insp-note-preview-body');
								snippetEl.setText(t('notes_empty_insp'));
								snippetEl.classList.add('is-empty');

								void readSingleNoteContent(this.app, inspectedTFile, space).then((txt) => {
									if (loadTok !== this.noteLoadToken || !previewCard.isConnected) return;
									const clean = (txt ?? '').replace(/\s+/g, ' ').trim();
									if (clean) {
										notesTabBtn.classList.add('has-note-dot');
										snippetEl.classList.remove('is-empty');
										snippetEl.setText(clean.length > 220 ? `${clean.slice(0, 219)}…` : clean);
									}
								}).catch(() => undefined);
							}

							mountBacklinks(stream);
						},
					});
				}
			} else {
				// Classic YAML Properties Mode (Power-user fallback)
				renderInspectorReadoutsSection({
					body,
					rec,
					space,
					schema,
					persistSpace,
					renderDrawer,
				});
				mountBodyAddonCards(body);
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
				mountBacklinks(body);
				renderInspectorNoteSection({
					app: this.app,
					spaceIndex: this.spaceIndex,
					parent: body,
					rec,
					space,
					activeHeading: curNoteHeading,
					onSelectHeading: (h) => { curNoteHeading = h; },
					getLoadToken: () => this.noteLoadToken,
					setNoteComponent: (comp) => { this.noteComponent = comp; },
					unloadNoteComponent: () => this.unloadNoteComponent(),
					enqueueFileWrite: (fp, task) => this.enqueueFileWrite(fp, task),
					isEditing: () => editingNoteForPath === rec.filePath,
					setEditing: (next) => { editingNoteForPath = next ? rec.filePath : null; },
					registerCancelEdit: (fn) => { cancelActiveNoteEdit = fn; },
					onRecordMutated,
				});
			}

			// ── Fixed Footer (Prev / Next Navigation) ──────────────────────
			const foot = drawer.createDiv('bc-inspector-foot');
			foot.createSpan({ text: `${curIdx + 1} / ${records.length}` });
			const navBtns = foot.createDiv();
			navBtns.classList.add('bc-s-115');

			const prevBtn = navBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			createIcon(prevBtn, 'chevron-left', 13);
			prevBtn.createSpan({ text: t('inspector_prev') });
			prevBtn.classList.add('bc-u-h-26');
			prevBtn.onclick = () => stepRecord(-1);

			const nextBtn = navBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			nextBtn.createSpan({ text: t('inspector_next') });
			createIcon(nextBtn, 'chevron-right', 13);
			nextBtn.classList.add('bc-u-h-26');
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

		if (isMobileMode && !wasAlreadyOpen) {
			const win = doc.defaultView ?? window;
			this.openRaf = win.requestAnimationFrame(() => {
				this.openRaf = null;
				if (this.overlayEl !== overlay || !overlay.isConnected || this.isClosing) return;
				this.openRafInner = win.requestAnimationFrame(() => {
					this.openRafInner = null;
					if (this.overlayEl === overlay && overlay.isConnected && !this.isClosing) {
						overlay.dataset.sheetOpen = 'true';
					}
				});
			});
		}
	}

	close(immediate = false): void {
		this.backStack = [];
		this.pendingPush = null;
		const overlay = this.overlayEl;
		const drawer = this.drawerEl;
		if (!immediate && this.isMobileSheet && overlay && overlay.isConnected && drawer) {
			if (this.isClosing) return;
			this.isClosing = true;
			this.cancelOpenRafs();
			closeAllPopovers();
			drawer.classList.remove('is-dragging');
			overlay.classList.remove('is-dragging');
			drawer.style.removeProperty('--bc-sheet-drag-y');
			overlay.style.removeProperty('--bc-sheet-scrim-alpha');
			overlay.classList.add('is-closing');
			drawer.classList.add('is-closing');
			overlay.dataset.sheetOpen = 'false';

			const win = overlay.ownerDocument?.defaultView ?? window;
			this.closeTimer = win.setTimeout(() => {
				this.closeTimer = null;
				this.teardown();
			}, SHEET_CLOSE_DURATION_MS);
			return;
		}
		this.teardown();
	}

	private cancelOpenRafs(): void {
		const win = this.boundDoc?.defaultView ?? window;
		if (this.openRaf !== null) {
			win.cancelAnimationFrame(this.openRaf);
			this.openRaf = null;
		}
		if (this.openRafInner !== null) {
			win.cancelAnimationFrame(this.openRafInner);
			this.openRafInner = null;
		}
	}

	private teardown(): void {
		this.cancelOpenRafs();
		if (this.closeTimer !== null) {
			const win = this.boundDoc?.defaultView ?? window;
			win.clearTimeout(this.closeTimer);
			this.closeTimer = null;
		}
		this.isClosing = false;
		this.isMobileSheet = false;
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
		this.drawerEl = null;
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
