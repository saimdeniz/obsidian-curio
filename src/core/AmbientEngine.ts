import type { ResolvedSeasonTheme, SeasonDecorMode, SeasonTheme } from '../types';
import { resolveEffectiveSeason } from './SeasonalDecor';

interface SnowParticle {
	x: number;
	y: number;
	size: number;
	vy: number;
	vx: number;
	swayAmp: number;
	swayFreq: number;
	phase: number;
	rot: number;
	rotSpeed: number;
	alpha: number;
	crystalline: boolean;
}

interface LeafParticle {
	x: number;
	y: number;
	size: number;
	vy: number;
	vx: number;
	swayAmp: number;
	phase: number;
	tumble: number;
	tumbleSpeed: number;
	rot: number;
	rotSpeed: number;
	spriteIdx: number;
	alpha: number;
}

interface SakuraPetal {
	x: number;
	y: number;
	size: number;
	vy: number;
	vx: number;
	swayAmp: number;
	swayFreq: number;
	phase: number;
	tumble: number;
	tumbleSpeed: number;
	rot: number;
	rotSpeed: number;
	spriteIdx: number;
	alpha: number;
}

interface SunMote {
	x: number;
	y: number;
	r: number;
	vx: number;
	vy: number;
	phase: number;
	pulseSpeed: number;
	warmth: number;
}

const AUTUMN_COLORS = ['#df783c', '#c84b3c', '#e6ad45', '#b95832'];
const SAKURA_COLORS = ['#fbcfe8', '#f9a8d4', '#f472b6', '#fde2f3'];
const MOTE_COLORS = ['255, 232, 148', '250, 198, 95'];
const RESIZE_DEBOUNCE_MS = 120;

/**
 * Crafted, GPU-friendly Single-<canvas> Seasonal Ambient Engine:
 * - Winter: Parallax bokeh snow + pre-rendered 6-point crystalline snowflakes with wind sway
 * - Autumn: Tumbling 3D-tilting vector autumn leaves (4 rich tones) with central veins
 * - Spring: Drifting 3D-fluttering sakura cherry blossom petals in 4 soft rose tones
 * - Summer: Softly breathing diagonal golden sunbeams + glowing sunlit motes
 *
 * Uses tiny offscreen sprite caches (<0.2ms/frame, zero per-frame gradient allocation)
 * and auto-pauses when hidden, zero-sized, or reduced-motion.
 */
export class AmbientEngine {
	private doc: Document;
	private win: Window;
	private canvas: HTMLCanvasElement;
	private ctx: CanvasRenderingContext2D | null;
	private season: ResolvedSeasonTheme = 'default';
	private decor: SeasonDecorMode = 'editorial';
	private animated = true;
	private rafId: number | null = null;
	private resizeTimer: number | null = null;
	private resizeObs: ResizeObserver | null = null;
	private visHandler: (() => void) | null = null;
	private reducedMotionQuery: MediaQueryList | null = null;
	private reducedMotionHandler: ((e: MediaQueryListEvent) => void) | null = null;
	private prefersReducedMotion = false;
	private hostWidth = 0;
	private hostHeight = 0;
	private destroyed = false;
	private time = 0;

	// Season-specific particle pools
	private snow: SnowParticle[] = [];
	private leaves: LeafParticle[] = [];
	private petals: SakuraPetal[] = [];
	private motes: SunMote[] = [];

	// Pre-rendered offscreen sprites (zero per-frame vector path or CanvasGradient overhead)
	private snowflakeSprite: HTMLCanvasElement | null = null;
	private snowBokehSprite: HTMLCanvasElement | null = null;
	private leafSprites: HTMLCanvasElement[] = [];
	private sakuraSprites: HTMLCanvasElement[] = [];
	private moteSprites: HTMLCanvasElement[] = [];
	private sunGlowSprite: HTMLCanvasElement | null = null;
	private sunRaySprite: HTMLCanvasElement | null = null;

	constructor(private host: HTMLElement) {
		this.doc = this.host.ownerDocument ?? activeDocument;
		this.win = this.doc.defaultView ?? window;
		this.canvas = createEl('canvas');
		this.canvas.className = 'bc-ambient-canvas';
		this.canvas.setAttribute('aria-hidden', 'true');
		this.host.prepend(this.canvas);
		this.ctx = this.canvas.getContext('2d');

		const mql = this.win.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
		if (mql) {
			this.reducedMotionQuery = mql;
			this.prefersReducedMotion = mql.matches;
			this.reducedMotionHandler = (e: MediaQueryListEvent) => {
				this.prefersReducedMotion = e.matches;
				this.syncLoop();
			};
			if (typeof mql.addEventListener === 'function') {
				mql.addEventListener('change', this.reducedMotionHandler);
			}
		}

		this.resize();
		const ResizeObserverCtor = (this.win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver
			?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
		if (ResizeObserverCtor) {
			this.resizeObs = new ResizeObserverCtor((entries) => {
				const entry = entries[entries.length - 1];
				if (entry) {
					const box = entry.borderBoxSize?.[0];
					const cw = box ? box.inlineSize : entry.contentRect.width;
					const ch = box ? box.blockSize : entry.contentRect.height;
					this.applySize(cw, ch);
				} else {
					this.resize();
				}
			});
			this.resizeObs.observe(this.host);
		}

		this.visHandler = () => {
			if (this.doc.hidden) this.stopLoop();
			else this.syncLoop();
		};
		this.doc.addEventListener('visibilitychange', this.visHandler);
	}

	update(season: SeasonTheme, animated: boolean, decor: SeasonDecorMode = 'editorial'): void {
		if (this.destroyed) return;
		const resolved = resolveEffectiveSeason(season);
		const nextDecor: SeasonDecorMode = resolved === 'default' ? 'particles' : decor;
		const changedSeason = this.season !== resolved;
		const changedFestive = (this.decor === 'festive') !== (nextDecor === 'festive');
		this.season = resolved;
		this.decor = nextDecor;
		this.animated = animated;
		this.host.dataset.season = resolved;
		this.host.dataset.seasonDecor = nextDecor;

		if (!this.resizeObs) {
			this.resize();
		}
		if (changedSeason || changedFestive) {
			this.clearResizeTimer();
			this.initSeason();
		}
		this.syncLoop();
	}

	destroy(): void {
		this.destroyed = true;
		this.clearResizeTimer();
		this.stopLoop();
		this.resizeObs?.disconnect();
		this.resizeObs = null;
		if (this.reducedMotionQuery && this.reducedMotionHandler) {
			if (typeof this.reducedMotionQuery.removeEventListener === 'function') {
				this.reducedMotionQuery.removeEventListener('change', this.reducedMotionHandler);
			}
		}
		this.reducedMotionQuery = null;
		this.reducedMotionHandler = null;
		this.hostWidth = 0;
		this.hostHeight = 0;
		if (this.visHandler) {
			this.doc.removeEventListener('visibilitychange', this.visHandler);
			this.visHandler = null;
		}
		this.snowflakeSprite = null;
		this.snowBokehSprite = null;
		this.leafSprites = [];
		this.sakuraSprites = [];
		this.moteSprites = [];
		this.sunGlowSprite = null;
		this.sunRaySprite = null;
		this.snow = [];
		this.leaves = [];
		this.petals = [];
		this.motes = [];
		this.ctx = null;
		this.canvas.remove();
	}

	private clearResizeTimer(): void {
		if (this.resizeTimer !== null) {
			this.win.clearTimeout(this.resizeTimer);
			this.resizeTimer = null;
		}
	}

	private resize(): void {
		if (this.destroyed) return;
		this.applySize(this.host.clientWidth, this.host.clientHeight);
	}

	private applySize(rawWidth: number, rawHeight: number): void {
		if (this.destroyed) return;
		const cw = Math.max(0, Math.round(rawWidth));
		const ch = Math.max(0, Math.round(rawHeight));
		if (cw === this.hostWidth && ch === this.hostHeight) {
			this.syncLoop();
			return;
		}
		this.hostWidth = cw;
		this.hostHeight = ch;
		if (cw <= 0 || ch <= 0) {
			this.clearResizeTimer();
			this.syncLoop();
			return;
		}
		if (this.canvas.width !== cw || this.canvas.height !== ch) {
			this.canvas.width = cw;
			this.canvas.height = ch;
			if (this.season !== 'default') {
				this.clearResizeTimer();
				this.resizeTimer = this.win.setTimeout(() => {
					this.resizeTimer = null;
					if (!this.destroyed && this.season !== 'default') {
						this.initSeason();
					}
				}, RESIZE_DEBOUNCE_MS);
			}
		}
		this.syncLoop();
	}

	private ensureSnowflakeSprite(): HTMLCanvasElement {
		if (this.snowflakeSprite) return this.snowflakeSprite;
		const s = createEl('canvas');
		s.width = 32;
		s.height = 32;
		const c = s.getContext('2d');
		if (c) {
			c.translate(16, 16);
			c.strokeStyle = 'rgba(225, 242, 255, 0.95)';
			c.lineCap = 'round';
			c.lineWidth = 1.4;
			for (let i = 0; i < 6; i++) {
				c.save();
				c.rotate((Math.PI / 3) * i);
				c.beginPath();
				c.moveTo(0, 0);
				c.lineTo(0, -12);
				// Delicate crystalline side branches
				c.moveTo(0, -6.5);
				c.lineTo(-3.2, -9.5);
				c.moveTo(0, -6.5);
				c.lineTo(3.2, -9.5);
				c.moveTo(0, -3.5);
				c.lineTo(-2, -5.2);
				c.moveTo(0, -3.5);
				c.lineTo(2, -5.2);
				c.stroke();
				c.restore();
			}
		}
		this.snowflakeSprite = s;
		return s;
	}

	private ensureSnowBokehSprite(): HTMLCanvasElement {
		if (this.snowBokehSprite) return this.snowBokehSprite;
		const s = createEl('canvas');
		s.width = 32;
		s.height = 32;
		const c = s.getContext('2d');
		if (c) {
			const grad = c.createRadialGradient(16, 16, 0, 16, 16, 16);
			grad.addColorStop(0, 'rgba(230, 245, 255, 0.95)');
			grad.addColorStop(1, 'rgba(180, 220, 248, 0)');
			c.fillStyle = grad;
			c.fillRect(0, 0, 32, 32);
		}
		this.snowBokehSprite = s;
		return s;
	}

	private ensureLeafSprites(): HTMLCanvasElement[] {
		if (this.leafSprites.length) return this.leafSprites;
		this.leafSprites = AUTUMN_COLORS.map(hex => {
			const s = createEl('canvas');
			s.width = 36;
			s.height = 36;
			const c = s.getContext('2d');
			if (c) {
				c.translate(18, 18);
				// Elegant pointed autumn leaf silhouette
				c.fillStyle = hex;
				c.beginPath();
				c.moveTo(0, -13);
				c.bezierCurveTo(6, -9, 12, -2, 8, 5);
				c.bezierCurveTo(5, 9, 2, 11, 0, 12);
				c.bezierCurveTo(-2, 11, -5, 9, -8, 5);
				c.bezierCurveTo(-12, -2, -6, -9, 0, -13);
				c.closePath();
				c.fill();

				// Stem & central vein
				c.strokeStyle = 'rgba(30, 16, 8, 0.42)';
				c.lineWidth = 1.1;
				c.lineCap = 'round';
				c.beginPath();
				c.moveTo(0, -10);
				c.lineTo(0, 15);
				c.moveTo(0, -3);
				c.lineTo(4.5, -6);
				c.moveTo(0, 2);
				c.lineTo(-5, -1);
				c.moveTo(0, 5);
				c.lineTo(4.5, 2.5);
				c.stroke();
			}
			return s;
		});
		return this.leafSprites;
	}

	private ensureSakuraSprites(): HTMLCanvasElement[] {
		if (this.sakuraSprites.length) return this.sakuraSprites;
		this.sakuraSprites = SAKURA_COLORS.map(hex => {
			const s = createEl('canvas');
			s.width = 32;
			s.height = 32;
			const c = s.getContext('2d');
			if (c) {
				c.translate(16, 16);
				const grad = c.createRadialGradient(0, 4, 1, 0, -2, 13);
				grad.addColorStop(0, '#fff5f9');
				grad.addColorStop(0.55, hex);
				grad.addColorStop(1, 'rgba(244, 114, 182, 0.85)');
				c.fillStyle = grad;
				c.beginPath();
				c.moveTo(0, 11);
				c.bezierCurveTo(8, 7, 10, -4, 4, -10);
				c.quadraticCurveTo(1.5, -11.5, 0, -8.2);
				c.quadraticCurveTo(-1.5, -11.5, -4, -10);
				c.bezierCurveTo(-10, -4, -8, 7, 0, 11);
				c.closePath();
				c.fill();
			}
			return s;
		});
		return this.sakuraSprites;
	}

	private ensureMoteSprites(): HTMLCanvasElement[] {
		if (this.moteSprites.length) return this.moteSprites;
		this.moteSprites = MOTE_COLORS.map(coreCol => {
			const s = createEl('canvas');
			s.width = 48;
			s.height = 48;
			const c = s.getContext('2d');
			if (c) {
				const grad = c.createRadialGradient(24, 24, 0, 24, 24, 24);
				grad.addColorStop(0, `rgba(${coreCol}, 1)`);
				grad.addColorStop(0.45, `rgba(${coreCol}, 0.33)`);
				grad.addColorStop(1, `rgba(${coreCol}, 0)`);
				c.fillStyle = grad;
				c.fillRect(0, 0, 48, 48);
			}
			return s;
		});
		return this.moteSprites;
	}

	private ensureSunGlowSprite(): HTMLCanvasElement {
		if (this.sunGlowSprite) return this.sunGlowSprite;
		const s = createEl('canvas');
		s.width = 128;
		s.height = 128;
		const c = s.getContext('2d');
		if (c) {
			const grad = c.createRadialGradient(64, 64, 2, 64, 64, 64);
			grad.addColorStop(0, 'rgba(255, 222, 130, 1)');
			grad.addColorStop(0.42, 'rgba(245, 190, 88, 0.45)');
			grad.addColorStop(1, 'rgba(245, 190, 88, 0)');
			c.fillStyle = grad;
			c.fillRect(0, 0, 128, 128);
		}
		this.sunGlowSprite = s;
		return s;
	}

	private ensureSunRaySprite(): HTMLCanvasElement {
		if (this.sunRaySprite) return this.sunRaySprite;
		const s = createEl('canvas');
		s.width = 128;
		s.height = 128;
		const c = s.getContext('2d');
		if (c) {
			const grad = c.createLinearGradient(0, 64, 128, 64);
			grad.addColorStop(0, 'rgba(255, 228, 148, 1)');
			grad.addColorStop(0.7, 'rgba(255, 206, 110, 0.35)');
			grad.addColorStop(1, 'rgba(255, 206, 110, 0)');
			c.fillStyle = grad;
			c.beginPath();
			c.moveTo(0, 64);
			c.lineTo(128, 0);
			c.lineTo(128, 128);
			c.closePath();
			c.fill();
		}
		this.sunRaySprite = s;
		return s;
	}

	private initSeason(): void {
		const w = Math.max(400, this.canvas.width);
		const h = Math.max(300, this.canvas.height);
		this.snow = [];
		this.leaves = [];
		this.petals = [];
		this.motes = [];

		const festive = this.decor === 'festive';
		if (this.season === 'winter') {
			this.ensureSnowflakeSprite();
			this.ensureSnowBokehSprite();
			const total = festive ? 76 : 44;
			const crystalCount = festive ? 32 : 16;
			for (let i = 0; i < total; i++) {
				const crystalline = i < crystalCount;
				this.snow.push({
					x: Math.random() * w,
					y: Math.random() * h,
					size: crystalline
						? (festive ? 10 + Math.random() * 11 : 8 + Math.random() * 8)
						: (festive ? 2.5 + Math.random() * 5.2 : 2 + Math.random() * 4.5),
					vy: crystalline ? 0.55 + Math.random() * 0.65 : 0.25 + Math.random() * 0.55,
					vx: 0.12 + Math.random() * 0.25,
					swayAmp: 0.35 + Math.random() * 0.65,
					swayFreq: 0.012 + Math.random() * 0.016,
					phase: Math.random() * Math.PI * 2,
					rot: Math.random() * Math.PI * 2,
					rotSpeed: (Math.random() - 0.5) * 0.018,
					alpha: crystalline
						? (festive ? 0.48 + Math.random() * 0.38 : 0.28 + Math.random() * 0.32)
						: (festive ? 0.24 + Math.random() * 0.34 : 0.16 + Math.random() * 0.28),
					crystalline,
				});
			}
		} else if (this.season === 'autumn') {
			this.ensureLeafSprites();
			const count = festive ? 34 : 22;
			for (let i = 0; i < count; i++) {
				this.leaves.push({
					x: Math.random() * w,
					y: Math.random() * h,
					size: festive ? 14 + Math.random() * 12 : 13 + Math.random() * 11,
					vy: 0.45 + Math.random() * 0.55,
					vx: 0.28 + Math.random() * 0.42,
					swayAmp: 0.65 + Math.random() * 0.9,
					phase: Math.random() * Math.PI * 2,
					tumble: Math.random() * Math.PI * 2,
					tumbleSpeed: 0.02 + Math.random() * 0.03,
					rot: Math.random() * Math.PI * 2,
					rotSpeed: (Math.random() - 0.5) * 0.025,
					spriteIdx: i % AUTUMN_COLORS.length,
					alpha: festive ? 0.46 + Math.random() * 0.38 : 0.28 + Math.random() * 0.34,
				});
			}
		} else if (this.season === 'spring') {
			this.ensureSakuraSprites();
			const count = festive ? 48 : 32;
			for (let i = 0; i < count; i++) {
				this.petals.push({
					x: Math.random() * w,
					y: Math.random() * h,
					size: festive ? 9 + Math.random() * 9 : 8 + Math.random() * 8,
					vy: 0.36 + Math.random() * 0.5,
					vx: 0.24 + Math.random() * 0.42,
					swayAmp: 0.45 + Math.random() * 0.75,
					swayFreq: 0.015 + Math.random() * 0.018,
					phase: Math.random() * Math.PI * 2,
					tumble: Math.random() * Math.PI * 2,
					tumbleSpeed: 0.022 + Math.random() * 0.032,
					rot: Math.random() * Math.PI * 2,
					rotSpeed: (Math.random() - 0.5) * 0.026,
					spriteIdx: i % SAKURA_COLORS.length,
					alpha: festive ? 0.5 + Math.random() * 0.36 : 0.34 + Math.random() * 0.38,
				});
			}
		} else if (this.season === 'summer') {
			this.ensureMoteSprites();
			this.ensureSunGlowSprite();
			this.ensureSunRaySprite();
			const count = festive ? 44 : 28;
			for (let i = 0; i < count; i++) {
				this.motes.push({
					x: Math.random() * w,
					y: Math.random() * h,
					r: festive ? 1.8 + Math.random() * 3.1 : 1.5 + Math.random() * 2.6,
					vx: (Math.random() - 0.5) * 0.22,
					vy: -0.14 - Math.random() * 0.24,
					phase: Math.random() * Math.PI * 2,
					pulseSpeed: 0.018 + Math.random() * 0.025,
					warmth: Math.random(),
				});
			}
		}
	}

	private shouldAnimate(): boolean {
		if (this.destroyed || this.season === 'default' || !this.animated || this.doc.hidden) return false;
		if (this.hostWidth <= 0 || this.hostHeight <= 0) return false;
		if (this.prefersReducedMotion) return false;
		return this.canvas.isConnected;
	}

	private syncLoop(): void {
		if (!this.shouldAnimate()) {
			this.stopLoop();
			this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
			return;
		}
		if (this.rafId === null) {
			this.rafId = this.win.requestAnimationFrame(this.tick);
		}
	}

	private stopLoop(): void {
		if (this.rafId !== null) {
			this.win.cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
	}

	private tick = (): void => {
		this.rafId = null;
		if (!this.shouldAnimate() || !this.ctx) return;

		const ctx = this.ctx;
		const w = this.canvas.width;
		const h = this.canvas.height;
		this.time += 0.012;
		ctx.clearRect(0, 0, w, h);

		if (this.season === 'winter') this.drawWinter(ctx, w, h);
		else if (this.season === 'autumn') this.drawAutumn(ctx, w, h);
		else if (this.season === 'spring') this.drawSpringSakura(ctx, w, h);
		else if (this.season === 'summer') this.drawSummerSun(ctx, w, h);

		this.rafId = this.win.requestAnimationFrame(this.tick);
	};

	private drawWinter(ctx: CanvasRenderingContext2D, w: number, h: number): void {
		const sprite = this.ensureSnowflakeSprite();
		const bokehSprite = this.ensureSnowBokehSprite();
		for (const p of this.snow) {
			p.phase += p.swayFreq;
			p.rot += p.rotSpeed;
			p.x += p.vx + Math.sin(p.phase) * p.swayAmp;
			p.y += p.vy;
			if (p.y > h + 20) { p.y = -20; p.x = Math.random() * w; }
			if (p.x > w + 20) p.x = -20;
			if (p.x < -20) p.x = w + 20;

			if (p.crystalline) {
				ctx.save();
				ctx.globalAlpha = p.alpha;
				ctx.translate(p.x, p.y);
				ctx.rotate(p.rot);
				ctx.drawImage(sprite, -p.size / 2, -p.size / 2, p.size, p.size);
				ctx.restore();
			} else {
				ctx.globalAlpha = p.alpha;
				const d = p.size * 2;
				ctx.drawImage(bokehSprite, p.x - p.size, p.y - p.size, d, d);
			}
		}
		ctx.globalAlpha = 1;
	}

	private drawAutumn(ctx: CanvasRenderingContext2D, w: number, h: number): void {
		const sprites = this.ensureLeafSprites();
		for (const lf of this.leaves) {
			lf.phase += 0.018;
			lf.tumble += lf.tumbleSpeed;
			lf.rot += lf.rotSpeed;
			lf.x += lf.vx + Math.sin(lf.phase) * lf.swayAmp;
			lf.y += lf.vy + Math.cos(lf.phase * 1.3) * 0.14;

			if (lf.y > h + 28) { lf.y = -28; lf.x = Math.random() * (w * 1.1) - w * 0.1; }
			if (lf.x > w + 28) lf.x = -28;

			ctx.save();
			ctx.globalAlpha = lf.alpha;
			ctx.translate(lf.x, lf.y);
			ctx.rotate(lf.rot);
			// Natural 3D flutter tilt as leaf turns in air
			const flutter = 0.45 + Math.abs(Math.cos(lf.tumble)) * 0.55;
			ctx.scale(1, flutter);
			ctx.drawImage(sprites[lf.spriteIdx], -lf.size / 2, -lf.size / 2, lf.size, lf.size);
			ctx.restore();
		}
	}

	private drawSpringSakura(ctx: CanvasRenderingContext2D, w: number, h: number): void {
		const sprites = this.ensureSakuraSprites();
		for (const pt of this.petals) {
			pt.phase += pt.swayFreq;
			pt.tumble += pt.tumbleSpeed;
			pt.rot += pt.rotSpeed;
			pt.x += pt.vx + Math.sin(pt.phase) * pt.swayAmp;
			pt.y += pt.vy + Math.cos(pt.phase * 1.2) * 0.12;

			if (pt.y > h + 24) { pt.y = -24; pt.x = Math.random() * (w * 1.1) - w * 0.1; }
			if (pt.x > w + 24) pt.x = -24;
			if (pt.x < -24) pt.x = w + 24;

			ctx.save();
			ctx.globalAlpha = pt.alpha;
			ctx.translate(pt.x, pt.y);
			ctx.rotate(pt.rot);
			const flutter = 0.42 + Math.abs(Math.cos(pt.tumble)) * 0.58;
			ctx.scale(1, flutter);
			ctx.drawImage(sprites[pt.spriteIdx], -pt.size / 2, -pt.size / 2, pt.size, pt.size);
			ctx.restore();
		}
		ctx.globalAlpha = 1;
	}

	private drawSummerSun(ctx: CanvasRenderingContext2D, w: number, h: number): void {
		const sunGlowSprite = this.ensureSunGlowSprite();
		const sunRaySprite = this.ensureSunRaySprite();
		const moteSprites = this.ensureMoteSprites();

		// 1. Slow-breathing diagonal golden sunbeams from top-right corner
		const festive = this.decor === 'festive';
		ctx.save();
		const sunX = w * 0.88;
		const sunY = -h * 0.08;
		const sunR = Math.max(w, h) * 0.62;
		const pulse = (festive ? 0.15 : 0.09) + Math.sin(this.time * 0.7) * (festive ? 0.035 : 0.025);
		ctx.globalAlpha = pulse;
		ctx.drawImage(sunGlowSprite, sunX - sunR, sunY - sunR, sunR * 2, sunR * 2);

		// 3 gentle volumetric diagonal light shafts
		const rayLen = Math.max(w, h) * 0.95;
		for (let i = 0; i < 3; i++) {
			const angle = 2.15 + i * 0.22 + Math.sin(this.time * 0.45 + i) * 0.03;
			const spread = 0.075 + i * 0.02;
			const rayAlpha = (festive ? 0.048 : 0.028) + ((Math.sin(this.time * 0.6 + i * 1.9) + 1) * (festive ? 0.018 : 0.012));
			const halfW = Math.tan(spread) * rayLen;

			ctx.save();
			ctx.globalAlpha = rayAlpha;
			ctx.translate(sunX, sunY);
			ctx.rotate(angle);
			ctx.drawImage(sunRaySprite, 0, -halfW, rayLen, halfW * 2);
			ctx.restore();
		}

		// 2. Warm floating golden motes / sunlit fireflies with soft halos
		for (const m of this.motes) {
			m.phase += m.pulseSpeed;
			m.x += m.vx + Math.sin(m.phase * 0.8) * 0.16;
			m.y += m.vy;
			if (m.y < -14) { m.y = h + 14; m.x = Math.random() * w; }
			if (m.x < -14) m.x = w + 14;
			if (m.x > w + 14) m.x = -14;

			const glowAlpha = 0.14 + ((Math.sin(m.phase * 1.6) + 1) * 0.24);
			const haloR = m.r * 3.6;
			const d = haloR * 2;
			ctx.globalAlpha = Math.min(1, glowAlpha * 1.15);
			ctx.drawImage(moteSprites[m.warmth > 0.5 ? 0 : 1], m.x - haloR, m.y - haloR, d, d);
		}
		ctx.restore();
	}
}
