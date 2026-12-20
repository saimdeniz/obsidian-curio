import type { NumberFormatConfig } from '../../types';
import { formatScaledNumber } from '../../core/NumberFormat';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialSegmented,
} from '../primitives';
import { t } from '../../i18n';

type CalcTab = 'hm' | 'decimal' | 'add';

export interface DurationCalculatorOptions {
	host: HTMLElement;
	propKey: string;
	currentRaw: number;
	format: NumberFormatConfig;
	onApply: (nextRaw: number) => void;
}

/**
 * Smart Duration / Playtime Calculator Popover (Zero-Hardcoding).
 * Works for ANY numeric property formatted as `duration_min` or `duration_sec`:
 * - Tab 1 (`H + M`): Hours & minutes → exact stored minutes/seconds
 * - Tab 2 (`Decimal h`): Steam-style decimal hours (e.g. `12.4`) → exact stored minutes/seconds
 * - Tab 3 (`+ Add`): Quick add chips (`+15m`, `+30m`, `+1h`, `+2h`) or custom delta on top of current value
 */
export function openDurationCalculatorPopover(opts: DurationCalculatorOptions): void {
	const { host, propKey, currentRaw, format, onApply } = opts;
	const popKey = `dur-calc-${propKey}`;
	if (closePopoverForHost(host, popKey)) return;

	const isSeconds = format.mode === 'duration_sec';
	const toRawFromMinutes = (mins: number): number =>
		Math.max(0, Math.round(isSeconds ? mins * 60 : mins));
	const baseMinutes = Number.isFinite(currentRaw) && currentRaw > 0
		? (isSeconds ? currentRaw / 60 : currentRaw)
		: 0;

	const pop = createAnchoredPopover({ host, key: popKey, align: 'right', width: '276px' });
	const sec = pop.el.createDiv('bc-pop-section bc-dur-calc');

	let activeTab: CalcTab = 'hm';
	let pendingRaw = Math.max(0, Math.round(Number.isFinite(currentRaw) ? currentRaw : 0));

	const head = sec.createDiv('bc-dur-calc-head');
	head.createSpan({ text: propKey, cls: 'bc-mono bc-dur-calc-key' });
	const curBadge = head.createSpan({
		text: formatScaledNumber(pendingRaw, format),
		cls: 'bc-mono bc-dur-calc-cur',
	});

	const tabHost = sec.createDiv();
	const bodyHost = sec.createDiv('bc-dur-calc-body');
	const previewBox = sec.createDiv('bc-dur-calc-preview bc-mono');

	const updatePreview = (nextRaw: number) => {
		pendingRaw = Math.max(0, Math.round(nextRaw));
		const unit = isSeconds ? 's' : 'min';
		previewBox.setText(`= ${formatScaledNumber(pendingRaw, format)}  (${pendingRaw} ${unit})`);
		curBadge.setText(formatScaledNumber(pendingRaw, format));
	};

	const renderBody = () => {
		bodyHost.empty();

		if (activeTab === 'hm') {
			const totalMins = Math.round(baseMinutes);
			const initH = Math.floor(totalMins / 60);
			const initM = totalMins % 60;

			const grid = bodyHost.createDiv('bc-dur-calc-grid-2');
			const hCol = grid.createDiv('bc-dur-calc-field');
			hCol.createSpan({ text: t('calc_hours'), cls: 'bc-mono bc-dur-calc-lbl' });
			const hIn = hCol.createEl('input', { type: 'number', cls: 'bc-input bc-mono', attr: { min: '0', step: '1' } });
			hIn.value = String(initH);

			const mCol = grid.createDiv('bc-dur-calc-field');
			mCol.createSpan({ text: t('calc_minutes'), cls: 'bc-mono bc-dur-calc-lbl' });
			const mIn = mCol.createEl('input', { type: 'number', cls: 'bc-input bc-mono', attr: { min: '0', step: '1' } });
			mIn.value = String(initM);

			const recompute = () => {
				const h = Math.max(0, Number(hIn.value) || 0);
				const m = Math.max(0, Number(mIn.value) || 0);
				updatePreview(toRawFromMinutes(h * 60 + m));
			};
			hIn.addEventListener('input', recompute);
			mIn.addEventListener('input', recompute);
			recompute();
		} else if (activeTab === 'decimal') {
			const field = bodyHost.createDiv('bc-dur-calc-field');
			field.createSpan({ text: t('calc_decimal_label'), cls: 'bc-mono bc-dur-calc-lbl' });
			const decIn = field.createEl('input', {
				type: 'number',
				cls: 'bc-input bc-mono',
				placeholder: '12.4',
				attr: { min: '0', step: '0.1' },
			});
			decIn.value = baseMinutes > 0 ? String(Math.round((baseMinutes / 60) * 10) / 10) : '';
			const recompute = () => {
				const hrs = Math.max(0, Number(decIn.value) || 0);
				updatePreview(toRawFromMinutes(hrs * 60));
			};
			decIn.addEventListener('input', recompute);
			recompute();
		} else {
			let deltaMins = 0;
			const chipsRow = bodyHost.createDiv('bc-dur-calc-chips');
			const quickDeltas = [15, 30, 60, 120];
			const deltaIn = bodyHost.createEl('input', {
				type: 'number',
				cls: 'bc-input bc-mono',
				placeholder: t('calc_add_placeholder'),
				attr: { step: '5' },
			});
			deltaIn.value = '0';

			const recompute = () => {
				deltaMins = Number(deltaIn.value) || 0;
				updatePreview(toRawFromMinutes(Math.max(0, baseMinutes + deltaMins)));
			};

			for (const d of quickDeltas) {
				const chip = chipsRow.createEl('button', {
					type: 'button',
					text: d >= 60 ? `+${d / 60}h` : `+${d}m`,
					cls: 'bc-btn bc-mono bc-dur-chip',
				});
				chip.onclick = () => {
					deltaMins += d;
					deltaIn.value = String(deltaMins);
					recompute();
				};
			}

			deltaIn.addEventListener('input', recompute);
			recompute();
		}
	};

	createEditorialSegmented<CalcTab>({
		parent: tabHost,
		fullWidth: true,
		value: activeTab,
		options: [
			{ value: 'hm', label: t('calc_tab_hm') },
			{ value: 'decimal', label: t('calc_tab_decimal') },
			{ value: 'add', label: t('calc_tab_add') },
		],
		onChange: (next) => {
			activeTab = next;
			renderBody();
		},
	});

	renderBody();

	const foot = sec.createDiv('bc-dur-calc-foot');
	const cancelBtn = foot.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn bc-btn-ghost' });
	cancelBtn.onclick = () => pop.close();

	const applyBtn = foot.createEl('button', { type: 'button', text: t('save'), cls: 'bc-btn bc-btn-accent' });
	applyBtn.onclick = () => {
		pop.close();
		onApply(pendingRaw);
	};
}
