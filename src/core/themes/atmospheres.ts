import {
	appendCrescentMoon,
	appendLinearGlowDef,
	appendLinearGrad,
	appendRadialGlowDef,
	appendSakuraBloom,
	makeSvg,
	nextSvgId,
	svgEl,
	type AtmosphereThemeDefinition,
} from './types';

// ── Sakura ──────────────────────────────────────────────────────────────────

const sakuraTheme: AtmosphereThemeDefinition = {
	id: 'sakura',
	group: 'atmosphere',
	labelKey: 'set_season_sakura',
	subtitleKey: 'set_season_sakura_sub',
	showTopBarSkyInEditorial: true,
	particles: { preset: 'sakura', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			if (isFestive) {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,11 Q180,4 370,11 T760,9 T1100,11 T1200,9 L1200,18 Z',
					fill: 'rgba(244,114,182,0.36)',
				}));
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,14 Q210,8 420,14 T840,12 T1200,13 L1200,18 Z',
					fill: 'rgba(253,214,234,0.82)',
				}));
			} else {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,12 L0,9 Q200,5 400,9 T800,8 T1200,9 L1200,12 Z',
					fill: 'rgba(244,114,182,0.48)',
				}));
			}
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
			sSvg.appendChild(svgEl(doc, 'path', {
				d: 'M1080 2 C1000 15 924 23 836 17 C768 12 710 23 644 18',
				stroke: '#613347',
				'stroke-width': '2.8',
				'stroke-linecap': 'round',
				opacity: '0.88',
			}));
			sSvg.appendChild(svgEl(doc, 'path', {
				d: 'M928 19 C906 30 882 37 858 41',
				stroke: '#613347',
				'stroke-width': '2',
				'stroke-linecap': 'round',
				opacity: '0.8',
			}));
			const clusters: [number, number, number, string, number][] = [
				[994, 14, 9, '#f472b6', 0.88],
				[968, 22, 7.5, '#f9a8d4', 0.92],
				[934, 17, 8.5, '#fbcfe8', 0.94],
				[882, 34, 7, '#f9a8d4', 0.88],
				[836, 18, 8, '#f472b6', 0.84],
				[770, 18, 7, '#fbcfe8', 0.9],
				[700, 20, 6, '#f9a8d4', 0.84],
			];
			for (const [cx, cy, r, fill, op] of clusters) {
				sSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill, opacity: String(op),
				}));
			}
			for (const [cx, cy, rot] of [[605, 30, -24], [658, 34, 20], [748, 32, -16], [820, 36, 26]]) {
				sSvg.appendChild(svgEl(doc, 'ellipse', {
					cx: String(cx), cy: String(cy), rx: '4.5', ry: '2.2',
					transform: `rotate(${rot} ${cx} ${cy})`, fill: '#f472b6', opacity: '0.78',
				}));
			}
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			mSvg.appendChild(svgEl(doc, 'path', {
				d: 'M336 4 C300 15 266 21 222 17',
				stroke: '#613347', 'stroke-width': '2.5', 'stroke-linecap': 'round', fill: 'none', opacity: '0.88',
			}));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '302', cy: '15', r: '7.5', fill: '#f472b6', opacity: '0.85' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '284', cy: '21', r: '6', fill: '#f9a8d4' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '260', cy: '17', r: '7', fill: '#fbcfe8' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '236', cy: '18', r: '5.8', fill: '#f472b6', opacity: '0.8' }));
			mSvg.appendChild(svgEl(doc, 'ellipse', {
				cx: '206', cy: '33', rx: '3.8', ry: '1.9',
				transform: 'rotate(-24 206 33)', fill: '#f472b6', opacity: '0.8',
			}));
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			appendSakuraBloom(doc, badge, 10, 10, 7.5, '#f472b6', 0.96);
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
			appendSakuraBloom(doc, svg, 14, 14, 10.5, '#f9a8d4', 0.98);
			appendSakuraBloom(doc, svg, 22, 7, 4.5, '#f472b6', 0.94);
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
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
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
			tlSvg.appendChild(svgEl(doc, 'path', {
				d: 'M0,16 C68,24 134,42 210,30 C236,26 254,18 270,22',
				stroke: '#5b3243',
				'stroke-width': '3.8',
				opacity: '0.9',
			}));
			tlSvg.appendChild(svgEl(doc, 'path', {
				d: 'M84,30 C112,48 134,62 162,66',
				stroke: '#5b3243',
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
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				appendSakuraBloom(doc, trSvg, 176, 28, 12, '#fbcfe8', 0.92);
				appendSakuraBloom(doc, trSvg, 128, 48, 9, '#f9a8d4', 0.86);
				appendSakuraBloom(doc, trSvg, 82, 24, 8, '#f472b6', 0.82);
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'path', {
				d: 'M180 28 C134 46 98 66 52 70',
				stroke: '#5b3243', 'stroke-width': '4', opacity: '0.9',
			}));
			appendSakuraBloom(doc, cSvg, 136, 48, 16, '#fbcfe8', 0.96);
			appendSakuraBloom(doc, cSvg, 96, 64, 14, '#f472b6', 0.92);
			appendSakuraBloom(doc, cSvg, 56, 70, 12, '#f9a8d4', 0.94);
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const glowId = nextSvgId('bc-fc-sak-glow');
			appendRadialGlowDef(doc, defs, glowId, [
				['0%', 'bc-sc-stop-glow', '#f472b6', '0.26'],
				['55%', 'bc-sc-stop-glow', '#f472b6', '0.10'],
				['100%', 'bc-sc-stop-glow', '#f472b6', '0'],
			]);
			svg.appendChild(svgEl(doc, 'circle', { cx: '960', cy: '420', r: '260', fill: `url(#${glowId})` }));

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,578 Q300,524 640,564 T1200,536 L1200,680 L0,680 Z',
				fill: '#321b2d',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M0,618 Q360,574 740,608 T1200,584 L1200,680 L0,680 Z',
				fill: '#241321',
			}));

			const tree = svgEl(doc, 'g', {});
			const branches: [string, string][] = [
				['M1065,680 C1058,595 1044,536 1014,474 C984,412 948,378 896,356', '14'],
				['M1022,504 C984,476 936,462 878,468', '8'],
				['M1044,548 C1086,512 1126,490 1178,476', '7.5'],
				['M982,422 C994,382 1022,354 1068,334', '6.5'],
				['M936,376 C902,348 866,342 824,352', '5'],
			];
			for (const [d, sw] of branches) {
				tree.appendChild(svgEl(doc, 'path', {
					class: 'bc-sc-trunk',
					d, stroke: '#2a1522', 'stroke-width': sw, 'stroke-linecap': 'round',
				}));
			}
			const canopy: [number, number, number, string, string, number][] = [
				[842, 356, 42, 'bc-sc-b1', '#f472b6', 0.62],
				[892, 340, 56, 'bc-sc-b2', '#f9a8d4', 0.72],
				[956, 332, 64, 'bc-sc-b3', '#fbcfe8', 0.74],
				[1028, 338, 58, 'bc-sc-b2', '#f9a8d4', 0.7],
				[1096, 368, 52, 'bc-sc-b1', '#f472b6', 0.65],
				[1146, 420, 54, 'bc-sc-b2', '#f9a8d4', 0.68],
				[1084, 442, 46, 'bc-sc-b3', '#fbcfe8', 0.66],
				[924, 430, 44, 'bc-sc-b2', '#f9a8d4', 0.62],
				[868, 458, 34, 'bc-sc-b1', '#f472b6', 0.58],
			];
			for (const [cx, cy, r, cls, fill, op] of canopy) {
				tree.appendChild(svgEl(doc, 'circle', {
					class: cls, cx: String(cx), cy: String(cy), r: String(r), fill, opacity: String(op),
				}));
			}
			svg.appendChild(tree);
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-sakura');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#fce1ec'],
				['55%', '#f7c8dc'],
				['100%', '#f2b2ce'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M220 6 C180 18 152 24 114 19 C90 16 70 25 46 31', stroke: '#5b3243', 'stroke-width': '3', 'stroke-linecap': 'round', fill: 'none' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M158 19 C148 30 138 38 124 44', stroke: '#5b3243', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '18', r: '9', fill: '#f472b6', opacity: '0.88' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '164', cy: '25', r: '7', fill: '#f9a8d4' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '144', cy: '20', r: '8', fill: '#fbcfe8' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '116', cy: '20', r: '7', fill: '#f472b6', opacity: '0.82' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '128', cy: '40', r: '6', fill: '#f9a8d4' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '76', cy: '24', r: '6.5', fill: '#fbcfe8' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '38', cy: '48', rx: '4.5', ry: '2.2', transform: 'rotate(-28 38 48)', fill: '#f472b6', opacity: '0.85' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '86', cy: '54', rx: '4', ry: '2', transform: 'rotate(24 86 54)', fill: '#ec4899', opacity: '0.72' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '152', cy: '58', rx: '4.2', ry: '2.2', transform: 'rotate(-18 152 58)', fill: '#f472b6', opacity: '0.8' }));
			return svg;
		},
	},
};

// ── Rainy Night ─────────────────────────────────────────────────────────────

const rainTheme: AtmosphereThemeDefinition = {
	id: 'rain',
	group: 'atmosphere',
	labelKey: 'set_season_rain',
	subtitleKey: 'set_season_rain_sub',
	showTopBarSkyInEditorial: true,
	particles: { preset: 'rain', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			svg.appendChild(svgEl(doc, 'path', {
				d: isFestive
					? 'M0,18 L0,12 Q200,6 420,12 T860,10 T1200,11 L1200,18 Z'
					: 'M0,12 L0,9 Q220,6 440,9 T880,8 T1200,9 L1200,12 Z',
				fill: isFestive ? 'rgba(147,197,253,0.48)' : 'rgba(147,197,253,0.32)',
			}));
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '940', cy: '12', r: '36', fill: 'rgba(96, 165, 250, 0.12)' }));
			const rainG = svgEl(doc, 'g', { stroke: '#93c5fd', 'stroke-linecap': 'round', opacity: '0.52' });
			const drops: [number, number, number, number, number][] = [
				[570, 5, 558, 28, 1.3], [630, 12, 618, 38, 1.2], [690, 4, 678, 26, 1.4],
				[750, 14, 738, 40, 1.2], [810, 6, 798, 32, 1.4], [870, 10, 858, 36, 1.2],
				[930, 5, 918, 30, 1.3], [990, 12, 978, 38, 1.2], [1048, 6, 1036, 30, 1.3],
			];
			for (const [x1, y1, x2, y2, sw] of drops) {
				rainG.appendChild(svgEl(doc, 'line', {
					x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2), 'stroke-width': String(sw),
				}));
			}
			sSvg.appendChild(rainG);
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			const rainG = svgEl(doc, 'g', { stroke: '#93c5fd', 'stroke-linecap': 'round', opacity: '0.55' });
			for (const [x1, y1, x2, y2, sw] of [[208, 6, 198, 26, 1.2], [240, 12, 230, 34, 1.2], [272, 6, 262, 28, 1.3], [304, 10, 294, 34, 1.2]] as const) {
				rainG.appendChild(svgEl(doc, 'line', {
					x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2), 'stroke-width': String(sw),
				}));
			}
			mSvg.appendChild(rainG);
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			badge.appendChild(svgEl(doc, 'path', {
				d: 'M10 3 C10 3 15 9.5 15 13 A5 5 0 0 1 5 13 C5 9.5 10 3 10 3 Z',
				fill: '#60a5fa',
			}));
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M7 16 A5 5 0 0 1 11.5 9.2 A6 6 0 0 1 22.5 12 A4 4 0 0 1 21 19.5 L8 19.5 A4 4 0 0 1 7 16 Z',
				fill: '#93c5fd',
				opacity: '0.92',
			}));
			svg.appendChild(svgEl(doc, 'line', { x1: '10', y1: '21.5', x2: '8.5', y2: '25.5', stroke: '#60a5fa', 'stroke-width': '2', 'stroke-linecap': 'round' }));
			svg.appendChild(svgEl(doc, 'line', { x1: '15.5', y1: '21.5', x2: '14', y2: '25.5', stroke: '#60a5fa', 'stroke-width': '2', 'stroke-linecap': 'round' }));
			svg.appendChild(svgEl(doc, 'line', { x1: '20.5', y1: '21.5', x2: '19', y2: '25.5', stroke: '#60a5fa', 'stroke-width': '2', 'stroke-linecap': 'round' }));
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: isFestive
					? 'M0,24 L0,16 Q220,10 460,16 T940,13 T1200,15 L1200,24 Z'
					: 'M0,12 L0,10 Q240,7 480,10 T960,9 T1200,10 L1200,12 Z',
				fill: isFestive ? 'rgba(147, 197, 253, 0.36)' : 'rgba(147, 197, 253, 0.24)',
			}));
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
			const rainG = svgEl(doc, 'g', { stroke: '#93c5fd', 'stroke-linecap': 'round', opacity: '0.58' });
			for (const [x1, y1, x2, y2, sw] of [[32, 8, 16, 48, 1.5], [76, 16, 60, 62, 1.3], [124, 6, 108, 52, 1.6], [174, 20, 158, 68, 1.3], [226, 10, 210, 56, 1.4]] as const) {
				rainG.appendChild(svgEl(doc, 'line', {
					x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2), 'stroke-width': String(sw),
				}));
			}
			tlSvg.appendChild(rainG);
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				for (const [x1, y1, x2, y2] of [[180, 10, 168, 46], [134, 18, 122, 54], [86, 12, 74, 48]] as const) {
					trSvg.appendChild(svgEl(doc, 'line', {
						x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2),
						stroke: '#93c5fd', 'stroke-width': '1.5', 'stroke-linecap': 'round', opacity: '0.62',
					}));
				}
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '132', cy: '44', r: '42', fill: 'rgba(96, 165, 250, 0.14)' }));
			for (const [x1, y1, x2, y2] of [[68, 28, 52, 82], [108, 20, 92, 78], [148, 34, 132, 92], [174, 18, 158, 72]] as const) {
				cSvg.appendChild(svgEl(doc, 'line', {
					x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2),
					stroke: '#93c5fd', 'stroke-width': '1.6', 'stroke-linecap': 'round', opacity: '0.58',
				}));
			}
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const mistId = nextSvgId('bc-fc-rain-mist');
			appendLinearGlowDef(doc, defs, mistId, { x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, [
				['0%', 'bc-sc-stop-mist', '#93c5fd', '0'],
				['50%', 'bc-sc-stop-mist', '#93c5fd', '0.20'],
				['100%', 'bc-sc-stop-mist', '#93c5fd', '0'],
			]);

			for (const [cx, cy, rx, ry] of [[260, 88, 280, 64], [780, 72, 340, 70], [1060, 126, 240, 52]] as const) {
				svg.appendChild(svgEl(doc, 'ellipse', {
					class: 'bc-sc-cloud',
					cx: String(cx), cy: String(cy), rx: String(rx), ry: String(ry),
					fill: '#94b8e0', opacity: '0.1',
				}));
			}

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,552 Q180,504 390,536 Q610,568 850,518 Q1030,484 1200,528 L1200,680 L0,680 Z',
				fill: '#16273c',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M0,592 Q290,554 580,586 T1200,566 L1200,680 L0,680 Z',
				fill: '#0f1c2d',
			}));
			svg.appendChild(svgEl(doc, 'rect', { x: '0', y: '536', width: '1200', height: '58', fill: `url(#${mistId})` }));

			svg.appendChild(svgEl(doc, 'rect', { class: 'bc-sc-ground', x: '0', y: '616', width: '1200', height: '64', fill: '#0b1421', opacity: '0.84' }));
			const sheen = svgEl(doc, 'g', { class: 'bc-sc-sheen', stroke: '#93c5fd', 'stroke-linecap': 'round', opacity: '0.2' });
			for (const [x1, y, x2, sw] of [[140, 636, 310, 2], [480, 648, 690, 2.2], [860, 634, 1040, 1.8], [340, 660, 460, 1.5]] as const) {
				sheen.appendChild(svgEl(doc, 'line', { x1: String(x1), y1: String(y), x2: String(x2), y2: String(y), 'stroke-width': String(sw) }));
			}
			svg.appendChild(sheen);
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-rain');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#0d1624'],
				['55%', '#192a42'],
				['100%', '#0f1b2d'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '184', cy: '18', r: '22', fill: 'rgba(96,165,250,0.14)' }));
			const rainG = svgEl(doc, 'g', { stroke: '#93c5fd', 'stroke-linecap': 'round', opacity: '0.64' });
			const lines: [string, string, string, string, string][] = [
				['28', '8', '18', '30', '1.3'],
				['56', '22', '46', '46', '1.2'],
				['88', '6', '78', '28', '1.4'],
				['118', '18', '108', '44', '1.2'],
				['146', '10', '136', '36', '1.4'],
				['178', '20', '168', '48', '1.3'],
				['204', '12', '194', '38', '1.2'],
				['72', '42', '62', '66', '1.1'],
				['138', '44', '128', '68', '1.2'],
			];
			for (const [x1, y1, x2, y2, sw] of lines) {
				rainG.appendChild(svgEl(doc, 'line', { x1, y1, x2, y2, 'stroke-width': sw }));
			}
			svg.appendChild(rainG);
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,58 Q60,52 120,59 T220,55 L220,72 Z', fill: 'rgba(147,197,253,0.16)' }));
			return svg;
		},
	},
};

// ── Starry Night ────────────────────────────────────────────────────────────

const starryTheme: AtmosphereThemeDefinition = {
	id: 'starry',
	group: 'atmosphere',
	labelKey: 'set_season_starry',
	subtitleKey: 'set_season_starry_sub',
	showTopBarSkyInEditorial: true,
	particles: { preset: 'starry', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			svg.appendChild(svgEl(doc, 'path', {
				d: isFestive
					? 'M0,18 L0,12 Q240,6 480,12 T960,9 T1200,12 L1200,18 Z'
					: 'M0,12 L0,9 Q260,6 520,9 T1040,8 T1200,9 L1200,12 Z',
				fill: isFestive ? 'rgba(196,181,253,0.48)' : 'rgba(167,139,250,0.32)',
			}));
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
			const gradId = nextSvgId('bc-tb-met-d');
			const defs = svgEl(doc, 'defs', {});
			const grad = svgEl(doc, 'linearGradient', { id: gradId, x1: '0', y1: '0', x2: '1', y2: '1' });
			grad.appendChild(svgEl(doc, 'stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '0' }));
			grad.appendChild(svgEl(doc, 'stop', { offset: '100%', 'stop-color': '#e9d5ff', 'stop-opacity': '0.95' }));
			defs.appendChild(grad);
			sSvg.appendChild(defs);
			sSvg.appendChild(svgEl(doc, 'line', {
				x1: '765', y1: '6', x2: '852', y2: '32',
				stroke: `url(#${gradId})`, 'stroke-width': '1.8', 'stroke-linecap': 'round',
			}));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '852', cy: '32', r: '2.2', fill: '#ffffff' }));
			const stars: [number, number, number, string, number][] = [
				[560, 14, 1.6, '#e0e7ff', 0.84], [635, 30, 1.3, '#c4b5fd', 0.72],
				[705, 12, 1.8, '#ffffff', 0.9], [790, 34, 1.2, '#e0e7ff', 0.68],
				[912, 14, 1.9, '#ffffff', 0.88], [978, 26, 1.4, '#c4b5fd', 0.78],
				[1040, 11, 1.6, '#e0e7ff', 0.82],
			];
			for (const [cx, cy, r, fill, op] of stars) {
				sSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill, opacity: String(op),
				}));
			}
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			const gradId = nextSvgId('bc-tb-met-m');
			const defs = svgEl(doc, 'defs', {});
			const grad = svgEl(doc, 'linearGradient', { id: gradId, x1: '0', y1: '0', x2: '1', y2: '1' });
			grad.appendChild(svgEl(doc, 'stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '0' }));
			grad.appendChild(svgEl(doc, 'stop', { offset: '100%', 'stop-color': '#e9d5ff', 'stop-opacity': '0.95' }));
			defs.appendChild(grad);
			mSvg.appendChild(defs);
			mSvg.appendChild(svgEl(doc, 'line', {
				x1: '222', y1: '8', x2: '276', y2: '28',
				stroke: `url(#${gradId})`, 'stroke-width': '1.7', 'stroke-linecap': 'round',
			}));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '276', cy: '28', r: '1.9', fill: '#ffffff' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '202', cy: '15', r: '1.4', fill: '#e0e7ff' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '246', cy: '33', r: '1.3', fill: '#c4b5fd' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '304', cy: '13', r: '1.7', fill: '#ffffff' }));
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			badge.appendChild(svgEl(doc, 'path', {
				d: 'M10 2 L12 8 L18 10 L12 12 L10 18 L8 12 L2 10 L8 8 Z',
				fill: '#c4b5fd',
			}));
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M13 3 L15.4 10.6 L23 13 L15.4 15.4 L13 23 L10.6 15.4 L3 13 L10.6 10.6 Z',
				fill: '#e9d5ff',
			}));
			svg.appendChild(svgEl(doc, 'circle', { cx: '22', cy: '6', r: '2.2', fill: '#a78bfa' }));
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: isFestive
					? 'M0,24 L0,15 Q260,8 520,15 T1020,12 T1200,14 L1200,24 Z'
					: 'M0,12 L0,10 Q260,7 520,10 T1020,9 T1200,10 L1200,12 Z',
				fill: isFestive ? 'rgba(167, 139, 250, 0.36)' : 'rgba(167, 139, 250, 0.24)',
			}));
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
			tlSvg.appendChild(svgEl(doc, 'line', {
				x1: '36', y1: '18', x2: '132', y2: '56',
				stroke: '#e9d5ff', 'stroke-width': '2', 'stroke-linecap': 'round', opacity: '0.78',
			}));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '132', cy: '56', r: '3', fill: '#ffffff' }));
			for (const [cx, cy, r] of [[24, 46, 2], [74, 22, 2.4], [168, 28, 1.8], [218, 44, 2.2], [250, 18, 1.6]] as const) {
				tlSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#e0e7ff', opacity: '0.84',
				}));
			}
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				for (const [cx, cy, r] of [[176, 24, 2.4], [132, 42, 1.8], [86, 20, 2], [194, 54, 1.6]] as const) {
					trSvg.appendChild(svgEl(doc, 'circle', {
						cx: String(cx), cy: String(cy), r: String(r), fill: '#e9d5ff', opacity: '0.86',
					}));
				}
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'line', {
				x1: '42', y1: '26', x2: '134', y2: '66',
				stroke: '#e9d5ff', 'stroke-width': '2', 'stroke-linecap': 'round', opacity: '0.84',
			}));
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '134', cy: '66', r: '3.2', fill: '#ffffff' }));
			for (const [cx, cy, r] of [[86, 98, 2.2], [146, 36, 2.4], [154, 108, 1.8], [58, 74, 1.6]] as const) {
				cSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#e0e7ff', opacity: '0.86',
				}));
			}
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const nebId = nextSvgId('bc-fc-star-neb');
			appendLinearGlowDef(doc, defs, nebId, { x1: '0%', y1: '100%', x2: '100%', y2: '0%' }, [
				['0%', 'bc-sc-stop-nebula', '#8b5cf6', '0.04'],
				['50%', 'bc-sc-stop-nebula', '#8b5cf6', '0.16'],
				['100%', 'bc-sc-stop-nebula', '#8b5cf6', '0.05'],
			]);
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M-40,420 Q420,250 1240,40 L1240,220 Q500,410 -40,560 Z',
				fill: `url(#${nebId})`,
			}));

			const stars = svgEl(doc, 'g', { class: 'bc-sc-star', fill: '#eef2ff', opacity: '0.82' });
			stars.appendChild(svgEl(doc, 'path', { d: 'M240,104 L242,112 L250,114 L242,116 L240,124 L238,116 L230,114 L238,112 Z' }));
			stars.appendChild(svgEl(doc, 'path', { d: 'M780,76 L782,85 L791,87 L782,89 L780,98 L778,89 L769,87 L778,85 Z' }));
			stars.appendChild(svgEl(doc, 'path', { d: 'M1012,152 L1013.5,158 L1020,159.5 L1013.5,161 L1012,167 L1010.5,161 L1004,159.5 L1010.5,158 Z' }));
			for (const [cx, cy, r] of [[145, 180, 1.6], [420, 84, 1.8], [565, 148, 1.4], [670, 110, 2], [896, 118, 1.6], [1110, 96, 1.8]] as const) {
				stars.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r) }));
			}
			svg.appendChild(stars);

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,578 L156,474 L298,546 L464,458 L612,542 L774,466 L930,548 L1076,476 L1200,536 L1200,680 L0,680 Z',
				fill: '#1c204a',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M0,606 L192,516 L364,586 L552,504 L718,582 L894,512 L1068,584 L1200,532 L1200,680 L0,680 Z',
				fill: '#141738',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h3',
				d: 'M0,636 L124,578 L272,626 L448,572 L620,628 L814,576 L986,626 L1200,584 L1200,680 L0,680 Z',
				fill: '#0c0f26',
			}));
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-starry');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#080a19'],
				['55%', '#15183b'],
				['100%', '#201e4d'],
			]);
			appendLinearGrad(doc, defs, `${gid}-met`, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#ffffff', '0'],
				['100%', '#e9d5ff', '0.95'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'line', { x1: '120', y1: '10', x2: '174', y2: '34', stroke: `url(#${gid}-met)`, 'stroke-width': '1.8', 'stroke-linecap': 'round' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '174', cy: '34', r: '2.2', fill: '#ffffff' }));
			const pts: [string, string, string, string][] = [
				['28', '18', '1.6', '#e0e7ff'],
				['58', '38', '1.2', '#c4b5fd'],
				['88', '16', '2', '#ffffff'],
				['110', '48', '1.4', '#e0e7ff'],
				['146', '52', '1.5', '#c4b5fd'],
				['196', '20', '1.8', '#ffffff'],
			];
			for (const [cx, cy, r, fill] of pts) {
				svg.appendChild(svgEl(doc, 'circle', { cx, cy, r, fill }));
			}
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,60 Q55,52 110,61 T220,56 L220,72 Z', fill: 'rgba(15,18,42,0.85)' }));
			return svg;
		},
	},
};

// ── Sunset Horizon ──────────────────────────────────────────────────────────

const sunsetTheme: AtmosphereThemeDefinition = {
	id: 'sunset',
	group: 'atmosphere',
	labelKey: 'set_season_sunset',
	subtitleKey: 'set_season_sunset_sub',
	showTopBarSkyInEditorial: true,
	particles: { preset: 'sunset', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			svg.appendChild(svgEl(doc, 'path', {
				d: isFestive
					? 'M0,18 L0,12 Q240,5 500,12 T1000,9 T1200,11 L1200,18 Z'
					: 'M0,12 L0,9 Q260,5 520,9 T1040,8 T1200,9 L1200,12 Z',
				fill: isFestive ? 'rgba(253,186,116,0.68)' : 'rgba(251,146,60,0.44)',
			}));
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '842', cy: '31', r: '24', fill: 'rgba(253, 224, 138, 0.22)' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '842', cy: '31', r: '13.5', fill: '#fde68a', opacity: '0.92' }));
			sSvg.appendChild(svgEl(doc, 'path', { d: 'M692,44 L768,14 L840,44 Z', fill: '#2c1738', opacity: '0.88' }));
			sSvg.appendChild(svgEl(doc, 'path', { d: 'M844,44 L916,12 L990,44 Z', fill: '#21112e', opacity: '0.92' }));
			sSvg.appendChild(svgEl(doc, 'line', { x1: '810', y1: '45', x2: '876', y2: '45', stroke: '#fde68a', 'stroke-width': '1.8', opacity: '0.82' }));
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '266', cy: '30', r: '11', fill: '#fde68a', opacity: '0.88' }));
			mSvg.appendChild(svgEl(doc, 'path', { d: 'M198,42 L234,17 L270,42 Z', fill: '#2c1738', opacity: '0.86' }));
			mSvg.appendChild(svgEl(doc, 'path', { d: 'M260,42 L294,15 L328,42 Z', fill: '#21112e', opacity: '0.9' }));
			mSvg.appendChild(svgEl(doc, 'line', { x1: '246', y1: '44', x2: '288', y2: '44', stroke: '#fde68a', 'stroke-width': '1.5', opacity: '0.78' }));
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			badge.appendChild(svgEl(doc, 'circle', { cx: '10', cy: '11', r: '5', fill: '#fb923c' }));
			badge.appendChild(svgEl(doc, 'line', {
				x1: '3', y1: '15.5', x2: '17', y2: '15.5',
				stroke: '#fde68a', 'stroke-width': '1.6', 'stroke-linecap': 'round',
			}));
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
			svg.appendChild(svgEl(doc, 'circle', { cx: '14', cy: '14', r: '7.5', fill: '#fb923c' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M4 21 L11 13 L17 21 Z', fill: '#3b1c4a' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M13 21 L20 12 L25 21 Z', fill: '#281236' }));
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
			ridgeSvg.appendChild(svgEl(doc, 'path', {
				d: isFestive
					? 'M0,24 L0,15 Q240,8 480,15 T960,12 T1200,14 L1200,24 Z'
					: 'M0,12 L0,10 Q260,6 520,10 T1040,8 T1200,10 L1200,12 Z',
				fill: isFestive ? 'rgba(251, 146, 60, 0.48)' : 'rgba(251, 146, 60, 0.3)',
			}));
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '46', cy: '28', r: '56', fill: 'rgba(251, 146, 60, 0.24)' }));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '46', cy: '28', r: '24', fill: 'rgba(253, 224, 138, 0.42)' }));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '146', cy: '54', r: '10', fill: 'rgba(244, 114, 182, 0.22)' }));
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				trSvg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '24', r: '38', fill: 'rgba(251, 146, 60, 0.24)' }));
				trSvg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '24', r: '16', fill: 'rgba(253, 224, 138, 0.52)' }));
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '104', cy: '98', r: '30', fill: '#fde68a', opacity: '0.86' }));
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M14,154 L76,82 L134,154 Z', fill: '#2c1738', opacity: '0.9' }));
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M86,154 L142,72 L180,154 Z', fill: '#21112e', opacity: '0.94' }));
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const haloId = nextSvgId('bc-fc-sun-halo');
			appendRadialGlowDef(doc, defs, haloId, [
				['0%', 'bc-sc-stop-sun', '#fde68a', '0.52'],
				['48%', 'bc-sc-stop-halo', '#fdba74', '0.26'],
				['100%', 'bc-sc-stop-halo', '#fdba74', '0'],
			]);
			svg.appendChild(svgEl(doc, 'circle', { cx: '600', cy: '542', r: '195', fill: `url(#${haloId})` }));
			svg.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-sun', cx: '600', cy: '542', r: '52', fill: '#fde68a', opacity: '0.9' }));

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,564 L132,462 L274,522 L416,448 L568,564 Z',
				fill: '#2a1638',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M632,564 L782,444 L924,518 L1068,458 L1200,552 L1200,564 Z',
				fill: '#21112e',
			}));

			svg.appendChild(svgEl(doc, 'rect', { class: 'bc-sc-lake', x: '0', y: '564', width: '1200', height: '116', fill: '#1e122c' }));
			svg.appendChild(svgEl(doc, 'ellipse', { class: 'bc-sc-halo', cx: '600', cy: '574', rx: '180', ry: '12', fill: '#fdba74', opacity: '0.26' }));
			const reflect = svgEl(doc, 'g', { class: 'bc-sc-reflect', stroke: '#fdba74', 'stroke-linecap': 'round', opacity: '0.82' });
			for (const [x1, y, x2, sw] of [[518, 578, 682, 3], [538, 592, 662, 2.4], [554, 606, 646, 2], [568, 620, 632, 1.8], [580, 636, 620, 1.5], [588, 650, 612, 1.2]] as const) {
				reflect.appendChild(svgEl(doc, 'line', { x1: String(x1), y1: String(y), x2: String(x2), y2: String(y), 'stroke-width': String(sw) }));
			}
			svg.appendChild(reflect);
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-sunset');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '0', y2: '1' }, [
				['0%', '#321b47'],
				['48%', '#8c3952'],
				['82%', '#e07b42'],
				['100%', '#f6b963'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '112', cy: '44', r: '14', fill: '#fde68a', opacity: '0.94' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,52 L44,26 L92,52 Z', fill: '#2c1738' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M126,52 L176,22 L220,52 Z', fill: '#241331' }));
			svg.appendChild(svgEl(doc, 'rect', { x: '0', y: '52', width: '220', height: '20', fill: '#1e122b', opacity: '0.72' }));
			svg.appendChild(svgEl(doc, 'line', { x1: '88', y1: '56', x2: '136', y2: '56', stroke: '#fde68a', 'stroke-width': '1.8', opacity: '0.8' }));
			svg.appendChild(svgEl(doc, 'line', { x1: '96', y1: '61', x2: '128', y2: '61', stroke: '#fdba74', 'stroke-width': '1.5', opacity: '0.7' }));
			svg.appendChild(svgEl(doc, 'line', { x1: '102', y1: '66', x2: '122', y2: '66', stroke: '#fb923c', 'stroke-width': '1.3', opacity: '0.6' }));
			return svg;
		},
	},
};

// ── Moonlit Sakura ──────────────────────────────────────────────────────────

const moonlitTheme: AtmosphereThemeDefinition = {
	id: 'moonlit',
	group: 'atmosphere',
	labelKey: 'set_season_moonlit',
	subtitleKey: 'set_season_moonlit_sub',
	showTopBarSkyInEditorial: true,
	particles: { preset: 'moonlit', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			if (isFestive) {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,11 Q170,4 360,11 T760,9 T1100,11 T1200,8 L1200,18 Z',
					fill: 'rgba(219,234,254,0.38)',
				}));
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,14 Q210,8 420,14 T840,12 T1200,13 L1200,18 Z',
					fill: 'rgba(249,168,212,0.74)',
				}));
			} else {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,12 L0,9 Q200,5 400,9 T800,8 T1200,9 L1200,12 Z',
					fill: 'rgba(249,168,212,0.44)',
				}));
			}
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '738', cy: '18', r: '13', fill: 'rgba(254, 249, 195, 0.14)' }));
			appendCrescentMoon(doc, sSvg, 738, 18, 7.5);
			for (const [cx, cy, r, fill] of [[625, 14, 1.5, '#e0e7ff'], [678, 28, 1.3, '#fbcfe8'], [808, 12, 1.7, '#ffffff'], [995, 16, 1.4, '#e0e7ff']] as const) {
				sSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill, opacity: '0.82',
				}));
			}
			sSvg.appendChild(svgEl(doc, 'path', {
				d: 'M926 48 L926 25 M926 34 L910 23 M926 31 L944 22',
				stroke: '#3b2640', 'stroke-width': '2.5', 'stroke-linecap': 'round',
			}));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '926', cy: '22', r: '18', fill: 'rgba(249, 168, 212, 0.24)' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '912', cy: '24', r: '7.5', fill: '#f472b6', opacity: '0.9' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '928', cy: '18', r: '9', fill: '#f9a8d4' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '942', cy: '24', r: '7', fill: '#fbcfe8' }));
			sSvg.appendChild(svgEl(doc, 'ellipse', {
				cx: '856', cy: '31', rx: '4', ry: '2',
				transform: 'rotate(-24 856 31)', fill: '#f9a8d4', opacity: '0.84',
			}));
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			appendCrescentMoon(doc, mSvg, 212, 16, 6);
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '244', cy: '11', r: '1.3', fill: '#e0e7ff' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '312', cy: '13', r: '1.4', fill: '#ffffff' }));
			mSvg.appendChild(svgEl(doc, 'path', {
				d: 'M278 48 L278 27 M278 34 L266 25 M278 31 L292 23',
				stroke: '#3b2640', 'stroke-width': '2.1', 'stroke-linecap': 'round',
			}));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '278', cy: '22', r: '13', fill: 'rgba(249, 168, 212, 0.24)' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '268', cy: '24', r: '6', fill: '#f472b6', opacity: '0.9' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '280', cy: '19', r: '7', fill: '#f9a8d4' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '291', cy: '25', r: '5.5', fill: '#fbcfe8' }));
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			badge.appendChild(svgEl(doc, 'path', {
				d: 'M12.5 3.5 A6.5 6.5 0 1 0 16.5 15 A5.2 5.2 0 1 1 12.5 3.5 Z',
				fill: '#fef9c3',
			}));
			badge.appendChild(svgEl(doc, 'circle', { cx: '15', cy: '6', r: '1.8', fill: '#f9a8d4' }));
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M16 4 A9 9 0 1 0 22 20 A7.2 7.2 0 1 1 16 4 Z',
				fill: '#fef9c3',
			}));
			appendSakuraBloom(doc, svg, 20, 10, 5.2, '#f9a8d4', 0.96);
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
			if (isFestive) {
				ridgeSvg.appendChild(svgEl(doc, 'path', {
					d: 'M0,24 L0,14 Q200,6 420,14 T880,10 T1200,14 L1200,24 Z',
					fill: 'rgba(219, 234, 254, 0.44)',
				}));
				ridgeSvg.appendChild(svgEl(doc, 'path', {
					d: 'M0,24 L0,18 Q240,12 480,18 T960,15 T1200,17 L1200,24 Z',
					fill: 'rgba(249, 168, 212, 0.68)',
				}));
			} else {
				ridgeSvg.appendChild(svgEl(doc, 'path', {
					d: 'M0,12 L0,10 Q220,6 440,10 T880,8 T1200,10 L1200,12 Z',
					fill: 'rgba(249, 168, 212, 0.34)',
				}));
			}
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '56', cy: '36', r: '24', fill: 'rgba(254, 249, 195, 0.16)' }));
			appendCrescentMoon(doc, tlSvg, 56, 36, 14);
			for (const [cx, cy, r] of [[126, 24, 2], [174, 42, 1.6], [224, 22, 2.2], [148, 66, 1.8]] as const) {
				tlSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#e0e7ff', opacity: '0.84',
				}));
			}
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				appendSakuraBloom(doc, trSvg, 176, 26, 11, '#f9a8d4', 0.9);
				for (const [cx, cy, r] of [[126, 22, 2], [84, 38, 1.6], [150, 56, 1.8]] as const) {
					trSvg.appendChild(svgEl(doc, 'circle', {
						cx: String(cx), cy: String(cy), r: String(r), fill: '#e0e7ff', opacity: '0.82',
					}));
				}
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '112', cy: '154', rx: '74', ry: '20', fill: '#dbeafe', opacity: '0.86' }));
			cSvg.appendChild(svgEl(doc, 'path', {
				d: 'M112 142 L112 72 M112 102 L78 76 M112 92 L146 68',
				stroke: '#3b2640', 'stroke-width': '5.5', 'stroke-linecap': 'round',
			}));
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '112', cy: '64', r: '44', fill: 'rgba(249, 168, 212, 0.24)' }));
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '84', cy: '72', r: '22', fill: '#f472b6', opacity: '0.92' }));
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '116', cy: '54', r: '26', fill: '#f9a8d4' }));
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '146', cy: '74', r: '20', fill: '#fbcfe8' }));
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const moonId = nextSvgId('bc-fc-ml-moon');
			appendRadialGlowDef(doc, defs, moonId, [
				['0%', 'bc-sc-stop-moon', '#fef9c3', '0.28'],
				['55%', 'bc-sc-stop-moon', '#fef9c3', '0.10'],
				['100%', 'bc-sc-stop-moon', '#fef9c3', '0'],
			]);
			const bloomId = nextSvgId('bc-fc-ml-bloom');
			appendRadialGlowDef(doc, defs, bloomId, [
				['0%', 'bc-sc-stop-glow', '#f9a8d4', '0.32'],
				['58%', 'bc-sc-stop-glow', '#f9a8d4', '0.12'],
				['100%', 'bc-sc-stop-glow', '#f9a8d4', '0'],
			]);

			svg.appendChild(svgEl(doc, 'circle', { cx: '215', cy: '128', r: '78', fill: `url(#${moonId})` }));
			const moonWrap = svgEl(doc, 'g', { class: 'bc-sc-moon' });
			appendCrescentMoon(doc, moonWrap, 215, 128, 34, '#fef9c3');
			svg.appendChild(moonWrap);

			const stars = svgEl(doc, 'g', { class: 'bc-sc-star', fill: '#eef2ff', opacity: '0.76' });
			for (const [cx, cy, r] of [[348, 86, 1.8], [480, 124, 1.4], [628, 76, 2], [764, 138, 1.5], [912, 88, 1.8], [1064, 120, 1.6], [112, 192, 1.4], [534, 186, 1.3]] as const) {
				stars.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r) }));
			}
			svg.appendChild(stars);

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,564 Q290,506 620,554 T1200,528 L1200,680 L0,680 Z',
				fill: '#1c2047',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M0,598 Q340,554 710,592 T1200,568 L1200,680 L0,680 Z',
				fill: '#272c57',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h3',
				d: 'M0,634 Q300,598 640,626 T1200,612 L1200,680 L0,680 Z',
				fill: '#161a3b',
			}));

			const tree = svgEl(doc, 'g', {});
			tree.appendChild(svgEl(doc, 'circle', { cx: '1010', cy: '410', r: '180', fill: `url(#${bloomId})` }));
			const branches: [string, string][] = [
				['M1072,680 C1064,598 1048,538 1018,476 C992,422 954,392 904,372', '13'],
				['M1026,512 C988,484 940,470 886,476', '7.5'],
				['M1050,550 C1094,516 1134,496 1180,484', '7'],
				['M986,430 C1000,390 1028,364 1074,344', '6'],
			];
			for (const [d, sw] of branches) {
				tree.appendChild(svgEl(doc, 'path', {
					class: 'bc-sc-trunk',
					d, stroke: '#211530', 'stroke-width': sw, 'stroke-linecap': 'round',
				}));
			}
			const canopy: [number, number, number, string, number][] = [
				[860, 376, 40, '#f472b6', 0.72],
				[912, 356, 54, '#f9a8d4', 0.8],
				[976, 348, 62, '#fbcfe8', 0.82],
				[1044, 354, 56, '#f9a8d4', 0.78],
				[1108, 382, 50, '#f472b6', 0.72],
				[1152, 434, 48, '#f9a8d4', 0.74],
				[932, 442, 42, '#f9a8d4', 0.7],
				[878, 466, 32, '#f472b6', 0.64],
			];
			for (const [cx, cy, r, fill, op] of canopy) {
				tree.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r), fill, opacity: String(op) }));
			}
			svg.appendChild(tree);
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-moonlit');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#0b1028'],
				['55%', '#1d224e'],
				['100%', '#302352'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '44', cy: '22', r: '12', fill: 'rgba(254,249,195,0.16)' }));
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M43.43 14.52 A7.50 7.50 0 1 0 51.02 24.63 A6.40 6.40 0 0 1 43.43 14.52 Z',
				fill: '#fef9c3',
			}));
			svg.appendChild(svgEl(doc, 'circle', { cx: '88', cy: '14', r: '1.5', fill: '#e0e7ff' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '114', cy: '26', r: '1.2', fill: '#fbcfe8' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '142', cy: '12', r: '1.6', fill: '#ffffff' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,56 Q62,44 128,58 T220,50 L220,72 Z', fill: '#dbeafe', opacity: '0.9' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M168 62 L168 38 M168 46 L154 34 M168 42 L184 32', stroke: '#3b2640', 'stroke-width': '2.6', 'stroke-linecap': 'round' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '168', cy: '28', r: '15', fill: 'rgba(249,168,212,0.28)' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '156', cy: '30', r: '8', fill: '#f472b6', opacity: '0.9' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '170', cy: '24', r: '9.5', fill: '#f9a8d4' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '183', cy: '31', r: '7.5', fill: '#fbcfe8' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '122', cy: '40', rx: '3.5', ry: '1.8', transform: 'rotate(-24 122 40)', fill: '#f9a8d4' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '94', cy: '48', rx: '3', ry: '1.6', transform: 'rotate(20 94 48)', fill: '#fbcfe8' }));
			return svg;
		},
	},
};

/** Built-in scenic Atmosphere themes in deterministic Settings display order. */
export const ATMOSPHERE_THEMES: readonly AtmosphereThemeDefinition[] = [
	sakuraTheme,
	rainTheme,
	starryTheme,
	sunsetTheme,
	moonlitTheme,
];
