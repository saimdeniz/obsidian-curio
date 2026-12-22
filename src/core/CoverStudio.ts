import type {
	CoverLogoPackId,
	CoverSlotConfig,
	CoverSlotPosition,
	CoverStudioConfig,
	CoverValueStyle,
	PropertyDescriptor,
	PropertyType,
	SpaceConfig,
	VaultRecord,
} from '../types';
import type { SpaceIndex } from './SpaceIndex';
import { FormulaEngine } from './FormulaEngine';
import { toFiniteNumber } from './DateUtils';
import { resolvePropertyFormat } from './NumberFormat';
import { formatRecordCellValue } from '../views/records/RecordsRenderer';
import { createIcon } from '../ui/primitives/Icon';
import { handleCoverBadgeInteraction } from './CoverBadgeActions';
import { HEX_COLOR_RE, isWritableFrontmatterKey, stripWikilinkSyntax } from './utils';

export interface BuiltinLogoDef {
	id: string;
	pack: CoverLogoPackId;
	label: string;
	abbr: string;
	color: string;
	aliases: string[];
}

/**
 * Opt-in built-in logo badge packs (zero domain hardcoding: only active when the user
 * enables a pack or maps a value in Settings → Spaces → Cover & Shelf).
 * Rendered via crisp SVG/monogram vector badges (zero external network fetches, zero innerHTML).
 */
export const BUILTIN_LOGO_PACKS: BuiltinLogoDef[] = [
	// Gaming Pack
	{ id: 'steam', pack: 'gaming', label: 'Steam', abbr: 'STM', color: '#1b2838', aliases: ['steam'] },
	{ id: 'epic', pack: 'gaming', label: 'Epic Games', abbr: 'EPIC', color: '#2a2a2e', aliases: ['epic', 'epic games', 'epicgames', 'egs'] },
	{ id: 'gog', pack: 'gaming', label: 'GOG', abbr: 'GOG', color: '#6b3fa0', aliases: ['gog', 'gog.com', 'gog galaxy'] },
	{ id: 'ps5', pack: 'gaming', label: 'PlayStation 5', abbr: 'PS5', color: '#00439c', aliases: ['ps5', 'playstation 5', 'playstation', 'psn', 'ps4', 'playstation 4', 'ps3', 'ps2', 'ps1', 'vita', 'psp'] },
	{ id: 'xbox', pack: 'gaming', label: 'Xbox', abbr: 'XBX', color: '#107c10', aliases: ['xbox', 'xbox series x', 'xbox series s', 'xbox series x|s', 'xbox one', 'xbox 360', 'game pass', 'xbox game pass', 'pc game pass'] },
	{ id: 'switch', pack: 'gaming', label: 'Nintendo Switch', abbr: 'NSW', color: '#e60012', aliases: ['switch', 'nintendo switch', 'nintendo', 'nintendo switch 2', '3ds', 'wii u', 'wii', 'nds', 'gba'] },
	{ id: 'pc', pack: 'gaming', label: 'PC', abbr: 'PC', color: '#3b4d61', aliases: ['pc', 'pc (microsoft windows)', 'windows', 'microsoft windows', 'linux', 'mac', 'macos'] },
	{ id: 'ubisoft', pack: 'gaming', label: 'Ubisoft', abbr: 'UBI', color: '#0070ff', aliases: ['ubisoft', 'ubisoft connect', 'ubisoft+', 'uplay'] },
	{ id: 'ea', pack: 'gaming', label: 'EA', abbr: 'EA', color: '#ff4747', aliases: ['ea', 'ea app', 'ea play', 'origin', 'electronic arts'] },
	{ id: 'itch', pack: 'gaming', label: 'itch.io', abbr: 'ITCH', color: '#fa5c5c', aliases: ['itch', 'itch.io'] },
	{ id: 'battlenet', pack: 'gaming', label: 'Battle.net', abbr: 'BNET', color: '#009ae4', aliases: ['battle.net', 'battlenet', 'blizzard'] },
	{ id: 'humble', pack: 'gaming', label: 'Humble', abbr: 'HMB', color: '#cc2929', aliases: ['humble', 'humble bundle', 'humble choice'] },
	{ id: 'primegaming', pack: 'gaming', label: 'Prime Gaming', abbr: 'PRM', color: '#5c16c5', aliases: ['prime gaming', 'amazon games', 'amazon'] },

	// Streaming & Media Pack
	{ id: 'netflix', pack: 'streaming', label: 'Netflix', abbr: 'N', color: '#e50914', aliases: ['netflix'] },
	{ id: 'hbo', pack: 'streaming', label: 'HBO / Max', abbr: 'MAX', color: '#002be7', aliases: ['hbo', 'hbo max', 'max'] },
	{ id: 'disney', pack: 'streaming', label: 'Disney+', abbr: 'D+', color: '#113ccf', aliases: ['disney', 'disney+', 'disney plus'] },
	{ id: 'prime', pack: 'streaming', label: 'Prime Video', abbr: 'PRV', color: '#00a8e1', aliases: ['prime video', 'amazon prime', 'amazon prime video'] },
	{ id: 'appletv', pack: 'streaming', label: 'Apple TV+', abbr: 'TV+', color: '#1d1d1f', aliases: ['apple tv', 'apple tv+', 'appletv'] },
	{ id: 'crunchyroll', pack: 'streaming', label: 'Crunchyroll', abbr: 'CR', color: '#f47521', aliases: ['crunchyroll'] },
	{ id: 'hulu', pack: 'streaming', label: 'Hulu', abbr: 'HULU', color: '#1ce783', aliases: ['hulu'] },
	{ id: 'paramount', pack: 'streaming', label: 'Paramount+', abbr: 'P+', color: '#0064ff', aliases: ['paramount', 'paramount+'] },
	{ id: 'youtube', pack: 'streaming', label: 'YouTube', abbr: 'YT', color: '#ff0000', aliases: ['youtube', 'yt'] },
	{ id: 'audible', pack: 'streaming', label: 'Audible', abbr: 'AUD', color: '#f7991c', aliases: ['audible'] },
	{ id: 'kindle', pack: 'streaming', label: 'Kindle', abbr: 'KND', color: '#1e73be', aliases: ['kindle', 'kindle unlimited'] },
	{ id: 'spotify', pack: 'streaming', label: 'Spotify', abbr: 'SPT', color: '#1db954', aliases: ['spotify'] },
	{ id: 'mubi', pack: 'streaming', label: 'MUBI', abbr: 'MUBI', color: '#1e22aa', aliases: ['mubi'] },
];

const BUILTIN_BY_ID = new Map<string, BuiltinLogoDef>(BUILTIN_LOGO_PACKS.map(d => [d.id, d]));

export type ResolvedCoverLogo =
	| { kind: 'image'; src: string; label: string }
	| { kind: 'icon'; icon: string; label: string }
	| { kind: 'badge'; def: BuiltinLogoDef; label: string };

export function makeValueStyleKey(property: string, value: string): string {
	return `${property.trim().toLowerCase()}::${value.trim().toLowerCase()}`;
}

/** Looks up the property-scoped value style (if configured). */
export function getValueStyle(
	studio: CoverStudioConfig | undefined,
	property: string | undefined,
	rawVal: string,
): CoverValueStyle | undefined {
	if (!studio?.valueStyles || !property) return undefined;
	return studio.valueStyles[makeValueStyleKey(property, rawVal)];
}

/** Resolves a property value into a property-scoped Lucide icon / uploaded image, or legacy custom/pack mapping. */
export function resolveCoverLogo(
	rawVal: string,
	studio: CoverStudioConfig | undefined,
	spaceIndex: SpaceIndex,
	property?: string,
): ResolvedCoverLogo | null {
	if (!studio) return null;
	const clean = rawVal.trim();
	if (!clean) return null;
	const lower = clean.toLowerCase();

	// 1. Property-scoped Value Visual (v2 primary system)
	const scoped = getValueStyle(studio, property, clean);
	if (scoped) {
		if (scoped.image?.trim()) {
			const src = spaceIndex.resolveImageSrc(scoped.image.trim());
			if (src) return { kind: 'image', src, label: clean };
		}
		if (scoped.icon?.trim()) {
			return { kind: 'icon', icon: scoped.icon.trim(), label: clean };
		}
		// If the user explicitly saved a scoped entry with neither image nor icon (Text Only),
		// do NOT resurrect legacy mappings for this property+value.
		if (scoped.image === '' && scoped.icon === '') return null;
	}

	// 2. Legacy explicit global mapping (backwards compatibility)
	const mapped = studio.logoMappings?.[lower];
	if (mapped) {
		if (mapped.startsWith('pack:')) {
			const def = BUILTIN_BY_ID.get(mapped.slice(5));
			if (def) return { kind: 'badge', def, label: clean };
		} else if (mapped.startsWith('lucide:')) {
			const ic = mapped.slice(7).trim();
			if (ic) return { kind: 'icon', icon: ic, label: clean };
		} else {
			const src = spaceIndex.resolveImageSrc(mapped);
			if (src) return { kind: 'image', src, label: clean };
		}
	}

	// 3. Legacy enabled built-in packs (backwards compatibility only)
	const enabledPacks = studio.enabledLogoPacks;
	if (!enabledPacks?.length) return null;
	const packSet = new Set(enabledPacks);

	for (const def of BUILTIN_LOGO_PACKS) {
		if (!packSet.has(def.pack)) continue;
		if (def.aliases.includes(lower)) return { kind: 'badge', def, label: clean };
	}
	for (const def of BUILTIN_LOGO_PACKS) {
		if (!packSet.has(def.pack)) continue;
		if (def.aliases.some(a => a.length >= 3 && lower.includes(a))) {
			return { kind: 'badge', def, label: clean };
		}
	}
	return null;
}

const HEX_RE = HEX_COLOR_RE;

const FILLABLE_LUCIDE_ICONS = new Set([
	'heart', 'star', 'bookmark', 'flame', 'zap', 'flag', 'pin',
	'bell', 'trophy', 'crown', 'award', 'gem', 'thumbs-up', 'shield', 'circle',
]);

function resolveActiveBoolBg(iconName: string, validCustom: string | null): string {
	if (validCustom) return validCustom;
	if (iconName === 'heart') return '#e11d48';
	if (iconName === 'star' || iconName === 'bookmark' || iconName === 'crown' || iconName === 'trophy' || iconName === 'award' || iconName === 'flame' || iconName === 'zap') {
		return '#d97706';
	}
	if (iconName === 'check' || iconName === 'check-circle' || iconName === 'check-circle-2') {
		return '#16a34a';
	}
	return '#6366f1';
}

/** Computes readable foreground text (#fff or #141418) for any hex background color. */
export function contrastInkForHex(hex: string): string {
	if (!HEX_RE.test(hex)) return '#ffffff';
	const r = parseInt(hex.slice(1, 3), 16);
	const g = parseInt(hex.slice(3, 5), 16);
	const b = parseInt(hex.slice(5, 7), 16);
	const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
	return lum > 0.64 ? '#141418' : '#ffffff';
}

/** Resolves a brand/value accent color, readable ink & optional uploaded logo / Lucide icon for Shelf spines & boxes. */
export function resolveStripeBrand(
	rawVal: string,
	studio: CoverStudioConfig | undefined,
	spaceIndex: SpaceIndex,
	property?: string,
): { color: string; ink: string; logo: ResolvedCoverLogo | null; short: string } {
	const logo = resolveCoverLogo(rawVal, studio, spaceIndex, property);
	const lower = rawVal.trim().toLowerCase();
	const scoped = getValueStyle(studio, property, rawVal);
	const customColor = scoped?.color ?? studio?.valueColors?.[lower];
	const validCustom = customColor && HEX_RE.test(customColor) ? customColor : null;

	if (logo?.kind === 'badge') {
		const color = validCustom ?? logo.def.color;
		return { color, ink: contrastInkForHex(color), logo, short: logo.def.abbr };
	}
	if (validCustom) {
		return { color: validCustom, ink: contrastInkForHex(validCustom), logo, short: rawVal.slice(0, 4).toUpperCase() };
	}
	const matchedBuiltin = BUILTIN_LOGO_PACKS.find(
		d => d.aliases.includes(lower) || d.aliases.some(a => a.length >= 3 && lower.includes(a)),
	);
	if (matchedBuiltin) {
		const color = matchedBuiltin.color;
		return { color, ink: contrastInkForHex(color), logo, short: matchedBuiltin.abbr };
	}
	// Deterministic muted editorial color fallback from string hash
	const PALETTE = ['#3b5998', '#2c6e49', '#8a3b4f', '#5a4a78', '#8c5a2b', '#2f6670', '#6b4c3b'];
	let h = 0;
	for (let i = 0; i < rawVal.length; i++) h = (h * 31 + rawVal.charCodeAt(i)) | 0;
	const color = PALETTE[Math.abs(h) % PALETTE.length];
	return { color, ink: contrastInkForHex(color), logo, short: rawVal.slice(0, 4).toUpperCase() };
}

export interface ComputedCoverProgress {
	current: number;
	total: number;
	pct: number;
	label: string;
}

/** Computes a zero-hardcoding 0–100% progress bar from two configured numeric properties. */
export function computeCoverProgress(rec: VaultRecord, space: SpaceConfig): ComputedCoverProgress | null {
	const cfg = space.coverStudio?.progress;
	if (!cfg?.enabled || !cfg.currentProperty || !cfg.totalProperty) return null;

	const rawCur = FormulaEngine.getRecordValue(rec, cfg.currentProperty, space.formulas);
	const rawTot = FormulaEngine.getRecordValue(rec, cfg.totalProperty, space.formulas);
	const cur = toFiniteNumber(rawCur);
	const tot = toFiniteNumber(rawTot);
	if (cur === null || tot === null || tot <= 0) return null;

	const pct = Math.max(0, Math.min(100, Math.round((cur / tot) * 100)));
	const curStr = Number.isInteger(cur) ? String(cur) : cur.toFixed(1);
	const totStr = Number.isInteger(tot) ? String(tot) : tot.toFixed(1);
	return { current: cur, total: tot, pct, label: `${curStr} / ${totStr}` };
}

function extractSlotValues(rec: VaultRecord, space: SpaceConfig, slot: CoverSlotConfig): { vals: string[]; isBool: boolean } {
	const raw = FormulaEngine.getRecordValue(rec, slot.property, space.formulas);
	if (raw === null || raw === undefined) return { vals: [], isBool: false };
	if (typeof raw === 'boolean') {
		if (slot.onlyWhenTrue !== false) return { vals: raw ? ['true'] : [], isBool: true };
		return { vals: [raw ? 'true' : 'false'], isBool: true };
	}
	if (Array.isArray(raw)) {
		return {
			vals: raw
				.map(v => stripWikilinkSyntax(String(v ?? '')))
				.filter(Boolean)
				.slice(0, 3),
			isBool: false,
		};
	}
	const fmt = formatRecordCellValue(raw, resolvePropertyFormat(space, slot.property));
	if (!fmt || fmt === '—') return { vals: [], isBool: false };
	return { vals: [fmt], isBool: false };
}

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

function renderSlotBadge(
	host: HTMLElement,
	val: string,
	isBool: boolean,
	slot: CoverSlotConfig,
	studio: CoverStudioConfig,
	spaceIndex: SpaceIndex,
	onClick?: (anchor: HTMLElement) => void,
	pulse?: boolean,
): void {
	const lower = val.trim().toLowerCase();
	const scoped = getValueStyle(studio, slot.property, val);
	if (scoped?.hidden) return;

	const rawColor = scoped?.color ?? studio.valueColors?.[lower] ?? slot.color;
	const validCustom = rawColor && HEX_RE.test(rawColor) ? rawColor : null;
	const resolved = slot.mode !== 'text' ? resolveCoverLogo(val, studio, spaceIndex, slot.property) : null;
	const fallbackIcon = slot.icon?.trim() || (isBool && lower === 'true' ? 'check' : '');
	const displayLabel = isBool && lower === 'true'
		? slot.property
		: (val.length > 16 ? `${val.slice(0, 15)}…` : val);
	const tooltip = `${slot.property}: ${val}`;
	const pulseCls = pulse ? ' bc-cs-pop-anim' : '';
	const isInteractive = Boolean(onClick);
	const isBoolTrue = isBool && lower === 'true';

	// Mode: Icon + Text (combines image/icon + label inside one crisp editorial pill)
	if (slot.mode === 'icon_text') {
		const activeIconName = resolved?.kind === 'icon' ? resolved.icon : fallbackIcon;
		const fillCls = isInteractive && isBoolTrue && FILLABLE_LUCIDE_ICONS.has(activeIconName) ? ' is-icon-filled' : '';
		const activeCls = isInteractive && isBoolTrue ? ' is-bool-active' : '';
		const pill = createBadgeHost(host, `bc-cs-text-pill bc-cs-ico-txt-pill bc-mono${activeCls}${fillCls}${pulseCls}`, tooltip, onClick);
		if (isInteractive && isBoolTrue) {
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
		return;
	}

	// Uploaded image logo (Auto or Icon/Logo mode)
	if (resolved?.kind === 'image') {
		const pill = createBadgeHost(host, `bc-cs-logo-pill${pulseCls}`, tooltip, onClick);
		if (validCustom) pill.style.setProperty('--bc-logo-bg', validCustom);
		pill.createEl('img', {
			cls: 'bc-cs-logo-img',
			attr: { loading: 'lazy', decoding: 'async', alt: resolved.label, src: resolved.src },
		});
		return;
	}

	// Lucide icon (value-scoped icon OR slot-level icon, e.g. favorite -> heart!)
	const activeIcon = resolved?.kind === 'icon' ? resolved.icon : (slot.mode !== 'text' ? fallbackIcon : '');
	if (activeIcon) {
		const fillCls = isInteractive && isBoolTrue && FILLABLE_LUCIDE_ICONS.has(activeIcon) ? ' is-icon-filled' : '';
		const activeCls = isInteractive && isBoolTrue ? ' is-bool-active' : '';
		const pill = createBadgeHost(host, `bc-cs-logo-pill bc-cs-icon-pill${activeCls}${fillCls}${pulseCls}`, tooltip, onClick);
		if (isInteractive && isBoolTrue) {
			const bg = resolveActiveBoolBg(activeIcon, validCustom);
			pill.style.setProperty('--bc-inter-active-bg', bg);
			pill.style.setProperty('--bc-inter-active-ink', contrastInkForHex(bg));
		} else if (validCustom) {
			pill.style.setProperty('--bc-logo-bg', validCustom);
			pill.style.setProperty('--bc-brand-ink', contrastInkForHex(validCustom));
		}
		createIcon(pill, activeIcon, isInteractive ? 15 : 12);
		return;
	}

	// Legacy built-in monogram badge
	if (resolved?.kind === 'badge') {
		const bg = validCustom ?? resolved.def.color;
		const pill = createBadgeHost(host, `bc-cs-brand-pill bc-mono${pulseCls}`, tooltip, onClick, resolved.def.abbr);
		pill.style.setProperty('--bc-brand-bg', bg);
		pill.style.setProperty('--bc-brand-ink', contrastInkForHex(bg));
		return;
	}

	if (slot.mode === 'logo') return;

	const textPill = createBadgeHost(host, `bc-cs-text-pill bc-mono${pulseCls}`, tooltip, onClick, displayLabel);
	if (validCustom) {
		textPill.style.setProperty('--bc-brand-bg', validCustom);
		textPill.style.setProperty('--bc-brand-ink', contrastInkForHex(validCustom));
		textPill.classList.add('has-custom-bg');
	}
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

	let propByKey: Map<string, PropertyDescriptor> | null = null;
	const hasAnyInteractiveSlot = Boolean(rec && slots.some(s => s.interactive));
	if (hasAnyInteractiveSlot) {
		propByKey = new Map(spaceIndex.getSchema(space).map(p => [p.key, p]));
	}
	mediaEl.classList.toggle('has-cs-interactive', hasAnyInteractiveSlot);

	const prog = rec ? computeCoverProgress(rec, space) : null;
	const hasProg = Boolean(prog || (previewOverrides && studio.progress?.enabled));

	for (const [pos, posSlots] of byPos.entries()) {
		const dir = studio.cornerLayouts?.[pos] ?? 'column';
		const corner = mediaEl.createDiv(`bc-cs-corner bc-cs-pos-${pos}${hasProg && pos.startsWith('bottom') ? ' has-prog' : ''}`);
		corner.dataset.dir = dir;
		for (const slot of posSlots) {
			let vals: string[] = [];
			let isBool = false;
			const desc = propByKey?.get(slot.property);
			const rawFieldVal = rec?.fields[slot.property];
			const inferredType: PropertyType = typeof rawFieldVal === 'boolean'
				? 'boolean'
				: typeof rawFieldVal === 'number'
					? 'number'
					: Array.isArray(rawFieldVal)
						? 'list'
						: 'text';
			const propType: PropertyType = desc?.type ?? inferredType;
			const isWritableSlot = isWritableFrontmatterKey(slot.property)
				&& desc?.kind !== 'formula'
				&& desc?.kind !== 'file'
				&& desc?.kind !== 'addon';
			const isInteractive = Boolean(rec && slot.interactive && isWritableSlot);

			if (rec) {
				const extracted = extractSlotValues(rec, space, slot);
				vals = extracted.vals;
				isBool = extracted.isBool || propType === 'boolean';
			} else if (previewOverrides?.[slot.property]) {
				const ov = previewOverrides[slot.property];
				if (Array.isArray(ov)) {
					vals = ov;
				} else {
					vals = ov.vals;
					isBool = Boolean(ov.isBool);
				}
			}

			const onClick = isInteractive && rec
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
				: undefined;

			if (vals.length === 0 && onClick) {
				renderGhostInteractiveBadge(corner, slot, propType, onClick);
			} else {
				const shouldPulse = Boolean(pulseSlotProp && pulseSlotProp === slot.property);
				for (const v of vals) {
					renderSlotBadge(corner, v, isBool, slot, studio, spaceIndex, onClick, shouldPulse);
				}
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
