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
import {
	buildSubGroupsForBucket,
	makePrimaryGroupKey,
	makeSubGroupKey,
	type SubGroupedRecordsBucket,
} from './LibraryGrouping';

export interface VirtualRecordsGroup {
	key: string;
	records: VaultRecord[];
	totalInGroup?: number;
	subGroups?: SubGroupedRecordsBucket[];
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
	/** Collapses all primary groups and updates virtual rows in-place. */
	collapseAll: () => void;
	/** Expands all primary groups (and nested sub-groups) and updates virtual rows in-place. */
	expandAll: () => void;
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
	let lastGap = 16;

	const isMobileUiMode = (hostWidth: number): boolean => {
		const studio = parent.closest<HTMLElement>('.curio-studio');
		if (studio?.dataset.uiMode) {
			return studio.dataset.uiMode === 'mobile';
		}
		return hostWidth <= 640;
	};

	const resolveCardGap = (hostWidth: number): number =>
		isMobileUiMode(hostWidth) ? 10 : 16;

	const resolveCardCols = (hostWidth: number): number => {
		const gap = resolveCardGap(hostWidth);
		const raw = computeCardGridColumns(hostWidth, view.cardSize || 180, gap);
		if (isMobileUiMode(hostWidth) && hostWidth >= 280) {
			return Math.max(2, raw);
		}
		return raw;
	};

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

	const buildVirtualRows = (hostWidth: number): { rows: VirtualListRow[]; cols: number; gap: number } => {
		const rows: VirtualListRow[] = [];
		const gap = resolveCardGap(hostWidth);
		const cols = isShelf ? 1 : resolveCardCols(hostWidth);

		const extraH = Math.max(0, extraRowHeight ?? 0);
		const cardRowEst = isShelf
			? 256
			: estimateCardRowHeight(
				hostWidth,
				cols,
				view.aspectRatio || 1.35,
				Boolean(imgProp || renderCustomCard),
				renderCustomCard ? 0 : avgVisibleProps,
				gap,
			) + extraH;

		const shelfAvailW = Math.max(240, hostWidth - 30);
		const shelfBoxRowEst = (() => {
			if (!isShelf || shelfCtx?.mode !== 'gameshelf_box') return 256;
			const boxW = Math.max(120, view.cardSize || 168);
			const boxCols = Math.max(3, Math.min(12, Math.floor((shelfAvailW + 14) / (boxW + 14))));
			const colW = (shelfAvailW - 14 * Math.max(0, boxCols - 1)) / boxCols;
			return Math.round(colW * Math.max(0.4, view.aspectRatio || 1.35)) + 84;
		})();

		const subProp = effectiveGroupBy?.subProperty?.trim();
		const hasSubGrouping = isGrouped && Boolean(subProp && subProp !== effectiveGroupBy?.property);

		const pushRecordRows = (recs: VaultRecord[], keyPrefix: string) => {
			if (isShelf && shelfCtx) {
				const shelfRows = packRecordsForShelfMode(shelfCtx, recs, shelfAvailW);
				const estH = shelfCtx.mode === 'gameshelf_box' ? shelfBoxRowEst : 256;
				for (let rIdx = 0; rIdx < shelfRows.length; rIdx++) {
					const rowItems = shelfRows[rIdx];
					rows.push({
						key: `sh:${keyPrefix}::${rIdx}:${rowItems.length}`,
						estimatedHeight: estH,
						heightGroup: shelfCtx.mode === 'gameshelf_box' ? 'shelf-box' : 'shelf',
						render: () => {
							const el = renderShelfRowElement(shelfCtx, rowItems);
							el.classList.add('bc-virt-shelf-row');
							return el;
						},
					});
				}
				return;
			}

			for (let start = 0, rIdx = 0; start < recs.length; start += cols, rIdx++) {
				const slice = recs.slice(start, start + cols);
				rows.push({
					key: `row:${keyPrefix}::${cols}:${rIdx}`,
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
		};

		for (let gIdx = 0; gIdx < groups.length; gIdx++) {
			const grp = groups[gIdx];
			const groupKey = makePrimaryGroupKey(view.id, effectiveGroupBy?.property ?? '', grp.key);
			const isCollapsed = isGrouped && collapsedGroups.has(groupKey);

			if (isGrouped && effectiveGroupBy?.property) {
				const propName = effectiveGroupBy.property;
				const grpCountLabel = allowGroupCountFraction && grp.totalInGroup && grp.totalInGroup > grp.records.length
					? `${grp.records.length} / ${grp.totalInGroup}`
					: String(grp.records.length);

				rows.push({
					key: `hdr:${grp.key}:${isCollapsed ? 'c' : 'o'}`,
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
							relayout();
							onGroupToggle?.(groupKey, nextCollapsed);
							onGroupCollapsedChanged?.();
						};
						return wrap;
					},
				});
			}

			if (isCollapsed) continue;

			if (hasSubGrouping && effectiveGroupBy && subProp) {
				const subGroups = grp.subGroups ?? buildSubGroupsForBucket(grp.records, grp.key, effectiveGroupBy, space) ?? [];
				for (let sIdx = 0; sIdx < subGroups.length; sIdx++) {
					const sub = subGroups[sIdx];
					const subCollapseKey = makeSubGroupKey(view.id, effectiveGroupBy.property, grp.key, subProp, sub.subKey);
					const isSubCollapsed = collapsedGroups.has(subCollapseKey);
					const subCountLabel = allowGroupCountFraction && sub.totalInSubGroup && sub.totalInSubGroup > sub.records.length
						? `${sub.records.length} / ${sub.totalInSubGroup}`
						: String(sub.records.length);

					rows.push({
						key: `subhdr:${grp.key}::${sub.subKey}:${isSubCollapsed ? 'c' : 'o'}`,
						estimatedHeight: 38,
						heightGroup: 'subhdr',
						render: () => {
							const wrap = createDiv('bc-virt-subgroup-hdr-wrap');
							const sh = wrap.createEl('button', { type: 'button', cls: 'bc-subgroup-hdr' });
							sh.dataset.collapsed = String(isSubCollapsed);
							const tw = sh.createDiv('bc-subgroup-title-wrap');
							createIcon(tw, isSubCollapsed ? 'chevron-right' : 'chevron-down', 13, 'bc-subgroup-chev');
							tw.createSpan({ text: subProp, cls: 'bc-mono bc-subgroup-prop' });
							tw.createSpan({ text: sub.subKey, cls: 'bc-subgroup-val' });
							sh.createSpan({ text: subCountLabel, cls: 'bc-mono bc-subgroup-cnt' });
							sh.onclick = () => {
								const nextCollapsed = !collapsedGroups.has(subCollapseKey);
								if (nextCollapsed) collapsedGroups.add(subCollapseKey);
								else collapsedGroups.delete(subCollapseKey);
								relayout();
								onGroupToggle?.(subCollapseKey, nextCollapsed);
								onGroupCollapsedChanged?.();
							};
							return wrap;
						},
					});

					if (isSubCollapsed) continue;
					pushRecordRows(sub.records, `${grp.key}::${sub.subKey}`);
				}
			} else {
				pushRecordRows(grp.records, `${grp.key}::`);
			}
		}

		return { rows, cols, gap };
	};

	const initial = buildVirtualRows(lastWidth);
	lastCols = initial.cols;
	lastGap = initial.gap;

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
		lastGap = rebuilt.gap;
		if (!isShelf) {
			virt.stage.style.setProperty('--bc-virt-cols', String(lastCols));
		}
		virt.setRows(rebuilt.rows, true);
	};

	const collapseAll = () => {
		if (!isGrouped || !effectiveGroupBy?.property) return;
		const prop = effectiveGroupBy.property;
		for (let i = 0; i < groups.length; i++) {
			collapsedGroups.add(makePrimaryGroupKey(view.id, prop, groups[i].key));
		}
		relayout();
		onGroupCollapsedChanged?.();
	};

	const expandAll = () => {
		if (!isGrouped || !effectiveGroupBy?.property) return;
		const prop = effectiveGroupBy.property;
		const subProp = effectiveGroupBy.subProperty?.trim();
		for (let i = 0; i < groups.length; i++) {
			const grp = groups[i];
			collapsedGroups.delete(makePrimaryGroupKey(view.id, prop, grp.key));
			if (subProp && subProp !== prop) {
				const subs = grp.subGroups ?? buildSubGroupsForBucket(grp.records, grp.key, effectiveGroupBy, space) ?? [];
				for (let s = 0; s < subs.length; s++) {
					collapsedGroups.delete(makeSubGroupKey(view.id, prop, grp.key, subProp, subs[s].subKey));
				}
			}
		}
		relayout();
		onGroupCollapsedChanged?.();
	};

	const keepAliveObs = observeVirtualKeepAlive(
		parent,
		virt,
		(liveW, returning) => {
			const nextW = liveW > 0 ? liveW : measureHostWidth(parent);
			const layoutChanged = !isShelf && (
				resolveCardCols(nextW) !== lastCols || resolveCardGap(nextW) !== lastGap
			);
			if (returning) {
				if (layoutChanged || Math.abs(nextW - lastWidth) >= 20) {
					relayout();
					return true;
				}
				return false;
			}
			if (layoutChanged) {
				relayout();
				return true;
			}
			if (Math.abs(nextW - lastWidth) < 20) return false;
			if (!isShelf) {
				lastWidth = nextW;
				virt?.refresh();
				return true;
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

	return { relayout, collapseAll, expandAll, disconnect };
}
