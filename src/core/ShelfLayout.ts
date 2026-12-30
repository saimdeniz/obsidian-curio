import type {
	ShelfPropAnchor,
	ShelfPropConfig,
	ShelfPropStand,
	ShelfSpineFinish,
	ShelfViewMode,
	VaultRecord,
} from '../types';

export const SHELF_FACEOUT_WIDTH_PX = 116;
export const SHELF_STACK_WIDTH_PX = 132;
export const SHELF_GAP_PX = 4;
/** Exact trig clearance for 10deg lean on ~210px spine (`210 * sin(10deg) ≈ 36.5px`). */
export const SHELF_LEAN_MIN_FREE_PX = 38;

export type ConcreteShelfSpineFinish = Exclude<ShelfSpineFinish, 'mixed'>;

export type ShelfRowEntry =
	| { kind: 'record'; rec: VaultRecord; width: number; isFaceOut: boolean }
	| { kind: 'stack'; records: VaultRecord[]; anchorPath: string; width: number; topProps: ShelfPropConfig[] }
	| { kind: 'prop'; prop: ShelfPropConfig; width: number };

export interface ShelfPackedRow {
	rowIndex: number;
	groupKey: string;
	entries: ShelfRowEntry[];
	endProps: ShelfPropConfig[];
	usedWidth: number;
	canLeanLast: boolean;
}

const MIXED_FINISHES: readonly ConcreteShelfSpineFinish[] = ['ribbed', 'linen', 'foil', 'matte'];
const MIXED_TYPOS = ['serif', 'sans', 'caps'] as const;
export type ShelfSpineTypo = typeof MIXED_TYPOS[number];

function fnvHash(str: string): number {
	let h = 2166136261;
	for (let i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return Math.abs(h);
}

/** Deterministically assigns subtle publisher typography variety (serif / sans / small-caps) per title. */
export function resolveBookSpineTypo(title: string): ShelfSpineTypo {
	return MIXED_TYPOS[fnvHash(`${title}::typo`) % MIXED_TYPOS.length];
}

/** Deterministically maps a record title to one of the 4 physical spine finishes when `Mixed` is selected. */
export function resolveBookSpineFinish(
	configured: ShelfSpineFinish,
	title: string,
): ConcreteShelfSpineFinish {
	if (configured !== 'mixed') return configured;
	return MIXED_FINISHES[fnvHash(title) % MIXED_FINISHES.length];
}

/** Computes natural subtle vertical height variation for book spines vs uniform disc cases. */
export function computeShelfSpineHeight(title: string, mode: ShelfViewMode): number {
	const h = fnvHash(title);
	if (mode === 'gameshelf_spine') {
		return 202 + (h % 3) * 4;
	}
	return 192 + (h % 6) * 5;
}

/** Estimates horizontal footprint (px) reserved by an inline placed figure in shelf row packing. */
export function estimateShelfPropWidth(prop: ShelfPropConfig): number {
	const h = clampPropHeight(prop.height);
	return Math.max(64, Math.min(148, Math.round(h * 0.72) + 12));
}

export function clampPropHeight(raw?: number): number {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return 148;
	return Math.round(Math.min(188, Math.max(72, raw)));
}

export function clampPropBrightness(raw?: number): number {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return 94;
	return Math.round(Math.min(108, Math.max(72, raw)));
}

export function normalizeShelfPropStand(raw?: string): ShelfPropStand {
	if (raw === 'acrylic' || raw === 'plinth' || raw === 'brass') return raw;
	return 'none';
}

export function sanitizeShelfPropList(raw: unknown): ShelfPropConfig[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out: ShelfPropConfig[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
		const obj = entry as Record<string, unknown>;
		const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
		const imagePath = typeof obj.imagePath === 'string' && obj.imagePath.trim() ? obj.imagePath.trim() : '';
		if (!id || !imagePath) continue;
		const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 60) : 'Figure';
		const rawAnchor = obj.anchor;
		if (!rawAnchor || typeof rawAnchor !== 'object' || Array.isArray(rawAnchor)) continue;
		const aObj = rawAnchor as Record<string, unknown>;
		let anchor: ShelfPropAnchor | null = null;
		if (aObj.kind === 'after_record' && typeof aObj.recordPath === 'string' && aObj.recordPath.trim()) {
			anchor = { kind: 'after_record', recordPath: aObj.recordPath.trim() };
		} else if (aObj.kind === 'on_stack' && typeof aObj.recordPath === 'string' && aObj.recordPath.trim()) {
			anchor = { kind: 'on_stack', recordPath: aObj.recordPath.trim() };
		} else if (aObj.kind === 'shelf_end') {
			const rowIndex = typeof aObj.rowIndex === 'number' && Number.isFinite(aObj.rowIndex) && aObj.rowIndex >= 0
				? Math.floor(aObj.rowIndex)
				: 0;
			const groupKey = typeof aObj.groupKey === 'string' && aObj.groupKey.length > 0 ? aObj.groupKey : undefined;
			anchor = { kind: 'shelf_end', ...(groupKey !== undefined ? { groupKey } : {}), rowIndex };
		}
		if (!anchor) continue;

		const clean: ShelfPropConfig = {
			id,
			label,
			imagePath,
			anchor,
		};
		if (typeof obj.height === 'number' && Number.isFinite(obj.height)) {
			clean.height = clampPropHeight(obj.height);
		}
		if (typeof obj.stand === 'string' && obj.stand !== 'none') {
			clean.stand = normalizeShelfPropStand(obj.stand);
		}
		if (obj.flipX === true) clean.flipX = true;
		if (typeof obj.brightness === 'number' && Number.isFinite(obj.brightness)) {
			clean.brightness = clampPropBrightness(obj.brightness);
		}
		out.push(clean);
		if (out.length >= 64) break;
	}
	return out.length > 0 ? out : undefined;
}

export interface BuildShelfRowsParams {
	items: VaultRecord[];
	availRowWidth: number;
	mode: ShelfViewMode;
	groupKey: string;
	widthByPath: ReadonlyMap<string, number>;
	faceOutByPath: ReadonlyMap<string, string>;
	horizontalStacks: boolean;
	leanEndBook: boolean;
	props?: readonly ShelfPropConfig[];
	/** When true (e.g. active search/filter), skips shelf_end props and hides orphaned anchors cleanly. */
	isFiltered?: boolean;
	/** Box width for `gameshelf_box` mode. */
	boxCardSize?: number;
}

/**
 * Pure shelf layout packer unifying Bookshelf spines, Media Case spines, Box galleries,
 * deterministic 2-3 item horizontal stacks, inline/stacked/shelf-end figures, and exact
 * trigonometry clearance for leaning end books/cases.
 */
export function buildPackedShelfRows(params: BuildShelfRowsParams): ShelfPackedRow[] {
	const {
		items,
		availRowWidth,
		mode,
		groupKey,
		widthByPath,
		faceOutByPath,
		horizontalStacks,
		leanEndBook,
		props = [],
		isFiltered = false,
		boxCardSize = 168,
	} = params;

	if (!items.length) return [];

	const activeProps = isFiltered ? [] : props;
	const afterRecordProps = new Map<string, ShelfPropConfig[]>();
	const onStackProps = new Map<string, ShelfPropConfig[]>();
	const shelfEndPropsByRow = new Map<number, ShelfPropConfig[]>();

	for (const p of activeProps) {
		if (p.anchor.kind === 'after_record') {
			const arr = afterRecordProps.get(p.anchor.recordPath) ?? [];
			arr.push(p);
			afterRecordProps.set(p.anchor.recordPath, arr);
		} else if (p.anchor.kind === 'on_stack') {
			const arr = onStackProps.get(p.anchor.recordPath) ?? [];
			arr.push(p);
			onStackProps.set(p.anchor.recordPath, arr);
		} else if (p.anchor.kind === 'shelf_end') {
			const anchorGrp = p.anchor.groupKey ?? '';
			if (anchorGrp === groupKey) {
				const arr = shelfEndPropsByRow.get(p.anchor.rowIndex) ?? [];
				arr.push(p);
				shelfEndPropsByRow.set(p.anchor.rowIndex, arr);
			}
		}
	}

	if (mode === 'gameshelf_box') {
		const boxW = Math.max(120, boxCardSize || 168);
		const boxPerRow = Math.max(3, Math.min(12, Math.floor((availRowWidth + 14) / (boxW + 14))));
		const rows: ShelfPackedRow[] = [];
		for (let start = 0, rIdx = 0; start < items.length; start += boxPerRow, rIdx++) {
			const slice = items.slice(start, start + boxPerRow);
			rows.push({
				rowIndex: rIdx,
				groupKey,
				entries: slice.map(rec => ({
					kind: 'record' as const,
					rec,
					width: boxW,
					isFaceOut: false,
				})),
				endProps: shelfEndPropsByRow.get(rIdx) ?? [],
				usedWidth: slice.length * boxW,
				canLeanLast: false,
			});
		}
		return rows;
	}

	const entries: ShelfRowEntry[] = [];
	const allowStacks = horizontalStacks && items.length >= 6;

	const pushInlinePropsFor = (recordPath: string) => {
		const inlineList = afterRecordProps.get(recordPath);
		if (!inlineList?.length) return;
		for (const p of inlineList) {
			entries.push({ kind: 'prop', prop: p, width: estimateShelfPropWidth(p) });
		}
	};

	// Optional leading figures anchored to the start of this group
	pushInlinePropsFor(`__start__::${groupKey}`);

	let i = 0;
	let sinceLastStack = 5; // tasteful cadence: ~1 horizontal stack per 1-2 full shelves (always honors on_stack props)
	while (i < items.length) {
		const rec = items[i];
		const isFaceOut = faceOutByPath.has(rec.filePath);

		if (allowStacks && !isFaceOut && i + 1 < items.length) {
			const hasPerchedHere = onStackProps.has(rec.filePath);
			const nextNotFaceOut = !faceOutByPath.has(items[i + 1].filePath);
			const thirdNotFaceOut = i + 2 < items.length && !faceOutByPath.has(items[i + 2].filePath);
			const rhythmHit = sinceLastStack >= 14 && (fnvHash(rec.filePath) % 4 === 0);

			if ((hasPerchedHere || rhythmHit) && nextNotFaceOut) {
				const stackSize = thirdNotFaceOut ? 3 : 2;
				const stackRecs = items.slice(i, i + stackSize);
				const topProps: ShelfPropConfig[] = [];
				for (const sr of stackRecs) {
					const found = onStackProps.get(sr.filePath);
					if (found?.length) topProps.push(...found);
				}
				entries.push({
					kind: 'stack',
					records: stackRecs,
					anchorPath: stackRecs[0].filePath,
					width: SHELF_STACK_WIDTH_PX,
					topProps,
				});
				// Any inline props attached to records inside this stack appear right after the stack
				for (const sr of stackRecs) {
					pushInlinePropsFor(sr.filePath);
				}
				i += stackSize;
				sinceLastStack = 0;
				continue;
			}
		}

		const w = isFaceOut
			? SHELF_FACEOUT_WIDTH_PX
			: (mode === 'bookshelf' ? (widthByPath.get(rec.filePath) ?? 38) : 34);
		entries.push({ kind: 'record', rec, width: w, isFaceOut });
		pushInlinePropsFor(rec.filePath);
		i++;
		sinceLastStack++;
	}

	// Pack entries per row while subtracting any shelf_end figures anchored to that specific row
	// so placing a figure at the right edge of a shelf NEVER clips books or the figure behind the rail.
	const packed: ShelfRowEntry[][] = [];
	const endWidthForRow = (rowIdx: number): number => {
		const eps = shelfEndPropsByRow.get(rowIdx);
		if (!eps?.length) return 0;
		let total = 0;
		for (const ep of eps) total += estimateShelfPropWidth(ep) + 8;
		return total + 8;
	};

	let currentRow: ShelfRowEntry[] = [];
	let currentUsed = 0;
	for (const entry of entries) {
		const rowIdx = packed.length;
		const rowLimit = Math.max(120, availRowWidth - endWidthForRow(rowIdx));
		const w = Math.max(16, entry.width);
		const nextUsed = currentRow.length === 0 ? w : currentUsed + SHELF_GAP_PX + w;
		if (currentRow.length > 0 && nextUsed > rowLimit) {
			packed.push(currentRow);
			currentRow = [entry];
			currentUsed = w;
		} else {
			currentRow.push(entry);
			currentUsed = nextUsed;
		}
	}
	if (currentRow.length > 0) packed.push(currentRow);

	return packed.map((rowEntries, rowIndex) => {
		const endProps = shelfEndPropsByRow.get(rowIndex) ?? [];
		let usedWidth = Math.max(0, rowEntries.length - 1) * SHELF_GAP_PX;
		for (let j = 0; j < rowEntries.length; j++) {
			usedWidth += rowEntries[j].width;
		}
		let endPropsWidth = 0;
		for (const ep of endProps) {
			endPropsWidth += estimateShelfPropWidth(ep) + 8;
		}

		const lastEntry = rowEntries[rowEntries.length - 1];
		const lastIsUprightRecord = Boolean(lastEntry && lastEntry.kind === 'record' && !lastEntry.isFaceOut);
		const freePx = availRowWidth - usedWidth - endPropsWidth;
		const canLeanLast = Boolean(
			leanEndBook
			&& rowEntries.length >= 2
			&& lastIsUprightRecord
			&& endProps.length === 0
			&& (availRowWidth <= 0 || freePx >= SHELF_LEAN_MIN_FREE_PX),
		);

		return {
			rowIndex,
			groupKey,
			entries: rowEntries,
			endProps,
			usedWidth,
			canLeanLast,
		};
	});
}
