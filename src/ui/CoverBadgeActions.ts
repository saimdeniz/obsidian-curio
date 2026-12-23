import type {
	CoverSlotConfig,
	PropertyType,
	SpaceConfig,
	VaultRecord,
} from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { getSpaceRatingConfig } from '../core/RatingUtils';
import { getValueStyle, resolveCoverLogo } from '../core/CoverStudio';
import { toFiniteNumber } from '../core/DateUtils';
import { getLocalIsoToday, HEX_COLOR_RE, isWritableFrontmatterKey, stripWikilinkSyntax } from '../core/utils';
import { closePopoverForHost, createAnchoredPopover } from './primitives/Popover';
import { createIcon } from './primitives/Icon';
import { t } from '../i18n';

function cleanValStr(raw: unknown): string {
	if (raw === null || raw === undefined) return '';
	if (typeof raw === 'string') return stripWikilinkSyntax(raw);
	if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
	return '';
}

function normalizeDateInputValue(raw: unknown): string {
	const s = cleanValStr(raw);
	const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
	return m ? m[1] : '';
}

function normalizeListValues(raw: unknown): string[] {
	if (raw === null || raw === undefined || raw === '') return [];
	if (Array.isArray(raw)) {
		return raw.map(cleanValStr).filter(Boolean);
	}
	const s = cleanValStr(raw);
	return s ? [s] : [];
}

/** Collects known unique values for a property across a Space (sorted by frequency) plus any styled values. */
export function collectSpacePropertyValues(
	space: SpaceConfig,
	spaceIndex: SpaceIndex,
	property: string,
): string[] {
	const counts = new Map<string, { label: string; count: number }>();
	const baseRecords = spaceIndex.getBaseRecords(space);
	for (const rec of baseRecords) {
		const raw = rec.fields[property];
		if (raw === null || raw === undefined) continue;
		const items = Array.isArray(raw) ? raw : [raw];
		for (const item of items) {
			const clean = cleanValStr(item);
			if (!clean) continue;
			const low = clean.toLowerCase();
			const hit = counts.get(low);
			if (hit) hit.count++;
			else counts.set(low, { label: clean, count: 1 });
		}
	}

	const prefix = `${property.trim().toLowerCase()}::`;
	for (const k of Object.keys(space.coverStudio?.valueStyles ?? {})) {
		if (!k.startsWith(prefix)) continue;
		const valLow = k.slice(prefix.length).trim();
		if (!valLow || counts.has(valLow)) continue;
		counts.set(valLow, { label: valLow, count: 0 });
	}

	return [...counts.values()]
		.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
		.map(x => x.label)
		.slice(0, 40);
}

function appendValueVisualLead(
	parent: HTMLElement,
	value: string,
	property: string,
	space: SpaceConfig,
	spaceIndex: SpaceIndex,
): void {
	const studio = space.coverStudio;
	const resolved = resolveCoverLogo(value, studio, spaceIndex, property);
	const scoped = getValueStyle(studio, property, value);
	const customColor = scoped?.color ?? studio?.valueColors?.[value.trim().toLowerCase()];

	if (resolved?.kind === 'image') {
		parent.createEl('img', {
			cls: 'bc-cs-qp-img',
			attr: { loading: 'lazy', decoding: 'async', alt: value, src: resolved.src },
		});
		return;
	}
	if (resolved?.kind === 'icon') {
		const wrap = parent.createSpan('bc-cs-qp-ico');
		if (customColor && HEX_COLOR_RE.test(customColor)) wrap.style.color = customColor;
		createIcon(wrap, resolved.icon, 12);
		return;
	}
	const dot = parent.createSpan('bc-cs-qp-dot');
	if (customColor && HEX_COLOR_RE.test(customColor)) {
		dot.style.background = customColor;
	} else if (resolved?.kind === 'badge') {
		dot.style.background = resolved.def.color;
	}
}

export interface CoverBadgeInteractParams {
	anchor: HTMLElement;
	mediaEl: HTMLElement;
	rec: VaultRecord;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	slot: CoverSlotConfig;
	propType: PropertyType;
	onRefresh: (pulseProp?: string) => void;
}

/**
 * Handles clicking an opt-in interactive Cover Badge directly on a card cover:
 * - boolean: instant 1-click toggle true <-> false
 * - text (cycle mode): instant 1-click cycle across known Space values + clear
 * - text (popover mode): anchored value picker + custom input + clear
 * - list: anchored multi-select checkbox list + add value + clear
 * - number: rating scale quick-grid (when bound to Space rating) or -/+ stepper
 * - date: Today 1-click button + date picker + clear
 */
export function handleCoverBadgeInteraction(params: CoverBadgeInteractParams): void {
	const { anchor, mediaEl, rec, space, spaceIndex, slot, propType, onRefresh } = params;
	const prop = slot.property;
	if (!isWritableFrontmatterKey(prop)) return;

	const commitValue = (nextValue: unknown, pulse = false) => {
		const hadPrev = Object.prototype.hasOwnProperty.call(rec.fields, prop);
		const prevVal = hadPrev
			? (Array.isArray(rec.fields[prop]) ? [...(rec.fields[prop] as unknown[])] : rec.fields[prop])
			: undefined;

		const shouldDelete =
			nextValue === undefined
			|| nextValue === null
			|| nextValue === ''
			|| (Array.isArray(nextValue) && nextValue.length === 0);
		if (shouldDelete) delete rec.fields[prop];
		else rec.fields[prop] = Array.isArray(nextValue) ? [...(nextValue as unknown[])] : nextValue;
		onRefresh(pulse ? prop : undefined);

		void spaceIndex.updateNoteProperty(rec.filePath, prop, nextValue).then((ok) => {
			if (!ok) {
				if (hadPrev) rec.fields[prop] = prevVal;
				else delete rec.fields[prop];
				onRefresh();
			}
		});
	};

	// 1. Boolean -> 1-click toggle (zero popover friction!)
	if (propType === 'boolean') {
		const cur = rec.fields[prop];
		const isTrue = cur === true || (typeof cur === 'string' && cur.trim().toLowerCase() === 'true');
		const next = !isTrue;
		commitValue(next, next);
		return;
	}

	// 2. Text in 1-Click Cycle mode -> step cleanly through known Space values + clear
	if (propType === 'text' && slot.clickMode === 'cycle') {
		const options = collectSpacePropertyValues(space, spaceIndex, prop);
		if (options.length > 0) {
			const curStr = cleanValStr(rec.fields[prop]);
			const curIdx = options.findIndex(v => v.toLowerCase() === curStr.toLowerCase());
			if (curIdx < 0) {
				commitValue(options[0], true);
			} else if (curIdx + 1 < options.length) {
				commitValue(options[curIdx + 1], true);
			} else {
				commitValue(undefined, false);
			}
			return;
		}
	}

	// 3. Popover-based editors (text, list, number, date)
	const popKey = `cs-quick-${rec.filePath}::${prop}`;
	if (closePopoverForHost(mediaEl, popKey) || closePopoverForHost(anchor, popKey)) return;

	const cardHost = mediaEl.closest<HTMLElement>('.bc-card, .bc-rat-card, .bc-game-box, .bc-poster-card') ?? mediaEl;
	cardHost.classList.add('has-cs-pop');

	const align = slot.position.endsWith('right') ? 'right' : 'left';
	// Anchor to `mediaEl` (never destroyed by `rerenderCoverOverlays`) so ResizeObserver repositioning stays connected
	const { el: pop, close } = createAnchoredPopover({
		host: mediaEl,
		key: popKey,
		align,
		width: '228px',
		maxHeight: 340,
		onClose: () => {
			cardHost.classList.remove('has-cs-pop');
		},
	});
	pop.addClass('bc-cs-quick-pop');

	const head = pop.createDiv('bc-cs-qp-head bc-mono');
	head.createSpan({ text: prop, cls: 'bc-cs-qp-prop' });
	head.createSpan({ text: propType, cls: 'bc-cs-qp-type' });

	// ── TEXT PICKER ──
	if (propType === 'text') {
		const known = collectSpacePropertyValues(space, spaceIndex, prop);
		const curLow = cleanValStr(rec.fields[prop]).toLowerCase();
		const listEl = pop.createDiv('bc-cs-qp-list');

		for (const val of known) {
			const active = val.toLowerCase() === curLow;
			const btn = listEl.createEl('button', { type: 'button', cls: 'bc-cs-qp-item' });
			btn.dataset.active = String(active);
			const l = btn.createSpan('bc-cs-qp-l');
			appendValueVisualLead(l, val, prop, space, spaceIndex);
			l.createSpan({ text: val, cls: 'bc-cs-qp-val' });
			if (active) createIcon(btn, 'check', 12, 'bc-cs-qp-ck');
			btn.onclick = () => {
				close();
				commitValue(val, true);
			};
		}

		const customIn = pop.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-w-full bc-cs-qp-in',
			placeholder: t('cs_quick_custom_ph'),
			value: '',
		});
		customIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				const v = customIn.value.trim();
				if (!v) return;
				close();
				commitValue(v, true);
			}
		});

		const foot = pop.createDiv('bc-cs-qp-foot');
		const clrBtn = foot.createEl('button', { type: 'button', text: t('cs_quick_clear'), cls: 'bc-btn bc-btn-ghost bc-mono' });
		clrBtn.onclick = () => {
			close();
			commitValue(undefined, false);
		};
		return;
	}

	// ── LIST MULTI-SELECT ──
	if (propType === 'list') {
		const known = collectSpacePropertyValues(space, spaceIndex, prop);
		const current = normalizeListValues(rec.fields[prop]);
		for (const c of current) {
			if (!known.some(k => k.toLowerCase() === c.toLowerCase())) known.unshift(c);
		}

		const listEl = pop.createDiv('bc-cs-qp-list');
		const redrawList = () => {
			const prevScrollTop = listEl.scrollTop;
			listEl.empty();
			const activeVals = normalizeListValues(rec.fields[prop]);
			const activeLow = new Set(activeVals.map(v => v.toLowerCase()));
			for (const val of known) {
				const checked = activeLow.has(val.toLowerCase());
				const btn = listEl.createEl('button', { type: 'button', cls: 'bc-cs-qp-item' });
				btn.dataset.active = String(checked);
				const l = btn.createSpan('bc-cs-qp-l');
				appendValueVisualLead(l, val, prop, space, spaceIndex);
				l.createSpan({ text: val, cls: 'bc-cs-qp-val' });
				createIcon(btn, checked ? 'check-square' : 'square', 13, 'bc-cs-qp-ck');
				btn.onclick = (e) => {
					e.stopPropagation();
					const curList = normalizeListValues(rec.fields[prop]);
					const nextList = checked
						? curList.filter(x => x.toLowerCase() !== val.toLowerCase())
						: [...curList, val];
					commitValue(nextList.length ? nextList : undefined, !checked);
					redrawList();
				};
			}
			listEl.scrollTop = prevScrollTop;
		};
		redrawList();

		const addIn = pop.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-w-full bc-cs-qp-in',
			placeholder: t('cs_quick_custom_ph'),
			value: '',
		});
		addIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				const v = addIn.value.trim();
				if (!v) return;
				const curList = normalizeListValues(rec.fields[prop]);
				if (!curList.some(x => x.toLowerCase() === v.toLowerCase())) {
					if (!known.some(k => k.toLowerCase() === v.toLowerCase())) known.unshift(v);
					commitValue([...curList, v], true);
					redrawList();
				}
				addIn.value = '';
			}
		});

		const foot = pop.createDiv('bc-cs-qp-foot');
		const clrBtn = foot.createEl('button', { type: 'button', text: t('cs_quick_clear'), cls: 'bc-btn bc-btn-ghost bc-mono' });
		clrBtn.onclick = () => {
			close();
			commitValue(undefined, false);
		};
		const doneBtn = foot.createEl('button', { type: 'button', text: t('done'), cls: 'bc-btn bc-btn-accent bc-mono' });
		doneBtn.onclick = () => close();
		return;
	}

	// ── NUMBER (RATING GRID OR STEPPER) ──
	if (propType === 'number') {
		const ratingCfg = getSpaceRatingConfig(space);
		const isRatingProp = Boolean(ratingCfg.field && ratingCfg.field === prop && ratingCfg.scale >= 1 && ratingCfg.scale <= 10);
		const curNum = toFiniteNumber(rec.fields[prop]);

		if (isRatingProp) {
			const scale = Math.round(ratingCfg.scale);
			const grid = pop.createDiv('bc-cs-qp-rate-grid');
			grid.style.setProperty('--bc-rate-cols', String(scale <= 5 ? scale : 5));
			for (let n = 1; n <= scale; n++) {
				const rBtn = grid.createEl('button', {
					type: 'button',
					text: String(n),
					cls: 'bc-cs-qp-rate-btn bc-mono',
				});
				rBtn.dataset.active = String(curNum === n);
				rBtn.onclick = () => {
					close();
					commitValue(n, true);
				};
			}
		}

		const stepRow = pop.createDiv('bc-cs-qp-stepper');
		const minusBtn = stepRow.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Decrease' } });
		createIcon(minusBtn, 'minus', 13);
		const numIn = stepRow.createEl('input', {
			type: 'number',
			cls: 'bc-input bc-mono bc-cs-qp-num',
			value: curNum !== null ? String(curNum) : '',
			placeholder: '0',
		});
		numIn.step = isRatingProp ? '0.5' : '1';
		const plusBtn = stepRow.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Increase' } });
		createIcon(plusBtn, 'plus', 13);

		const applyNum = (nextVal: number, closeAfter = false) => {
			const clamped = isRatingProp
				? Math.max(0, Math.min(ratingCfg.scale, Math.round(nextVal * 10) / 10))
				: Math.round(nextVal * 100) / 100;
			numIn.value = String(clamped);
			commitValue(clamped, true);
			if (closeAfter) close();
		};
		minusBtn.onclick = () => {
			const cur = toFiniteNumber(rec.fields[prop]) ?? 0;
			applyNum(isRatingProp ? Math.max(0, cur - 1) : cur - 1);
		};
		plusBtn.onclick = () => {
			const cur = toFiniteNumber(rec.fields[prop]) ?? 0;
			applyNum(cur + 1);
		};
		numIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				const parsed = toFiniteNumber(numIn.value);
				if (parsed !== null) applyNum(parsed, true);
				else { close(); commitValue(undefined, false); }
			}
		});
		numIn.addEventListener('change', () => {
			const parsed = toFiniteNumber(numIn.value);
			if (parsed !== null) applyNum(parsed);
			else commitValue(undefined, false);
		});

		const foot = pop.createDiv('bc-cs-qp-foot');
		const clrBtn = foot.createEl('button', { type: 'button', text: t('cs_quick_clear'), cls: 'bc-btn bc-btn-ghost bc-mono' });
		clrBtn.onclick = () => {
			close();
			commitValue(undefined, false);
		};
		const doneBtn = foot.createEl('button', { type: 'button', text: t('done'), cls: 'bc-btn bc-btn-accent bc-mono' });
		doneBtn.onclick = () => close();
		return;
	}

	// ── DATE PICKER + TODAY ──
	const dateIn = pop.createEl('input', {
		type: 'date',
		cls: 'bc-input bc-mono bc-w-full bc-cs-qp-date',
		value: normalizeDateInputValue(rec.fields[prop]),
	});
	dateIn.addEventListener('change', () => {
		const v = dateIn.value.trim();
		close();
		commitValue(v || undefined, Boolean(v));
	});

	const foot = pop.createDiv('bc-cs-qp-foot');
	const todayBtn = foot.createEl('button', { type: 'button', text: t('cs_quick_today'), cls: 'bc-btn bc-btn-accent bc-mono' });
	todayBtn.onclick = () => {
		close();
		commitValue(getLocalIsoToday(), true);
	};
	const clrBtn = foot.createEl('button', { type: 'button', text: t('cs_quick_clear'), cls: 'bc-btn bc-btn-ghost bc-mono' });
	clrBtn.onclick = () => {
		close();
		commitValue(undefined, false);
	};
}
