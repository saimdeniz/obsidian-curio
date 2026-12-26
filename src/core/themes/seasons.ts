import {
	appendCrystalFlake,
	appendLinearGlowDef,
	appendLinearGrad,
	appendRadialGlowDef,
	appendSakuraBloom,
	makeSvg,
	nextSvgId,
	svgEl,
	type AtmosphereThemeDefinition,
} from './types';

// ── Winter ──────────────────────────────────────────────────────────────────

const winterTheme: AtmosphereThemeDefinition = {
	id: 'winter',
	group: 'season',
	labelKey: 'set_season_winter',
	subtitleKey: 'set_season_winter_sub',
	showTopBarSkyInEditorial: false,
	particles: { preset: 'snow', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			if (isFestive) {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,10 Q95,2 195,9 T410,6 T630,10 T850,4 T1060,9 T1200,5 L1200,18 Z',
					fill: 'rgba(176,222,255,0.52)',
				}));
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,13 Q120,5 240,12 T500,10 T760,13 T1010,7 T1200,11 L1200,18 Z',
					fill: 'rgba(242,249,255,0.92)',
				}));
			} else {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,12 L0,8 Q90,2 180,7 T380,6 T580,8 T780,4 T980,7 T1200,5 L1200,12 Z',
					fill: 'rgba(232,246,255,0.74)',
				}));
			}
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
			sSvg.appendChild(svgEl(doc, 'path', {
				d: 'M420,4 Q620,26 840,10 T1200,18 L1200,0 L420,0 Z',
				fill: 'rgba(116, 212, 255, 0.14)',
			}));
			const stars: [number, number, number, number][] = [
				[460, 12, 1.5, 0.72], [535, 24, 1.1, 0.55], [610, 9, 1.8, 0.8],
				[685, 22, 1.3, 0.62], [755, 13, 1.6, 0.75], [820, 8, 1.4, 0.68],
				[905, 16, 1.9, 0.85], [975, 10, 1.2, 0.6], [1055, 14, 1.5, 0.72],
			];
			for (const [cx, cy, r, op] of stars) {
				sSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#e8f7ff', opacity: String(op),
				}));
			}
			appendCrystalFlake(doc, sSvg, 565, 20, 8.5, 0.68);
			appendCrystalFlake(doc, sSvg, 725, 18, 10, 0.78);
			appendCrystalFlake(doc, sSvg, 865, 26, 7.5, 0.64);
			appendCrystalFlake(doc, sSvg, 1030, 16, 9, 0.74);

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
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '956', cy: '7', r: '3.2', fill: '#fde047' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '949', cy: '28', r: '2.1', fill: '#f87171' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '964', cy: '32', r: '2.1', fill: '#60a5fa' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '955', cy: '39', r: '2.1', fill: '#fbbf24' }));
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			mSvg.appendChild(svgEl(doc, 'path', {
				d: 'M130,0 Q235,20 390,7 L390,0 Z',
				fill: 'rgba(124, 196, 250, 0.16)',
			}));
			for (const [cx, cy, r] of [[198, 12, 1.4], [238, 20, 1.2], [274, 10, 1.6]] as const) {
				mSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#e8f7ff', opacity: '0.84',
				}));
			}
			appendCrystalFlake(doc, mSvg, 224, 24, 6.5, 0.65);
			mSvg.appendChild(svgEl(doc, 'path', { d: 'M252 48 L266 20 L280 48 Z', fill: '#1e5363' }));
			mSvg.appendChild(svgEl(doc, 'path', { d: 'M260 32 L266 20 L272 32 Z', fill: '#e0f2fe' }));
			mSvg.appendChild(svgEl(doc, 'path', { d: 'M274 48 L292 12 L310 48 Z', fill: '#296e80' }));
			mSvg.appendChild(svgEl(doc, 'path', { d: 'M284 26 L292 12 L300 26 Z', fill: '#f0f9ff' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '292', cy: '11', r: '2.5', fill: '#fde047' }));
			return mSvg;
		},

		renderSwitcherCharm(doc) {
			const cap = makeSvg(doc, '0 0 120 16', 'none');
			cap.setAttribute('class', 'bc-frost-cap');
			cap.appendChild(svgEl(doc, 'path', {
				d: 'M3,12 C12,3 24,2 34,7 C44,1 60,1 70,6 C82,1 96,2 106,6 C112,4 117,7 118,12 C108,15 92,13 78,15 C60,13 40,15 24,14 C14,15 6,14 3,12 Z',
				fill: 'rgba(170, 218, 255, 0.68)',
			}));
			cap.appendChild(svgEl(doc, 'path', {
				d: 'M2,10 C10,2 24,1 35,6 C45,0 62,0 72,5 C84,0 98,1 108,5 C113,3 118,6 118,10 C110,12 96,11 82,12 C64,10 42,12 24,11 C13,12 6,11 2,10 Z',
				fill: '#f4faff',
			}));
			return cap;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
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
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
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
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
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
				tlSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(x - r * 0.3), cy: String(y - r * 0.3), r: String(r * 0.28), fill: '#ffffff', opacity: '0.75',
				}));
			}
			appendCrystalFlake(doc, tlSvg, 212, 34, 15, 0.85);
			appendCrystalFlake(doc, tlSvg, 128, 86, 11, 0.72);
			appendCrystalFlake(doc, tlSvg, 254, 68, 9, 0.62);
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				appendCrystalFlake(doc, trSvg, 172, 28, 14, 0.84);
				appendCrystalFlake(doc, trSvg, 116, 46, 10, 0.72);
				appendCrystalFlake(doc, trSvg, 64, 24, 8, 0.62);
				for (const [cx, cy, r] of [[194, 56, 2.2], [144, 18, 1.8], [90, 62, 1.6], [198, 14, 1.8]]) {
					trSvg.appendChild(svgEl(doc, 'circle', {
						cx: String(cx), cy: String(cy), r: String(r), fill: '#eaf6ff', opacity: '0.82',
					}));
				}
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '108', cy: '154', rx: '72', ry: '18', fill: '#eaf6ff', opacity: '0.92' }));
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M56 146 L108 66 L160 146 Z', fill: '#1f5a67' }));
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M64 114 L108 44 L152 114 Z', fill: '#2a7582' }));
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M74 84 L108 26 L142 84 Z', fill: '#358d99' }));
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M77 78 Q108 92 139 78 L108 26 Z', fill: '#f2faff', opacity: '0.95' }));
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M68 108 Q108 122 148 108 L138 92 Q108 104 78 92 Z', fill: '#dff1ff', opacity: '0.88' }));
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
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const aurId = nextSvgId('bc-fc-win-aur');
			appendLinearGlowDef(doc, defs, aurId, { x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, [
				['0%', 'bc-sc-stop-aurora', '#7cd4ff', '0.18'],
				['55%', 'bc-sc-stop-aurora', '#7cd4ff', '0.10'],
				['100%', 'bc-sc-stop-aurora', '#7cd4ff', '0'],
			]);
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M0,120 Q340,210 680,115 T1200,155 L1200,0 L0,0 Z',
				fill: `url(#${aurId})`,
			}));
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M180,65 Q520,165 880,75 T1200,110 L1200,0 L180,0 Z',
				fill: `url(#${aurId})`,
				opacity: '0.68',
			}));

			const starG = svgEl(doc, 'g', { class: 'bc-sc-star', fill: '#e6f6ff', opacity: '0.66' });
			for (const [cx, cy, r] of [[170, 95, 2], [320, 64, 1.5], [510, 112, 2.2], [740, 78, 1.8], [930, 116, 2], [1070, 68, 1.6]] as const) {
				starG.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r) }));
			}
			svg.appendChild(starG);

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,552 Q240,486 520,536 T1040,516 Q1130,508 1200,524 L1200,680 L0,680 Z',
				fill: '#1a324e',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M0,584 Q310,532 640,578 T1200,556 L1200,680 L0,680 Z',
				fill: '#142740',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h3',
				d: 'M0,624 Q280,588 610,618 T1200,602 L1200,680 L0,680 Z',
				fill: '#0e1d32',
			}));

			const pines: [string, string, string, string | null][] = [
				['M52,638 L86,512 L120,638 Z', 'bc-sc-p1', '#0b1b2d', 'M74,554 L86,512 L98,554 Q86,562 74,554 Z'],
				['M108,644 L138,546 L168,644 Z', 'bc-sc-p2', '#12293e', 'M128,578 L138,546 L148,578 Q138,584 128,578 Z'],
				['M12,648 L44,554 L76,648 Z', 'bc-sc-p2', '#12293e', 'M34,584 L44,554 L54,584 Q44,590 34,584 Z'],
				['M162,642 L184,578 L206,642 Z', 'bc-sc-p1', '#0b1b2d', null],
				['M978,634 L1006,544 L1034,634 Z', 'bc-sc-p1', '#0b1b2d', 'M997,574 L1006,544 L1015,574 Q1006,580 997,574 Z'],
				['M1022,642 L1060,498 L1098,642 Z', 'bc-sc-p2', '#12293e', 'M1047,544 L1060,498 L1073,544 Q1060,553 1047,544 Z'],
				['M1084,644 L1120,526 L1156,644 Z', 'bc-sc-p1', '#0b1b2d', 'M1108,566 L1120,526 L1132,566 Q1120,574 1108,566 Z'],
				['M1142,648 L1174,556 L1206,648 Z', 'bc-sc-p2', '#12293e', null],
			];
			for (const [bodyD, cls, fill, capD] of pines) {
				svg.appendChild(svgEl(doc, 'path', { class: cls, d: bodyD, fill }));
				if (capD) svg.appendChild(svgEl(doc, 'path', { class: 'bc-sc-cap', d: capD, fill: '#e0f4ff', opacity: '0.72' }));
			}
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-winter');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#171746'],
				['60%', '#282f73'],
				['100%', '#17305c'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,18 Q65,34 135,14 T220,24 L220,0 L0,0 Z', fill: 'rgba(124,196,250,0.20)' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '38', cy: '18', r: '1.8', fill: '#e8f7ff', opacity: '0.88' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '88', cy: '14', r: '1.4', fill: '#e8f7ff', opacity: '0.72' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '128', cy: '24', r: '2', fill: '#e8f7ff', opacity: '0.9' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M138 72 L156 34 L174 72 Z', fill: '#1e5363' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M148 48 L156 34 L164 48 Z', fill: '#e0f2fe' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M166 72 L188 22 L210 72 Z', fill: '#27697a' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M178 42 L188 22 L198 42 Z', fill: '#f0f9ff' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '188', cy: '20', r: '2.8', fill: '#fde047' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,62 Q55,54 110,62 T220,58 L220,72 Z', fill: 'rgba(235,247,255,0.88)' }));
			return svg;
		},
	},
};

// ── Spring ──────────────────────────────────────────────────────────────────

const springTheme: AtmosphereThemeDefinition = {
	id: 'spring',
	group: 'season',
	labelKey: 'set_season_spring',
	subtitleKey: 'set_season_spring_sub',
	showTopBarSkyInEditorial: false,
	particles: { preset: 'petals', density: 1 },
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
					fill: 'rgba(244,143,177,0.42)',
				}));
			}
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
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
			for (const [cx, cy, rot] of [[555, 22, -25], [595, 12, 32], [730, 32, -18], [918, 34, 24]]) {
				sSvg.appendChild(svgEl(doc, 'ellipse', {
					cx: String(cx), cy: String(cy), rx: '4.2', ry: '2.2',
					transform: `rotate(${rot} ${cx} ${cy})`, fill: '#fbcfe8', opacity: '0.82',
				}));
			}
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			mSvg.appendChild(svgEl(doc, 'path', {
				d: 'M326 5 C292 16 256 20 216 14',
				stroke: '#8b5a6f', 'stroke-width': '2', fill: 'none', opacity: '0.88',
			}));
			appendSakuraBloom(doc, mSvg, 294, 15, 6.5, '#f9a8d4', 0.94);
			appendSakuraBloom(doc, mSvg, 258, 19, 6, '#fbcfe8', 0.92);
			appendSakuraBloom(doc, mSvg, 224, 15, 5.2, '#f472b6', 0.9);
			mSvg.appendChild(svgEl(doc, 'ellipse', {
				cx: '206', cy: '32', rx: '3.5', ry: '1.8',
				transform: 'rotate(-22 206 32)', fill: '#fbcfe8', opacity: '0.82',
			}));
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			appendSakuraBloom(doc, badge, 10, 10, 7.5, '#fbcfe8', 0.96);
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
			appendSakuraBloom(doc, svg, 14, 14, 10.5, '#fbcfe8', 0.98);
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
				stroke: '#6c4254', 'stroke-width': '4', opacity: '0.9',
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

			const glowId = nextSvgId('bc-fc-spr-glow');
			appendRadialGlowDef(doc, defs, glowId, [
				['0%', 'bc-sc-stop-glow', '#a7f3d0', '0.26'],
				['55%', 'bc-sc-stop-glow', '#a7f3d0', '0.10'],
				['100%', 'bc-sc-stop-glow', '#a7f3d0', '0'],
			]);
			svg.appendChild(svgEl(doc, 'circle', { cx: '960', cy: '140', r: '210', fill: `url(#${glowId})` }));

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,536 Q290,446 620,524 T1200,494 L1200,680 L0,680 Z',
				fill: '#1b352c',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M0,572 Q360,518 710,564 T1200,532 L1200,680 L0,680 Z',
				fill: '#152c24',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h3',
				d: 'M0,612 Q270,564 590,612 T1200,594 L1200,680 L0,680 Z',
				fill: '#10221c',
			}));

			const leftTree = svgEl(doc, 'g', { opacity: '0.84' });
			leftTree.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-trunk',
				d: 'M126,612 L126,544 M126,568 L104,550 M126,562 L148,548',
				stroke: '#3a2b34', 'stroke-width': '4', 'stroke-linecap': 'round',
			}));
			leftTree.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-b1', cx: '104', cy: '542', r: '24', fill: '#f9a8d4', opacity: '0.65' }));
			leftTree.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-b2', cx: '130', cy: '528', r: '29', fill: '#fbcfe8', opacity: '0.72' }));
			leftTree.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-b1', cx: '152', cy: '544', r: '22', fill: '#f9a8d4', opacity: '0.62' }));
			svg.appendChild(leftTree);

			const rightTree = svgEl(doc, 'g', { opacity: '0.82' });
			rightTree.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-trunk',
				d: 'M1070,606 L1070,536 M1070,562 L1046,542 M1070,556 L1094,540',
				stroke: '#3a2b34', 'stroke-width': '4.5', 'stroke-linecap': 'round',
			}));
			rightTree.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-b2', cx: '1046', cy: '534', r: '26', fill: '#fbcfe8', opacity: '0.65' }));
			rightTree.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-b1', cx: '1072', cy: '520', r: '32', fill: '#f9a8d4', opacity: '0.72' }));
			rightTree.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-b2', cx: '1098', cy: '536', r: '23', fill: '#fbcfe8', opacity: '0.6' }));
			svg.appendChild(rightTree);

			const dots = svgEl(doc, 'g', { class: 'bc-sc-b1', fill: '#f9a8d4', opacity: '0.55' });
			for (const [cx, cy, r] of [[240, 616, 3.5], [288, 626, 2.8], [344, 612, 3], [848, 616, 3.2], [912, 624, 3.6], [964, 610, 2.8]] as const) {
				dots.appendChild(svgEl(doc, 'circle', { cx: String(cx), cy: String(cy), r: String(r) }));
			}
			svg.appendChild(dots);
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-spring');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#2c1736'],
				['60%', '#4e2653'],
				['100%', '#293148'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M220 14 Q165 24 115 18 Q80 14 48 26', stroke: '#8b5a6f', 'stroke-width': '2.4', fill: 'none' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '164', cy: '22', r: '7', fill: '#f9a8d4', opacity: '0.9' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '164', cy: '22', r: '2.2', fill: '#fde047' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '126', cy: '18', r: '6', fill: '#fbcfe8', opacity: '0.92' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '126', cy: '18', r: '2', fill: '#fde047' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '88', cy: '21', r: '5', fill: '#f472b6', opacity: '0.85' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '42', cy: '46', rx: '4', ry: '2.2', transform: 'rotate(-24 42 46)', fill: '#fbcfe8', opacity: '0.85' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '98', cy: '50', rx: '3.5', ry: '2', transform: 'rotate(20 98 50)', fill: '#f9a8d4', opacity: '0.8' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,63 Q75,56 150,64 T220,60 L220,72 Z', fill: 'rgba(253,214,234,0.75)' }));
			return svg;
		},
	},
};

// ── Summer ──────────────────────────────────────────────────────────────────

const summerTheme: AtmosphereThemeDefinition = {
	id: 'summer',
	group: 'season',
	labelKey: 'set_season_summer',
	subtitleKey: 'set_season_summer_sub',
	showTopBarSkyInEditorial: false,
	particles: { preset: 'motes', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			if (isFestive) {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,11 Q260,5 540,10 T1060,8 T1200,10 L1200,18 Z',
					fill: 'rgba(250,204,88,0.36)',
				}));
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,14 Q300,9 600,13 T1200,12 L1200,18 Z',
					fill: 'rgba(254,232,148,0.74)',
				}));
			} else {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,12 L0,9 Q300,5 600,8 T1200,7 L1200,12 Z',
					fill: 'rgba(246,196,83,0.36)',
				}));
			}
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '975', cy: '14', r: '46', fill: 'rgba(253, 214, 92, 0.16)' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '975', cy: '14', r: '24', fill: 'rgba(254, 226, 120, 0.28)' }));
			sSvg.appendChild(svgEl(doc, 'circle', { cx: '975', cy: '14', r: '11', fill: 'rgba(254, 240, 168, 0.65)' }));
			sSvg.appendChild(svgEl(doc, 'path', { d: 'M975,14 L760,48 L840,48 Z', fill: 'rgba(254, 232, 138, 0.11)' }));
			sSvg.appendChild(svgEl(doc, 'path', { d: 'M975,14 L620,48 L700,48 Z', fill: 'rgba(254, 232, 138, 0.08)' }));
			for (const [cx, cy, r, op] of [[580, 18, 2.2, 0.6], [685, 14, 3, 0.55], [790, 26, 2.5, 0.68], [880, 18, 3.2, 0.65]]) {
				sSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#fef08a', opacity: String(op),
				}));
			}
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '286', cy: '22', r: '20', fill: '#fde047', opacity: '0.18' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '286', cy: '22', r: '10', fill: '#fcd34d', opacity: '0.86' }));
			mSvg.appendChild(svgEl(doc, 'path', { d: 'M286,22 L212,48 L242,48 Z', fill: 'rgba(254, 232, 138, 0.12)' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '216', cy: '16', r: '1.7', fill: '#fef08a', opacity: '0.75' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '246', cy: '31', r: '1.5', fill: '#fef08a', opacity: '0.7' }));
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			badge.appendChild(svgEl(doc, 'circle', { cx: '10', cy: '10', r: '4.5', fill: '#fde047' }));
			badge.appendChild(svgEl(doc, 'circle', { cx: '10', cy: '10', r: '7.5', fill: 'rgba(253, 224, 71, 0.34)' }));
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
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
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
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
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '26', cy: '18', r: '62', fill: 'rgba(253, 214, 92, 0.24)' }));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '26', cy: '18', r: '32', fill: 'rgba(254, 232, 138, 0.42)' }));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '112', cy: '52', r: '12', fill: 'rgba(254, 234, 156, 0.2)' }));
			tlSvg.appendChild(svgEl(doc, 'circle', { cx: '172', cy: '74', r: '7', fill: 'rgba(254, 240, 168, 0.34)' }));
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				trSvg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '22', r: '42', fill: 'rgba(253, 214, 92, 0.24)' }));
				trSvg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '22', r: '18', fill: 'rgba(254, 240, 168, 0.56)' }));
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '136', cy: '40', r: '48', fill: 'rgba(253, 214, 92, 0.24)' }));
			cSvg.appendChild(svgEl(doc, 'circle', { cx: '136', cy: '40', r: '22', fill: 'rgba(254, 240, 168, 0.62)' }));
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const sunId = nextSvgId('bc-fc-sum-sun');
			appendRadialGlowDef(doc, defs, sunId, [
				['0%', 'bc-sc-stop-sun', '#fde68a', '0.42'],
				['48%', 'bc-sc-stop-halo', '#fbbf24', '0.20'],
				['100%', 'bc-sc-stop-halo', '#fbbf24', '0'],
			]);
			svg.appendChild(svgEl(doc, 'circle', { cx: '910', cy: '495', r: '245', fill: `url(#${sunId})` }));
			svg.appendChild(svgEl(doc, 'circle', { class: 'bc-sc-sun', cx: '910', cy: '495', r: '54', fill: '#fde68a', opacity: '0.76' }));
			svg.appendChild(svgEl(doc, 'path', { class: 'bc-sc-halo', d: 'M910,495 L420,160 L560,120 Z', fill: '#fbbf24', opacity: '0.08' }));
			svg.appendChild(svgEl(doc, 'path', { class: 'bc-sc-halo', d: 'M910,495 L640,80 L760,70 Z', fill: '#fbbf24', opacity: '0.07' }));

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,564 Q210,502 455,546 Q620,574 790,566 L1200,566 L1200,680 L0,680 Z',
				fill: '#2a3038',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M640,568 Q830,524 1020,544 Q1120,554 1200,536 L1200,680 L640,680 Z',
				fill: '#21272e',
				opacity: '0.88',
			}));
			svg.appendChild(svgEl(doc, 'rect', { class: 'bc-sc-sea', x: '0', y: '592', width: '1200', height: '88', fill: '#14202b', opacity: '0.84' }));

			const shimmer = svgEl(doc, 'g', { class: 'bc-sc-shimmer', stroke: '#fde68a', 'stroke-linecap': 'round', opacity: '0.46' });
			for (const [x1, y, x2, sw] of [[840, 610, 980, 2.6], [862, 624, 958, 2], [882, 638, 938, 1.6], [896, 652, 926, 1.4]] as const) {
				shimmer.appendChild(svgEl(doc, 'line', { x1: String(x1), y1: String(y), x2: String(x2), y2: String(y), 'stroke-width': String(sw) }));
			}
			svg.appendChild(shimmer);
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-summer');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#1e2a3f'],
				['55%', '#4d3921'],
				['100%', '#754c1e'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '26', r: '16', fill: '#fde047', opacity: '0.22' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '176', cy: '26', r: '9.5', fill: '#fcd34d', opacity: '0.92' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '52', cy: '36', r: '2', fill: '#fef08a', opacity: '0.88' }));
			svg.appendChild(svgEl(doc, 'circle', { cx: '114', cy: '24', r: '1.8', fill: '#fef08a', opacity: '0.78' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,56 Q60,48 125,57 T220,52 L220,72 Z', fill: 'rgba(250,204,88,0.34)' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,63 Q80,58 160,64 T220,61 L220,72 Z', fill: 'rgba(254,232,148,0.72)' }));
			return svg;
		},
	},
};

// ── Autumn ──────────────────────────────────────────────────────────────────

const autumnTheme: AtmosphereThemeDefinition = {
	id: 'autumn',
	group: 'season',
	labelKey: 'set_season_autumn',
	subtitleKey: 'set_season_autumn_sub',
	showTopBarSkyInEditorial: false,
	particles: { preset: 'leaves', density: 1 },
	artwork: {
		renderTopBarTrim(doc, isFestive) {
			const svg = makeSvg(doc, isFestive ? '0 0 1200 18' : '0 0 1200 12', 'none');
			if (isFestive) {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,11 Q150,4 310,11 T650,9 T970,11 T1200,8 L1200,18 Z',
					fill: 'rgba(232,126,58,0.44)',
				}));
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,18 L0,14 Q180,9 360,14 T740,12 T1080,14 T1200,12 L1200,18 Z',
					fill: 'rgba(246,184,96,0.76)',
				}));
			} else {
				svg.appendChild(svgEl(doc, 'path', {
					d: 'M0,12 L0,9 Q160,5 320,9 T640,8 T960,9 T1200,8 L1200,12 Z',
					fill: 'rgba(229,138,72,0.44)',
				}));
			}
			return svg;
		},

		renderTopBarDesktop(doc) {
			const sSvg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			sSvg.setAttribute('class', 'bc-topbar-sky-desktop');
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
			for (const [cx, cy, r] of [[560, 16, 2.2], [620, 28, 1.8], [815, 34, 2], [1020, 26, 2.4]]) {
				sSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#fde68a', opacity: '0.78',
				}));
			}
			return sSvg;
		},

		renderTopBarMobile(doc) {
			const mSvg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			mSvg.setAttribute('class', 'bc-topbar-sky-mobile');
			mSvg.appendChild(svgEl(doc, 'path', {
				d: 'M324 5 C290 16 254 22 214 14',
				stroke: '#9b5834', 'stroke-width': '2.2', fill: 'none', opacity: '0.86',
			}));
			mSvg.appendChild(svgEl(doc, 'ellipse', { cx: '292', cy: '15', rx: '8', ry: '4', transform: 'rotate(-22 292 15)', fill: '#e97d3a' }));
			mSvg.appendChild(svgEl(doc, 'ellipse', { cx: '260', cy: '20', rx: '7.5', ry: '3.8', transform: 'rotate(24 260 20)', fill: '#d84a38' }));
			mSvg.appendChild(svgEl(doc, 'ellipse', { cx: '228', cy: '16', rx: '7', ry: '3.5', transform: 'rotate(-16 228 16)', fill: '#f0b243' }));
			mSvg.appendChild(svgEl(doc, 'circle', { cx: '242', cy: '32', r: '1.8', fill: '#fde68a', opacity: '0.78' }));
			return mSvg;
		},

		renderSwitcherCharm(doc, decor) {
			if (decor !== 'festive') return null;
			const badge = makeSvg(doc, '0 0 20 20');
			badge.setAttribute('class', 'bc-switcher-charm');
			badge.appendChild(svgEl(doc, 'path', {
				d: 'M10 2 L12.2 7.2 L17.2 6 L14 10.8 L17 13.4 L11.4 13.8 L10 18 L8.6 13.8 L3 13.4 L6 10.8 L2.8 6 L7.8 7.2 Z',
				fill: '#f28c45',
			}));
			return badge;
		},

		renderAvatarCharm(doc) {
			const svg = makeSvg(doc, '0 0 28 28');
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
			return svg;
		},

		renderBannerDecor(banner, decor, hasCustomSticker) {
			const doc = banner.ownerDocument;
			const isFestive = decor === 'festive';

			const ridgeHost = banner.createDiv('bc-banner-season-ridge');
			const ridgeSvg = makeSvg(doc, isFestive ? '0 0 1200 24' : '0 0 1200 12', 'none');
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
			ridgeHost.appendChild(ridgeSvg);

			if (!isFestive) return;

			const topLeftHost = banner.createDiv('bc-banner-festive-top-left');
			const tlSvg = makeSvg(doc, '0 0 280 120');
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
				tlSvg.appendChild(svgEl(doc, 'circle', {
					cx: String(cx), cy: String(cy), r: String(r), fill: '#fde68a', opacity: '0.82',
				}));
			}
			topLeftHost.appendChild(tlSvg);

			if (hasCustomSticker) {
				const topRightHost = banner.createDiv('bc-banner-festive-top-right');
				const trSvg = makeSvg(doc, '0 0 220 96');
				trSvg.appendChild(svgEl(doc, 'ellipse', { cx: '176', cy: '28', rx: '13', ry: '6.5', transform: 'rotate(-24 176 28)', fill: '#e97d3a', opacity: '0.88' }));
				trSvg.appendChild(svgEl(doc, 'ellipse', { cx: '128', cy: '44', rx: '10', ry: '5', transform: 'rotate(22 128 44)', fill: '#f0b243', opacity: '0.85' }));
				trSvg.appendChild(svgEl(doc, 'ellipse', { cx: '82', cy: '24', rx: '9', ry: '4.5', transform: 'rotate(-16 82 24)', fill: '#d84a38', opacity: '0.82' }));
				topRightHost.appendChild(trSvg);
				return;
			}

			const cornerHost = banner.createDiv('bc-banner-festive-corner');
			const cSvg = makeSvg(doc, '0 0 180 156');
			cSvg.appendChild(svgEl(doc, 'path', { d: 'M180 20 C138 40 104 68 62 76', stroke: '#8a4c28', 'stroke-width': '4', opacity: '0.88' }));
			cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '136', cy: '48', rx: '18', ry: '9', transform: 'rotate(-28 136 48)', fill: '#e97d3a' }));
			cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '100', cy: '66', rx: '16', ry: '8', transform: 'rotate(20 100 66)', fill: '#d84a38' }));
			cSvg.appendChild(svgEl(doc, 'ellipse', { cx: '72', cy: '76', rx: '13', ry: '6.5', transform: 'rotate(-18 72 76)', fill: '#f0b243' }));
			cornerHost.appendChild(cSvg);
		},

		renderFullCanvas(doc) {
			const svg = makeSvg(doc, '0 0 1200 680', 'xMidYMax slice');
			svg.setAttribute('class', 'bc-ambient-scene-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);

			const glowId = nextSvgId('bc-fc-aut-glow');
			appendRadialGlowDef(doc, defs, glowId, [
				['0%', 'bc-sc-stop-glow', '#f59e0b', '0.28'],
				['52%', 'bc-sc-stop-glow', '#f59e0b', '0.12'],
				['100%', 'bc-sc-stop-glow', '#f59e0b', '0'],
			]);
			svg.appendChild(svgEl(doc, 'circle', { cx: '280', cy: '460', r: '230', fill: `url(#${glowId})` }));

			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h1',
				d: 'M0,542 Q260,468 580,532 T1200,498 L1200,680 L0,680 Z',
				fill: '#3d2119',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h2',
				d: 'M0,582 Q340,518 710,574 T1200,544 L1200,680 L0,680 Z',
				fill: '#2d1713',
			}));
			svg.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-h3',
				d: 'M0,624 Q280,580 620,618 T1200,598 L1200,680 L0,680 Z',
				fill: '#20100e',
			}));

			const tree = svgEl(doc, 'g', { opacity: '0.86' });
			tree.appendChild(svgEl(doc, 'path', {
				class: 'bc-sc-trunk',
				d: 'M98,648 C102,588 106,544 128,492 M112,554 C84,536 62,528 38,518 M118,526 C152,510 176,506 206,496',
				stroke: '#4a261b', 'stroke-width': '6', 'stroke-linecap': 'round',
			}));
			tree.appendChild(svgEl(doc, 'circle', { cx: '88', cy: '500', r: '34', fill: '#d95b38', opacity: '0.65' }));
			tree.appendChild(svgEl(doc, 'circle', { cx: '136', cy: '480', r: '40', fill: '#e58a48', opacity: '0.72' }));
			tree.appendChild(svgEl(doc, 'circle', { cx: '182', cy: '498', r: '30', fill: '#f0b243', opacity: '0.64' }));
			tree.appendChild(svgEl(doc, 'circle', { cx: '52', cy: '522', r: '26', fill: '#c84b31', opacity: '0.6' }));
			svg.appendChild(tree);

			const cypress = svgEl(doc, 'g', { opacity: '0.72' });
			cypress.appendChild(svgEl(doc, 'ellipse', { class: 'bc-sc-c1', cx: '1074', cy: '542', rx: '18', ry: '42', fill: '#54261c' }));
			cypress.appendChild(svgEl(doc, 'ellipse', { class: 'bc-sc-c2', cx: '1114', cy: '534', rx: '22', ry: '50', fill: '#693020' }));
			cypress.appendChild(svgEl(doc, 'ellipse', { class: 'bc-sc-c3', cx: '1152', cy: '548', rx: '16', ry: '36', fill: '#4a2119' }));
			svg.appendChild(cypress);
			return svg;
		},

		renderThumbnail(doc) {
			const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-theme-thumb-svg');
			const defs = svgEl(doc, 'defs', {});
			svg.appendChild(defs);
			const gid = nextSvgId('bc-th-autumn');
			appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
				['0%', '#2e1515'],
				['55%', '#5a271a'],
				['100%', '#3a191c'],
			]);
			svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M220 10 C175 18 140 28 96 20 C68 15 44 26 24 20', stroke: '#9b5834', 'stroke-width': '2.5', fill: 'none' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '172', cy: '18', rx: '9', ry: '4.5', transform: 'rotate(-22 172 18)', fill: '#e97d3a' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '136', cy: '24', rx: '8', ry: '4', transform: 'rotate(24 136 24)', fill: '#d84a38' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '96', cy: '20', rx: '8.5', ry: '4.2', transform: 'rotate(-16 96 20)', fill: '#f0b243' }));
			svg.appendChild(svgEl(doc, 'ellipse', { cx: '56', cy: '44', rx: '6', ry: '3.2', transform: 'rotate(32 56 44)', fill: '#e97d3a', opacity: '0.88' }));
			svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,62 Q70,56 140,63 T220,59 L220,72 Z', fill: 'rgba(246,184,96,0.72)' }));
			return svg;
		},
	},
};

/** Built-in meteorological Season themes in deterministic Settings display order. */
export const SEASON_THEMES: readonly AtmosphereThemeDefinition[] = [
	winterTheme,
	springTheme,
	summerTheme,
	autumnTheme,
];
