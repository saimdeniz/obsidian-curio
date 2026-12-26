import type {
	CoverSlotConfig,
	CoverSlotPosition,
	CoverStudioConfig,
	PropertyDescriptor,
	PropertyType,
	SpaceConfig,
	VaultRecord,
} from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import {
	computeCoverProgress,
	contrastInkForHex,
	FILLABLE_LUCIDE_ICONS,
	getValueStyle,
	isTransparentColor,
	normalizeCoverBadgeSize,
	normalizeCoverMultiValueStyle,
	resolveActiveBoolBg,
	resolveCoverLogo,
	resolveCoverSlotValues,
	sliceMultiValuesForStudio,
	type ResolvedCoverSlotValues,
} from '../core/CoverStudio';
import { FormulaEngine } from '../core/FormulaEngine';
import { formatRecordCellValue, resolvePropertyFormat } from '../core/NumberFormat';
import { HEX_COLOR_RE, isWritableFrontmatterKey } from '../core/utils';
import { createIcon } from './primitives/Icon';
import { handleCoverBadgeInteraction } from './CoverBadgeActions';

function createBadgeHost(
	host: HTMLElement,
	cls: string,
	tooltip: string,
	onClick?: (anchor: HTMLElement) => void,
	text?: string,
): HTMLElement {
	if (onClick) {
		const btn = host.createEl('button', {
			type: 'button',
			cls: `${cls} bc-cs-interactive`,
			text,
			attr: { title: tooltip, 'aria-label': tooltip },
		});
		btn.addEventListener('click', (e) => {
			e.stopPropagation();
			e.preventDefault();
			onClick(btn);
		});
		return btn;
	}
	return host.createSpan({ cls, text, attr: { title: tooltip } });
}

function applyTransparentBadge(el: HTMLElement): void {
	el.classList.add('is-transparent-bg');
	el.dataset.transparent = 'true';
}

function renderMiniVisualToken(
	parent: HTMLElement,
	val: string,
	slot: CoverSlotConfig,
	studio: CoverStudioConfig,
	spaceIndex: SpaceIndex,
	compactGrid = false,
): boolean {
	const lower = val.trim().toLowerCase();
	const scoped = getValueStyle(studio, slot.property, val);
	const rawColor = scoped?.color ?? studio.valueColors?.[lower] ?? slot.color;
	const isTrans = isTransparentColor(rawColor);
	const validCustom = !isTrans && rawColor && HEX_COLOR_RE.test(rawColor) ? rawColor : null;
	const resolved = slot.mode !== 'text' ? resolveCoverLogo(val, studio, spaceIndex, slot.property) : null;

	const item = parent.createSpan(compactGrid ? 'bc-cs-mv-cell' : 'bc-cs-mv-item');
	if (resolved?.kind === 'image') {
		if (isTrans) applyTransparentBadge(item);
		else if (validCustom) item.style.setProperty('--bc-logo-bg', validCustom);
		item.classList.add('is-img');
		item.createEl('img', {
			cls: 'bc-cs-mv-img',
			attr: { loading: 'lazy', decoding: 'async', alt: resolved.label, src: resolved.src },
		});
		return true;
	}

	const activeIcon = resolved?.kind === 'icon' ? resolved.icon : (slot.mode !== 'text' ? (slot.icon?.trim() || '') : '');
	if (activeIcon) {
		item.classList.add('is-ico');
		if (isTrans) applyTransparentBadge(item);
		else if (validCustom) item.style.color = validCustom;
		createIcon(item, activeIcon, compactGrid ? 9 : 11);
		return true;
	}

	if (resolved?.kind === 'badge') {
		item.classList.add('is-abbr', 'bc-mono');
		if (isTrans) {
			applyTransparentBadge(item);
		} else {
			const bg = validCustom ?? resolved.def.color;
			item.style.setProperty('--bc-brand-bg', bg);
			item.style.setProperty('--bc-brand-ink', contrastInkForHex(bg));
		}
		item.setText(compactGrid ? resolved.def.abbr.slice(0, 2) : resolved.def.abbr);
		return true;
	}

	if (slot.mode === 'logo') {
		item.remove();
		return false;
	}

	item.classList.add('is-txt', 'bc-mono');
	if (isTrans) {
		applyTransparentBadge(item);
	} else if (validCustom) {
		item.style.setProperty('--bc-brand-bg', validCustom);
		item.style.setProperty('--bc-brand-ink', contrastInkForHex(validCustom));
		item.classList.add('has-custom-bg');
	}
	const shortTxt = compactGrid
		? val.slice(0, 2).toUpperCase()
		: (val.length > 10 ? `${val.slice(0, 9)}…` : val);
	item.setText(shortTxt);
	return true;
}

function renderSlotBadge(
	host: HTMLElement,
	val: string,
	isBool: boolean,
	slot: CoverSlotConfig,
	studio: CoverStudioConfig,
	spaceIndex: SpaceIndex,
	onClick?: (anchor: HTMLElement) => void,
	pulse?: boolean,
	counterOverflow = 0,
	fullTooltip?: string,
): void {
	const lower = val.trim().toLowerCase();
	const scoped = getValueStyle(studio, slot.property, val);
	if (scoped?.hidden) return;

	const rawColor = scoped?.color ?? studio.valueColors?.[lower] ?? slot.color;
	const isTrans = isTransparentColor(rawColor);
	const validCustom = !isTrans && rawColor && HEX_COLOR_RE.test(rawColor) ? rawColor : null;
	const resolved = slot.mode !== 'text' ? resolveCoverLogo(val, studio, spaceIndex, slot.property) : null;
	const fallbackIcon = slot.icon?.trim() || (isBool && lower === 'true' ? 'check' : '');
	const displayLabel = isBool && lower === 'true'
		? slot.property
		: (val.length > 16 ? `${val.slice(0, 15)}…` : val);
	const tooltip = fullTooltip ?? `${slot.property}: ${val}`;
	const pulseCls = pulse ? ' bc-cs-pop-anim' : '';
	const counterCls = counterOverflow > 0 ? ' bc-has-mv-counter' : '';
	const isInteractive = Boolean(onClick);
	const isBoolTrue = isBool && lower === 'true';

	const attachCounterSup = (pill: HTMLElement) => {
		if (counterOverflow > 0) {
			pill.createSpan({ text: `+${counterOverflow}`, cls: 'bc-cs-mv-sup bc-mono' });
		}
	};

	// Mode: Icon + Text (combines image/icon + label inside one crisp editorial pill)
	if (slot.mode === 'icon_text') {
		const activeIconName = resolved?.kind === 'icon' ? resolved.icon : fallbackIcon;
		const fillCls = isInteractive && isBoolTrue && FILLABLE_LUCIDE_ICONS.has(activeIconName) ? ' is-icon-filled' : '';
		const activeCls = isInteractive && isBoolTrue && !isTrans ? ' is-bool-active' : '';
		const pill = createBadgeHost(host, `bc-cs-text-pill bc-cs-ico-txt-pill bc-mono${activeCls}${fillCls}${counterCls}${pulseCls}`, tooltip, onClick);
		if (isTrans) {
			applyTransparentBadge(pill);
		} else if (isInteractive && isBoolTrue) {
			const bg = resolveActiveBoolBg(activeIconName, validCustom);
			pill.style.setProperty('--bc-inter-active-bg', bg);
			pill.style.setProperty('--bc-inter-active-ink', contrastInkForHex(bg));
		} else if (validCustom) {
			pill.style.setProperty('--bc-brand-bg', validCustom);
			pill.style.setProperty('--bc-brand-ink', contrastInkForHex(validCustom));
			pill.classList.add('has-custom-bg');
		}
		if (resolved?.kind === 'image') {
			pill.createEl('img', {
				cls: 'bc-cs-inline-logo',
				attr: { loading: 'lazy', decoding: 'async', alt: resolved.label, src: resolved.src },
			});
		} else if (resolved?.kind === 'icon') {
			createIcon(pill, resolved.icon, isInteractive ? 13 : 11, 'bc-cs-inline-ico');
		} else if (fallbackIcon) {
			createIcon(pill, fallbackIcon, isInteractive ? 13 : 11, 'bc-cs-inline-ico');
		}
		pill.createSpan({ text: displayLabel });
		attachCounterSup(pill);
		return;
	}

	// Uploaded image logo (Auto or Icon/Logo mode)
	if (resolved?.kind === 'image') {
		const pill = createBadgeHost(host, `bc-cs-logo-pill bc-cs-has-img${counterCls}${pulseCls}`, tooltip, onClick);
		if (isTrans) applyTransparentBadge(pill);
		else if (validCustom) pill.style.setProperty('--bc-logo-bg', validCustom);
		const frame = pill.createSpan('bc-cs-logo-frame');
		frame.createEl('img', {
			cls: 'bc-cs-logo-img',
			attr: { loading: 'lazy', decoding: 'async', alt: resolved.label, src: resolved.src },
		});
		attachCounterSup(pill);
		return;
	}

	// Lucide icon (value-scoped icon OR slot-level icon, e.g. favorite -> heart!)
	const activeIcon = resolved?.kind === 'icon' ? resolved.icon : (slot.mode !== 'text' ? fallbackIcon : '');
	if (activeIcon) {
		const fillCls = isInteractive && isBoolTrue && FILLABLE_LUCIDE_ICONS.has(activeIcon) ? ' is-icon-filled' : '';
		const activeCls = isInteractive && isBoolTrue && !isTrans ? ' is-bool-active' : '';
		const pill = createBadgeHost(host, `bc-cs-logo-pill bc-cs-icon-pill${activeCls}${fillCls}${counterCls}${pulseCls}`, tooltip, onClick);
		if (isTrans) {
			applyTransparentBadge(pill);
		} else if (isInteractive && isBoolTrue) {
			const bg = resolveActiveBoolBg(activeIcon, validCustom);
			pill.style.setProperty('--bc-inter-active-bg', bg);
			pill.style.setProperty('--bc-inter-active-ink', contrastInkForHex(bg));
		} else if (validCustom) {
			pill.style.setProperty('--bc-logo-bg', validCustom);
			pill.style.setProperty('--bc-brand-ink', contrastInkForHex(validCustom));
		}
		createIcon(pill, activeIcon, isInteractive ? 15 : 12);
		attachCounterSup(pill);
		return;
	}

	// Legacy built-in monogram badge
	if (resolved?.kind === 'badge') {
		const pill = createBadgeHost(host, `bc-cs-brand-pill bc-mono${counterCls}${pulseCls}`, tooltip, onClick, resolved.def.abbr);
		if (isTrans) {
			applyTransparentBadge(pill);
		} else {
			const bg = validCustom ?? resolved.def.color;
			pill.style.setProperty('--bc-brand-bg', bg);
			pill.style.setProperty('--bc-brand-ink', contrastInkForHex(bg));
		}
		attachCounterSup(pill);
		return;
	}

	if (slot.mode === 'logo') return;

	const textPill = createBadgeHost(host, `bc-cs-text-pill bc-mono${counterCls}${pulseCls}`, tooltip, onClick, displayLabel);
	if (isTrans) {
		applyTransparentBadge(textPill);
	} else if (validCustom) {
		textPill.style.setProperty('--bc-brand-bg', validCustom);
		textPill.style.setProperty('--bc-brand-ink', contrastInkForHex(validCustom));
		textPill.classList.add('has-custom-bg');
	}
	attachCounterSup(textPill);
}

function renderMultiValueBadge(
	host: HTMLElement,
	resolvedVals: ResolvedCoverSlotValues,
	slot: CoverSlotConfig,
	studio: CoverStudioConfig,
	spaceIndex: SpaceIndex,
	onClick?: (anchor: HTMLElement) => void,
	pulse?: boolean,
): void {
	const style = normalizeCoverMultiValueStyle(studio.multiValueStyle);
	const tooltip = `${slot.property}: ${resolvedVals.all.join(', ')}`;
	const pulseCls = pulse ? ' bc-cs-pop-anim' : '';

	// Mode C: Counter (+N) -> single full-clarity primary badge + superscript +N counter
	if (style === 'counter') {
		renderSlotBadge(
			host,
			resolvedVals.visible[0],
			false,
			slot,
			studio,
			spaceIndex,
			onClick,
			pulse,
			resolvedVals.overflowCount,
			tooltip,
		);
		return;
	}

	const allVisibleTransparent = resolvedVals.visible.length > 0 && resolvedVals.visible.every((v) => {
		const sc = getValueStyle(studio, slot.property, v);
		const rc = sc?.color ?? studio.valueColors?.[v.trim().toLowerCase()] ?? slot.color;
		return isTransparentColor(rc);
	});

	// Mode B: 2x2 Mosaic Grid inside ONE single badge
	if (style === 'grid') {
		const badge = createBadgeHost(host, `bc-cs-mv-grid${pulseCls}`, tooltip, onClick);
		if (allVisibleTransparent) applyTransparentBadge(badge);
		const totalCells = resolvedVals.visible.length + (resolvedVals.overflowCount > 0 ? 1 : 0);
		badge.dataset.cells = String(Math.min(4, Math.max(2, totalCells)));
		let rendered = 0;
		for (const v of resolvedVals.visible) {
			if (renderMiniVisualToken(badge, v, slot, studio, spaceIndex, true)) rendered++;
		}
		if (resolvedVals.overflowCount > 0) {
			badge.createSpan({ text: `+${resolvedVals.overflowCount}`, cls: 'bc-cs-mv-cell is-more bc-mono' });
			rendered++;
		}
		if (rendered === 0) badge.remove();
		return;
	}

	// Mode A (Default): Unified Capsule Pill containing horizontal mini visuals + optional +N
	const capsule = createBadgeHost(host, `bc-cs-mv-capsule${pulseCls}`, tooltip, onClick);
	if (allVisibleTransparent) applyTransparentBadge(capsule);
	let rendered = 0;
	for (const v of resolvedVals.visible) {
		if (renderMiniVisualToken(capsule, v, slot, studio, spaceIndex, false)) rendered++;
	}
	if (resolvedVals.overflowCount > 0) {
		capsule.createSpan({ text: `+${resolvedVals.overflowCount}`, cls: 'bc-cs-mv-more bc-mono' });
		rendered++;
	}
	if (rendered === 0) capsule.remove();
}

function renderGhostInteractiveBadge(
	host: HTMLElement,
	slot: CoverSlotConfig,
	propType: PropertyType,
	onClick: (anchor: HTMLElement) => void,
): void {
	const tooltip = `${slot.property}`;
	const iconName = slot.icon?.trim()
		|| (propType === 'boolean' ? 'star' : propType === 'date' ? 'calendar' : propType === 'number' ? 'hash' : 'plus');

	if (propType === 'boolean' || slot.mode === 'logo') {
		const pill = createBadgeHost(host, 'bc-cs-logo-pill bc-cs-icon-pill bc-cs-ghost-pill', tooltip, onClick);
		createIcon(pill, iconName, 15);
		return;
	}

	const pill = createBadgeHost(host, 'bc-cs-text-pill bc-cs-ico-txt-pill bc-cs-ghost-pill bc-mono', tooltip, onClick);
	createIcon(pill, iconName, 12, 'bc-cs-inline-ico');
	const shortLabel = slot.property.length > 10 ? `${slot.property.slice(0, 9)}…` : slot.property;
	pill.createSpan({ text: shortLabel });
}

function rerenderCoverOverlays(
	mediaEl: HTMLElement,
	rec: VaultRecord,
	space: SpaceConfig,
	spaceIndex: SpaceIndex,
	pulseSlotProp?: string,
): void {
	mediaEl.querySelectorAll(':scope > .bc-cs-corner, :scope > .bc-cs-prog-wrap').forEach(el => el.remove());
	renderCoverStudioOverlays(mediaEl, rec, space, spaceIndex, undefined, pulseSlotProp);
}

/** Renders configured Cover Studio multi-badge corner slots (Row or Column) and bottom progress bar onto a cover media wrapper. */
export function renderCoverStudioOverlays(
	mediaEl: HTMLElement,
	rec: VaultRecord | null,
	space: SpaceConfig,
	spaceIndex: SpaceIndex,
	previewOverrides?: Record<string, { vals: string[]; isBool?: boolean } | string[]>,
	pulseSlotProp?: string,
	previewInteractive = false,
): void {
	const studio = space.coverStudio;
	if (!studio) return;

	const slots = studio.slots ?? [];
	const byPos = new Map<CoverSlotPosition, CoverSlotConfig[]>();
	for (const s of slots) {
		if (!s.property?.trim()) continue;
		const list = byPos.get(s.position);
		if (list) list.push(s);
		else byPos.set(s.position, [s]);
	}

	mediaEl.classList.add('bc-cs-host');
	mediaEl.dataset.csSize = normalizeCoverBadgeSize(studio.badgeSize);

	let propByKey: Map<string, PropertyDescriptor> | null = null;
	const hasAnyInteractiveSlot = Boolean((rec || previewInteractive) && slots.some(s => s.interactive));
	if (hasAnyInteractiveSlot) {
		propByKey = spaceIndex.getSchemaMap(space);
	}
	mediaEl.classList.toggle('has-cs-interactive', hasAnyInteractiveSlot);

	const prog = rec ? computeCoverProgress(rec, space) : null;
	const hasProg = Boolean(prog || (previewOverrides && studio.progress?.enabled));

	for (const [pos, posSlots] of byPos.entries()) {
		const dir = studio.cornerLayouts?.[pos] ?? 'column';
		const corner = mediaEl.createDiv(`bc-cs-corner bc-cs-pos-${pos}${hasProg && pos.startsWith('bottom') ? ' has-prog' : ''}`);
		corner.dataset.dir = dir;
		for (const slot of posSlots) {
			const desc = propByKey?.get(slot.property);
			const rawFieldVal = rec?.fields[slot.property];
			const inferredType: PropertyType = typeof rawFieldVal === 'boolean'
				? 'boolean'
				: typeof rawFieldVal === 'number'
					? 'number'
					: Array.isArray(rawFieldVal)
						? 'list'
						: 'text';
			const propType: PropertyType = Array.isArray(rawFieldVal)
				? 'list'
				: (desc?.type ?? inferredType);
			const isWritableSlot = isWritableFrontmatterKey(slot.property)
				&& desc?.kind !== 'formula'
				&& desc?.kind !== 'file'
				&& desc?.kind !== 'addon';
			const isInteractive = Boolean((rec || previewInteractive) && slot.interactive && isWritableSlot);

			let resolvedVals: ResolvedCoverSlotValues = { all: [], visible: [], overflowCount: 0, isBool: propType === 'boolean' };
			if (rec) {
				const raw = FormulaEngine.getRecordValue(rec, slot.property, space.formulas);
				const fmtCfg = resolvePropertyFormat(space, slot.property);
				resolvedVals = resolveCoverSlotValues(raw, slot, studio, (v) => formatRecordCellValue(v, fmtCfg));
				if (propType === 'boolean') resolvedVals.isBool = true;
			} else if (previewOverrides?.[slot.property]) {
				const ov = previewOverrides[slot.property];
				if (Array.isArray(ov)) {
					resolvedVals = sliceMultiValuesForStudio(ov, slot, studio);
				} else if (ov.isBool) {
					resolvedVals = { all: ov.vals, visible: ov.vals, overflowCount: 0, isBool: true };
				} else {
					resolvedVals = sliceMultiValuesForStudio(ov.vals, slot, studio);
				}
			}

			const onClick = isInteractive
				? (rec
					? (anchor: HTMLElement) => {
						handleCoverBadgeInteraction({
							anchor,
							mediaEl,
							rec,
							space,
							spaceIndex,
							slot,
							propType,
							onRefresh: (pulseProp) => rerenderCoverOverlays(mediaEl, rec, space, spaceIndex, pulseProp),
						});
					}
					: () => { /* WYSIWYG preview interactive styling only */ })
				: undefined;

			if (resolvedVals.all.length === 0 && onClick && rec) {
				renderGhostInteractiveBadge(corner, slot, propType, onClick);
			} else if (resolvedVals.all.length > 1 && !resolvedVals.isBool) {
				const shouldPulse = Boolean(pulseSlotProp && pulseSlotProp === slot.property);
				renderMultiValueBadge(corner, resolvedVals, slot, studio, spaceIndex, onClick, shouldPulse);
			} else if (resolvedVals.visible.length === 1) {
				const shouldPulse = Boolean(pulseSlotProp && pulseSlotProp === slot.property);
				renderSlotBadge(corner, resolvedVals.visible[0], resolvedVals.isBool, slot, studio, spaceIndex, onClick, shouldPulse);
			}
		}
		if (!corner.childElementCount) corner.remove();
	}

	if (prog) {
		const barWrap = mediaEl.createDiv({
			cls: 'bc-cs-prog-wrap',
			attr: { title: `${prog.label} (${prog.pct}%)` },
		});
		const track = barWrap.createDiv('bc-cs-prog-track');
		const fill = track.createDiv('bc-cs-prog-fill');
		fill.style.setProperty('--bc-prog-pct', `${prog.pct}%`);
		if (studio.progress?.showLabel) {
			barWrap.createSpan({ text: `${prog.pct}%`, cls: 'bc-cs-prog-lbl bc-mono' });
		}
	}
}

/** Renders a clean horizontal progress readout strip inside the Side Inspector Hero. */
export function renderInspectorCoverProgress(parent: HTMLElement, rec: VaultRecord, space: SpaceConfig): void {
	const prog = computeCoverProgress(rec, space);
	if (!prog) return;
	const cfg = space.coverStudio?.progress;
	const row = parent.createDiv('bc-insp-prog');
	const head = row.createDiv('bc-insp-prog-head bc-mono');
	head.createSpan({ text: `${cfg?.currentProperty ?? ''} / ${cfg?.totalProperty ?? ''}`, cls: 'bc-insp-prog-k' });
	head.createSpan({ text: `${prog.label} · ${prog.pct}%`, cls: 'bc-insp-prog-v' });
	const track = row.createDiv('bc-insp-prog-track');
	const fill = track.createDiv('bc-insp-prog-fill');
	fill.style.setProperty('--bc-prog-pct', `${prog.pct}%`);
}
