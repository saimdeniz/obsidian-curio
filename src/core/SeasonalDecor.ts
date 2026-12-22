import type { AmbientConfig, ResolvedSeasonTheme, SeasonDecorMode, SeasonTheme } from '../types';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Resolves `'auto'` into the active meteorological season from the calendar date. */
export function resolveEffectiveSeason(season: SeasonTheme | undefined, now: Date = new Date()): ResolvedSeasonTheme {
	if (!season || season === 'default') return 'default';
	if (season !== 'auto') return season;
	const month = now.getMonth() + 1; // 1..12
	if (month === 12 || month <= 2) return 'winter';
	if (month >= 3 && month <= 5) return 'spring';
	if (month >= 6 && month <= 8) return 'summer';
	return 'autumn';
}

export function resolveSeasonDecor(ambient?: AmbientConfig): SeasonDecorMode {
	const d = ambient?.decor;
	if (d === 'particles' || d === 'editorial' || d === 'festive') return d;
	return 'editorial';
}

function svgEl(doc: Document, tag: string, attrs: Record<string, string>): SVGElement {
	const el = doc.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) {
		el.setAttribute(k, v);
	}
	return el;
}

function makeSvg(doc: Document, viewBox: string, preserveAspectRatio?: string): SVGSVGElement {
	const svg = doc.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', viewBox);
	svg.setAttribute('fill', 'none');
	svg.setAttribute('aria-hidden', 'true');
	if (preserveAspectRatio) svg.setAttribute('preserveAspectRatio', preserveAspectRatio);
	return svg;
}

/** Draws a crisp 6-point crystalline snowflake centered at (cx, cy) with radius r. */
function appendCrystalFlake(
	doc: Document,
	parent: SVGElement,
	cx: number,
	cy: number,
	r: number,
	opacity: number,
	color = '#e6f6ff',
): void {
	const g = svgEl(doc, 'g', {
		transform: `translate(${cx} ${cy})`,
		stroke: color,
		'stroke-width': String(Math.max(0.9, r * 0.14)),
		'stroke-linecap': 'round',
		opacity: String(opacity),
	});
	for (let i = 0; i < 6; i++) {
		const a = (Math.PI / 3) * i;
		const cos = Math.cos(a);
		const sin = Math.sin(a);
		const x2 = (cos * r).toFixed(1);
		const y2 = (sin * r).toFixed(1);
		g.appendChild(svgEl(doc, 'line', { x1: '0', y1: '0', x2, y2 }));
		const mx = cos * r * 0.56;
		const my = sin * r * 0.56;
		const br = r * 0.34;
		for (const side of [-1, 1]) {
			const ba = a + side * 0.65;
			g.appendChild(svgEl(doc, 'line', {
				x1: mx.toFixed(1),
				y1: my.toFixed(1),
				x2: (mx + Math.cos(ba) * br).toFixed(1),
				y2: (my + Math.sin(ba) * br).toFixed(1),
			}));
		}
	}
	parent.appendChild(g);
}

/** Draws a stylized 5-petal sakura blossom centered at (cx, cy). */
function appendSakuraBloom(
	doc: Document,
	parent: SVGElement,
	cx: number,
	cy: number,
	r: number,
	petalColor = '#f9a8d4',
	opacity = 0.94,
): void {
	const g = svgEl(doc, 'g', { transform: `translate(${cx} ${cy})`, opacity: String(opacity) });
	for (let i = 0; i < 5; i++) {
		const deg = i * 72 - 18;
		g.appendChild(svgEl(doc, 'ellipse', {
			cx: '0',
			cy: String(-r * 0.62),
			rx: String(r * 0.42),
			ry: String(r * 0.64),
			transform: `rotate(${deg})`,
			fill: petalColor,
		}));
	}
	g.appendChild(svgEl(doc, 'circle', { cx: '0', cy: '0', r: String(r * 0.28), fill: '#fde047' }));
	parent.appendChild(g);
}

/** Appends bottom-edge seasonal trim and (in Festive mode) a panoramic sky motif onto `.bc-topbar`. */
export function appendTopBarSeasonalDecor(
	bar: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
): void {
	if (season === 'default' || decor === 'particles') return;
	const doc = bar.ownerDocument;
	const isFestive = decor === 'festive';

	// 1. Bottom-edge SVG trim (delicate in Editorial, layered fluffy drift in Festive)
	const trimHost = bar.createDiv('bc-topbar-season-trim');
	const trimSvg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
	if (season === 'winter') {
		if (isFestive) {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,10 Q95,2 195,9 T410,6 T630,10 T850,4 T1060,9 T1200,5 L1200,18 Z',
				fill: 'rgba(176,222,255,0.52)',
			}));
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,13 Q120,5 240,12 T500,10 T760,13 T1010,7 T1200,11 L1200,18 Z',
				fill: 'rgba(242,249,255,0.92)',
			}));
		} else {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,8 Q90,2 180,7 T380,6 T580,8 T780,4 T980,7 T1200,5 L1200,12 Z',
				fill: 'rgba(232,246,255,0.74)',
			}));
		}
	} else if (season === 'autumn') {
		if (isFestive) {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,11 Q150,4 310,11 T650,9 T970,11 T1200,8 L1200,18 Z',
				fill: 'rgba(232,126,58,0.44)',
			}));
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,14 Q180,9 360,14 T740,12 T1080,14 T1200,12 L1200,18 Z',
				fill: 'rgba(246,184,96,0.76)',
			}));
		} else {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,9 Q160,5 320,9 T640,8 T960,9 T1200,8 L1200,12 Z',
				fill: 'rgba(229,138,72,0.44)',
			}));
		}
	} else if (season === 'spring') {
		if (isFestive) {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,11 Q180,4 370,11 T760,9 T1100,11 T1200,9 L1200,18 Z',
				fill: 'rgba(244,114,182,0.36)',
			}));
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,14 Q210,8 420,14 T840,12 T1200,13 L1200,18 Z',
				fill: 'rgba(253,214,234,0.82)',
			}));
		} else {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,9 Q200,5 400,9 T800,8 T1200,9 L1200,12 Z',
				fill: 'rgba(244,143,177,0.42)',
			}));
		}
	} else {
		if (isFestive) {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,11 Q260,5 540,10 T1060,8 T1200,10 L1200,18 Z',
				fill: 'rgba(250,204,88,0.36)',
			}));
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,18 L0,14 Q300,9 600,13 T1200,12 L1200,18 Z',
				fill: 'rgba(254,232,148,0.74)',
			}));
		} else {
			trimSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,9 Q300,5 600,8 T1200,7 L1200,12 Z',
				fill: 'rgba(246,196,83,0.36)',
			}));
		}
	}
	trimHost.appendChild(trimSvg);

	if (!isFestive) return;

	// 2. Full-width panoramic Festive sky backdrop (sits behind tabs/icons, rich in open center-right sky)
	const skyHost = bar.createDiv('bc-topbar-festive-sky');
	const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
	if (season === 'winter') {
		// Soft aurora glow ribbon across upper sky
		sSvg.appendChild(svgEl(doc, 'path', {
			d: 'M420,4 Q620,26 840,10 T1200,18 L1200,0 L420,0 Z',
			fill: 'rgba(116, 212, 255, 0.14)',
		}));
		// Twinkling stars & distant snow dust
		const stars: [number, number, number, number][] = [
			[460, 12, 1.5, 0.72], [535, 24, 1.1, 0.55], [610, 9, 1.8, 0.8],
			[685, 22, 1.3, 0.62], [755, 13, 1.6, 0.75], [820, 8, 1.4, 0.68],
			[905, 16, 1.9, 0.85], [975, 10, 1.2, 0.6], [1055, 14, 1.5, 0.72],
		];
		for (const [cx, cy, r, op] of stars) {
			sSvg.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r), fill: '#e8f7ff', opacity: String(op) }));
		}
		// Crisp crystalline snowflakes in open middle-right sky
		appendCrystalFlake(doc, sSvg, 565, 20, 8.5, 0.68);
		appendCrystalFlake(doc, sSvg, 725, 18, 10, 0.78);
		appendCrystalFlake(doc, sSvg, 865, 26, 7.5, 0.64);
		appendCrystalFlake(doc, sSvg, 1030, 16, 9, 0.74);

		// Vibrant frosted pine trees positioned cleanly in open right-center sky (left of right utility icons)
		const drawPine = (cx: number, baseW: number, topY: number, mainFill: string, snowFill: string) => {
			const h = 48 - topY;
			sSvg.appendChild(svgEl(doc, 'path', {
				d: `M${cx - baseW / 2} 48 L${cx} ${topY + h * 0.34} L${cx + baseW / 2} 48 Z`,
				fill: mainFill,
			}));
			sSvg.appendChild(svgEl(doc, 'path', {
				d: `M${cx - baseW * 0.38} ${topY + h * 0.62} L${cx} ${topY + h * 0.14} L${cx + baseW * 0.38} ${topY + h * 0.62} Z`,
				fill: mainFill,
			}));
			sSvg.appendChild(svgEl(doc, 'path', {
				d: `M${cx - baseW * 0.28} ${topY + h * 0.36} L${cx} ${topY} L${cx + baseW * 0.28} ${topY + h * 0.36} Q${cx} ${topY + h * 0.42} ${cx - baseW * 0.28} ${topY + h * 0.36} Z`,
				fill: snowFill,
			}));
		};
		drawPine(918, 34, 16, '#225968', '#d8f0ff');
		drawPine(956, 48, 8, '#2b707d', '#f0f9ff');
		drawPine(992, 30, 20, '#1f4e5e', '#d6eeff');
		// Glowing star & tiny baubles on main pine
		sSvg.appendChild(svgEl(doc, 'circle', { cx: '956', cy: '7', r: '3.2', fill: '#fde047' }));
		sSvg.appendChild(svgEl(doc, 'circle', { cx: '949', cy: '28', r: '2.1', fill: '#f87171' }));
		sSvg.appendChild(svgEl(doc, 'circle', { cx: '964', cy: '32', r: '2.1', fill: '#60a5fa' }));
		sSvg.appendChild(svgEl(doc, 'circle', { cx: '955', cy: '39', r: '2.1', fill: '#fbbf24' }));
	} else if (season === 'autumn') {
		// Sweeping autumn branch across open right-center sky
		sSvg.appendChild(svgEl(doc, 'path', {
			d: 'M1050 2 C980 12 910 24 830 18 C770 14 715 24 660 16',
			stroke: '#9b5834',
			'stroke-width': '2.4',
			opacity: '0.82',
		}));
		const leaves: [number, number, number, number, number, string][] = [
			[980, 14, 11, 5.5, -24, '#e97d3a'],
			[942, 22, 9.5, 4.8, 22, '#d84a38'],
			[898, 17, 10.5, 5, -18, '#f0b243'],
			[848, 21, 9, 4.5, 28, '#e36e34'],
			[788, 16, 8.5, 4.2, -26, '#d4483a'],
			[725, 22, 9, 4.5, 16, '#efb64a'],
			[668, 16, 7.5, 3.8, -14, '#e5833e'],
		];
		for (const [cx, cy, rx, ry, rot, fill] of leaves) {
			sSvg.appendChild(svgEl(doc, 'ellipse', {
				cx: String(cx), cy: String(cy), rx: String(rx), ry: String(ry),
				transform: `rotate(${rot} ${cx} ${cy})`, fill, opacity: '0.92',
			}));
		}
		// Warm amber fairy-light bokeh dots
		for (const [cx, cy, r] of [[560, 16, 2.2], [620, 28, 1.8], [815, 34, 2], [1020, 26, 2.4]]) {
			sSvg.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r), fill: '#fde68a', opacity: '0.78' }));
		}
	} else if (season === 'spring') {
		// Overhanging Japanese sakura branch across open middle-right sky
		sSvg.appendChild(svgEl(doc, 'path', {
			d: 'M1060 3 C990 12 918 24 836 18 C772 13 704 26 638 14',
			stroke: '#7e5266',
			'stroke-width': '2.4',
			opacity: '0.88',
		}));
		appendSakuraBloom(doc, sSvg, 995, 13, 9.5, '#fbcfe8', 0.96);
		appendSakuraBloom(doc, sSvg, 945, 22, 8, '#f9a8d4', 0.92);
		appendSakuraBloom(doc, sSvg, 892, 16, 10, '#f472b6', 0.9);
		appendSakuraBloom(doc, sSvg, 832, 22, 8.5, '#fbcfe8', 0.94);
		appendSakuraBloom(doc, sSvg, 765, 16, 7.5, '#f9a8d4', 0.88);
		appendSakuraBloom(doc, sSvg, 692, 22, 8, '#fbcfe8', 0.9);
		appendSakuraBloom(doc, sSvg, 636, 14, 6.5, '#f472b6', 0.86);
		// Drifting petals
		for (const [cx, cy, rot] of [[555, 22, -25], [595, 12, 32], [730, 32, -18], [918, 34, 24]]) {
			sSvg.appendChild(svgEl(doc, 'ellipse', {
				cx: String(cx), cy: String(cy), rx: '4.2', ry: '2.2',
				transform: `rotate(${rot} ${cx} ${cy})`, fill: '#fbcfe8', opacity: '0.82',
			}));
		}
	} else {
		// Summer golden sunset orb + volumetric rays + sparkling bokeh
		sSvg.appendChild(svgEl(doc, 'circle', { cx: '975', cy: '14', r: '46', fill: 'rgba(253, 214, 92, 0.16)' }));
		sSvg.appendChild(svgEl(doc, 'circle', { cx: '975', cy: '14', r: '24', fill: 'rgba(254, 226, 120, 0.28)' }));
		sSvg.appendChild(svgEl(doc, 'circle', { cx: '975', cy: '14', r: '11', fill: 'rgba(254, 240, 168, 0.65)' }));
		sSvg.appendChild(svgEl(doc, 'path', {
			d: 'M975,14 L760,48 L840,48 Z',
			fill: 'rgba(254, 232, 138, 0.11)',
		}));
		sSvg.appendChild(svgEl(doc, 'path', {
			d: 'M975,14 L620,48 L700,48 Z',
			fill: 'rgba(254, 232, 138, 0.08)',
		}));
		for (const [cx, cy, r, op] of [[580, 18, 2.2, 0.6], [685, 14, 3, 0.55], [790, 26, 2.5, 0.68], [880, 18, 3.2, 0.65]]) {
			sSvg.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r), fill: '#fef08a', opacity: String(op) }));
		}
	}
	skyHost.appendChild(sSvg);
}

/** Appends a fluffy snow cap (Winter) or seasonal micro-accent along the top of the Space Switcher pill. */
export function appendFrostCap(
	host: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
): void {
	if (season === 'default' || decor === 'particles') return;
	if (season !== 'winter' && decor !== 'festive') return;
	const doc = host.ownerDocument;
	if (season === 'winter') {
		const cap = makeSvg(doc, '0 0 120 16', 'none');
		cap.setAttribute('class', 'bc-frost-cap');
		// Soft icy underside shadow
		cap.appendChild(svgEl(doc, 'path', {
			d: 'M3,12 C12,3 24,2 34,7 C44,1 60,1 70,6 C82,1 96,2 106,6 C112,4 117,7 118,12 C108,15 92,13 78,15 C60,13 40,15 24,14 C14,15 6,14 3,12 Z',
			fill: 'rgba(170, 218, 255, 0.68)',
		}));
		// Crisp billowy white snow crest
		cap.appendChild(svgEl(doc, 'path', {
			d: 'M2,10 C10,2 24,1 35,6 C45,0 62,0 72,5 C84,0 98,1 108,5 C113,3 118,6 118,10 C110,12 96,11 82,12 C64,10 42,12 24,11 C13,12 6,11 2,10 Z',
			fill: '#f4faff',
		}));
		host.appendChild(cap);
	} else {
		// Small festive micro-badge perched on top-right corner of Space Switcher for Autumn / Spring / Summer
		const badge = makeSvg(doc, '0 0 20 20');
		badge.setAttribute('class', 'bc-switcher-charm');
		if (season === 'autumn') {
			badge.appendChild(svgEl(doc, 'path', {
				d: 'M10 2 L12.2 7.2 L17.2 6 L14 10.8 L17 13.4 L11.4 13.8 L10 18 L8.6 13.8 L3 13.4 L6 10.8 L2.8 6 L7.8 7.2 Z',
				fill: '#f28c45',
			}));
		} else if (season === 'spring') {
			appendSakuraBloom(doc, badge, 10, 10, 7.5, '#fbcfe8', 0.96);
		} else {
			badge.appendChild(svgEl(doc, 'circle', { cx: '10', cy: '10', r: '4.5', fill: '#fde047' }));
			badge.appendChild(svgEl(doc, 'circle', { cx: '10', cy: '10', r: '7.5', fill: 'rgba(253, 224, 71, 0.34)' }));
		}
		host.appendChild(badge);
	}
}

/** Appends a Festive charm (Santa hat / maple leaf / sakura blossom / sun) onto Top Bar or Hero Avatar wrapper. */
export function appendAvatarSeasonalCharm(
	wrap: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
	variant: 'topbar' | 'hero' = 'topbar',
): void {
	if (season === 'default' || decor !== 'festive') return;
	const doc = wrap.ownerDocument;
	const charmHost = wrap.createSpan(variant === 'hero' ? 'bc-avatar-charm bc-hero-avatar-charm' : 'bc-avatar-charm');
	const svg = makeSvg(doc, '0 0 28 28');
	if (season === 'winter') {
		// Detailed fluffy Santa hat
		svg.appendChild(svgEl(doc, 'path', {
			d: 'M4 19 C6 7 17 3 24 9 C20 12 18 16 19 20 Z',
			fill: '#e13b4b',
		}));
		svg.appendChild(svgEl(doc, 'path', {
			d: 'M7 18 C9 10 16 7 21 10 C17 11 14 14 15 18 Z',
			fill: '#ff6473',
			opacity: '0.45',
		}));
		svg.appendChild(svgEl(doc, 'rect', { x: '2.5', y: '17.5', width: '18.5', height: '5', rx: '2.5', fill: '#f6faff' }));
		svg.appendChild(svgEl(doc, 'circle', { cx: '24', cy: '10', r: '3.2', fill: '#ffffff' }));
	} else if (season === 'autumn') {
		svg.appendChild(svgEl(doc, 'path', {
			d: 'M14 2.5 L17 10 L24 8.2 L19.5 15 L23.8 18.8 L15.8 19.4 L14 25 L12.2 19.4 L4.2 18.8 L8.5 15 L4 8.2 L11 10 Z',
			fill: '#f0863c',
		}));
		svg.appendChild(svgEl(doc, 'path', {
			d: 'M14 6 L14 22',
			stroke: '#ffe2a8',
			'stroke-width': '1.2',
			opacity: '0.65',
		}));
	} else if (season === 'spring') {
		appendSakuraBloom(doc, svg, 14, 14, 10.5, '#fbcfe8', 0.98);
		appendSakuraBloom(doc, svg, 22, 7, 4.5, '#f472b6', 0.94);
	} else {
		svg.appendChild(svgEl(doc, 'circle', { cx: '14', cy: '14', r: '6', fill: '#fbbf24' }));
		const rays = svgEl(doc, 'g', { stroke: '#fde047', 'stroke-width': '2.2', 'stroke-linecap': 'round' });
		for (let i = 0; i < 8; i++) {
			const a = (Math.PI / 4) * i;
			rays.appendChild(svgEl(doc, 'line', {
				x1: (14 + Math.cos(a) * 8.5).toFixed(1),
				y1: (14 + Math.sin(a) * 8.5).toFixed(1),
				x2: (14 + Math.cos(a) * 12).toFixed(1),
				y2: (14 + Math.sin(a) * 12).toFixed(1),
			}));
		}
		svg.appendChild(rays);
	}
	charmHost.appendChild(svg);
}

/**
 * Appends seasonal vignette, sculpted bottom snow/petal ridge, and (in Festive mode)
 * an overhanging top-left canopy (always visible, never colliding with user's right-side sticker!)
 * plus a rich bottom-right holiday scene (when no custom sticker is set) or subtle upper-right
 * star/snowflake scatter (when a custom sticker is active).
 */
export function appendBannerSeasonalDecor(
	banner: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
	hasCustomSticker: boolean,
): void {
	if (season === 'default' || decor === 'particles') return;
	const doc = banner.ownerDocument;
	const isFestive = decor === 'festive';

	banner.createDiv('bc-banner-season-tint');

	// Bottom edge ridge (delicate in Editorial, lush layered snowbank/drift in Festive)
	const ridgeHost = banner.createDiv('bc-banner-season-ridge');
	const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
	if (season === 'winter') {
		if (isFestive) {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,13 Q130,2 270,11 T560,7 T860,12 T1100,4 L1200,9 L1200,24 Z',
				fill: 'rgba(182, 224, 255, 0.56)',
			}));
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,16 Q160,6 320,15 T660,12 T960,16 T1200,11 L1200,24 Z',
				fill: 'rgba(242, 249, 255, 0.92)',
			}));
		} else {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,9 Q140,3 280,8 T560,7 T860,9 T1100,4 L1200,7 L1200,12 Z',
				fill: 'rgba(232,246,255,0.68)',
			}));
		}
	} else if (season === 'autumn') {
		if (isFestive) {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,15 Q190,6 390,14 T800,11 T1200,14 L1200,24 Z',
				fill: 'rgba(220, 114, 52, 0.45)',
			}));
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,18 Q220,12 450,18 T920,15 T1200,18 L1200,24 Z',
				fill: 'rgba(246, 178, 92, 0.72)',
			}));
		} else {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,10 Q200,6 420,9 T880,8 T1200,10 L1200,12 Z',
				fill: 'rgba(229,138,72,0.34)',
			}));
		}
	} else if (season === 'spring') {
		if (isFestive) {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,15 Q220,6 450,14 T920,10 T1200,14 L1200,24 Z',
				fill: 'rgba(244, 114, 182, 0.36)',
			}));
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,18 Q250,12 500,18 T980,15 T1200,17 L1200,24 Z',
				fill: 'rgba(253, 214, 236, 0.78)',
			}));
		} else {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,10 Q240,6 480,10 T960,8 T1200,10 L1200,12 Z',
				fill: 'rgba(244,143,177,0.34)',
			}));
		}
	} else {
		if (isFestive) {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,16 Q280,8 580,14 T1200,12 L1200,24 Z',
				fill: 'rgba(250, 204, 88, 0.36)',
			}));
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,24 L0,19 Q320,14 660,18 T1200,16 L1200,24 Z',
				fill: 'rgba(254, 234, 148, 0.68)',
			}));
		} else {
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,12 L0,10 Q320,6 640,9 T1200,8 L1200,12 Z',
				fill: 'rgba(246,196,83,0.30)',
			}));
		}
	}
	ridgeHost.appendChild(ridgeSvg);

	if (!isFestive) return;

	// Always-visible Top-Left Festive Canopy (never overlaps avatar or right-side custom sticker!)
	const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
	const tlSvg = makeSvg(doc, '0 0 280 120');
	if (season === 'winter') {
		// Frosted evergreen pine garland curving from top-left with hanging ornaments & snowflakes
		tlSvg.appendChild(svgEl(doc, 'path', {
			d: 'M0,0 L215,0 C165,24 102,38 0,48 Z',
			fill: '#1e4a5a',
			opacity: '0.88',
		}));
		tlSvg.appendChild(svgEl(doc, 'path', {
			d: 'M0,0 L165,0 C122,18 72,26 0,32 Z',
			fill: '#2c6f7e',
			opacity: '0.92',
		}));
		tlSvg.appendChild(svgEl(doc, 'path', {
			d: 'M0,0 L135,0 C98,11 54,16 0,18 Z',
			fill: '#eaf6ff',
			opacity: '0.85',
		}));
		// Hanging fairy-light strings & glowing baubles
		const drops: [number, number, number, string][] = [
			[44, 38, 5.5, '#f87171'],
			[98, 52, 6, '#fde047'],
			[152, 34, 5, '#60a5fa'],
		];
		for (const [x, y, r, color] of drops) {
			tlSvg.appendChild(svgEl(doc, 'line', {
				x1: String(x), y1: '10', x2: String(x), y2: String(y - r),
				stroke: 'rgba(220, 240, 255, 0.55)', 'stroke-width': '1.2',
			}));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: String(x), cy: String(y), r: String(r), fill: color }));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: String(x - r * 0.3), cy: String(y - r * 0.3), r: String(r * 0.28), fill: '#ffffff', opacity: '0.75' }));
		}
		// Large crisp crystalline snowflakes drifting from top-left
		appendCrystalFlake(doc, tlSvg, 212, 34, 15, 0.85);
		appendCrystalFlake(doc, tlSvg, 128, 86, 11, 0.72);
		appendCrystalFlake(doc, tlSvg, 254, 68, 9, 0.62);
	} else if (season === 'autumn') {
		tlSvg.appendChild(svgEl(doc, 'path', {
			d: 'M0,12 C62,22 128,42 198,28 C225,22 246,16 264,18',
			stroke: '#8a4c28',
			'stroke-width': '3.5',
			opacity: '0.88',
		}));
		const leaves: [number, number, number, number, number, string][] = [
			[48, 28, 17, 8.5, 24, '#e57635'],
			[98, 42, 15, 7.5, -22, '#cf4537'],
			[148, 34, 16, 8, 18, '#f0b144'],
			[198, 28, 13, 6.5, -28, '#e47c38'],
			[242, 22, 11, 5.5, 20, '#d84e3c'],
			[72, 62, 11, 5.5, 42, '#f2b84b'],
			[176, 60, 10, 5, -35, '#e26c34'],
		];
		for (const [cx, cy, rx, ry, rot, fill] of leaves) {
			tlSvg.appendChild(svgEl(doc, 'ellipse', {
				cx: String(cx), cy: String(cy), rx: String(rx), ry: String(ry),
				transform: `rotate(${rot} ${cx} ${cy})`, fill, opacity: '0.92',
			}));
		}
		for (const [cx, cy, r] of [[124, 24, 3], [218, 46, 2.5], [32, 58, 2.5]]) {
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r), fill: '#fde68a', opacity: '0.82' }));
		}
	} else if (season === 'spring') {
		// Lush overhanging Japanese sakura branch from top-left
		tlSvg.appendChild(svgEl(doc, 'path', {
			d: 'M0,16 C68,24 134,42 210,30 C236,26 254,18 270,22',
			stroke: '#6c4254',
			'stroke-width': '3.8',
			opacity: '0.9',
		}));
		tlSvg.appendChild(svgEl(doc, 'path', {
			d: 'M84,30 C112,48 134,62 162,66',
			stroke: '#6c4254',
			'stroke-width': '2.2',
			opacity: '0.82',
		}));
		appendSakuraBloom(doc, tlSvg, 44, 26, 15, '#fbcfe8', 0.96);
		appendSakuraBloom(doc, tlSvg, 96, 36, 13, '#f9a8d4', 0.95);
		appendSakuraBloom(doc, tlSvg, 154, 34, 16, '#f472b6', 0.92);
		appendSakuraBloom(doc, tlSvg, 212, 30, 13, '#fbcfe8', 0.94);
		appendSakuraBloom(doc, tlSvg, 256, 24, 10, '#f9a8d4', 0.9);
		appendSakuraBloom(doc, tlSvg, 138, 62, 11.5, '#fbcfe8', 0.92);
		appendSakuraBloom(doc, tlSvg, 178, 68, 9, '#f472b6', 0.88);
	} else {
		// Radiant warm golden sun rays & bokeh from top-left edge
		tlSvg.appendChild(svgEl(doc, 'circle', { cx: '26', cy: '18', r: '62', fill: 'rgba(253, 214, 92, 0.24)' }));
		tlSvg.appendChild(svgEl(doc, 'circle', { cx: '26', cy: '18', r: '32', fill: 'rgba(254, 232, 138, 0.42)' }));
		tlSvg.appendChild(svgEl(doc, 'circle', { cx: '112', cy: '52', r: '12', fill: 'rgba(254, 234, 156, 0.2)' }));
		tlSvg.appendChild(svgEl(doc, 'circle', { cx: '172', cy: '74', r: '7', fill: 'rgba(254, 240, 168, 0.34)' }));
	}
	topLeftHost.appendChild(tlSvg);

	// Upper-right balanced sparkle scatter when user has a custom right-side sticker (stays cleanly above sticker!)
	if (hasCustomSticker) {
		const topRightHost = banner.createDiv('bc-banner-festive-top-right');
		const trSvg = makeSvg(doc, '0 0 220 96');
		if (season === 'winter') {
			appendCrystalFlake(doc, trSvg, 172, 28, 14, 0.84);
			appendCrystalFlake(doc, trSvg, 116, 46, 10, 0.72);
			appendCrystalFlake(doc, trSvg, 64, 24, 8, 0.62);
			for (const [cx, cy, r] of [[194, 56, 2.2], [144, 18, 1.8], [90, 62, 1.6], [198, 14, 1.8]]) {
				trSvg.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r), fill: '#eaf6ff', opacity: '0.82' }));
			}
		} else if (season === 'autumn') {
			trSvg.appendChild(svgEl(doc, 'ellipse', { cx: '176', cy: '28', rx: '13', ry: '6.5', transform: 'rotate(-24 176 28)', fill: '#e97d3a', opacity: '0.88' }));
			trSvg.appendChild(svgEl(doc, 'ellipse', { cx: '128', cy: '44', rx: '10', ry: '5', transform: 'rotate(22 128 44)', fill: '#f0b243', opacity: '0.85' }));
			trSvg.appendChild(svgEl(doc, 'ellipse', { cx: '82', cy: '24', rx: '9', ry: '4.5', transform: 'rotate(-16 82 24)', fill: '#d84a38', opacity: '0.82' }));
		} else if (season === 'spring') {
			appendSakuraBloom(doc, trSvg, 176, 28, 12, '#fbcfe8', 0.92);
			appendSakuraBloom(doc, trSvg, 128, 48, 9, '#f9a8d4', 0.86);
			appendSakuraBloom(doc, trSvg, 82, 24, 8, '#f472b6', 0.82);
		} else {
			trSvg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '22', r: '42', fill: 'rgba(253, 214, 92, 0.24)' }));
			trSvg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '22', r: '18', fill: 'rgba(254, 240, 168, 0.56)' }));
		}
		topRightHost.appendChild(trSvg);
		return;
	}

	// Rich bottom-right holiday scene when no custom banner sticker is active
	const cornerHost = banner.createDiv('bc-banner-festive-corner');
	const cSvg = makeSvg(doc, '0 0 180 156');
	if (season === 'winter') {
		// Snowy hillock + lush multi-tier Christmas tree with snow boughs, glowing star & ornaments
		cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '108', cy: '154', rx: '72', ry: '18', fill: '#eaf6ff', opacity: '0.92' }));
		cSvg.appendChild(svgEl(doc, 'path', { d: 'M56 146 L108 66 L160 146 Z', fill: '#1f5a67' }));
		cSvg.appendChild(svgEl(doc, 'path', { d: 'M64 114 L108 44 L152 114 Z', fill: '#2a7582' }));
		cSvg.appendChild(svgEl(doc, 'path', { d: 'M74 84 L108 26 L142 84 Z', fill: '#358d99' }));
		// Thick snow caps on each tier
		cSvg.appendChild(svgEl(doc, 'path', { d: 'M77 78 Q108 92 139 78 L108 26 Z', fill: '#f2faff', opacity: '0.95' }));
		cSvg.appendChild(svgEl(doc, 'path', { d: 'M68 108 Q108 122 148 108 L138 92 Q108 104 78 92 Z', fill: '#dff1ff', opacity: '0.88' }));
		// Glowing star topper + ornaments
		cSvg.appendChild(svgEl(doc, 'circle', { cx: '108', cy: '21', r: '10', fill: 'rgba(253, 224, 71, 0.36)' }));
		cSvg.appendChild(svgEl(doc, 'circle', { cx: '108', cy: '21', r: '5', fill: '#fde047' }));
		const ornaments: [number, number, string][] = [
			[94, 88, '#f87171'], [122, 92, '#60a5fa'], [108, 102, '#fbbf24'],
			[84, 122, '#fbbf24'], [106, 126, '#f87171'], [130, 122, '#60a5fa'], [118, 138, '#a78bfa'],
		];
		for (const [cx, cy, fill] of ornaments) {
			cSvg.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: '3.6', fill }));
		}
		appendCrystalFlake(doc, cSvg, 42, 44, 11, 0.8);
	} else if (season === 'autumn') {
		cSvg.appendChild(svgEl(doc, 'path', { d: 'M180 20 C138 40 104 68 62 76', stroke: '#8a4c28', 'stroke-width': '4', opacity: '0.88' }));
		cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '136', cy: '48', rx: '18', ry: '9', transform: 'rotate(-28 136 48)', fill: '#e97d3a' }));
		cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '100', cy: '66', rx: '16', ry: '8', transform: 'rotate(20 100 66)', fill: '#d84a38' }));
		cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '72', cy: '76', rx: '13', ry: '6.5', transform: 'rotate(-18 72 76)', fill: '#f0b243' }));
	} else if (season === 'spring') {
		cSvg.appendChild(svgEl(doc, 'path', { d: 'M180 28 C134 46 98 66 52 70', stroke: '#6c4254', 'stroke-width': '4', opacity: '0.9' }));
		appendSakuraBloom(doc, cSvg, 136, 48, 16, '#fbcfe8', 0.96);
		appendSakuraBloom(doc, cSvg, 96, 64, 14, '#f472b6', 0.92);
		appendSakuraBloom(doc, cSvg, 56, 70, 12, '#f9a8d4', 0.94);
	} else {
		cSvg.appendChild(svgEl(doc, 'circle', { cx: '136', cy: '40', r: '48', fill: 'rgba(253, 214, 92, 0.24)' }));
		cSvg.appendChild(svgEl(doc, 'circle', { cx: '136', cy: '40', r: '22', fill: 'rgba(254, 240, 168, 0.62)' }));
	}
	cornerHost.appendChild(cSvg);
}
