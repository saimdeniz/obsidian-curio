import { type App, Notice, TFile } from 'obsidian';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { t } from '../../i18n';
import { isWritableDateField, type CalendarDragPayload } from './CalendarGridView';

export interface CalendarRescheduleOptions {
	app: App | null;
	spaceIndex: SpaceIndex;
	container: HTMLElement;
	bodyHost: HTMLElement;
	payload: CalendarDragPayload;
	targetIso: string;
	isDestroyed: () => boolean;
	rerenderPreservingScroll: (container: HTMLElement, scrollTop: number) => void;
	scheduleRaf: (cb: () => void, win?: Window) => void;
	pulseIso: (container: HTMLElement, iso: string) => void;
}

function showUndoRescheduleNotice(
	title: string,
	targetIso: string,
	onUndo: (hideNotice: () => void) => Promise<boolean>,
): void {
	// Interactive Obsidian Notice with Undo button restoring original YAML value
	const frag = createFragment();
	const noticeRow = createDiv();
	noticeRow.className = 'bc-cal-undo-notice';

	const textEl = createSpan();
	textEl.className = 'bc-cal-undo-text';
	textEl.textContent = t('cal_moved_notice', { title, date: targetIso });
	noticeRow.appendChild(textEl);

	const undoBtn = createEl('button');
	undoBtn.type = 'button';
	undoBtn.className = 'bc-cal-undo-btn';
	undoBtn.textContent = t('cal_undo');
	noticeRow.appendChild(undoBtn);
	frag.appendChild(noticeRow);

	const notice = new Notice(frag, 6000);
	let undone = false;

	undoBtn.onclick = async () => {
		if (undone) return;
		undone = true;
		undoBtn.disabled = true;
		const ok = await onUndo(() => notice.hide());
		if (!ok) {
			undone = false;
			undoBtn.disabled = false;
		}
	};
}

/**
 * Performs YAML-safe drag-to-reschedule mutation via `processFrontMatter`,
 * refreshes the calendar view preserving scroll + pulsing the target day,
 * and shows an interactive Undo Notice that restores the exact original value.
 */
export async function rescheduleCalendarRecord(opts: CalendarRescheduleOptions): Promise<void> {
	const {
		app,
		spaceIndex,
		container,
		bodyHost,
		payload,
		targetIso,
		isDestroyed,
		rerenderPreservingScroll,
		scheduleRaf,
		pulseIso,
	} = opts;

	if (!isWritableDateField(payload.dateField) || payload.prevIso === targetIso) return;
	if (!app) return;

	const abstract = app.vault.getAbstractFileByPath(payload.filePath);
	if (!(abstract instanceof TFile)) return;

	const savedScroll = bodyHost.scrollTop;
	let capturedPrevValue: unknown = payload.prevIso;

	try {
		await app.fileManager.processFrontMatter(abstract, (fm: Record<string, unknown>) => {
			if (payload.dateField in fm) {
				capturedPrevValue = fm[payload.dateField];
			}
			fm[payload.dateField] = targetIso;
		});
	} catch (err) {
		console.error('[Curio] Calendar drag-to-reschedule failed:', err);
		return;
	}

	spaceIndex.invalidateFile(abstract);

	const doc = container.ownerDocument;
	const win = doc.defaultView ?? window;

	if (!isDestroyed() && container.isConnected) {
		rerenderPreservingScroll(container, savedScroll);
		scheduleRaf(() => {
			if (container.isConnected) pulseIso(container, targetIso);
		}, win);
	}

	showUndoRescheduleNotice(payload.title, targetIso, async (hideNotice) => {
		try {
			await app.fileManager.processFrontMatter(abstract, (fm: Record<string, unknown>) => {
				if (capturedPrevValue === undefined) {
					fm[payload.dateField] = null;
				} else {
					fm[payload.dateField] = capturedPrevValue;
				}
			});
			spaceIndex.invalidateFile(abstract);
			hideNotice();
			if (!isDestroyed() && container.isConnected) {
				const curScroll = container.querySelector<HTMLElement>('.bc-cal-canvas')?.scrollTop ?? savedScroll;
				rerenderPreservingScroll(container, curScroll);
				scheduleRaf(() => {
					if (container.isConnected) pulseIso(container, payload.prevIso);
				}, win);
			}
			return true;
		} catch (err) {
			console.error('[Curio] Calendar undo reschedule failed:', err);
			return false;
		}
	});
}
