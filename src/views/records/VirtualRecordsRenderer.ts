import type { GroupByConfig, SavedBaseView, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { isValueEmpty } from '../../core/QueryEngine';
import {
	computeCardGridColumns,
	createIcon,
	createVirtualList,
	estimateCardRowHeight,
	observeVirtualKeepAlive,
	type VirtualListHandle,
	type VirtualListRow,
} from '../../ui/primitives';
import { createRecordCardElement, type RecordsSelectionContext } from './RecordsRenderer';
import { createShelfRowContext, packRecordsForShelfMode, renderShelfRowElement } from './ShelfRenderer';

export interface VirtualRecordsGroup {
	key: string;
	records: VaultRecord[];
	totalInGroup?: number;
}

export interface VirtualRecordsRenderParams {
	parent: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	items: VaultRecord[];
	groups: VirtualRecordsGroup[];
	effectiveGroupBy?: GroupByConfig;
	collapsedGroups: Set<string>;
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	registerObserver: (obs: { disconnect(): void }) => void;
	onGroupCollapsedChanged?: () => void;
	selection?: RecordsSelectionContext;
	/** Optional custom card builder (e.g. for Addon Collection views); bypasses default Record card markup when not in Shelf mode. */
	renderCustomCard?: (rec: VaultRecord, poolRecords: VaultRecord[]) => HTMLElement;
	/** Optional extra pixel height added to estimated card row height (e.g. addon card footer rows). */
	extraRowHeight?: number;
	/** When true (default), displays `shown / total` on group headers when `totalInGroup > records.length`. */
	allowGroupCountFraction?: boolean;
	/** Optional callback invoked when a group header is collapsed or expanded. */
	onGroupToggle?: (grpKey: string, collapsed: boolean) => void;
}

export interface VirtualRecordsController {
	/** Recomputes columns/rows after live Card Size or Aspect Ratio slider changes. */
	relayout: () => void;
	disconnect: () => void;
}

function measureHostWidth(el: HTMLElement): number {
	return el.clientWidth
		|| el.closest<HTMLElement>('.bc-records-results')?.clientWidth
		|| el.closest<HTMLElement>('.bc-workspace')?.clientWidth
		|| 1040;
}

/**
 * Unified Windowed Virtualizer for Library Cards & Physical Shelf (both flat and grouped).
 * Flattens group headers and record rows into a single O(log N) virtual list so:
 * - DOM stays capped at ~50–70 visible items even at 10,000+ records
 * - Scrollbar reflects true total height immediately (zero "Scroll for more" pauses)
 * - Offscreen covers unmount instantly so Chromium prioritizes visible cover images
 */
export function renderVirtualRecordsView(params: VirtualRecordsRenderParams): VirtualRecordsController {
	const {
		parent,
		space,
		view,
		items,
		groups,
		effectiveGroupBy,
		collapsedGroups,
		spaceIndex,
		onOpenInspector,
		registerObserver,
		onGroupCollapsedChanged,
		selection,
		renderCustomCard,
		extraRowHeight,
		allowGroupCountFraction = true,
		onGroupToggle,
	} = params;

	const isGrouped = Boolean(effectiveGroupBy?.property);
	const isShelf = view.layout === 'shelf';
	const visibleKeys = view.visibleProperties.filter(pk => pk !== 'title');
	const imgProp = view.imageProperty;
	const shelfCtx = isShelf
		? createShelfRowContext({ space, view, items, allSorted: items, spaceIndex, onOpenInspector })
		: null;

	const stageClass = isShelf && shelfCtx
		? `bc-shelf-stage bc-shelf-mode-${shelfCtx.mode}`
		: 'bc-virt-cards-stage';

	let virt: VirtualListHandle | null = null;
	let lastWidth = measureHostWidth(parent);
	let lastCols = 0;

	const avgVisibleProps = (() => {
		if (!visibleKeys.length || !items.length) return 0;
		const sampleN = Math.min(16, items.length);
		let total = 0;
		for (let i = 0; i < sampleN; i++) {
			const rec = items[i];
			for (const pk of visibleKeys) {
				if (!isValueEmpty(FormulaEngine.getRecordValue(rec, pk, space.formulas))) total++;
			}
		}
		return Math.min(visibleKeys.length, Math.round(total / sampleN));
	})();

	const buildVirtualRows = (hostWidth: number): { rows: VirtualListRow[]; cols: number } => {
		const rows: VirtualListRow[] = [];
		const cols = isShelf
			? 1
			: computeCardGridColumns(hostWidth, view.cardSize || 180, 16);

		const extraH = Math.max(0, extraRowHeight ?? 0);
		const cardRowEst = isShelf
			? 256
			: estimateCardRowHeight(
				hostWidth,
				cols,
				view.aspectRatio || 1.35,
				Boolean(imgProp || renderCustomCard),
				renderCustomCard ? 0 : avgVisibleProps,
				16,
			) + extraH;

		const shelfAvailW = Math.max(240, hostWidth - 30);
		const shelfBoxRowEst = (() => {
			if (!isShelf || shelfCtx?.mode !== 'gameshelf_box') return 256;
			const boxW = Math.max(120, view.cardSize || 168);
			const boxCols = Math.max(3, Math.min(12, Math.floor((shelfAvailW + 14) / (boxW + 14))));
			const colW = (shelfAvailW - 14 * Math.max(0, boxCols - 1)) / boxCols;
			return Math.round(colW * Math.max(0.4, view.aspectRatio || 1.35)) + 84;
		})();

		for (let gIdx = 0; gIdx < groups.length; gIdx++) {
			const grp = groups[gIdx];
			const groupKey = `${view.id}|${effectiveGroupBy?.property ?? ''}|${grp.key}`;
			const isCollapsed = isGrouped && collapsedGroups.has(groupKey);

			if (isGrouped && effectiveGroupBy?.property) {
				const propName = effectiveGroupBy.property;
				const grpCountLabel = allowGroupCountFraction && grp.totalInGroup && grp.totalInGroup > grp.records.length
					? `${grp.records.length} / ${grp.totalInGroup}`
					: String(grp.records.length);

				rows.push({
					key: `hdr:${gIdx}:${grp.key}:${isCollapsed ? 'c' : 'o'}`,
					estimatedHeight: gIdx === 0 ? 44 : 58,
					heightGroup: gIdx === 0 ? undefined : 'hdr',
					render: () => {
						const wrap = createDiv(`bc-virt-group-hdr-wrap${gIdx === 0 ? ' is-first' : ''}`);
						const gh = wrap.createEl('button', { type: 'button', cls: 'bc-group-header' });
						gh.dataset.collapsed = String(isCollapsed);
						const tw = gh.createDiv('bc-group-title-wrap');
						createIcon(tw, isCollapsed ? 'chevron-right' : 'chevron-down', 14, 'bc-group-chev');
						tw.createSpan({ text: propName, cls: 'bc-mono' }).classList.add('bc-u-label-xs');
						tw.createSpan({ text: grp.key, cls: 'bc-display' }).classList.add('bc-s-226');
						gh.createSpan({ text: grpCountLabel, cls: 'bc-mono' }).classList.add('bc-s-227');
						gh.onclick = () => {
							const nextCollapsed = !collapsedGroups.has(groupKey);
							if (nextCollapsed) collapsedGroups.add(groupKey);
							else collapsedGroups.delete(groupKey);
							const nextW = measureHostWidth(parent);
							lastWidth = nextW;
							const rebuilt = buildVirtualRows(nextW);
							lastCols = rebuilt.cols;
							if (!isShelf && virt) {
								virt.stage.style.setProperty('--bc-virt-cols', String(lastCols));
							}
							virt?.setRows(rebuilt.rows, true);
							onGroupToggle?.(groupKey, nextCollapsed);
							onGroupCollapsedChanged?.();
						};
						return wrap;
					},
				});
			}

			if (isCollapsed) continue;

			if (isShelf && shelfCtx) {
				const shelfRows = packRecordsForShelfMode(shelfCtx, grp.records, shelfAvailW);
				const estH = shelfCtx.mode === 'gameshelf_box' ? shelfBoxRowEst : 256;
				for (let rIdx = 0; rIdx < shelfRows.length; rIdx++) {
					const rowItems = shelfRows[rIdx];
					const firstPath = rowItems[0]?.filePath ?? String(rIdx);
					rows.push({
						key: `sh:${gIdx}:${rIdx}:${rowItems.length}:${firstPath}`,
						estimatedHeight: estH,
						heightGroup: shelfCtx.mode === 'gameshelf_box' ? 'shelf-box' : 'shelf',
						render: () => {
							const el = renderShelfRowElement(shelfCtx, rowItems);
							el.classList.add('bc-virt-shelf-row');
							return el;
						},
					});
				}
			} else {
				const recs = grp.records;
				for (let start = 0, rIdx = 0; start < recs.length; start += cols, rIdx++) {
					const slice = recs.slice(start, start + cols);
					const firstPath = slice[0]?.filePath ?? String(rIdx);
					rows.push({
						key: `cr:${gIdx}:${cols}:${rIdx}:${firstPath}`,
						estimatedHeight: cardRowEst,
						heightGroup: 'card',
						render: () => {
							const rowEl = createDiv('bc-virt-card-row');
							for (let i = 0; i < slice.length; i++) {
								rowEl.appendChild(
									renderCustomCard
										? renderCustomCard(slice[i], items)
										: createRecordCardElement({
											rec: slice[i],
											space,
											view,
											allSorted: items,
											spaceIndex,
											visibleKeys,
											imgProp,
											onOpenInspector,
											selection,
										}),
								);
							}
							return rowEl;
						},
					});
				}
			}
		}

		return { rows, cols };
	};

	const initial = buildVirtualRows(lastWidth);
	lastCols = initial.cols;

	virt = createVirtualList({
		parent,
		rows: initial.rows,
		overscanBefore: 420,
		overscanAfter: 720,
		stageClass,
		stageVars: !isShelf ? { '--bc-virt-cols': String(lastCols) } : undefined,
	});

	const relayout = () => {
		if (!virt || !virt.stage.isConnected) return;
		const nextW = measureHostWidth(parent);
		lastWidth = nextW;
		const rebuilt = buildVirtualRows(nextW);
		lastCols = rebuilt.cols;
		if (!isShelf) {
			virt.stage.style.setProperty('--bc-virt-cols', String(lastCols));
		}
		virt.setRows(rebuilt.rows, true);
	};

	const keepAliveObs = observeVirtualKeepAlive(
		parent,
		virt,
		(liveW, returning) => {
			if (returning) {
				if (Math.abs(liveW - lastWidth) >= 20) {
					relayout();
					return true;
				}
				return false;
			}
			const nextW = measureHostWidth(parent);
			if (Math.abs(nextW - lastWidth) < 20) return false;
			if (!isShelf) {
				const nextCols = computeCardGridColumns(nextW, view.cardSize || 180, 16);
				if (nextCols === lastCols) {
					lastWidth = nextW;
					virt?.refresh();
					return true;
				}
			}
			relayout();
			return true;
		},
		true,
	);

	const disconnect = () => {
		keepAliveObs.disconnect();
		virt = null;
	};

	registerObserver({ disconnect });

	return { relayout, disconnect };
}
