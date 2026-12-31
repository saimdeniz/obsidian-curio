export interface ListDragReorderOptions {
	el: HTMLElement;
	container: HTMLElement;
	id: string;
	getDraggedId: () => string | null;
	setDraggedId: (id: string | null) => void;
	targetClass?: string;
	draggingClass?: string;
	onReorder: (fromId: string, toId: string) => void | Promise<void>;
}

/**
 * Attaches HTML5 drag-and-drop reorder listeners to a card/list item element.
 */
export function attachListDragReorder(opts: ListDragReorderOptions): void {
	const {
		el,
		container,
		id,
		getDraggedId,
		setDraggedId,
		targetClass = 'bc-drag-target',
		draggingClass = 'bc-dragging',
		onReorder,
	} = opts;

	el.draggable = true;

	el.addEventListener('dragstart', (e: DragEvent) => {
		setDraggedId(id);
		el.classList.add(draggingClass);
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', id);
		}
	});

	el.addEventListener('dragend', () => {
		setDraggedId(null);
		el.classList.remove(draggingClass);
		container.querySelectorAll(`.${targetClass}`).forEach(node => node.classList.remove(targetClass));
	});

	el.addEventListener('dragover', (e: DragEvent) => {
		const dragged = getDraggedId();
		if (!dragged || dragged === id) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		el.classList.add(targetClass);
	});

	el.addEventListener('dragleave', () => {
		el.classList.remove(targetClass);
	});

	el.addEventListener('drop', (e: DragEvent) => {
		e.preventDefault();
		el.classList.remove(targetClass);
		const src = getDraggedId() || e.dataTransfer?.getData('text/plain') || null;
		setDraggedId(null);
		if (src && src !== id) {
			void onReorder(src, id);
		}
	});
}

export interface PointerListReorderOptions {
	container: HTMLElement;
	el: HTMLElement;
	index: number;
	itemSelector: string;
	ignoreSelector?: string;
	onReorder: (fromIndex: number, toIndex: number) => void | Promise<void>;
}

/**
 * Obsidian Bases-style live pointer drag-and-drop list reorder:
 * - Zero HTML5 system drag ghost; the real row glides smoothly under the pointer.
 * - Sibling rows slide smoothly out of the way in real time (150ms transform ease).
 * - 4px movement threshold preserves normal clicks cleanly without needing a grip icon.
 */
export function attachPointerListReorder(opts: PointerListReorderOptions): void {
	const { container, el, index, itemSelector, ignoreSelector, onReorder } = opts;

	el.addEventListener('pointerdown', (downEv: PointerEvent) => {
		if (downEv.button !== 0) return;
		if (ignoreSelector && (downEv.target as HTMLElement | null)?.closest(ignoreSelector)) return;

		const win = el.ownerDocument.defaultView ?? window;
		const startY = downEv.clientY;
		const pointerId = downEv.pointerId;
		let started = false;
		let rows: HTMLElement[] = [];
		let rowMids: number[] = [];
		let stride = 32;
		let minDy = 0;
		let maxDy = 0;
		let targetIndex = index;

		const beginDrag = () => {
			started = true;
			rows = Array.from(container.querySelectorAll<HTMLElement>(itemSelector));
			const rects = rows.map(r => r.getBoundingClientRect());
			rowMids = rects.map(r => r.top + r.height * 0.5);
			if (rects.length >= 2) {
				stride = Math.max(16, rects[1].top - rects[0].top);
			} else if (rects.length === 1) {
				stride = rects[0].height;
			}
			const myRect = rects[index];
			const firstRect = rects[0];
			const lastRect = rects[rects.length - 1];
			if (myRect && firstRect && lastRect) {
				minDy = firstRect.top - myRect.top;
				maxDy = lastRect.bottom - myRect.bottom;
			}

			container.classList.add('is-pointer-reordering');
			if (container.scrollHeight <= container.clientHeight + 4) {
				container.classList.add('is-pointer-no-scroll');
			}
			el.classList.add('is-pointer-dragging');
			try { el.setPointerCapture(pointerId); } catch { /* ignore */ }
		};

		const onMove = (moveEv: PointerEvent) => {
			const rawDy = moveEv.clientY - startY;
			if (!started) {
				if (Math.abs(rawDy) < 4) return;
				beginDrag();
			}
			moveEv.preventDefault();
			const dy = Math.max(minDy, Math.min(maxDy, rawDy));
			el.style.setProperty('--bc-drag-y', `${dy.toFixed(1)}px`);

			const draggedCenter = (rowMids[index] ?? 0) + dy;
			const edgeSnap = Math.min(10, stride * 0.3);
			let nextTarget = index;
			if (dy > 0) {
				for (let i = index + 1; i < rowMids.length; i++) {
					const thresh = i === rowMids.length - 1 ? rowMids[i] - edgeSnap : rowMids[i];
					if (draggedCenter >= thresh) nextTarget = i;
				}
			} else if (dy < 0) {
				for (let i = index - 1; i >= 0; i--) {
					const thresh = i === 0 ? rowMids[i] + edgeSnap : rowMids[i];
					if (draggedCenter <= thresh) nextTarget = i;
				}
			}

			if (nextTarget !== targetIndex) {
				targetIndex = nextTarget;
				for (let i = 0; i < rows.length; i++) {
					if (i === index) continue;
					let shift = 0;
					if (targetIndex > index && i > index && i <= targetIndex) shift = -stride;
					else if (targetIndex < index && i >= targetIndex && i < index) shift = stride;
					rows[i].style.setProperty('--bc-drag-shift', `${shift}px`);
				}
			}
		};

		const finish = (commit: boolean) => {
			win.removeEventListener('pointermove', onMove);
			win.removeEventListener('pointerup', onUp);
			win.removeEventListener('pointercancel', onCancel);
			if (!started) return;

			try { el.releasePointerCapture(pointerId); } catch { /* ignore */ }
			container.classList.remove('is-pointer-reordering', 'is-pointer-no-scroll');
			el.classList.remove('is-pointer-dragging');
			el.style.removeProperty('--bc-drag-y');
			for (const r of rows) r.style.removeProperty('--bc-drag-shift');

			// Swallow the trailing synthetic click event right after dragging
			const swallowClick = (clickEv: MouseEvent) => {
				clickEv.preventDefault();
				clickEv.stopPropagation();
			};
			win.addEventListener('click', swallowClick, true);
			win.setTimeout(() => win.removeEventListener('click', swallowClick, true), 120);

			if (commit && targetIndex !== index) {
				void onReorder(index, targetIndex);
			}
		};

		const onUp = () => finish(true);
		const onCancel = () => finish(false);

		win.addEventListener('pointermove', onMove);
		win.addEventListener('pointerup', onUp);
		win.addEventListener('pointercancel', onCancel);
	});
}
