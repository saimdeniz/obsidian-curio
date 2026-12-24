import { deriveAccentPalette } from '../../core/ColorEngine';
import type { ThemeMode } from '../../types';
import { t } from '../../i18n';

export interface HsvColor {
	h: number; // 0..360
	s: number; // 0..100
	v: number; // 0..100
}

/** Parses `#rgb` or `#rrggbb` into exact HSV (0..360, 0..100, 0..100) matching the 2D SV plane. */
export function hexToHsv(raw: string): HsvColor | null {
	let clean = raw.trim().replace(/^#/, '');
	if (clean.length === 3) {
		clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
	}
	if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;

	const r = parseInt(clean.slice(0, 2), 16) / 255;
	const g = parseInt(clean.slice(2, 4), 16) / 255;
	const b = parseInt(clean.slice(4, 6), 16) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const d = max - min;

	let h = 0;
	if (d > 0) {
		if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
		else if (max === g) h = ((b - r) / d + 2) * 60;
		else h = ((r - g) / d + 4) * 60;
	}
	const s = max === 0 ? 0 : (d / max) * 100;
	const v = max * 100;
	return { h: Math.round(h) % 360, s: Math.round(s), v: Math.round(v) };
}

/** Converts exact HSV (0..360, 0..100, 0..100) to `#rrggbb`, reaching true #000000, #ffffff, and vivid hues. */
export function hsvToHex(hDeg: number, sPct: number, vPct: number): string {
	const h = ((hDeg % 360) + 360) % 360;
	const s = Math.max(0, Math.min(100, sPct)) / 100;
	const v = Math.max(0, Math.min(100, vPct)) / 100;

	const c = v * s;
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
	const m = v - c;

	let rp: number;
	let gp: number;
	let bp: number;
	if (h < 60) { rp = c; gp = x; bp = 0; }
	else if (h < 120) { rp = x; gp = c; bp = 0; }
	else if (h < 180) { rp = 0; gp = c; bp = x; }
	else if (h < 240) { rp = 0; gp = x; bp = c; }
	else if (h < 300) { rp = x; gp = 0; bp = c; }
	else { rp = c; gp = 0; bp = x; }

	const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
	return `#${toHex(rp)}${toHex(gp)}${toHex(bp)}`;
}

/**
 * Custom 2D Editorial Color Picker (True HSV Saturation/Value plane + Hue rail + Hex input).
 * Strictly zero native Win32 <input type="color"> chrome.
 * Top-left = #FFFFFF, Top-right = pure hue, Bottom edge = #000000.
 */
export function createEditorialColorPicker(params: {
	parent: HTMLElement;
	hex: string;
	themeMode: ThemeMode;
	onLiveChange: (hex: string) => void;
	onCommit: (hex: string) => void | Promise<void>;
}): HTMLElement {
	const { parent, themeMode, onLiveChange, onCommit } = params;
	const initial = hexToHsv(params.hex) ?? { h: 11, s: 78, v: 78 };
	let curH = initial.h;
	let curS = initial.s;
	let curV = initial.v;

	const wrap = parent.createDiv('bc-color-picker');
	const left = wrap.createDiv();

	const svPlane = left.createDiv('bc-sv-plane');
	const svCursor = svPlane.createDiv('bc-sv-cursor');

	const hueRail = left.createDiv('bc-hue-rail');
	const hueThumb = hueRail.createDiv('bc-hue-thumb');

	// Right: live derived ramp + Hex input
	const right = wrap.createDiv('bc-ramp-preview');
	const rampTop = right.createDiv();
	const rampLabel = rampTop.createDiv({ text: t('set_derived_ramp'), cls: 'bc-mono' });
	rampLabel.classList.add('bc-s-130');

	const swatchesEl = rampTop.createDiv('bc-ramp-swatches');
	const swatches: HTMLElement[] = [];
	for (let i = 0; i < 5; i++) {
		swatches.push(swatchesEl.createDiv('bc-ramp-swatch'));
	}

	const hexRow = right.createDiv();
	hexRow.classList.add('bc-s-86');

	const activeSwatch = hexRow.createSpan();
	activeSwatch.classList.add('bc-s-131');

	const hexInput = hexRow.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono',
		attr: { maxlength: '7' },
	});
	hexInput.classList.add('bc-flex-1');

	const syncVisuals = (notifyLive: boolean) => {
		const hex = hsvToHex(curH, curS, curV);
		const derived = deriveAccentPalette(hex, themeMode);
		svPlane.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${curH}, 100%, 50%))`;
		svCursor.style.left = `${curS}%`;
		svCursor.style.top = `${100 - curV}%`;
		hueThumb.style.left = `${(curH / 360) * 100}%`;
		activeSwatch.style.background = hex;
		hexInput.value = hex.toUpperCase();

		const rampColors = ['var(--bc-heat-0)', derived.heat1, derived.heat2, derived.heat3, derived.heat4];
		swatches.forEach((sEl, idx) => { sEl.style.background = rampColors[idx]; });
		if (notifyLive) onLiveChange(hex);
	};

	let activeCleanup: (() => void) | null = null;

	const pickSV = (clientX: number, clientY: number) => {
		const rect = svPlane.getBoundingClientRect();
		const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
		const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
		curS = Math.round(x * 100);
		curV = Math.round((1 - y) * 100);
		syncVisuals(true);
	};

	const pickHue = (clientX: number) => {
		const rect = hueRail.getBoundingClientRect();
		const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
		curH = Math.round(x * 360) % 360;
		syncVisuals(true);
	};

	const startDrag = (onDrag: (ev: MouseEvent) => void) => {
		activeCleanup?.();
		const doc = wrap.ownerDocument;
		const win = doc.defaultView;

		let finished = false;
		const cleanup = (commit: boolean) => {
			if (finished) return;
			finished = true;
			doc.removeEventListener('mousemove', onMove);
			doc.removeEventListener('mouseup', onUp);
			win?.removeEventListener('blur', onBlur);
			if (activeCleanup === cancelCleanup) activeCleanup = null;
			if (commit && wrap.isConnected) {
				void onCommit(hsvToHex(curH, curS, curV));
			}
		};
		const cancelCleanup = () => cleanup(false);

		const onMove = (ev: MouseEvent) => {
			if (!wrap.isConnected) {
				cleanup(false);
				return;
			}
			onDrag(ev);
		};
		const onUp = () => cleanup(true);
		const onBlur = () => cleanup(true);

		activeCleanup = cancelCleanup;
		doc.addEventListener('mousemove', onMove);
		doc.addEventListener('mouseup', onUp);
		win?.addEventListener('blur', onBlur);
	};

	svPlane.addEventListener('mousedown', (e) => {
		e.preventDefault();
		pickSV(e.clientX, e.clientY);
		startDrag((ev) => pickSV(ev.clientX, ev.clientY));
	});

	hueRail.addEventListener('mousedown', (e) => {
		e.preventDefault();
		pickHue(e.clientX);
		startDrag((ev) => pickHue(ev.clientX));
	});

	hexInput.addEventListener('change', () => {
		const parsed = hexToHsv(hexInput.value.trim());
		if (parsed) {
			// Preserve current hue when entering grayscale/black/white so the 2D plane doesn't snap to red
			if (parsed.s > 0 && parsed.v > 0) curH = parsed.h;
			curS = parsed.s;
			curV = parsed.v;
			syncVisuals(true);
			void onCommit(hsvToHex(curH, curS, curV));
		} else {
			syncVisuals(false);
		}
	});

	syncVisuals(false);
	return wrap;
}
