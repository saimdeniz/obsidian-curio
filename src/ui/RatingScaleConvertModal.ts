import { Notice, TFile, type App } from 'obsidian';
import type { SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import {
	convertRatingValue,
	planRatingScaleConversion,
	type RatingConversionSample,
	type RatingRoundingStep,
} from '../core/RatingUtils';
import {
	createEditorialCheckbox,
	createEditorialSegmented,
	createIcon,
} from './primitives';
import { createEditorialModal } from './primitives/ModalShell';
import { formatLocaleNumber, t } from '../i18n';

export interface RatingScaleConvertModalParams {
	app: App;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	records: VaultRecord[];
	onComplete: (newScale: number) => Promise<void>;
}

const SCALE_PRESETS: readonly number[] = [5, 10, 100];
const MAX_PREVIEW_ROWS = 40;
let rcTitleSeq = 0;

function pickDefaultTestValue(fromScale: number): string {
	if (fromScale === 10) return '7.5';
	if (fromScale === 5) return '3.7';
	if (fromScale === 100) return '73';
	return String(Number((fromScale * 0.73).toFixed(1)));
}

/**
 * Prioritizes real notes that best illustrate the active conversion & rounding step:
 * 1) Clamped or visibly rounded notes (where `after` differs from exact unrounded `before / from * to`)
 * 2) Distinct `before` values before repeating identical `before -> after` pairs
 */
function orderPreviewSamples(
	updates: RatingConversionSample[],
	fromScale: number,
	toScale: number,
): RatingConversionSample[] {
	const exactFor = (b: number) => (Math.min(Math.max(b, 0), fromScale) / fromScale) * toScale;
	const isInteresting = (item: RatingConversionSample) =>
		item.before > fromScale || Math.abs(exactFor(item.before) - item.after) > 1e-6;

	const distinctInteresting: RatingConversionSample[] = [];
	const distinctPlain: RatingConversionSample[] = [];
	const rest: RatingConversionSample[] = [];
	const seenBefore = new Set<number>();

	for (const item of updates) {
		const fresh = !seenBefore.has(item.before);
		if (fresh) {
			seenBefore.add(item.before);
			if (isInteresting(item)) distinctInteresting.push(item);
			else distinctPlain.push(item);
		} else {
			rest.push(item);
		}
	}
	return [...distinctInteresting, ...distinctPlain, ...rest];
}

/**
 * Safe bulk YAML Rating Scale Converter modal (Studio v3 visual language):
 * - Unified Studio v3 frosted header (icon tile, single-line title/subtitle, close button)
 * - Grouped `.bc-wb3-group` cards (Scale & Rounding + live Test Value simulator + Dry-Run Preview)
 * - Live keystroke updates without losing input focus
 * - Prioritizes rounded/clamped & distinct real note samples inside a scrollable preview list
 * - Preserves YAML property order, other property types, and Markdown body via `app.fileManager.processFrontMatter`
 */
export function openRatingScaleConvertModal(params: RatingScaleConvertModalParams): void {
	const { app, studioRoot, space, spaceIndex, records, onComplete } = params;
	const field = space.features.diaryRatingField?.trim();
	if (!field || field.startsWith('file.') || field.startsWith('formula.')) return;

	let fromScale = space.features.diaryRatingScale && space.features.diaryRatingScale > 0
		? space.features.diaryRatingScale
		: 10;
	let toScale = fromScale === 10 ? 5 : 10;
	let step: RatingRoundingStep = 0.5;
	let testValueStr = pickDefaultTestValue(fromScale);
	let testValueEdited = false;
	let confirmed = false;
	let running = false;

	const modal = createEditorialModal({
		studioRoot,
		boxClass: 'bc-rc-modal bc-wb3-dialog',
		maxWidth: '580px',
		showHead: false,
		closeOnBackdrop: false,
	});
	const { box, close } = modal;

	// Block Escape dismissal while batch frontmatter writes are actively running
	const doc = studioRoot.ownerDocument ?? activeDocument;
	const onRunningKeyGuard = (e: KeyboardEvent) => {
		if (running && e.key === 'Escape') {
			e.preventDefault();
			e.stopImmediatePropagation();
		}
	};
	doc.addEventListener('keydown', onRunningKeyGuard, true);
	modal.onDispose(() => doc.removeEventListener('keydown', onRunningKeyGuard, true));

	// ── Studio v3 Header ────────────────────────────────────────────────────
	const head = box.createDiv('bc-wb3-head is-simple');
	const headLeft = head.createDiv('bc-wb3-head-left');
	const headIco = headLeft.createDiv('bc-wb3-head-ico');
	createIcon(headIco, 'refresh-cw', 15);
	const headTitles = headLeft.createDiv('bc-wb3-head-titles');
	const titleId = `bc-rc-title-${++rcTitleSeq}`;
	const titleEl = headTitles.createDiv({ text: t('rc_title'), cls: 'bc-wb3-head-title' });
	titleEl.id = titleId;
	box.setAttribute('aria-labelledby', titleId);
	headTitles.createDiv({ text: t('rc_sub', { field, space: space.name }), cls: 'bc-wb3-head-sub' });

	const closeBtn = head.createEl('button', {
		type: 'button',
		cls: 'bc-wb3-close-btn',
		attr: { 'aria-label': t('cancel') },
	});
	createIcon(closeBtn, 'x', 15);
	closeBtn.onclick = () => {
		if (!running) close();
	};

	const body = box.createDiv('bc-rc-body bc-scroll');

	// ── Group 1: Scale & Rounding (persistent inputs — zero focus loss!) ────
	const scaleGroup = body.createDiv('bc-wb3-group');
	const scaleHead = scaleGroup.createDiv('bc-wb3-group-head');
	scaleHead.createSpan({ text: t('rc_grp_scale'), cls: 'bc-wb3-group-title bc-mono' });
	const formulaHintEl = scaleHead.createSpan({ cls: 'bc-wb3-group-hint bc-mono' });
	const scaleBody = scaleGroup.createDiv('bc-wb3-group-body');

	const scaleGrid = scaleBody.createDiv('bc-rc-scale-grid');

	const fromCol = scaleGrid.createDiv('bc-rc-field');
	fromCol.createDiv({ text: t('rc_from'), cls: 'bc-mono bc-wb-field-lbl' });
	const fromIn = fromCol.createEl('input', {
		type: 'number',
		cls: 'bc-input bc-mono bc-w-full',
		value: String(fromScale),
	});
	fromIn.min = '1';
	fromIn.max = '1000';

	const arrowCol = scaleGrid.createDiv('bc-rc-arrow');
	createIcon(arrowCol, 'arrow-right', 16);

	const toCol = scaleGrid.createDiv('bc-rc-field');
	toCol.createDiv({ text: t('rc_to'), cls: 'bc-mono bc-wb-field-lbl' });
	const toWrap = toCol.createDiv('bc-rc-to-row');
	const toIn = toWrap.createEl('input', {
		type: 'number',
		cls: 'bc-input bc-mono bc-rc-to-in',
		value: String(toScale),
	});
	toIn.min = '1';
	toIn.max = '1000';

	const presetsWrap = toWrap.createDiv('bc-rc-presets');
	const presetBtns: { val: number; el: HTMLButtonElement }[] = [];
	for (const p of SCALE_PRESETS) {
		const pBtn = presetsWrap.createEl('button', {
			type: 'button',
			text: `/${p}`,
			cls: 'bc-span-chip bc-mono',
		});
		pBtn.dataset.active = String(toScale === p);
		presetBtns.push({ val: p, el: pBtn });
	}

	const stepSec = scaleBody.createDiv('bc-rc-field');
	stepSec.createDiv({ text: t('rc_step'), cls: 'bc-mono bc-wb-field-lbl' });
	const stepHost = stepSec.createDiv();

	// Inline Live Test Value Simulator (lets user test any fractional/arbitrary value live)
	const simRow = scaleBody.createDiv('bc-rc-sim-row');
	const simLeft = simRow.createDiv('bc-rc-sim-left');
	simLeft.createSpan({ text: t('rc_test_lbl'), cls: 'bc-mono bc-rc-sim-lbl' });
	const simIn = simLeft.createEl('input', {
		type: 'number',
		cls: 'bc-input bc-mono bc-rc-sim-in',
		value: testValueStr,
		attr: { step: 'any', 'aria-label': t('rc_test_lbl') },
	});
	const simOut = simRow.createDiv('bc-rc-sim-out bc-mono');

	// ── Dynamic Hosts (Dry-Run Preview + Warning/Confirm + Progress) ────────
	const dynamicHost = body.createDiv('bc-rc-dynamic');
	const progressHost = body.createDiv('bc-rc-progress-host');

	const foot = box.createDiv('bc-modal-foot bc-wb3-foot bc-rc-foot');
	const footStatus = foot.createSpan('bc-mono bc-u-faint-xs');
	const footActions = foot.createDiv('bc-s-86');
	const cancelBtn = footActions.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn bc-btn-ghost' });
	const runBtn = footActions.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent' });

	cancelBtn.onclick = () => {
		if (!running) close();
	};

	const renderLiveSim = () => {
		simOut.empty();
		const trimmed = testValueStr.trim();
		const rawNum = trimmed === '' ? NaN : Number(trimmed);
		if (!Number.isFinite(rawNum)) {
			simOut.createSpan({ text: '—', cls: 'bc-rc-val-old' });
			return;
		}
		const clamped = rawNum < 0 || rawNum > fromScale;
		const safeIn = Math.min(Math.max(rawNum, 0), fromScale);
		const exact = (safeIn / fromScale) * toScale;
		const exactRounded = Number(exact.toFixed(3));
		const converted = convertRatingValue(rawNum, fromScale, toScale, step);

		createIcon(simOut, 'arrow-right', 12);
		simOut.createSpan({ text: String(converted), cls: 'bc-rc-sim-res' });
		if (Math.abs(exactRounded - converted) > 1e-6) {
			simOut.createSpan({
				text: t('rc_test_raw', { raw: String(exactRounded) }),
				cls: 'bc-rc-sim-note',
			});
		}
		if (clamped) {
			simOut.createSpan({ text: t('rc_test_clamped'), cls: 'bc-rc-sim-warn' });
		}
	};

	const renderDynamic = () => {
		formulaHintEl.setText(`value ÷ ${fromScale} × ${toScale}`);
		for (const pb of presetBtns) {
			pb.el.dataset.active = String(toScale === pb.val);
			pb.el.disabled = running;
		}
		fromIn.disabled = running;
		toIn.disabled = running;
		simIn.disabled = running;
		renderLiveSim();

		dynamicHost.empty();
		const plan = planRatingScaleConversion(records, field, fromScale, toScale, step);
		const updateCount = plan.updates.length;
		if (updateCount === 0) confirmed = false;

		// ── Group 2: Dry-Run Preview ────────────────────────────────────────
		const prevGroup = dynamicHost.createDiv('bc-wb3-group');
		const prevHead = prevGroup.createDiv('bc-wb3-group-head');
		prevHead.createSpan({ text: t('rc_preview'), cls: 'bc-wb3-group-title bc-mono' });
		const unchangedPart = plan.unchanged > 0
			? t('rc_unchanged_suffix', { count: formatLocaleNumber(plan.unchanged) })
			: '';
		prevHead.createSpan({
			text: `${t('rc_summary', {
				count: formatLocaleNumber(updateCount),
				skipped: formatLocaleNumber(plan.skippedUnrated),
			})}${unchangedPart}`,
			cls: 'bc-wb3-group-hint bc-mono',
		});
		const prevBody = prevGroup.createDiv('bc-wb3-group-body bc-rc-preview-body');

		if (plan.outOfRangeCount > 0) {
			const oor = prevBody.createDiv('bc-rc-oor bc-mono');
			createIcon(oor, 'alert-triangle', 12);
			oor.createSpan({
				text: t('rc_out_of_range', {
					count: formatLocaleNumber(plan.outOfRangeCount),
					max: toScale,
				}),
			});
		}

		if (updateCount === 0) {
			prevBody.createDiv({ text: t('rc_none_to_update'), cls: 'bc-rc-empty bc-mono' });
		} else {
			const ordered = orderPreviewSamples(plan.updates, fromScale, toScale);
			const samples = prevBody.createDiv('bc-rc-samples bc-scroll');
			for (const s of ordered.slice(0, MAX_PREVIEW_ROWS)) {
				const row = samples.createDiv('bc-rc-sample-row');
				row.createSpan({ text: s.title, cls: 'bc-rc-sample-title', attr: { 'aria-label': s.title } });
				const diff = row.createSpan('bc-rc-sample-diff bc-mono');
				diff.createSpan({ text: String(s.before), cls: 'bc-rc-val-old' });
				createIcon(diff, 'arrow-right', 11);
				diff.createSpan({ text: String(s.after), cls: 'bc-rc-val-new' });
			}
			if (ordered.length > MAX_PREVIEW_ROWS) {
				prevBody.createDiv({
					text: t('rc_more_samples', { count: formatLocaleNumber(ordered.length - MAX_PREVIEW_ROWS) }),
					cls: 'bc-rc-more bc-mono',
				});
			}
		}

		// ── Safety Warning & Confirmation Lock (shown only when changes exist) ──
		if (updateCount > 0) {
			const warnBox = dynamicHost.createDiv('bc-rc-warn');
			createIcon(warnBox, 'shield-alert', 15, 'bc-rc-warn-ico');
			warnBox.createSpan({ text: t('rc_warn'), cls: 'bc-rc-warn-txt' });

			const chkRow = dynamicHost.createEl('button', { type: 'button', cls: 'bc-rc-confirm-row' });
			chkRow.disabled = running;
			createEditorialCheckbox({ parent: chkRow, checked: confirmed });
			chkRow.createSpan({
				text: t('rc_confirm_chk', { count: formatLocaleNumber(updateCount) }),
				cls: 'bc-rc-confirm-lbl',
			});
			chkRow.onclick = () => {
				if (running) return;
				confirmed = !confirmed;
				renderDynamic();
			};
		}

		// Footer state
		footStatus.setText(`${field}: /${fromScale} → /${toScale}`);
		runBtn.setText(t('rc_run_btn', { count: formatLocaleNumber(updateCount) }));
		runBtn.disabled = running || updateCount === 0 || !confirmed || fromScale === toScale;
	};

	const renderStepSegmented = () => {
		stepHost.empty();
		createEditorialSegmented<string>({
			parent: stepHost,
			fullWidth: true,
			value: String(step),
			options: [
				{ value: '0.5', label: '0.5' },
				{ value: '0.25', label: '0.25' },
				{ value: '0.1', label: '0.1' },
				{ value: '1', label: t('rc_step_int') },
			],
			onChange: (v) => {
				if (running) return;
				const parsed = Number(v) as RatingRoundingStep;
				if (parsed === 0.5 || parsed === 0.25 || parsed === 0.1 || parsed === 1) {
					step = parsed;
					confirmed = false;
					renderDynamic();
				}
			},
		});
	};

	fromIn.addEventListener('input', () => {
		const n = Number(fromIn.value);
		if (Number.isFinite(n) && n > 0) {
			fromScale = Math.min(1000, Math.max(1, n));
			if (!testValueEdited) {
				testValueStr = pickDefaultTestValue(fromScale);
				simIn.value = testValueStr;
			}
			confirmed = false;
			renderDynamic();
		}
	});

	toIn.addEventListener('input', () => {
		const n = Number(toIn.value);
		if (Number.isFinite(n) && n > 0) {
			toScale = Math.min(1000, Math.max(1, n));
			confirmed = false;
			renderDynamic();
		}
	});

	for (const pb of presetBtns) {
		pb.el.onclick = () => {
			if (running) return;
			toScale = pb.val;
			toIn.value = String(toScale);
			confirmed = false;
			renderDynamic();
		};
	}

	simIn.addEventListener('input', () => {
		testValueEdited = true;
		testValueStr = simIn.value;
		renderLiveSim();
	});

	runBtn.onclick = async () => {
		if (running || !confirmed) return;
		const plan = planRatingScaleConversion(records, field, fromScale, toScale, step);
		if (!plan.updates.length) return;

		running = true;
		runBtn.disabled = true;
		cancelBtn.disabled = true;
		closeBtn.disabled = true;
		fromIn.disabled = true;
		toIn.disabled = true;
		simIn.disabled = true;
		for (const pb of presetBtns) pb.el.disabled = true;

		progressHost.empty();
		const progWrap = progressHost.createDiv('bc-rc-progress-wrap');
		const progLabel = progWrap.createDiv({
			text: t('rc_progress', { done: 0, total: plan.updates.length }),
			cls: 'bc-mono bc-rc-progress-lbl',
		});
		const progTrack = progWrap.createDiv('bc-rc-progress-track');
		const progFill = progTrack.createDiv('bc-rc-progress-fill');

		let done = 0;
		const total = plan.updates.length;
		const win = box.ownerDocument.defaultView ?? window;

		for (let i = 0; i < total; i++) {
			const item = plan.updates[i];
			const af = app.vault.getAbstractFileByPath(item.filePath);
			if (af instanceof TFile) {
				try {
					await app.fileManager.processFrontMatter(af, (fm: Record<string, unknown>) => {
						fm[field] = item.after;
					});
					done++;
				} catch {
					// Skip unreadable or locked file safely
				}
			}
			if (i % 8 === 0 || i === total - 1) {
				progLabel.setText(t('rc_progress', { done, total }));
				progFill.setCssProps({ '--bc-rc-pct': `${Math.round(((i + 1) / total) * 100)}%` });
				await new Promise<void>(resolve => win.requestAnimationFrame(() => resolve()));
			}
		}

		space.features.diaryRatingScale = toScale;
		spaceIndex.invalidate(space.id);
		await onComplete(toScale);
		new Notice(t('rc_done_notice', { count: formatLocaleNumber(done), scale: toScale }));
		running = false;
		close();
	};

	renderStepSegmented();
	renderDynamic();
}
