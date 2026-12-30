export interface VirtualListRow {
	/** Stable identity for DOM retention across scroll ticks (e.g. `hdr:2024` or `row:12`). */
	key: string;
	/** Initial estimated height in pixels (refined automatically after mount). */
	estimatedHeight: number;
	/** Optional row kind (e.g. `'card'`, `'hdr'`, `'shelf'`) so measured real height propagates to unmeasured peers. */
	heightGroup?: string;
	/** Builds the row's DOM element when it enters the visible window. */
	render: () => HTMLElement;
}

export interface VirtualListOptions {
	parent: HTMLElement;
	rows: VirtualListRow[];
	/** Extra pixels kept mounted above the viewport (default: 420). */
	overscanBefore?: number;
	/** Extra pixels kept mounted below the viewport (default: 680). */
	overscanAfter?: number;
	/** Optional CSS class added to the stage container. */
	stageClass?: string;
	/** Optional CSS custom properties applied to the stage BEFORE the initial synchronous render pass. */
	stageVars?: Record<string, string>;
	/** Optional scroll container override (defaults to closest `.bc-workspace, .modal-content` once connected). */
	scrollContainer?: HTMLElement | null;
	/** Optional callback invoked when active scrolling starts. */
	onScrollStart?: () => void;
	/** Optional callback invoked when active scrolling settles (~75ms idle). */
	onScrollIdle?: (stage: HTMLElement) => void;
}

export interface VirtualListHandle {
	readonly stage: HTMLElement;
	/** Returns true while the user is actively scrolling this virtual list. */
	isScrolling: () => boolean;
	/** Returns the currently mounted `[start, end]` row indices. */
	getMountedRange: () => { start: number; end: number };
	/** Replaces the virtual row model cleanly (e.g. group collapse/expand or live column resize). */
	setRows: (nextRows: VirtualListRow[], preserveScroll?: boolean) => void;
	/** Forces a range check & render pass (e.g. after tab reactivation or external height changes). */
	refresh: () => void;
	/** Disconnects listeners & timers. Compatible with RecordsPane's observer registry. */
	disconnect: () => void;
}

/** Pure prefix-sum offset array of length `heights.length + 1` where `offsets[N]` is total height. */
export function buildPrefixOffsets(heights: readonly number[]): number[] {
	const offsets = new Array<number>(heights.length + 1);
	offsets[0] = 0;
	for (let i = 0; i < heights.length; i++) {
		offsets[i + 1] = offsets[i] + Math.max(1, heights[i]);
	}
	return offsets;
}

/**
 * Pure O(log N) visible window range finder for variable-height virtual rows.
 * Returns inclusive `[start, end]` indices (or `{ start: 0, end: -1 }` when empty).
 */
export function computeVirtualRange(
	offsets: readonly number[],
	viewTop: number,
	viewHeight: number,
	overscanBefore: number,
	overscanAfter: number,
): { start: number; end: number } {
	const count = offsets.length - 1;
	if (count <= 0) return { start: 0, end: -1 };

	const totalHeight = offsets[count];
	const minY = Math.min(
		Math.max(0, totalHeight - Math.max(1, viewHeight) - overscanBefore),
		Math.max(0, viewTop - overscanBefore),
	);
	const maxY = Math.min(totalHeight, Math.max(minY, viewTop + Math.max(1, viewHeight) + overscanAfter));

	// Binary search for first row whose bottom (`offsets[i + 1]`) > minY
	let lo = 0;
	let hi = count - 1;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (offsets[mid + 1] <= minY) lo = mid + 1;
		else hi = mid;
	}
	const start = lo;

	// Binary search for last row whose top (`offsets[i]`) < maxY
	lo = start;
	hi = count - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >>> 1;
		if (offsets[mid] < maxY) lo = mid;
		else hi = mid - 1;
	}
	const end = Math.max(start, hi);
	return { start, end };
}

/** Computes exact CSS Grid column count matching `repeat(auto-fill, minmax(min(cardMin, 100%), 1fr))`. */
export function computeCardGridColumns(containerWidth: number, cardMin: number, gapPx = 16): number {
	const safeW = Math.max(1, containerWidth);
	const safeMin = Math.max(80, cardMin);
	return Math.max(1, Math.floor((safeW + gapPx) / (safeMin + gapPx)));
}

/** Estimates a Cards Grid row height (including 16px bottom row margin) from card geometry & property count. */
export function estimateCardRowHeight(
	containerWidth: number,
	cols: number,
	aspectRatio: number,
	hasImage: boolean,
	visiblePropCount: number,
	gapPx = 16,
): number {
	const colWidth = Math.max(80, (Math.max(160, containerWidth) - gapPx * Math.max(0, cols - 1)) / Math.max(1, cols));
	const mediaH = hasImage ? Math.round(colWidth * Math.max(0.4, aspectRatio || 1.35)) : 0;
	const bodyH = 44 + Math.max(0, visiblePropCount) * 34;
	return mediaH + bodyH + gapPx;
}

/** Finds the live scrollable ancestor (`.bc-workspace`, `.modal-content`, or any `overflow-y: auto|scroll` ancestor). */
export function findScrollContainer(el: HTMLElement, win: Window): HTMLElement | null {
	const known = el.closest<HTMLElement>('.bc-workspace, .modal-content');
	if (known) return known;
	let cur = el.parentElement;
	while (cur && cur !== el.ownerDocument.body && cur !== el.ownerDocument.documentElement) {
		const oy = win.getComputedStyle(cur).overflowY;
		if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') return cur;
		cur = cur.parentElement;
	}
	return null;
}

/**
 * High-performance Windowed Virtual Scroll engine (Obsidian Bases parity):
 * - Keeps only visible rows + overscan buffer mounted in DOM regardless of total record count (3,000–50,000+).
 * - Propagates measured real heights to unmeasured peer rows (`heightGroup`) so offsets stay synced from frame 1.
 * - Verifies physical bottom coverage against the live viewport so the bottom of the screen is never left blank.
 */
export function createVirtualList(opts: VirtualListOptions): VirtualListHandle {
	const {
		parent,
		overscanBefore = 420,
		overscanAfter = 680,
		stageClass = '',
	} = opts;

	const win = parent.ownerDocument.defaultView ?? window;
	const explicitScroller = opts.scrollContainer !== undefined;

	const stage = parent.createDiv(`bc-virt-stage${stageClass ? ` ${stageClass}` : ''}`);
	if (opts.stageVars) {
		stage.setCssProps(opts.stageVars);
	}
	const topSpacer = stage.createDiv('bc-virt-spacer');
	const itemsHost = stage.createDiv('bc-virt-items');
	const bottomSpacer = stage.createDiv('bc-virt-spacer');

	let rows: VirtualListRow[] = opts.rows;
	let heights: number[] = rows.map(r => Math.max(1, r.estimatedHeight));
	let measured: Uint8Array = new Uint8Array(rows.length);
	let offsets: number[] = buildPrefixOffsets(heights);
	const learnedGroupHeight = new Map<string, number>();

	const mounted = new Map<string, { idx: number; el: HTMLElement }>();
	let lastStart = 0;
	let lastEnd = -1;
	let lastScrollTop = 0;
	let scrollRaf: number | null = null;
	let mountRaf: number | null = null;
	let settleRaf: number | null = null;
	let scrollIdleTimer: number | null = null;
	let destroyed = false;

	let scroller: HTMLElement | null = explicitScroller ? (opts.scrollContainer ?? null) : null;
	let boundScrollTarget: EventTarget | null = null;

	const isStageVisible = (): boolean => {
		if (!stage.isConnected) return false;
		if (stage.offsetParent !== null) return true;
		const r = stage.getBoundingClientRect();
		return r.width > 0 || r.height > 0;
	};

	const abortInFlightImages = (root: HTMLElement) => {
		const imgs = root.querySelectorAll('img');
		for (let i = 0; i < imgs.length; i++) {
			const img = imgs[i];
			if (!img.complete) {
				img.removeAttribute('src');
			}
		}
	};

	const setSpacerHeight = (el: HTMLElement, px: number) => {
		el.setCssProps({ '--bc-virt-h': `${Math.max(0, Math.round(px))}px` });
	};

	const updateSpacers = (start: number, end: number) => {
		const totalHeight = offsets[offsets.length - 1] ?? 0;
		const topPx = start >= 0 && start < offsets.length ? offsets[start] : 0;
		const afterIdx = Math.min(offsets.length - 1, end + 1);
		const bottomPx = end >= start ? Math.max(0, totalHeight - offsets[afterIdx]) : totalHeight;
		setSpacerHeight(topSpacer, topPx);
		setSpacerHeight(bottomSpacer, bottomPx);
	};

	const bindScrollTarget = (nextTarget: EventTarget) => {
		if (boundScrollTarget === nextTarget) return;
		if (boundScrollTarget) {
			boundScrollTarget.removeEventListener('scroll', onScroll);
		}
		boundScrollTarget = nextTarget;
		boundScrollTarget.addEventListener('scroll', onScroll, { passive: true });
	};

	const ensureScrollBound = () => {
		if (destroyed || !stage.isConnected) return;
		if (!explicitScroller) {
			const found = findScrollContainer(stage, win);
			if (found) scroller = found;
		}
		bindScrollTarget(scroller ?? win);
	};

	const renderWindow = (
		pass = 0,
		prevScrollingUp = false,
		forceCheck = false,
		remeasureMounted = false,
	) => {
		if (destroyed) return;
		ensureScrollBound();
		if (!isStageVisible()) return;

		const curScrollTop = scroller ? scroller.scrollTop : (win.scrollY || 0);
		let scrollingUp = prevScrollingUp;
		if (pass === 0) {
			scrollingUp = curScrollTop < lastScrollTop;
			lastScrollTop = curScrollTop;
		}

		if (!rows.length) {
			itemsHost.empty();
			mounted.clear();
			lastStart = 0;
			lastEnd = -1;
			setSpacerHeight(topSpacer, 0);
			setSpacerHeight(bottomSpacer, 0);
			return;
		}

		let viewTop: number;
		let viewHeight: number;
		let viewportBottom: number;
		if (scroller) {
			const sRect = scroller.getBoundingClientRect();
			const stRect = stage.getBoundingClientRect();
			viewTop = sRect.top - stRect.top;
			viewHeight = scroller.clientHeight || 900;
			viewportBottom = sRect.bottom;
		} else {
			const stRect = stage.getBoundingClientRect();
			viewTop = -stRect.top;
			viewHeight = win.innerHeight || 900;
			viewportBottom = viewHeight;
		}

		const { start, end: initialEnd } = computeVirtualRange(offsets, viewTop, viewHeight, overscanBefore, overscanAfter);
		let end = initialEnd;

		// Physical bottom safety net: if the last currently mounted row doesn't reach past viewportBottom,
		// ensure we check & expand `end` even when `start === lastStart && end === lastEnd`.
		const lastChildRect = itemsHost.lastElementChild?.getBoundingClientRect();
		const needsBottomFill = Boolean(
			end < rows.length - 1
			&& lastChildRect
			&& lastChildRect.bottom < viewportBottom + Math.min(240, overscanAfter),
		);

		if (needsBottomFill || pass > 0) {
			end = Math.min(rows.length - 1, Math.max(initialEnd, lastEnd));
		}

		if (
			!forceCheck
			&& !remeasureMounted
			&& !needsBottomFill
			&& start === lastStart
			&& end === lastEnd
			&& mounted.size === (end - start + 1)
		) {
			updateSpacers(start, end);
			return;
		}

		if (needsBottomFill && lastChildRect) {
			let deficit = (viewportBottom + overscanAfter) - lastChildRect.bottom;
			while (deficit > 0 && end < rows.length - 1) {
				end++;
				deficit -= Math.max(24, heights[end] || 200);
			}
		}

		const keepKeys = new Set<string>();
		for (let i = start; i <= end; i++) keepKeys.add(rows[i].key);

		const hasOverlap = start <= lastEnd && end >= lastStart && mounted.size > 0;
		if (!hasOverlap) {
			abortInFlightImages(itemsHost);
			itemsHost.empty();
			mounted.clear();
		} else {
			for (const [key, entry] of mounted) {
				if (!keepKeys.has(key)) {
					abortInFlightImages(entry.el);
					entry.el.remove();
					mounted.delete(key);
				}
			}
		}

		if (!hasOverlap) {
			const frag = createFragment();
			for (let i = start; i <= end; i++) {
				const row = rows[i];
				const el = row.render();
				el.classList.add('bc-virt-row');
				mounted.set(row.key, { idx: i, el });
				frag.appendChild(el);
			}
			itemsHost.appendChild(frag);
		} else {
			let cursor: ChildNode | null = itemsHost.firstChild;
			for (let i = start; i <= end; i++) {
				const row = rows[i];
				const existing = mounted.get(row.key);
				let el: HTMLElement;
				if (existing) {
					existing.idx = i;
					el = existing.el;
				} else {
					el = row.render();
					el.classList.add('bc-virt-row');
					mounted.set(row.key, { idx: i, el });
				}
				if (el !== cursor) {
					itemsHost.insertBefore(el, cursor);
				} else {
					cursor = cursor.nextSibling;
				}
			}
		}

		lastStart = start;
		lastEnd = end;
		updateSpacers(start, end);

		// Measure mounted rows & propagate learned group heights to unmeasured peers
		let heightsChanged = false;
		let aboveDelta = 0;
		const newlyLearnedGroups = new Map<string, number>();
		const groupSamples = new Map<string, number[]>();

		for (const entry of mounted.values()) {
			if (!remeasureMounted && measured[entry.idx]) continue;
			const realH = entry.el.offsetHeight;
			if (realH > 0) {
				measured[entry.idx] = 1;
				const diff = realH - heights[entry.idx];
				if (Math.abs(diff) >= 2) {
					if (offsets[entry.idx + 1] <= viewTop) {
						aboveDelta += diff;
					}
					heights[entry.idx] = realH;
					heightsChanged = true;
				}
				const grp = rows[entry.idx]?.heightGroup;
				if (grp && (remeasureMounted || !learnedGroupHeight.has(grp))) {
					const arr = groupSamples.get(grp);
					if (arr) arr.push(realH);
					else groupSamples.set(grp, [realH]);
				}
			}
		}

		for (const [grp, samples] of groupSamples) {
			samples.sort((a, b) => a - b);
			const representative = samples[samples.length >> 1];
			const prevLearned = learnedGroupHeight.get(grp);
			if (prevLearned === undefined || Math.abs(representative - prevLearned) >= 2) {
				learnedGroupHeight.set(grp, representative);
				newlyLearnedGroups.set(grp, representative);
			}
		}

		if (newlyLearnedGroups.size > 0) {
			for (let j = start; j < rows.length; j++) {
				if (measured[j] || offsets[j + 1] <= viewTop) continue;
				const grp = rows[j].heightGroup;
				if (!grp) continue;
				const learned = newlyLearnedGroups.get(grp);
				if (learned !== undefined && Math.abs(learned - heights[j]) >= 2) {
					heights[j] = learned;
					heightsChanged = true;
				}
			}
		}

		if (heightsChanged) {
			offsets = buildPrefixOffsets(heights);
			updateSpacers(start, end);
			if (scrollingUp && aboveDelta !== 0 && scroller && scroller.scrollTop > 0) {
				scroller.scrollTop = Math.max(0, scroller.scrollTop + aboveDelta);
				lastScrollTop = scroller.scrollTop;
			}
		}

		// Final physical coverage check: if the rendered bottom is still above viewport + buffer, fill immediately
		if (pass < 4 && end < rows.length - 1) {
			const postRect = itemsHost.lastElementChild?.getBoundingClientRect();
			if (postRect && postRect.bottom < viewportBottom + Math.min(240, overscanAfter)) {
				renderWindow(pass + 1, scrollingUp, true, false);
			}
		}
	};

	const scheduleRender = () => {
		if (destroyed || !isStageVisible()) return;
		if (scrollRaf !== null) return;
		scrollRaf = win.requestAnimationFrame(() => {
			scrollRaf = null;
			renderWindow();
		});
	};

	const onScroll = () => {
		if (destroyed || !isStageVisible()) return;
		if (!stage.classList.contains('is-scrolling')) {
			stage.classList.add('is-scrolling');
			opts.onScrollStart?.();
		}
		if (scrollIdleTimer !== null) win.clearTimeout(scrollIdleTimer);
		scrollIdleTimer = win.setTimeout(() => {
			scrollIdleTimer = null;
			if (stage.isConnected) {
				stage.classList.remove('is-scrolling');
				opts.onScrollIdle?.(stage);
			}
		}, 75);
		scheduleRender();
	};

	win.addEventListener('resize', scheduleRender, { passive: true });

	if (stage.isConnected) {
		renderWindow();
	} else {
		queueMicrotask(() => {
			if (!destroyed && stage.isConnected) renderWindow();
		});
		mountRaf = win.requestAnimationFrame(() => {
			mountRaf = null;
			if (!destroyed && stage.isConnected) renderWindow();
		});
	}

	return {
		stage,
		isScrolling: () => scrollIdleTimer !== null || stage.classList.contains('is-scrolling'),
		getMountedRange: () => ({ start: lastStart, end: lastEnd }),
		setRows: (nextRows: VirtualListRow[], preserveScroll = true) => {
			if (destroyed) return;
			ensureScrollBound();
			const prevHeight = offsets[offsets.length - 1] || 1;
			const prevScrollRatio = preserveScroll && scroller && scroller.scrollTop > 0
				? Math.max(0, Math.min(1, scroller.scrollTop / prevHeight))
				: null;

			rows = nextRows;
			learnedGroupHeight.clear();
			heights = rows.map(r => Math.max(1, r.estimatedHeight));
			measured = new Uint8Array(rows.length);
			offsets = buildPrefixOffsets(heights);
			abortInFlightImages(itemsHost);
			itemsHost.empty();
			mounted.clear();
			lastStart = 0;
			lastEnd = -1;

			if (prevScrollRatio !== null && scroller && prevScrollRatio > 0.02) {
				const nextTotal = offsets[offsets.length - 1] || 0;
				const maxScroll = Math.max(0, nextTotal - scroller.clientHeight);
				if (scroller.scrollTop > maxScroll) {
					scroller.scrollTop = Math.round(prevScrollRatio * nextTotal);
				}
			}
			lastScrollTop = scroller ? scroller.scrollTop : (win.scrollY || 0);
			renderWindow();
		},
		refresh: () => {
			if (destroyed) return;
			renderWindow(0, false, true, true);
			if (settleRaf !== null) win.cancelAnimationFrame(settleRaf);
			settleRaf = win.requestAnimationFrame(() => {
				settleRaf = null;
				if (!destroyed && stage.isConnected) renderWindow(0, false, true, true);
			});
		},
		disconnect: () => {
			if (destroyed) return;
			destroyed = true;
			if (boundScrollTarget) {
				boundScrollTarget.removeEventListener('scroll', onScroll);
				boundScrollTarget = null;
			}
			win.removeEventListener('resize', scheduleRender);
			if (scrollRaf !== null) {
				win.cancelAnimationFrame(scrollRaf);
				scrollRaf = null;
			}
			if (mountRaf !== null) {
				win.cancelAnimationFrame(mountRaf);
				mountRaf = null;
			}
			if (settleRaf !== null) {
				win.cancelAnimationFrame(settleRaf);
				settleRaf = null;
			}
			if (scrollIdleTimer !== null) {
				win.clearTimeout(scrollIdleTimer);
				scrollIdleTimer = null;
			}
			abortInFlightImages(itemsHost);
			mounted.clear();
		},
	};
}
