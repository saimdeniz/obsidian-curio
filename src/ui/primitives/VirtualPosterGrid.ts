import {
	computeCardGridColumns,
	createVirtualList,
	type VirtualListHandle,
	type VirtualListRow,
} from './VirtualList';

export interface VirtualPosterGridOptions<T> {
	parent: HTMLElement;
	items: readonly T[];
	/** Minimum card width in px (or live getter for slider relayout). Defaults to 142. */
	cardMinWidth?: number | (() => number);
	/** Grid gap in px (or responsive width resolver) used for column math & row height estimation (default: 16 desktop / 10 mobile). */
	gapPx?: number | ((hostWidth: number) => number);
	/** Optional custom column count resolver (overrides `cardMinWidth` when provided). */
	getColumns?: (hostWidth: number) => number;
	/** Card media aspect ratio (`height / width`, or live getter). Defaults to 1.5 (2:3 poster). */
	aspectRatio?: number | (() => number);
	/** Extra non-media vertical chrome per row (title/meta/padding, default: 58). */
	extraRowHeight?: number;
	/** Explicit row height estimate (px) or dynamic calculator `(hostWidth, cols) => px`. */
	estimateRowHeight?: number | ((hostWidth: number, cols: number) => number);
	/** Row height group key for learned-height propagation (default: `'poster-row'`). */
	heightGroup?: string;
	/** Optional CSS class added to the `.bc-virt-stage` container. */
	stageClass?: string;
	/** Optional extra CSS class(es) added alongside `bc-virt-card-row` on each row element. */
	rowClass?: string;
	/** Extra pixels kept mounted above the viewport (default: 420). */
	overscanBefore?: number;
	/** Extra pixels kept mounted below the viewport (default: 720). */
	overscanAfter?: number;
	/** Optional scroll container override (defaults to closest `.bc-workspace, .modal-content`). */
	scrollContainer?: HTMLElement | null;
	/** Stable item key used to form deterministic virtual row keys. */
	getItemKey: (item: T, index: number) => string;
	/** Renders one item; may return an HTMLElement to append or mount directly into `rowEl`. */
	renderItem: (item: T, index: number, rowEl: HTMLElement) => HTMLElement | void;
	/** Optional observer registry callback (called with a `{ disconnect() }` handle). */
	registerObserver?: (obs: { disconnect(): void }) => void;
}

export interface VirtualPosterGridHandle {
	readonly stage: HTMLElement;
	/** Recomputes column count & virtual rows (e.g. after live card-size/layout changes). */
	relayout: () => void;
	/** Forces a virtual window refresh without rebuilding rows. */
	refresh: () => void;
	/** Disconnects the underlying VirtualList and ResizeObserver. */
	disconnect: () => void;
}

function measureGridHostWidth(el: HTMLElement): number {
	return el.clientWidth
		|| el.parentElement?.clientWidth
		|| el.closest<HTMLElement>('.bc-records-results')?.clientWidth
		|| el.closest<HTMLElement>('.bc-workspace')?.clientWidth
		|| 1040;
}

/**
 * Shared Windowed Virtual Poster / Card Grid Helper:
 * Wraps `createVirtualList` + `computeCardGridColumns` + responsive `ResizeObserver` with
 * keep-alive tab return handling (mirroring `VirtualRecordsRenderer` patterns).
 */
export function renderVirtualPosterGrid<T>(opts: VirtualPosterGridOptions<T>): VirtualPosterGridHandle {
	const {
		parent,
		items,
		cardMinWidth = 142,
		gapPx = 16,
		getColumns,
		aspectRatio = 1.5,
		extraRowHeight = 58,
		estimateRowHeight,
		heightGroup = 'poster-row',
		stageClass = 'bc-virt-cards-stage',
		rowClass = '',
		overscanBefore = 420,
		overscanAfter = 720,
		scrollContainer,
		getItemKey,
		renderItem,
		registerObserver,
	} = opts;

	const win = parent.ownerDocument.defaultView ?? window;
	const rowCls = rowClass ? `bc-virt-card-row ${rowClass}` : 'bc-virt-card-row';

	const resolveMinWidth = (): number =>
		typeof cardMinWidth === 'function' ? cardMinWidth() : cardMinWidth;

	const resolveAspect = (): number =>
		typeof aspectRatio === 'function' ? aspectRatio() : aspectRatio;

	const isMobileUiMode = (hostWidth: number): boolean => {
		const studio = parent.closest<HTMLElement>('.curio-studio');
		if (studio?.dataset.uiMode) {
			return studio.dataset.uiMode === 'mobile';
		}
		return hostWidth <= 640;
	};

	const resolveGap = (hostWidth: number): number => {
		if (typeof gapPx === 'function') {
			return Math.max(0, gapPx(hostWidth));
		}
		return isMobileUiMode(hostWidth) ? Math.min(gapPx, 10) : gapPx;
	};

	const resolveCols = (hostWidth: number): number => {
		if (getColumns) return Math.max(1, getColumns(hostWidth));
		return computeCardGridColumns(hostWidth, resolveMinWidth(), resolveGap(hostWidth));
	};

	const resolveRowHeight = (hostWidth: number, cols: number, gap: number): number => {
		if (typeof estimateRowHeight === 'function') {
			return Math.max(24, Math.round(estimateRowHeight(hostWidth, cols)));
		}
		if (typeof estimateRowHeight === 'number') {
			return Math.max(24, Math.round(estimateRowHeight));
		}
		const colW = Math.max(80, (Math.max(160, hostWidth) - gap * Math.max(0, cols - 1)) / Math.max(1, cols));
		return Math.round(colW * Math.max(0.4, resolveAspect() || 1.5)) + extraRowHeight + gap;
	};

	const buildRows = (hostWidth: number): { rows: VirtualListRow[]; cols: number; gap: number } => {
		const gap = resolveGap(hostWidth);
		const cols = resolveCols(hostWidth);
		const estH = resolveRowHeight(hostWidth, cols, gap);
		const rows: VirtualListRow[] = [];

		for (let start = 0, rIdx = 0; start < items.length; start += cols, rIdx++) {
			const end = Math.min(items.length, start + cols);
			const firstKey = getItemKey(items[start], start);
			rows.push({
				key: `pr:${cols}:${rIdx}:${firstKey}`,
				estimatedHeight: estH,
				heightGroup,
				render: () => {
					const rowEl = createDiv(rowCls);
					for (let i = start; i < end; i++) {
						const el = renderItem(items[i], i, rowEl);
						if (el && el.parentElement !== rowEl) {
							rowEl.appendChild(el);
						}
					}
					return rowEl;
				},
			});
		}

		return { rows, cols, gap };
	};

	let lastWidth = measureGridHostWidth(parent);
	const initial = buildRows(lastWidth);
	let lastCols = initial.cols;
	let lastGap = initial.gap;

	let virt: VirtualListHandle | null = createVirtualList({
		parent,
		rows: initial.rows,
		overscanBefore,
		overscanAfter,
		stageClass,
		stageVars: { '--bc-virt-cols': String(lastCols) },
		...(scrollContainer !== undefined ? { scrollContainer } : {}),
	});

	const relayout = () => {
		if (!virt || !virt.stage.isConnected) return;
		const nextW = measureGridHostWidth(parent);
		lastWidth = nextW;
		const rebuilt = buildRows(nextW);
		lastCols = rebuilt.cols;
		lastGap = rebuilt.gap;
		virt.stage.style.setProperty('--bc-virt-cols', String(lastCols));
		virt.setRows(rebuilt.rows, true);
	};

	const refresh = () => {
		virt?.refresh();
	};

	let resizeRaf: number | null = null;
	let ro: ResizeObserver | null = null;
	let wasHidden = !parent.isConnected || parent.clientWidth === 0;
	if (typeof win.ResizeObserver === 'function') {
		ro = new win.ResizeObserver(() => {
			if (resizeRaf !== null) win.cancelAnimationFrame(resizeRaf);
			resizeRaf = win.requestAnimationFrame(() => {
				resizeRaf = null;
				if (!virt || !virt.stage.isConnected) return;
				const liveW = parent.clientWidth;
				if (liveW === 0) {
					wasHidden = true;
					return;
				}
				const nextCols = resolveCols(liveW);
				const nextGap = resolveGap(liveW);
				const layoutChanged = nextCols !== lastCols || nextGap !== lastGap;
				// Returning from a hidden keep-alive tab (`display: none` -> visible): refresh window immediately
				if (wasHidden) {
					wasHidden = false;
					if (layoutChanged || Math.abs(liveW - lastWidth) >= 20) {
						relayout();
					} else {
						virt.refresh();
					}
					return;
				}
				if (layoutChanged) {
					relayout();
					return;
				}
				if (Math.abs(liveW - lastWidth) < 20) return;
				lastWidth = liveW;
				virt.refresh();
			});
		});
		ro.observe(parent);
	}

	const disconnect = () => {
		if (resizeRaf !== null) {
			win.cancelAnimationFrame(resizeRaf);
			resizeRaf = null;
		}
		ro?.disconnect();
		ro = null;
		virt?.disconnect();
		virt = null;
	};

	registerObserver?.({ disconnect });

	return {
		stage: virt.stage,
		relayout,
		refresh,
		disconnect,
	};
}

/**
 * Observes a non-grid virtual list container for keep-alive tab returns (`display: none` -> visible)
 * and optional width-change callbacks, refreshing the virtual window immediately upon re-entry.
 */
export function observeVirtualKeepAlive(
	host: HTMLElement,
	virt: VirtualListHandle,
	onVisibleResize?: (liveWidth: number, wasHidden: boolean) => boolean | void,
	rafDebounce = false,
): { disconnect(): void } {
	const win = host.ownerDocument.defaultView ?? window;
	let wasHidden = !host.isConnected || host.clientWidth === 0;
	let resizeRaf: number | null = null;
	let ro: ResizeObserver | null = null;

	const handle = () => {
		if (!virt.stage.isConnected) return;
		const liveW = host.clientWidth;
		if (liveW === 0) {
			wasHidden = true;
			return;
		}
		const returning = wasHidden;
		if (returning) wasHidden = false;
		const handled = onVisibleResize?.(liveW, returning) === true;
		if (returning && !handled) {
			virt.refresh();
		}
	};

	if (typeof win.ResizeObserver === 'function') {
		ro = new win.ResizeObserver(() => {
			if (!rafDebounce) {
				handle();
				return;
			}
			if (resizeRaf !== null) win.cancelAnimationFrame(resizeRaf);
			resizeRaf = win.requestAnimationFrame(() => {
				resizeRaf = null;
				handle();
			});
		});
		ro.observe(host);
	}
	return {
		disconnect: () => {
			if (resizeRaf !== null) {
				win.cancelAnimationFrame(resizeRaf);
				resizeRaf = null;
			}
			ro?.disconnect();
			ro = null;
			virt.disconnect();
		},
	};
}
