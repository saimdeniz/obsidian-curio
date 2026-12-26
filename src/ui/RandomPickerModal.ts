import { requireApiVersion, type App } from 'obsidian';
import type { SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { FormulaEngine } from '../core/FormulaEngine';
import { appendStarRating, extractRecordRating, getSpaceRatingConfig } from '../core/RatingUtils';
import { resolvePropertyFormat } from '../core/NumberFormat';
import { SVG_NS } from '../core/utils';
import { formatRecordCellValue } from '../views/records/RecordsRenderer';
import { createEditorialModal } from './primitives/ModalShell';
import { closeAllPopovers, closePopoverForHost, createAnchoredPopover } from './primitives/Popover';
import { createIcon } from './primitives/Icon';
import { formatLocaleNumber, t } from '../i18n';

export interface RandomPickerModalParams {
	app: App;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	items: VaultRecord[];
	poolSubtitle?: string;
	visibleProperties?: string[];
	initialExcludePath?: string | null;
	onPicked?: (filePath: string) => void;
	onInspect: (rec: VaultRecord) => void;
	onOpenNote: (rec: VaultRecord) => void;
}

type PickerMode = 'd20' | 'reel';

interface TraitCardData {
	key: string;
	value: string;
	icon: string;
}

interface SparkParticle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	r: number;
	life: number;
	color: string;
}

const MODE_STORAGE_KEY = 'curio-random-picker-mode';
const MAX_HISTORY = 12;
const MAX_TRAIT_CARDS = 4;

const REEL_CARD_W = 84;
const REEL_GAP = 10;
const REEL_STEP = REEL_CARD_W + REEL_GAP;
const REEL_WIN_INDEX = 14;
const REEL_TOTAL_ITEMS = 19;
const REEL_SPIN_MS = 1050;

const D20_IMPACT_MS = 740;
const D20_REVEAL_DELAY_MS = 280;

const TECHNICAL_META_RE = /^(datasource|source|url|urlmal|uri|link|slug|id|uuid|imdb|imdbid|igdb|steamid|steamurl|hltb|hltbid|hltburl|isbn|isbn13|goodreads|cover|image|poster|banner|icon|thumb|englishtitle|originaltitle|title|aliases|cssclasses|type|subtype)$/i;
const PREFERRED_META_RE = /^(year|releasedate|publishdate|genres?|platforms?|storefront|developers?|publishers?|author|studio|director|playstate|status|ownership|playtime|pages|episodes|chapters|runtime)$/i;

let svgGradCounter = 0;
let lastSessionMode: PickerMode = 'd20';

function readSavedMode(app: App): PickerMode {
	if (requireApiVersion('1.8.7')) {
		try {
			const raw: unknown = app.loadLocalStorage(MODE_STORAGE_KEY);
			if (raw === 'reel' || raw === 'd20') {
				lastSessionMode = raw;
				return raw;
			}
		} catch {
			// Ignore restricted storage environments
		}
	}
	return lastSessionMode;
}

function writeSavedMode(app: App, mode: PickerMode): void {
	lastSessionMode = mode;
	if (requireApiVersion('1.8.7')) {
		try {
			app.saveLocalStorage(MODE_STORAGE_KEY, mode);
		} catch {
			// Ignore restricted storage environments
		}
	}
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
	doc: Document,
	tag: K,
	attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
	const el = doc.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) {
		el.setAttribute(k, v);
	}
	return el;
}

function buildD20Svg(doc: Document): SVGSVGElement {
	svgGradCounter += 1;
	const mainId = `bc-d20-main-${svgGradCounter}`;
	const faceId = `bc-d20-face-${svgGradCounter}`;

	const svg = createSvgEl(doc, 'svg', {
		class: 'bc-rand-d20-svg',
		viewBox: '0 0 120 120',
		fill: 'none',
		'aria-hidden': 'true',
	});

	const defs = createSvgEl(doc, 'defs', {});
	const mainGrad = createSvgEl(doc, 'linearGradient', {
		id: mainId,
		x1: '14%',
		y1: '8%',
		x2: '86%',
		y2: '92%',
	});
	mainGrad.appendChild(createSvgEl(doc, 'stop', { offset: '0%', class: 'bc-rand-d20-stop-hi' }));
	mainGrad.appendChild(createSvgEl(doc, 'stop', { offset: '52%', class: 'bc-rand-d20-stop-mid' }));
	mainGrad.appendChild(createSvgEl(doc, 'stop', { offset: '100%', class: 'bc-rand-d20-stop-lo' }));
	defs.appendChild(mainGrad);

	const faceGrad = createSvgEl(doc, 'linearGradient', {
		id: faceId,
		x1: '0%',
		y1: '0%',
		x2: '100%',
		y2: '100%',
	});
	faceGrad.appendChild(createSvgEl(doc, 'stop', { offset: '0%', class: 'bc-rand-d20-face-hi' }));
	faceGrad.appendChild(createSvgEl(doc, 'stop', { offset: '100%', class: 'bc-rand-d20-face-lo' }));
	defs.appendChild(faceGrad);
	svg.appendChild(defs);

	svg.appendChild(createSvgEl(doc, 'polygon', {
		points: '60,6 108,33 108,87 60,114 12,87 12,33',
		fill: `url(#${mainId})`,
		class: 'bc-rand-d20-outer',
	}));

	svg.appendChild(createSvgEl(doc, 'polygon', {
		points: '60,24 91,78 29,78',
		fill: `url(#${faceId})`,
		class: 'bc-rand-d20-inner',
	}));

	const facets: [string, string, string, string][] = [
		['60', '6', '60', '24'],
		['108', '33', '60', '24'],
		['12', '33', '60', '24'],
		['108', '33', '91', '78'],
		['12', '33', '29', '78'],
		['108', '87', '91', '78'],
		['12', '87', '29', '78'],
		['60', '114', '91', '78'],
		['60', '114', '29', '78'],
	];
	for (const [x1, y1, x2, y2] of facets) {
		svg.appendChild(createSvgEl(doc, 'line', {
			x1,
			y1,
			x2,
			y2,
			class: 'bc-rand-d20-facet',
		}));
	}

	return svg;
}

/**
 * Dual-Mode Filtered Random Picker Modal ("What to pick next?"):
 * - Mode 1 (D20): Faceted SVG D20 arcane tumble + shockwave + spark burst + cover reveal
 * - Mode 2 (Reel): GPU-composited 60fps horizontal cover roulette reel
 * - Shared BG3-style sequential trait/modifier cards (smart non-technical properties)
 * - Clickable session roll history thumbnails + Space / R shortcuts
 */
export function openRandomPickerModal(params: RandomPickerModalParams): void {
	const {
		app,
		studioRoot,
		space,
		spaceIndex,
		items,
		poolSubtitle,
		visibleProperties = [],
		initialExcludePath,
		onPicked,
		onInspect,
		onOpenNote,
	} = params;
	if (!items.length) return;

	let mode: PickerMode = readSavedMode(app);
	const cleanScope = poolSubtitle
		? poolSubtitle.replace(new RegExp(`^${space.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[·\\-–—:]\\s*`, 'i'), '').trim()
		: '';
	const countSub = t('rand_pool_label', { count: formatLocaleNumber(items.length) });
	const crestSubText = cleanScope ? `${cleanScope} · ${countSub}` : countSub;

	const modal = createEditorialModal({
		studioRoot,
		boxClass: 'bc-rand-modal',
		maxWidth: '552px',
		showHead: false,
		ariaLabel: `${t('rec_pick_random')} · ${space.name}`,
	});

	modal.box.dataset.randMode = mode;

	const doc = modal.box.ownerDocument ?? activeDocument;
	const win = doc.defaultView ?? window;
	const prefersReduced = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
	const coverKey = space.roles.coverImage;
	const ratingField = getSpaceRatingConfig(space).field;
	const schemaByKey = new Map(spaceIndex.getSchema(space).map(s => [s.key, s]));

	const resolveCover = (rec: VaultRecord): string | null => {
		if (!coverKey) return null;
		const rawImg = FormulaEngine.getRecordValue(rec, coverKey, space.formulas);
		return rawImg ? spaceIndex.resolveImageSrc(rawImg) : null;
	};

	// Atmospheric blurred backdrop mounted behind all modal content
	const bgLayer = modal.box.createDiv('bc-rand-backdrop');
	modal.box.prepend(bgLayer);

	// Top utility bar: compact D20 | Reel switcher (left) + crisp ESC button (right)
	const topBar = modal.box.createDiv('bc-rand-topbar');
	const seg = topBar.createDiv('bc-rand-mode-seg');
	seg.setAttribute('role', 'tablist');
	const d20ModeBtn = seg.createEl('button', {
		type: 'button',
		cls: 'bc-rand-mode-btn bc-mono',
		attr: { role: 'tab', 'aria-selected': String(mode === 'd20') },
	});
	createIcon(d20ModeBtn, 'dices', 12);
	d20ModeBtn.createSpan({ text: t('rand_mode_d20') });

	const reelModeBtn = seg.createEl('button', {
		type: 'button',
		cls: 'bc-rand-mode-btn bc-mono',
		attr: { role: 'tab', 'aria-selected': String(mode === 'reel') },
	});
	createIcon(reelModeBtn, 'gallery-horizontal-end', 12);
	reelModeBtn.createSpan({ text: t('rand_mode_reel') });

	const topRight = topBar.createDiv('bc-rand-top-right');
	const historyBtn = topRight.createEl('button', {
		type: 'button',
		cls: 'bc-rand-hist-btn bc-mono bc-hidden',
		attr: { title: t('rand_recent_rolls'), 'aria-label': t('rand_recent_rolls') },
	});
	createIcon(historyBtn, 'history', 12);
	const historyCountEl = historyBtn.createSpan({ cls: 'bc-rand-hist-cnt', text: '0' });

	const escBtn = topRight.createEl('button', {
		type: 'button',
		text: 'ESC',
		cls: 'bc-rand-esc-btn bc-mono',
	});
	escBtn.onclick = () => modal.close();

	// Centered Editorial Crest Header
	const crest = modal.box.createDiv('bc-rand-crest');
	crest.createEl('h2', {
		cls: 'bc-rand-crest-title bc-display',
		text: `${t('rec_pick_random')} · ${space.name}`,
	});
	crest.createDiv({ cls: 'bc-rand-crest-sub bc-mono', text: crestSubText });
	const crestRule = crest.createDiv('bc-rand-crest-rule');
	crestRule.createSpan({ cls: 'bc-rand-crest-diamond', attr: { 'aria-hidden': 'true' } });

	// ── STAGE 1: BG3-INSPIRED ARCANE D20 ARENA ──
	const arena = modal.box.createDiv('bc-rand-arena');
	const sparkCanvas = arena.createEl('canvas', { cls: 'bc-rand-sparks' });
	arena.createDiv('bc-rand-ring');
	const shockwave = arena.createDiv('bc-rand-shockwave');

	const d20Btn = arena.createEl('button', {
		type: 'button',
		cls: 'bc-rand-d20-btn',
		attr: { title: t('rand_d20_tip'), 'aria-label': t('rand_roll_d20') },
	});
	d20Btn.appendChild(buildD20Svg(doc));
	const d20NumEl = d20Btn.createSpan({ cls: 'bc-rand-d20-num bc-display', text: '20' });
	const d20HintEl = arena.createDiv({ cls: 'bc-rand-d20-hint bc-mono', text: t('rand_d20_tip') });
	const winnerStage = arena.createDiv('bc-rand-winner-stage');

	// ── STAGE 2: HORIZONTAL COVER ROULETTE REEL ──
	const reelBlock = modal.box.createDiv('bc-rand-reel-block');
	const reelSection = reelBlock.createDiv('bc-rand-reel-wrap');
	const pointerTop = reelSection.createDiv('bc-rand-pointer-top');
	createIcon(pointerTop, 'chevron-down', 14);
	const reelViewport = reelSection.createDiv('bc-rand-reel-viewport');
	reelSection.createDiv('bc-rand-center-frame');
	const reelTrack = reelViewport.createDiv('bc-rand-reel-track');
	const reelCaption = reelBlock.createDiv('bc-rand-reel-caption');

	// ── SHARED SEQUENTIAL MODIFIER / TRAIT CARDS ROW ──
	const modCardsEl = modal.box.createDiv('bc-rand-mods');

	// ── ACTION FOOTER ──
	const foot = modal.box.createDiv('bc-rand-foot');
	const rollBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono bc-rand-roll-btn' });
	const rollBtnIcon = rollBtn.createSpan('bc-rand-roll-ico');
	const rollBtnLbl = rollBtn.createSpan();
	rollBtn.disabled = items.length <= 1;

	const inspectBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	createIcon(inspectBtn, 'panel-right-open', 13);
	inspectBtn.createSpan({ text: t('rand_inspect') });

	const openBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
	createIcon(openBtn, 'arrow-up-right', 13);
	openBtn.createSpan({ text: t('inspector_open') });

	const syncModeUi = () => {
		modal.box.dataset.randMode = mode;
		d20ModeBtn.classList.toggle('is-active', mode === 'd20');
		reelModeBtn.classList.toggle('is-active', mode === 'reel');
		d20ModeBtn.setAttribute('aria-selected', String(mode === 'd20'));
		reelModeBtn.setAttribute('aria-selected', String(mode === 'reel'));
		rollBtnIcon.empty();
		createIcon(rollBtnIcon, mode === 'd20' ? 'dices' : 'shuffle', 14);
		rollBtnLbl.textContent = mode === 'd20' ? t('rand_roll_d20') : t('rand_spin_again');
	};
	syncModeUi();

	const history: VaultRecord[] = [];
	const seenInCycle = new Set<string>(initialExcludePath ? [initialExcludePath] : []);
	let currentRec: VaultRecord = items[0];
	let lastDiceVal = 20;
	let rolling = false;
	let activeWinnerCard: HTMLElement | null = null;

	const activeTimers: number[] = [];
	let raf1: number | null = null;
	let raf2: number | null = null;
	let sparkRaf: number | null = null;

	const scheduleTimeout = (fn: () => void, ms: number): void => {
		const id = win.setTimeout(() => {
			const idx = activeTimers.indexOf(id);
			if (idx >= 0) activeTimers.splice(idx, 1);
			if (modal.isOpen()) fn();
		}, ms);
		activeTimers.push(id);
	};

	const clearTimers = () => {
		for (const id of activeTimers) win.clearTimeout(id);
		activeTimers.length = 0;
		if (raf1 !== null) { win.cancelAnimationFrame(raf1); raf1 = null; }
		if (raf2 !== null) { win.cancelAnimationFrame(raf2); raf2 = null; }
		if (sparkRaf !== null) { win.cancelAnimationFrame(sparkRaf); sparkRaf = null; }
	};

	const pickNextCandidate = (): VaultRecord => {
		if (items.length === 1) return items[0];
		let pool = items.filter(r => !seenInCycle.has(r.filePath));
		if (!pool.length) {
			seenInCycle.clear();
			if (currentRec) seenInCycle.add(currentRec.filePath);
			pool = items.filter(r => !seenInCycle.has(r.filePath));
			if (!pool.length) pool = items;
		}
		const chosen = pool[Math.floor(Math.random() * pool.length)];
		seenInCycle.add(chosen.filePath);
		return chosen;
	};

	const setBackdrop = (rec: VaultRecord | null) => {
		bgLayer.empty();
		bgLayer.classList.remove('is-visible');
		if (!rec) return;
		const src = resolveCover(rec);
		if (src) {
			bgLayer.createEl('img', { cls: 'bc-rand-bg-img', attr: { loading: 'lazy', decoding: 'async', alt: '', src } });
			bgLayer.classList.add('is-visible');
		}
	};

	const iconForProperty = (propKey: string): string => {
		const schema = schemaByKey.get(propKey);
		const norm = propKey.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
		if (schema?.type === 'date' || propKey === space.roles.primaryDate || /date|year/.test(norm)) return 'calendar';
		if (schema?.type === 'boolean') return 'check-circle-2';
		if (schema?.type === 'list' || /genre|tag|platform|store/.test(norm)) return 'tag';
		if (schema?.type === 'number' || /time|hour|min|page|ep|chap|runtime|score|rating/.test(norm)) return 'clock';
		if (/author|dev|studio|director|publisher/.test(norm)) return 'user';
		if (/state|status|owner/.test(norm)) return 'bookmark';
		return 'layers';
	};

	const extractTraitCards = (rec: VaultRecord): TraitCardData[] => {
		const isUseful = (k: string): boolean => {
			if (!k || k === coverKey || (ratingField && k === ratingField)) return false;
			return !TECHNICAL_META_RE.test(k.replace(/[^a-zA-Z0-9]/g, ''));
		};

		const preferred: string[] = [];
		const secondary: string[] = [];
		const seen = new Set<string>();
		const pushKey = (k: string) => {
			if (!isUseful(k) || seen.has(k)) return;
			seen.add(k);
			if (PREFERRED_META_RE.test(k.replace(/[^a-zA-Z0-9]/g, ''))) preferred.push(k);
			else secondary.push(k);
		};

		if (space.roles.primaryDate) pushKey(space.roles.primaryDate);
		for (const k of visibleProperties) pushKey(k);
		for (const k of Object.keys(rec.fields)) pushKey(k);

		const ordered = [...preferred, ...secondary];
		const out: TraitCardData[] = [];
		let hasReleaseDateLike = false;
		for (const pk of ordered) {
			if (out.length >= MAX_TRAIT_CARDS) break;
			const norm = pk.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
			if (hasReleaseDateLike && (norm === 'year' || norm === 'releasedate' || norm === 'publishdate')) continue;
			const raw = FormulaEngine.getRecordValue(rec, pk, space.formulas);
			const formatted = formatRecordCellValue(raw, resolvePropertyFormat(space, pk));
			if (!formatted || formatted === '—') continue;
			if (norm === 'year' || norm === 'releasedate' || norm === 'publishdate') hasReleaseDateLike = true;
			out.push({
				key: pk,
				value: formatted,
				icon: iconForProperty(pk),
			});
		}
		return out;
	};

	const renderTraitCards = (rec: VaultRecord, state: 'dim' | 'lit' | 'sequential') => {
		const traits = extractTraitCards(rec);
		modCardsEl.empty();
		if (!traits.length) {
			modCardsEl.classList.add('bc-hidden');
			return;
		}
		modCardsEl.classList.remove('bc-hidden');
		modCardsEl.dataset.cols = String(traits.length);

		traits.forEach((tr, idx) => {
			const card = modCardsEl.createDiv('bc-rand-mod-card');
			if (state === 'lit') card.classList.add('is-lit');
			card.setAttribute('title', `${tr.key}: ${tr.value}`);

			card.createSpan({ cls: 'bc-rand-mod-val bc-mono', text: tr.value });
			const ico = card.createSpan('bc-rand-mod-ico');
			createIcon(ico, tr.icon, 14);
			card.createSpan({ cls: 'bc-rand-mod-lbl bc-mono', text: tr.key });

			if (state === 'sequential') {
				scheduleTimeout(() => {
					card.classList.add('is-lit', 'is-flash');
				}, 110 + idx * 105);
			}
		});
	};

	const fireSparks = (isCrit: boolean) => {
		if (prefersReduced) return;
		const ctx = sparkCanvas.getContext('2d');
		if (!ctx) return;

		const w = arena.clientWidth || 508;
		const h = arena.clientHeight || 224;
		sparkCanvas.width = w;
		sparkCanvas.height = h;
		const cx = w / 2;
		const cy = h / 2;

		const cs = win.getComputedStyle(modal.box);
		const accentColor = cs.getPropertyValue('--bc-accent').trim() || '#8b7cf6';
		const goldColor = cs.getPropertyValue('--bc-hue-6').trim() || '#d9c34a';
		const blueColor = cs.getPropertyValue('--bc-hue-2').trim() || '#58a8d4';

		const count = isCrit ? 42 : 26;
		const sparks: SparkParticle[] = [];
		for (let i = 0; i < count; i++) {
			const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.36;
			const speed = 2.2 + Math.random() * (isCrit ? 5.6 : 4.6);
			const roll = Math.random();
			const color = isCrit
				? (roll > 0.28 ? goldColor : accentColor)
				: (roll > 0.45 ? accentColor : (roll > 0.2 ? goldColor : blueColor));
			sparks.push({
				x: cx,
				y: cy,
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				r: 1.5 + Math.random() * 2.3,
				life: 1,
				color,
			});
		}

		if (sparkRaf !== null) win.cancelAnimationFrame(sparkRaf);
		const step = () => {
			if (!modal.isOpen()) {
				sparkRaf = null;
				return;
			}
			ctx.clearRect(0, 0, w, h);
			let alive = false;
			for (const s of sparks) {
				s.x += s.vx;
				s.y += s.vy;
				s.vx *= 0.94;
				s.vy *= 0.94;
				s.life -= 0.032;
				if (s.life > 0) {
					alive = true;
					ctx.globalAlpha = s.life;
					ctx.fillStyle = s.color;
					ctx.beginPath();
					ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
					ctx.fill();
				}
			}
			ctx.globalAlpha = 1;
			if (alive) {
				sparkRaf = win.requestAnimationFrame(step);
			} else {
				ctx.clearRect(0, 0, w, h);
				sparkRaf = null;
			}
		};
		step();
	};

	const renderD20Winner = (rec: VaultRecord, diceVal: number) => {
		winnerStage.empty();
		const isCrit = diceVal === 20;

		const poster = winnerStage.createDiv('bc-rand-winner-poster');
		if (isCrit) poster.classList.add('is-crit');
		const src = resolveCover(rec);
		if (src) {
			poster.createEl('img', {
				cls: 'bc-rand-winner-img',
				attr: { loading: 'lazy', decoding: 'async', alt: rec.title, src },
			});
		} else {
			poster.createDiv({
				cls: 'bc-rand-winner-mono bc-display',
				text: rec.title.slice(0, 2).toUpperCase(),
			});
		}

		const rollTag = poster.createSpan({
			cls: `bc-rand-roll-tag bc-mono${isCrit ? ' is-crit' : ''}`,
		});
		if (isCrit) {
			const sp = rollTag.createSpan('bc-rand-crit-ico');
			createIcon(sp, 'sparkles', 10);
		}
		rollTag.createSpan({ text: isCrit ? 'NAT 20' : `D20 · ${diceVal}` });

		const info = winnerStage.createDiv('bc-rand-winner-info');
		const eyebrow = info.createDiv({
			cls: `bc-rand-winner-eyebrow bc-mono${isCrit ? ' is-crit' : ''}`,
		});
		if (isCrit) {
			const ico = eyebrow.createSpan('bc-rand-eyebrow-ico');
			createIcon(ico, 'sparkles', 11);
		}
		eyebrow.createSpan({ text: isCrit ? t('rand_crit_match') : t('rand_selected_pool') });

		info.createEl('h3', { cls: 'bc-rand-winner-title bc-display', text: rec.title });

		const rating = extractRecordRating(rec, space);
		if (rating) {
			const rRow = info.createDiv('bc-rand-rating bc-mono');
			appendStarRating(rRow, rating.raw, rating.scale, 13);
			rRow.createSpan({ text: `${rating.raw}/${rating.scale}`, cls: 'bc-rand-score' });
		}

		const metaSub = info.createDiv('bc-rand-winner-sub bc-mono');
		metaSub.textContent = cleanScope ? `${space.name} · ${cleanScope}` : space.name;
	};

	const renderReelCaption = (rec: VaultRecord, isRolling: boolean) => {
		reelCaption.empty();
		reelCaption.classList.toggle('is-rolling', isRolling);
		if (isRolling) {
			const msg = reelCaption.createDiv('bc-rand-rolling-msg bc-mono');
			createIcon(msg, 'sparkles', 13);
			msg.createSpan({ text: t('rand_spinning') });
			return;
		}
		reelCaption.createEl('h3', { cls: 'bc-rand-reel-title bc-display', text: rec.title });
		const rating = extractRecordRating(rec, space);
		if (rating) {
			const rRow = reelCaption.createDiv('bc-rand-rating bc-mono');
			appendStarRating(rRow, rating.raw, rating.scale, 13);
			rRow.createSpan({ text: `${rating.raw}/${rating.scale}`, cls: 'bc-rand-score' });
		}
	};

	const pushHistory = (rec: VaultRecord) => {
		const existingIdx = history.findIndex(x => x.filePath === rec.filePath);
		if (existingIdx >= 0) history.splice(existingIdx, 1);
		history.unshift(rec);
		if (history.length > MAX_HISTORY + 1) history.length = MAX_HISTORY + 1;
	};

	const renderHistory = () => {
		const prev = history.filter(r => r.filePath !== currentRec.filePath).slice(0, MAX_HISTORY);
		if (!prev.length) {
			historyBtn.classList.add('bc-hidden');
			return;
		}
		historyBtn.classList.remove('bc-hidden');
		historyCountEl.textContent = String(prev.length);
	};

	historyBtn.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(historyBtn, 'rand-history')) return;
		const prev = history.filter(r => r.filePath !== currentRec.filePath).slice(0, MAX_HISTORY);
		if (!prev.length) return;
		const pop = createAnchoredPopover({
			host: historyBtn,
			key: 'rand-history',
			align: 'right',
			width: '260px',
			maxHeight: 290,
		});
		pop.el.classList.add('bc-rand-hist-pop');
		pop.el.createDiv({ cls: 'bc-rand-hist-pop-hd bc-mono', text: t('rand_recent_rolls') });
		const list = pop.el.createDiv('bc-rand-hist-pop-list');
		for (const rec of prev) {
			const item = list.createEl('button', {
				type: 'button',
				cls: 'bc-rand-hist-pop-item',
				attr: { title: rec.title },
			});
			const src = resolveCover(rec);
			if (src) {
				item.createEl('img', { cls: 'bc-rand-hist-thumb', attr: { loading: 'lazy', decoding: 'async', alt: '', src } });
			} else {
				const ph = item.createSpan({ cls: 'bc-rand-hist-ph bc-display', text: rec.title.slice(0, 2).toUpperCase() });
				ph.setAttribute('aria-hidden', 'true');
			}
			item.createSpan({ text: rec.title, cls: 'bc-rand-hist-txt' });
			item.onclick = () => {
				pop.close();
				clearTimers();
				rolling = false;
				d20NumEl.textContent = String(lastDiceVal);
				currentRec = rec;
				onPicked?.(rec.filePath);
				showSettledStatic(rec);
				renderHistory();
			};
		}
	};

	const appendReelTile = (parent: HTMLElement, rec: VaultRecord): HTMLElement => {
		const tile = parent.createDiv('bc-rand-tile');
		const src = resolveCover(rec);
		if (src) {
			tile.createEl('img', {
				attr: { loading: 'lazy', decoding: 'async', alt: rec.title, src },
			});
		} else {
			tile.createDiv({
				cls: 'bc-rand-ph bc-display',
				text: rec.title.slice(0, 2).toUpperCase(),
			});
		}
		return tile;
	};

	const centerOffsetForIndex = (index: number): number => {
		const vw = reelViewport.clientWidth || 508;
		const tileCenter = index * REEL_STEP + REEL_CARD_W / 2;
		return Math.round(vw / 2 - tileCenter);
	};

	const mountStaticReel = (target: VaultRecord) => {
		reelTrack.empty();
		reelTrack.classList.remove('is-spinning-trans', 'is-fast-trans');
		const sideCount = 3;
		const strip: VaultRecord[] = [];
		for (let i = 0; i < sideCount * 2 + 1; i++) {
			strip.push(i === sideCount ? target : items[Math.floor(Math.random() * items.length)]);
		}
		activeWinnerCard = null;
		strip.forEach((rec, i) => {
			const tile = appendReelTile(reelTrack, rec);
			if (i === sideCount) {
				tile.classList.add('is-winner');
				activeWinnerCard = tile;
			}
		});
		reelTrack.style.setProperty('--bc-reel-x', `${centerOffsetForIndex(sideCount)}px`);
		reelSection.classList.remove('is-spinning');
		reelSection.classList.add('is-landed');
	};

	const showSettledStatic = (target: VaultRecord) => {
		setBackdrop(target);
		renderTraitCards(target, 'lit');
		if (mode === 'd20') {
			arena.classList.remove('is-rolling');
			arena.classList.add('is-revealed');
			renderD20Winner(target, lastDiceVal);
		} else {
			mountStaticReel(target);
			renderReelCaption(target, false);
		}
	};

	const finishRollCommon = (target: VaultRecord, sequentialTraits: boolean) => {
		rolling = false;
		currentRec = target;
		pushHistory(target);
		onPicked?.(target.filePath);
		setBackdrop(target);
		renderTraitCards(target, sequentialTraits && !prefersReduced ? 'sequential' : 'lit');
		renderHistory();
	};

	const startD20Roll = () => {
		clearTimers();
		const target = pickNextCandidate();
		const diceVal = Math.random() < 0.22 ? 20 : (8 + Math.floor(Math.random() * 12));
		lastDiceVal = diceVal;

		if (prefersReduced || items.length <= 1) {
			d20NumEl.textContent = String(diceVal);
			arena.classList.remove('is-rolling');
			arena.classList.add('is-revealed');
			renderD20Winner(target, diceVal);
			finishRollCommon(target, false);
			return;
		}

		rolling = true;
		arena.classList.remove('is-revealed', 'is-crit-impact');
		arena.classList.add('is-rolling');
		shockwave.classList.remove('is-burst', 'is-crit');
		setBackdrop(null);
		renderTraitCards(target, 'dim');
		d20HintEl.classList.add('is-hidden');

		// Rapidly cycle D20 face numbers during the tumble
		let step = 0;
		const cycleNum = () => {
			if (step < 10) {
				d20NumEl.textContent = String(1 + Math.floor(Math.random() * 20));
				step += 1;
				scheduleTimeout(cycleNum, 52 + step * 5);
			} else {
				d20NumEl.textContent = String(diceVal);
			}
		};
		cycleNum();

		// Impact burst -> golden/accent shockwave + particle sparks -> winner card rise
		scheduleTimeout(() => {
			arena.classList.remove('is-rolling');
			const isCrit = diceVal === 20;
			if (isCrit) {
				arena.classList.add('is-crit-impact');
				shockwave.classList.add('is-crit');
			}
			void shockwave.offsetWidth;
			shockwave.classList.add('is-burst');
			fireSparks(isCrit);

			scheduleTimeout(() => {
				renderD20Winner(target, diceVal);
				arena.classList.add('is-revealed');
				finishRollCommon(target, true);
			}, D20_REVEAL_DELAY_MS);
		}, D20_IMPACT_MS);
	};

	const startReelRoll = () => {
		clearTimers();
		const target = pickNextCandidate();
		if (prefersReduced || items.length <= 1) {
			mountStaticReel(target);
			renderReelCaption(target, false);
			finishRollCommon(target, false);
			return;
		}

		const strip: VaultRecord[] = [];
		for (let i = 0; i < REEL_TOTAL_ITEMS; i++) {
			if (i === REEL_WIN_INDEX) {
				strip.push(target);
			} else {
				let rnd = items[Math.floor(Math.random() * items.length)];
				if (items.length > 2 && i > 0 && rnd.filePath === strip[i - 1].filePath) {
					rnd = items[Math.floor(Math.random() * items.length)];
				}
				strip.push(rnd);
			}
		}

		reelTrack.empty();
		activeWinnerCard = null;
		strip.forEach((rec, idx) => {
			const tile = appendReelTile(reelTrack, rec);
			if (idx === REEL_WIN_INDEX) activeWinnerCard = tile;
		});

		rolling = true;
		reelSection.classList.remove('is-landed');
		reelSection.classList.add('is-spinning');
		setBackdrop(null);
		renderReelCaption(target, true);
		renderTraitCards(target, 'dim');

		reelTrack.classList.remove('is-spinning-trans', 'is-fast-trans');
		reelTrack.style.setProperty('--bc-reel-x', `${centerOffsetForIndex(2)}px`);

		raf1 = win.requestAnimationFrame(() => {
			raf1 = null;
			raf2 = win.requestAnimationFrame(() => {
				raf2 = null;
				if (!modal.isOpen()) return;
				reelTrack.classList.add('is-spinning-trans');
				reelTrack.style.setProperty('--bc-reel-x', `${centerOffsetForIndex(REEL_WIN_INDEX)}px`);
			});
		});

		const settleReel = () => {
			activeWinnerCard?.classList.add('is-winner');
			reelSection.classList.remove('is-spinning');
			reelSection.classList.add('is-landed');
			renderReelCaption(target, false);
			finishRollCommon(target, true);
		};

		scheduleTimeout(settleReel, REEL_SPIN_MS + 30);

		reelViewport.onclick = () => {
			if (!rolling || mode !== 'reel') return;
			clearTimers();
			reelTrack.classList.remove('is-spinning-trans');
			reelTrack.classList.add('is-fast-trans');
			reelTrack.style.setProperty('--bc-reel-x', `${centerOffsetForIndex(REEL_WIN_INDEX)}px`);
			settleReel();
		};
	};

	const startRoll = () => {
		closeAllPopovers();
		if (mode === 'd20') startD20Roll();
		else startReelRoll();
	};

	const switchMode = (next: PickerMode) => {
		if (mode === next) return;
		mode = next;
		writeSavedMode(app, mode);
		syncModeUi();
		if (items.length <= 1) {
			showSettledStatic(currentRec);
			return;
		}
		startRoll();
	};

	d20ModeBtn.onclick = () => switchMode('d20');
	reelModeBtn.onclick = () => switchMode('reel');
	d20Btn.onclick = () => startRoll();
	rollBtn.onclick = () => startRoll();

	inspectBtn.onclick = () => {
		if (rolling) return;
		const rec = currentRec;
		modal.close();
		onInspect(rec);
	};
	openBtn.onclick = () => {
		if (rolling) return;
		const rec = currentRec;
		modal.close();
		onOpenNote(rec);
	};

	const onKey = (e: KeyboardEvent) => {
		if (!modal.isOpen()) return;
		if ((e.key === 'r' || e.key === 'R' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.altKey) {
			const tag = (e.target as HTMLElement | null)?.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA') return;
			if (items.length > 1) {
				e.preventDefault();
				startRoll();
			}
		}
	};
	doc.addEventListener('keydown', onKey);
	modal.onDispose(() => {
		clearTimers();
		doc.removeEventListener('keydown', onKey);
	});

	startRoll();
}
