import { Component, MarkdownRenderer, type App } from 'obsidian';
import type { CurioSettings, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { formatDateUTC } from '../../core/DateUtils';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { appendStarRating } from '../../core/RatingUtils';
import { HEX_COLOR_RE } from '../../core/utils';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createIcon,
	openColorPickerPopover,
} from '../../ui/primitives';
import { t } from '../../i18n';
import type { ExtractedNoteEntry } from '../../core/NotesExtractor';
import { openNoteEditorModal, type NoteSaveResult } from './NoteEditorModal';

const CLAMP_MAX_VISIBLE_HEIGHT = 132;
const CLAMP_OVERFLOW_TRIGGER = 148;
const BOARD_COMPACT_CLAMP_MAX_HEIGHT = 78;
const BOARD_COMPACT_CLAMP_TRIGGER = 92;

export type NoteCardColorPreset = 'coral' | 'amber' | 'sage' | 'sky' | 'lavender' | 'rose' | 'slate';

export interface NoteColorPresetDef {
	key: NoteCardColorPreset;
	label: string;
	fallbackHex: string;
}

export const NOTE_COLOR_PRESETS: readonly NoteColorPresetDef[] = [
	{ key: 'coral', label: 'Coral', fallbackHex: '#D96B52' },
	{ key: 'amber', label: 'Amber', fallbackHex: '#D49538' },
	{ key: 'sage', label: 'Sage', fallbackHex: '#4E9A6E' },
	{ key: 'sky', label: 'Sky', fallbackHex: '#428BB8' },
	{ key: 'lavender', label: 'Lavender', fallbackHex: '#8C62B8' },
	{ key: 'rose', label: 'Rose', fallbackHex: '#C95D7A' },
	{ key: 'slate', label: 'Slate', fallbackHex: '#64748B' },
];

const NOTE_COLOR_PRESET_SET = new Set<string>(NOTE_COLOR_PRESETS.map(p => p.key));

export function applyNoteCardColor(card: HTMLElement, rawColor?: string): void {
	const val = rawColor?.trim() ?? '';
	if (!val) {
		delete card.dataset.noteColor;
		card.style.removeProperty('--bc-note-custom-bg');
		return;
	}
	if (NOTE_COLOR_PRESET_SET.has(val)) {
		card.dataset.noteColor = val;
		card.style.removeProperty('--bc-note-custom-bg');
		return;
	}
	if (HEX_COLOR_RE.test(val)) {
		card.dataset.noteColor = 'custom';
		card.style.setProperty('--bc-note-custom-bg', val);
		return;
	}
	delete card.dataset.noteColor;
	card.style.removeProperty('--bc-note-custom-bg');
}

export function getSavedNoteColor(space: SpaceConfig, filePath: string): string {
	return space.features.noteCardColors?.[filePath]?.trim() ?? '';
}

export function setSavedNoteColor(space: SpaceConfig, filePath: string, nextColor: string | null): void {
	const clean = nextColor?.trim() ?? '';
	if (!clean) {
		if (space.features.noteCardColors) {
			delete space.features.noteCardColors[filePath];
			if (Object.keys(space.features.noteCardColors).length === 0) {
				space.features.noteCardColors = undefined;
			}
		}
		return;
	}
	if (!space.features.noteCardColors) {
		space.features.noteCardColors = {};
	}
	space.features.noteCardColors[filePath] = clean;
}

export interface OpenCardColorPopoverOptions {
	host: HTMLButtonElement;
	card: HTMLElement;
	space: SpaceConfig;
	filePath: string;
	themeMode: CurioSettings['themeMode'];
	onSave?: (fullRefresh?: boolean) => Promise<void> | void;
}

export function openCardColorPopover(opts: OpenCardColorPopoverOptions): void {
	const { host, card, space, filePath, themeMode, onSave } = opts;
	const popKey = `notes-card-color:${filePath}`;
	if (closePopoverForHost(host, popKey)) return;
	card.classList.add('has-palette-open');

	const pop = createAnchoredPopover({
		host,
		key: popKey,
		align: 'left',
		width: '252px',
		onClose: () => {
			card.classList.remove('has-palette-open');
		},
	});
	pop.el.classList.add('bc-note-color-pop');

	pop.el.createDiv({ text: t('notes_card_color'), cls: 'bc-note-color-pop-head bc-mono' });

	const swatchRow = pop.el.createDiv('bc-note-color-grid');
	const curColor = getSavedNoteColor(space, filePath);
	const isCustomActive = Boolean(curColor) && !NOTE_COLOR_PRESET_SET.has(curColor) && HEX_COLOR_RE.test(curColor);
	const allSwatchBtns: HTMLButtonElement[] = [];

	const markActive = (activeVal: string) => {
		for (const btn of allSwatchBtns) {
			btn.dataset.active = String((btn.dataset.swatchVal ?? '') === activeVal);
		}
	};

	const commitColor = (nextColor: string | null, closeAfter = true) => {
		applyNoteCardColor(card, nextColor ?? '');
		host.dataset.colored = String(Boolean(nextColor));
		setSavedNoteColor(space, filePath, nextColor);
		void onSave?.(false);
		if (closeAfter) pop.close();
	};

	// Default (clear) swatch
	const defBtn = swatchRow.createEl('button', {
		type: 'button',
		cls: 'bc-note-color-swatch is-default',
		attr: { 'aria-label': t('notes_color_default') },
	});
	defBtn.dataset.swatchVal = '';
	defBtn.dataset.active = String(!curColor);
	createIcon(defBtn, 'ban', 13);
	defBtn.onclick = (e) => {
		e.stopPropagation();
		commitColor(null, true);
	};
	allSwatchBtns.push(defBtn);

	// 7 curated editorial presets
	for (const preset of NOTE_COLOR_PRESETS) {
		const btn = swatchRow.createEl('button', {
			type: 'button',
			cls: 'bc-note-color-swatch',
			attr: { 'aria-label': preset.label },
		});
		btn.dataset.swatch = preset.key;
		btn.dataset.swatchVal = preset.key;
		btn.dataset.active = String(curColor === preset.key);
		btn.onclick = (e) => {
			e.stopPropagation();
			commitColor(preset.key, true);
		};
		allSwatchBtns.push(btn);
	}

	// Custom color row -> Curio's 2D HSV ColorPicker popover
	const customRow = pop.el.createDiv('bc-note-color-custom-row');
	const customBtn = customRow.createEl('button', {
		type: 'button',
		cls: 'bc-note-color-custom-btn bc-mono',
		attr: { 'aria-label': t('notes_color_custom') },
	});
	customBtn.dataset.active = String(isCustomActive);

	const customDot = customBtn.createSpan('bc-note-color-custom-dot');
	if (isCustomActive) {
		customDot.style.setProperty('--bc-note-custom-swatch', curColor);
		customDot.dataset.hasCustom = 'true';
	}
	customBtn.createSpan({ text: t('notes_color_custom') });
	createIcon(customBtn, 'pipette', 12);

	customBtn.onclick = (e) => {
		e.stopPropagation();
		const savedNow = getSavedNoteColor(space, filePath);
		const matchedPreset = NOTE_COLOR_PRESETS.find(p => p.key === savedNow);
		const startHex = HEX_COLOR_RE.test(savedNow)
			? savedNow
			: (matchedPreset?.fallbackHex ?? '#58A6D6');

		openColorPickerPopover({
			host: customBtn,
			key: `notes-card-custom-color:${filePath}`,
			hex: startHex,
			themeMode,
			align: 'right',
			onLiveChange: (hex) => {
				applyNoteCardColor(card, hex);
				host.dataset.colored = 'true';
				customDot.style.setProperty('--bc-note-custom-swatch', hex);
				customDot.dataset.hasCustom = 'true';
				customBtn.dataset.active = 'true';
				markActive('__custom__');
			},
			onCommit: (hex) => {
				applyNoteCardColor(card, hex);
				host.dataset.colored = 'true';
				customDot.style.setProperty('--bc-note-custom-swatch', hex);
				customDot.dataset.hasCustom = 'true';
				customBtn.dataset.active = 'true';
				markActive('__custom__');
				setSavedNoteColor(space, filePath, hex);
				void onSave?.(false);
			},
			onReset: () => {
				applyNoteCardColor(card, '');
				host.dataset.colored = 'false';
				customDot.style.removeProperty('--bc-note-custom-swatch');
				delete customDot.dataset.hasCustom;
				customBtn.dataset.active = 'false';
				markActive('');
				setSavedNoteColor(space, filePath, null);
				void onSave?.(false);
			},
		});
	};
}

export function isLongNote(markdown: string, compactBoard = false): boolean {
	const nonEmptyLines = markdown.split(/\r?\n/).filter(l => l.trim().length > 0).length;
	if (compactBoard) {
		return markdown.length > 130 || nonEmptyLines >= 4;
	}
	return markdown.length > 260 || nonEmptyLines >= 5;
}

export function estimateCardWeight(
	item: ExtractedNoteEntry,
	showCovers: boolean,
	expanded: boolean,
	isBoard = false,
	hasCover = false,
	boardCoverH = 124,
): number {
	const headerBase = isBoard
		? ((showCovers && hasCover ? boardCoverH : 0) + 92)
		: (showCovers ? 108 : 88);
	const md = item.markdown || '';
	if (!expanded && isLongNote(md)) {
		return headerBase + 166;
	}
	const lineCount = md.split(/\r?\n/).length;
	const charsPerLine = isBoard ? 30 : 46;
	const approxLines = Math.max(lineCount, Math.ceil(md.length / charsPerLine));
	const bodyEstimate = Math.min(420, Math.max(28, approxLines * 22));
	return headerBase + bodyEstimate;
}

export interface NoteCardRenderContext {
	app: App;
	container: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	orderedRecs: VaultRecord[];
	activeHeadingTab: string;
	srcLabel: string;
	coverKey: string | undefined;
	showCovers: boolean;
	isBoard: boolean;
	isCompactBoard: boolean;
	ratingKey: string | undefined;
	ratingScale: number;
	themeMode: CurioSettings['themeMode'];
	expandedKeys: Set<string>;
	parentComp: Component;
	activeCardComps: Map<string, Component>;
	flashTimers: Set<number>;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onOpenFile: (filePath: string, heading?: string) => void;
	onSaveSettings?: (fullRefresh?: boolean) => Promise<void> | void;
	onPersistEdit: (item: ExtractedNoteEntry, nextRaw: string) => Promise<NoteSaveResult>;
	onNoteRemoved: () => void;
}

export function buildNoteCard(item: ExtractedNoteEntry, ctx: NoteCardRenderContext): HTMLElement {
	const {
		app,
		container,
		space,
		spaceIndex,
		orderedRecs,
		activeHeadingTab,
		srcLabel,
		showCovers,
		isBoard,
		isCompactBoard,
		ratingKey,
		ratingScale,
		themeMode,
		expandedKeys,
		parentComp,
		activeCardComps,
		flashTimers,
		onOpenInspector,
		onOpenFile,
		onSaveSettings,
		onPersistEdit,
		onNoteRemoved,
	} = ctx;

	const expandKey = `${activeHeadingTab}::${item.rec.filePath}`;
	const coverSrc = resolveRecordCoverSrc(space, item.rec, spaceIndex);
	const savedColor = getSavedNoteColor(space, item.rec.filePath);
	const hasRating = Boolean(ratingKey && item.ratingRaw !== null && Number.isFinite(item.ratingRaw));
	const hasDate = Boolean(item.entryDate);

	const cardCls = isBoard
		? `bc-note-card is-board${showCovers && coverSrc ? ' has-banner' : ' no-cover'}`
		: `bc-note-card${showCovers ? '' : ' no-cover'}`;
	const card = createEl('article', { cls: cardCls });
	applyNoteCardColor(card, savedColor);

	const appendMetaRow = (parent: HTMLElement, cls: string, starSize: number) => {
		if (!hasRating && !hasDate) return;
		const subRow = parent.createDiv(cls);
		if (hasRating && item.ratingRaw !== null) {
			appendStarRating(subRow, item.ratingRaw, ratingScale, starSize);
		}
		if (hasRating && hasDate) {
			const sep = subRow.createSpan({ text: '·', cls: 'bc-note-subsep' });
			sep.setAttribute('aria-hidden', 'true');
		}
		if (item.entryDate) {
			subRow.createSpan({ text: formatDateUTC(item.entryDate), cls: 'bc-mono bc-note-date' });
		}
	};

	const appendActionButtons = (parent: HTMLElement): HTMLButtonElement => {
		const colorBtn = parent.createEl('button', {
			type: 'button',
			cls: 'bc-rec-icon-btn bc-note-open-btn is-palette',
			attr: { 'aria-label': t('notes_card_color') },
		});
		colorBtn.dataset.colored = String(Boolean(savedColor));
		createIcon(colorBtn, 'palette', 13);
		colorBtn.onclick = (e) => {
			e.stopPropagation();
			openCardColorPopover({
				host: colorBtn,
				card,
				space,
				filePath: item.rec.filePath,
				themeMode,
				onSave: onSaveSettings,
			});
		};

		const btnEdit = parent.createEl('button', {
			type: 'button',
			cls: 'bc-rec-icon-btn bc-note-open-btn is-edit',
			attr: { 'aria-label': t('notes_edit_btn') },
		});
		createIcon(btnEdit, 'pencil', 13);

		const openBtn = parent.createEl('button', {
			type: 'button',
			cls: 'bc-rec-icon-btn bc-note-open-btn',
			attr: { 'aria-label': t('notes_open_heading') },
		});
		createIcon(openBtn, 'arrow-up-right', 13);
		openBtn.onclick = (e) => {
			e.stopPropagation();
			onOpenFile(item.rec.filePath, item.headingTarget);
		};

		return btnEdit;
	};

	let body: HTMLElement;
	let editBtn: HTMLButtonElement;

	if (isBoard) {
		// Google Keep-style Pinboard card: optional full-bleed top banner + clean body + subtle bottom action bar
		if (showCovers && coverSrc) {
			const bannerBtn = card.createEl('button', {
				type: 'button',
				cls: 'bc-note-banner-btn',
				attr: { 'aria-label': item.rec.title },
			});
			bannerBtn.onclick = () => onOpenInspector(space, orderedRecs, item.rec.filePath);
			const img = bannerBtn.createEl('img', { cls: 'bc-poster-img bc-note-banner-img' });
			img.loading = 'lazy';
			img.decoding = 'async';
			img.alt = item.rec.title;
			img.src = coverSrc;
		}

		const boardInner = card.createDiv('bc-note-board-content');
		const ttlBtn = boardInner.createEl('button', {
			type: 'button',
			text: item.rec.title,
			cls: 'bc-display bc-note-title is-board-title',
		});
		ttlBtn.onclick = () => onOpenInspector(space, orderedRecs, item.rec.filePath);

		appendMetaRow(boardInner, 'bc-note-subrow is-board-meta', 11);

		body = boardInner.createDiv('bc-note-body is-board-body');

		const foot = card.createDiv('bc-note-board-foot');
		editBtn = appendActionButtons(foot);
	} else {
		// Top Header Row: [Compact 44×64 cover thumb] + [Title & Rating/Date] + [Pinned Palette, Edit & Open cluster]
		const head = card.createDiv('bc-note-head');

		if (showCovers) {
			const thumbBtn = head.createEl('button', {
				type: 'button',
				cls: 'bc-note-cover-btn',
				attr: { 'aria-label': item.rec.title },
			});
			thumbBtn.onclick = () => onOpenInspector(space, orderedRecs, item.rec.filePath);
			if (coverSrc) {
				const img = thumbBtn.createEl('img', { cls: 'bc-poster-img' });
				img.loading = 'lazy';
				img.decoding = 'async';
				img.alt = item.rec.title;
				img.src = coverSrc;
			} else {
				const ph = thumbBtn.createDiv('bc-poster-ph');
				createIcon(ph, 'file-text', 16);
			}
		}

		const metaCol = head.createDiv('bc-note-meta-col');
		const ttlBtn = metaCol.createEl('button', {
			type: 'button',
			text: item.rec.title,
			cls: 'bc-display bc-note-title',
		});
		ttlBtn.onclick = () => onOpenInspector(space, orderedRecs, item.rec.filePath);

		appendMetaRow(metaCol, 'bc-note-subrow', 12);

		const headActions = head.createDiv('bc-note-head-actions');
		editBtn = appendActionButtons(headActions);

		// Hairline-Separated Rendered Markdown Body
		body = card.createDiv('bc-note-body');
	}

	const detachCardComp = () => {
		const prev = activeCardComps.get(item.rec.filePath);
		if (prev) {
			parentComp.removeChild(prev);
			activeCardComps.delete(item.rec.filePath);
		}
	};

	const renderReadMode = () => {
		detachCardComp();
		body.empty();
		const cardComp = new Component();
		parentComp.addChild(cardComp);
		activeCardComps.set(item.rec.filePath, cardComp);

		const mdEl = body.createDiv('bc-note-md');
		const expanded = expandedKeys.has(expandKey);
		const initiallyLong = isLongNote(item.markdown, isCompactBoard);
		const clampTrigger = isCompactBoard ? BOARD_COMPACT_CLAMP_TRIGGER : CLAMP_OVERFLOW_TRIGGER;
		const clampMax = isCompactBoard ? BOARD_COMPACT_CLAMP_MAX_HEIGHT : CLAMP_MAX_VISIBLE_HEIGHT;
		if (initiallyLong && !expanded) {
			mdEl.classList.add('is-clamped');
		}

		let moreBtn: HTMLButtonElement | null = null;
		const paintMoreBtn = (btn: HTMLButtonElement, clamped: boolean) => {
			btn.empty();
			btn.createSpan({ text: clamped ? t('notes_show_more') : t('notes_show_less') });
			createIcon(btn, clamped ? 'chevron-down' : 'chevron-up', 12);
		};

		const mountMoreBtn = (clamped: boolean) => {
			if (moreBtn) {
				paintMoreBtn(moreBtn, clamped);
				return;
			}
			moreBtn = body.createEl('button', {
				type: 'button',
				cls: 'bc-note-more-btn bc-mono',
			});
			paintMoreBtn(moreBtn, clamped);
			moreBtn.onclick = (e) => {
				e.stopPropagation();
				const nowClamped = !mdEl.classList.contains('is-clamped');
				mdEl.classList.toggle('is-clamped', nowClamped);
				if (nowClamped) {
					expandedKeys.delete(expandKey);
				} else {
					expandedKeys.add(expandKey);
				}
				if (moreBtn) paintMoreBtn(moreBtn, nowClamped);
			};
		};

		if (initiallyLong) {
			mountMoreBtn(!expanded);
		}

		void MarkdownRenderer.render(app, item.markdown, mdEl, item.rec.filePath, cardComp).then(() => {
			if (!mdEl.isConnected) return;
			const win = mdEl.ownerDocument?.defaultView ?? window;
			win.requestAnimationFrame(() => {
				if (!mdEl.isConnected) return;
				const fullHeight = mdEl.scrollHeight;
				if (!expanded && fullHeight > clampTrigger && !moreBtn) {
					mdEl.classList.add('is-clamped');
					mountMoreBtn(true);
				} else if (initiallyLong && !expanded && fullHeight > 0 && fullHeight <= clampMax && moreBtn) {
					mdEl.classList.remove('is-clamped');
					moreBtn.remove();
					moreBtn = null;
				}
			});
		});
	};

	editBtn.onclick = (e) => {
		e.stopPropagation();
		const studioRoot = container.closest<HTMLElement>('.curio-studio')
			?? container.closest<HTMLElement>('.curio-root')
			?? container;
		openNoteEditorModal({
			app,
			studioRoot,
			title: item.rec.title,
			filePath: item.rec.filePath,
			srcLabel,
			initialMarkdown: item.markdown,
			coverSrc,
			onSave: (nextRaw) => onPersistEdit(item, nextRaw),
			onSaved: (result) => {
				if (result === 'removed') {
					onNoteRemoved();
					return;
				}
				renderReadMode();
				card.classList.add('is-saved-flash');
				const win = card.ownerDocument?.defaultView ?? window;
				const timerId = win.setTimeout(() => {
					flashTimers.delete(timerId);
					card.classList.remove('is-saved-flash');
				}, 1400);
				flashTimers.add(timerId);
			},
		});
	};

	renderReadMode();
	return card;
}
