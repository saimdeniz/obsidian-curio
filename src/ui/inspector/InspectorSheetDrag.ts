import { clamp } from '../../core/utils';

const SHEET_DRAG_ACTIVATE_PX = 4;
const SHEET_CLOSE_DISTANCE_PX = 110;
const SHEET_CLOSE_VELOCITY_PX_MS = 0.55;
const SHEET_FLICK_MIN_PX = 36;

export interface SheetDragPhysicsParams {
	/** Sheet panel element translated along Y during drag. */
	sheetEl: HTMLElement;
	/** Backdrop/scrim overlay whose opacity fades during drag. */
	backdropEl: HTMLElement;
	/** Grab zone element (handle + fixed header) listening for pointer gestures. */
	dragZoneEl: HTMLElement;
	/** CSS selector identifying the grab handle element (tapping it closes the sheet). */
	handleSelector: string;
	/** Return true when drag-to-close is currently allowed. */
	canDrag: () => boolean;
	/** Dismisses the sheet when drag threshold/velocity is exceeded or handle is tapped. */
	onClose: () => void;
	/** Optional hook called when a handle pointer gesture already handled dismissal. */
	onSuppressHandleClick?: () => void;
	/** Optional CSS custom property name for drag Y translation (defaults to `--bc-sheet-drag-y`). */
	dragYVar?: string;
	/** Optional CSS custom property name for backdrop scrim alpha (defaults to `--bc-sheet-scrim-alpha`). */
	scrimAlphaVar?: string;
	/** Clear `.is-dragging` classes & drag CSS vars immediately before calling `onClose`. */
	clearVisualsOnClose?: boolean;
}

export interface SheetDragController {
	/** Clears active drag pointer state, `.is-dragging` classes, and drag CSS vars. */
	reset(): void;
	/** Removes all pointer event listeners and resets drag visuals. */
	destroy(): void;
}

/**
 * Shared mobile bottom-sheet pointer drag-down-to-close physics used by both
 * `SideInspector` and `CalendarMobileFiltersSheet`.
 */
export function attachSheetDragPhysics(params: SheetDragPhysicsParams): SheetDragController {
	const {
		sheetEl,
		backdropEl,
		dragZoneEl,
		handleSelector,
		canDrag,
		onClose,
		onSuppressHandleClick,
		dragYVar = '--bc-sheet-drag-y',
		scrimAlphaVar = '--bc-sheet-scrim-alpha',
		clearVisualsOnClose = false,
	} = params;

	let dragPointerId: number | null = null;
	let dragStartY = 0;
	let dragLastY = 0;
	let dragLastTime = 0;
	let dragVelocity = 0;
	let dragActive = false;
	let dragLastDy = 0;
	let dragStartedOnHandle = false;

	const clearDragVisuals = () => {
		sheetEl.classList.remove('is-dragging');
		backdropEl.classList.remove('is-dragging');
		sheetEl.style.removeProperty(dragYVar);
		backdropEl.style.removeProperty(scrimAlphaVar);
	};

	const releaseDragCapture = (pointerId: number) => {
		try {
			if (dragZoneEl.hasPointerCapture(pointerId)) {
				dragZoneEl.releasePointerCapture(pointerId);
			}
		} catch {
			// Ignore capture release errors
		}
	};

	const reset = () => {
		if (dragPointerId !== null) {
			releaseDragCapture(dragPointerId);
		}
		dragPointerId = null;
		dragActive = false;
		dragLastDy = 0;
		dragVelocity = 0;
		dragStartedOnHandle = false;
		clearDragVisuals();
	};

	const onPointerDown = (e: PointerEvent) => {
		if (!canDrag()) return;
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		if (dragPointerId !== null) return;
		const targetNode = e.target as Node | null;
		const targetEl = targetNode && targetNode.nodeType === 1 ? (targetNode as Element) : null;
		const onHandle = Boolean(targetEl?.closest(handleSelector));
		if (!onHandle && targetEl?.closest('button, a, input, select, textarea')) {
			return;
		}
		dragPointerId = e.pointerId;
		dragStartY = e.clientY;
		dragLastY = e.clientY;
		dragLastTime = e.timeStamp;
		dragVelocity = 0;
		dragActive = false;
		dragLastDy = 0;
		dragStartedOnHandle = onHandle;
		try {
			dragZoneEl.setPointerCapture(e.pointerId);
		} catch {
			// Ignore capture errors in synthetic environments
		}
	};

	const onPointerMove = (e: PointerEvent) => {
		if (dragPointerId !== e.pointerId) return;
		const dy = Math.max(0, e.clientY - dragStartY);
		if (!dragActive && dy >= SHEET_DRAG_ACTIVATE_PX) {
			dragActive = true;
			sheetEl.classList.add('is-dragging');
			backdropEl.classList.add('is-dragging');
		}
		if (!dragActive) return;

		const dt = e.timeStamp - dragLastTime;
		if (dt > 0) {
			dragVelocity = (e.clientY - dragLastY) / dt;
		}
		dragLastY = e.clientY;
		dragLastTime = e.timeStamp;
		dragLastDy = dy;

		const sheetHeight = Math.max(240, sheetEl.getBoundingClientRect().height);
		const alpha = clamp(1 - dy / (sheetHeight * 0.92), 0.08, 1);
		sheetEl.style.setProperty(dragYVar, `${Math.round(dy)}px`);
		backdropEl.style.setProperty(scrimAlphaVar, alpha.toFixed(3));
	};

	const onPointerUp = (e: PointerEvent) => {
		if (dragPointerId !== e.pointerId) return;
		const wasDragging = dragActive;
		const finalDy = dragLastDy;
		const velocity = dragVelocity;
		const startedOnHandle = dragStartedOnHandle;

		releaseDragCapture(e.pointerId);
		dragPointerId = null;
		dragActive = false;
		dragLastDy = 0;
		dragVelocity = 0;
		dragStartedOnHandle = false;

		if (!wasDragging) {
			if (startedOnHandle && Math.abs(e.clientY - dragStartY) <= 10) {
				onSuppressHandleClick?.();
				if (clearVisualsOnClose) clearDragVisuals();
				onClose();
			}
			return;
		}

		if (startedOnHandle) {
			onSuppressHandleClick?.();
		}

		const shouldClose =
			finalDy > SHEET_CLOSE_DISTANCE_PX ||
			(velocity > SHEET_CLOSE_VELOCITY_PX_MS && finalDy > SHEET_FLICK_MIN_PX);

		if (shouldClose) {
			if (clearVisualsOnClose) clearDragVisuals();
			onClose();
		} else {
			clearDragVisuals();
		}
	};

	const onPointerCancel = (e: PointerEvent) => {
		if (dragPointerId !== e.pointerId) return;
		reset();
	};

	dragZoneEl.addEventListener('pointerdown', onPointerDown);
	dragZoneEl.addEventListener('pointermove', onPointerMove);
	dragZoneEl.addEventListener('pointerup', onPointerUp);
	dragZoneEl.addEventListener('pointercancel', onPointerCancel);

	return {
		reset,
		destroy: () => {
			dragZoneEl.removeEventListener('pointerdown', onPointerDown);
			dragZoneEl.removeEventListener('pointermove', onPointerMove);
			dragZoneEl.removeEventListener('pointerup', onPointerUp);
			dragZoneEl.removeEventListener('pointercancel', onPointerCancel);
			reset();
		},
	};
}

export interface InspectorSheetDragParams {
	drawer: HTMLElement;
	overlay: HTMLElement;
	isClosing: () => boolean;
	onClose: () => void;
	/** Optional custom drag-eligibility predicate (defaults to SideInspector's bottom-sheet check). */
	canDrag?: () => boolean;
	/** Optional CSS custom property name for Y translation (defaults to `--bc-sheet-drag-y`). */
	dragYVar?: string;
	/** Optional CSS custom property name for scrim alpha (defaults to `--bc-sheet-scrim-alpha`). */
	scrimAlphaVar?: string;
}

/**
 * Mounts the mobile bottom-sheet grab handle & pointer drag-down-to-close physics
 * on `drawer`, returning the `.bc-insp-sheet-drag-zone` host for the fixed header.
 */
export function mountInspectorSheetDragZone(params: InspectorSheetDragParams): HTMLElement {
	const { drawer, overlay, isClosing, onClose, canDrag, dragYVar, scrimAlphaVar } = params;

	const dragZone = drawer.createDiv('bc-insp-sheet-drag-zone');
	const sheetHandle = dragZone.createEl('button', {
		type: 'button',
		cls: 'bc-insp-sheet-handle',
		attr: { tabindex: '-1', 'aria-hidden': 'true' },
	});
	sheetHandle.createSpan('bc-insp-sheet-pill');

	let suppressHandleClick = false;
	sheetHandle.onclick = () => {
		if (suppressHandleClick) {
			suppressHandleClick = false;
			return;
		}
		onClose();
	};

	attachSheetDragPhysics({
		sheetEl: drawer,
		backdropEl: overlay,
		dragZoneEl: dragZone,
		handleSelector: '.bc-insp-sheet-handle',
		canDrag: canDrag ?? (() => overlay.dataset.sheetMode === 'bottom-sheet' && !isClosing()),
		onClose,
		onSuppressHandleClick: () => {
			suppressHandleClick = true;
		},
		dragYVar,
		scrimAlphaVar,
	});

	return dragZone;
}
