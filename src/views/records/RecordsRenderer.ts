import type { PropertyType, SavedBaseView, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { curioExtensions } from '../../core/ExtensionRegistry';
import { isWritableFrontmatterKey } from '../../core/utils';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { formatRecordCellValue, resolvePropertyFormat } from '../../core/NumberFormat';
export { formatRecordCellValue };
import { attachBatchLoader, createIcon } from '../../ui/primitives';

const RECORDS_BATCH_SIZE = 60;

export interface RecordsSelectionContext {
	selectedPaths: ReadonlySet<string>;
	onTogglePath: (
		filePath: string,
		opts: { shiftKey: boolean; ctrlOrMetaKey: boolean; fromCheckbox?: boolean },
	) => void;
	onToggleMany: (filePaths: readonly string[], select: boolean) => void;
}

export function isWritableField(field: string): boolean {
	if (typeof field !== 'string') return false;
	const f = field.trim();
	return isWritableFrontmatterKey(f) && !curioExtensions.isAddonFieldKey(f);
}

function isValidIsoDate(raw: string): boolean {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(raw);
	if (!m) return false;
	const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
	if (mo < 1 || mo > 12 || d < 1) return false;
	const dt = new Date(Date.UTC(y, mo - 1, d));
	return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function parseCellInput(
	raw: string,
	propType: PropertyType | 'unknown' = 'text',
): { ok: true; value: unknown } | { ok: false } {
	const trimmed = (raw ?? '').trim();
	switch (propType) {
		case 'number': {
			if (!trimmed) return { ok: true, value: undefined };
			const n = Number(trimmed);
			return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
		}
		case 'boolean': {
			if (!trimmed) return { ok: true, value: undefined };
			const lower = trimmed.toLowerCase();
			if (lower === 'true' || lower === '1' || lower === 'yes') return { ok: true, value: true };
			if (lower === 'false' || lower === '0' || lower === 'no') return { ok: true, value: false };
			return { ok: false };
		}
		case 'date':
			if (!trimmed) return { ok: true, value: undefined };
			return isValidIsoDate(trimmed) ? { ok: true, value: trimmed } : { ok: false };
		case 'list': {
			const seen = new Set<string>();
			const out: string[] = [];
			for (const part of trimmed.split(',')) {
				const p = part.trim();
				if (p && !seen.has(p)) { seen.add(p); out.push(p); }
			}
			return { ok: true, value: out };
		}
		default:
			return { ok: true, value: trimmed ? trimmed : undefined };
	}
}

/** Builds a single Editorial Card DOM element (shared by Virtual Cards & Paginated Cards). */
export function createRecordCardElement(params: {
	rec: VaultRecord;
	space: SpaceConfig;
	view: SavedBaseView;
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	visibleKeys: readonly string[];
	imgProp: string;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	selection?: RecordsSelectionContext;
}): HTMLElement {
	const { rec, space, allSorted, spaceIndex, visibleKeys, imgProp, onOpenInspector, selection } = params;
	const isSelected = Boolean(selection?.selectedPaths.has(rec.filePath));
	const card = createEl('article');
	card.className = 'bc-card';
	card.dataset.filePath = rec.filePath;
	card.dataset.selected = String(isSelected);

	card.onclick = (e: MouseEvent) => {
		const target = e.target as HTMLElement | null;
		if (target?.closest('.bc-card-sel-dot')) return;
		if (selection) {
			const hasMod = e.ctrlKey || e.metaKey || e.shiftKey;
			if (hasMod || selection.selectedPaths.size > 0) {
				e.preventDefault();
				if (e.shiftKey) {
					(card.ownerDocument.defaultView ?? window).getSelection()?.removeAllRanges();
				}
				selection.onTogglePath(rec.filePath, {
					shiftKey: e.shiftKey,
					ctrlOrMetaKey: e.ctrlKey || e.metaKey,
				});
				return;
			}
		}
		onOpenInspector(space, allSorted, rec.filePath);
	};

	if (selection) {
		const dot = createEl('button', {
			type: 'button',
			cls: 'bc-card-sel-dot',
			attr: {
				'aria-label': rec.title,
				'aria-pressed': String(isSelected),
			},
		});
		dot.dataset.selected = String(isSelected);
		createIcon(dot, 'check', 11, 'bc-card-sel-check');
		dot.onclick = (e: MouseEvent) => {
			e.stopPropagation();
			e.preventDefault();
			if (e.shiftKey) {
				(card.ownerDocument.defaultView ?? window).getSelection()?.removeAllRanges();
			}
			selection.onTogglePath(rec.filePath, {
				shiftKey: e.shiftKey,
				ctrlOrMetaKey: e.ctrlKey || e.metaKey,
				fromCheckbox: true,
			});
		};
		card.appendChild(dot);
	}

	let hasMedia = false;
	if (imgProp) {
		const src = resolveRecordCoverSrc(space, rec, spaceIndex, imgProp);
		if (src) {
			const media = createDiv();
			media.className = 'bc-card-media';
			const img = createEl('img');
			img.loading = 'lazy';
			img.decoding = 'async';
			img.src = src;
			media.appendChild(img);
			renderCoverStudioOverlays(media, rec, space, spaceIndex);
			card.appendChild(media);
			hasMedia = true;
		}
	}
	if (!hasMedia) {
		card.classList.add('is-no-media');
	}

	const body = createDiv();
	body.className = 'bc-card-body';
	const titleEl = createDiv();
	titleEl.className = 'bc-card-title';
	titleEl.textContent = rec.title;
	titleEl.setAttribute('aria-label', rec.title);
	body.appendChild(titleEl);

	let addedProps = 0;
	if (visibleKeys.length > 0) {
		const propsEl = createDiv();
		propsEl.className = 'bc-card-props';
		for (const pk of visibleKeys) {
			const raw = FormulaEngine.getRecordValue(rec, pk, space.formulas);
			const formatted = formatRecordCellValue(raw, resolvePropertyFormat(space, pk));
			if (!formatted || formatted === '—') continue;
			const row = createDiv();
			row.className = 'bc-card-prop-row';

			const kEl = createSpan();
			kEl.className = 'bc-card-prop-k';
			kEl.textContent = pk;

			const vEl = createSpan();
			vEl.className = pk.startsWith('formula.')
				? 'bc-card-prop-v bc-mono is-formula'
				: 'bc-card-prop-v';
			vEl.textContent = formatted;
			vEl.setAttribute('aria-label', formatted);

			row.appendChild(kEl);
			row.appendChild(vEl);
			propsEl.appendChild(row);
			addedProps++;
		}
		if (addedProps > 0) body.appendChild(propsEl);
	}

	const isPlainNoteCard = !hasMedia && addedProps === 0;
	if (isPlainNoteCard) {
		card.classList.add('is-plain-note-card');

		const excerptEl = createDiv('bc-card-excerpt');
		body.appendChild(excerptEl);

		const rawMtime = rec.fileFields?.['file.mtime'];
		const mtimeFormatted = typeof rawMtime === 'string' && rawMtime.trim()
			? rawMtime.trim().slice(0, 10)
			: (rawMtime ? formatRecordCellValue(rawMtime) : '');
		const mtimeText = mtimeFormatted && mtimeFormatted !== '—' ? mtimeFormatted : '';

		const rawWords = rec.fileFields?.['file.words'];
		const wordsNum = typeof rawWords === 'number' && Number.isFinite(rawWords) && rawWords > 0
			? Math.round(rawWords)
			: 0;

		const rawTags = rec.fileFields?.['file.tags'];
		const tags: string[] = [];
		if (Array.isArray(rawTags)) {
			for (let i = 0; i < rawTags.length && tags.length < 2; i++) {
				const rawTag: unknown = rawTags[i];
				if (typeof rawTag !== 'string') continue;
				const trimmed = rawTag.trim();
				if (!trimmed) continue;
				tags.push(trimmed.startsWith('#') ? trimmed : `#${trimmed}`);
			}
		}

		let wordsEl: HTMLSpanElement | null = null;
		if (mtimeText || wordsNum > 0 || tags.length > 0) {
			const metaEl = createDiv('bc-card-note-meta bc-mono');
			if (mtimeText) {
				const dateEl = createSpan('bc-card-note-date');
				dateEl.textContent = mtimeText;
				metaEl.appendChild(dateEl);
			}
			if (wordsNum > 0) {
				wordsEl = createSpan('bc-card-note-words');
				wordsEl.textContent = `${wordsNum}w`;
				metaEl.appendChild(wordsEl);
			}
			if (tags.length > 0) {
				const tagsWrap = createSpan('bc-card-note-tags');
				for (const tag of tags) {
					const chip = createSpan('bc-card-note-tag');
					chip.textContent = tag;
					chip.setAttribute('aria-label', tag);
					tagsWrap.appendChild(chip);
				}
				metaEl.appendChild(tagsWrap);
			}
			body.appendChild(metaEl);
		}

		if (typeof spaceIndex.getNoteExcerpt === 'function') {
			void spaceIndex.getNoteExcerpt(rec.filePath).then((txt) => {
				if (!excerptEl.isConnected) return;
				if (txt) {
					excerptEl.textContent = txt;
				} else {
					excerptEl.remove();
				}
				const refinedWords = rec.fileFields?.['file.words'];
				if (
					wordsEl?.isConnected &&
					typeof refinedWords === 'number' &&
					Number.isFinite(refinedWords) &&
					refinedWords > 0
				) {
					wordsEl.textContent = `${Math.round(refinedWords)}w`;
				}
			}).catch(() => {
				if (excerptEl.isConnected) excerptEl.remove();
			});
		} else {
			excerptEl.remove();
		}
	}

	card.appendChild(body);
	return card;
}

/** Progressive-batched Editorial Cards Grid renderer (used in paginated mode). */
export function renderCardsGrid(params: {
	parent: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	allSorted: VaultRecord[];
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	registerObserver: (obs: IntersectionObserver) => void;
	selection?: RecordsSelectionContext;
}): void {
	const {
		parent,
		space,
		view,
		items,
		allSorted,
		spaceIndex,
		onOpenInspector,
		registerObserver,
		selection,
	} = params;

	const grid = parent.createDiv('bc-cards-grid');
	const imgProp = view.imageProperty;
	const visibleKeys = view.visibleProperties.filter(pk => pk !== 'title');

	attachBatchLoader({
		parent,
		total: items.length,
		batchSize: RECORDS_BATCH_SIZE,
		rootMargin: '420px',
		registerObserver,
		onRenderBatch: (start, end) => {
			const frag = createFragment();
			for (let i = start; i < end; i++) {
				frag.appendChild(createRecordCardElement({
					rec: items[i],
					space,
					view,
					allSorted,
					spaceIndex,
					visibleKeys,
					imgProp,
					onOpenInspector,
					selection,
				}));
			}
			grid.appendChild(frag);
		},
	});
}
