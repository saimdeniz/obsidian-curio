import type {
	AtmosphereIntensity,
	AtmosphereScope,
	ResolvedSeasonTheme,
	SeasonDecorMode,
	SeasonTheme,
} from '../types';
import { renderFullCanvasBackdrop, resolveEffectiveSeason } from './SeasonalDecor';
import { getAtmosphereTheme, type ThemeParticlePreset } from './themes';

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

interface RainDrop {
	x: number;
	y: number;
	len: number;
	vx: number;
	vy: number;
	width: number;
	alpha: number;
}

interface StarPoint {
	x: number;
	y: number;
	r: number;
	phase: number;
	speed: number;
	baseAlpha: number;
	tintIdx: number;
	sparkle: boolean;
}

interface ShootingStar {
	x: number;
	y: number;
	vx: number;
	vy: number;
	len: number;
	age: number;
	life: number;
}

const AUTUMN_COLORS = ['#df783c', '#c84b3c', '#e6ad45', '#b95832'];
const SAKURA_COLORS = ['#fbcfe8', '#f9a8d4', '#f472b6', '#fde2f3'];
const MOTE_COLORS = ['255, 232, 148', '250, 198, 95'];
const SUNSET_MOTE_COLORS = ['253, 186, 116', '244, 114, 182'];
const STAR_COLORS_DARK = ['255, 255, 255', '224, 231, 255', '196, 181, 253'];
const STAR_COLORS_LIGHT = ['99, 102, 241', '124, 58, 237', '79, 70, 229'];
const RESIZE_DEBOUNCE_MS = 120;

/**
 * Crafted, GPU-friendly Single-<canvas> Studio Atmosphere Engine:
 * - Winter: Parallax bokeh snow + pre-rendered 6-point crystalline snowflakes with wind sway
 * - Autumn: Tumbling 3D-tilting vector autumn leaves (4 rich tones) with central veins
 * - Spring / Sakura: Drifting 3D-fluttering sakura cherry blossom petals in 4 soft rose tones
 * - Summer: Softly breathing diagonal golden sunbeams + glowing sunlit motes
 * - Rainy Night: Calm fine diagonal rainfall streaks in cool slate-blue
 * - Starry Night: Midnight cosmos with twinkling constellations & subtle periodic meteors
 * - Sunset Horizon: Warm dusk sun aura, drifting amber-rose motes & gentle horizon shimmer
 * - Moonlit Sakura: Starlight sky + pale snow specks + glowing moonlit pink sakura petals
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
	private particlePreset: ThemeParticlePreset | null = null;
	private particleDensity = 1;
	private decor: SeasonDecorMode = 'editorial';
	private scope: AtmosphereScope = 'topbar';
	private intensity: AtmosphereIntensity = 'balanced';
	private sceneEl: HTMLElement | null = null;
	private sceneVideoEl: HTMLVideoElement | null = null;
	private sceneTheme: ResolvedSeasonTheme = 'default';
	private sceneKey = '';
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
	private dpr = 1;
	private destroyed = false;
	private time = 0;
	private lastTs = 0;

	// Season-specific particle pools
	private snow: SnowParticle[] = [];
	private leaves: LeafParticle[] = [];
	private petals: SakuraPetal[] = [];
	private motes: SunMote[] = [];
	private rain: RainDrop[] = [];
	private stars: StarPoint[] = [];
	private meteors: ShootingStar[] = [];
	private nextMeteorTime = 2.4;

	// Pre-rendered offscreen sprites (zero per-frame vector path or CanvasGradient overhead)
	private snowflakeSprite: HTMLCanvasElement | null = null;
	private snowflakeSpriteLight: HTMLCanvasElement | null = null;
	private snowBokehSprite: HTMLCanvasElement | null = null;
	private snowBokehSpriteLight: HTMLCanvasElement | null = null;
	private leafSprites: HTMLCanvasElement[] = [];
	private sakuraSprites: HTMLCanvasElement[] = [];
	private moteSprites: HTMLCanvasElement[] = [];
	private sunsetMoteSprites: HTMLCanvasElement[] = [];
	private sunGlowSprite: HTMLCanvasElement | null = null;
	private sunRaySprite: HTMLCanvasElement | null = null;
	private sunsetGlowSprite: HTMLCanvasElement | null = null;
	private starSparkleSprite: HTMLCanvasElement | null = null;
	private meteorSprite: HTMLCanvasElement | null = null;
	private meteorSpriteLight: HTMLCanvasElement | null = null;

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
				this.syncSceneMediaPlayback();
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
			this.syncSceneMediaPlayback();
			if (this.doc.hidden) this.stopLoop();
			else this.syncLoop();
		};
		this.doc.addEventListener('visibilitychange', this.visHandler);
	}

	/** Returns `true` if this engine instance is still live and mounted on `host`. */
	isAttachedTo(host: HTMLElement): boolean {
		return !this.destroyed && this.host === host && this.canvas.isConnected;
	}

	update(
		season: SeasonTheme,
		animated: boolean,
		decor: SeasonDecorMode = 'editorial',
		scope: AtmosphereScope = 'topbar',
		intensity: AtmosphereIntensity = 'balanced',
	): void {
		if (this.destroyed) return;
		const resolved = resolveEffectiveSeason(season);
		const themeDef = resolved === 'default' ? undefined : getAtmosphereTheme(resolved);
		const rawPreset = themeDef?.particles.preset;
		const nextPreset: ThemeParticlePreset | null =
			rawPreset && rawPreset !== 'none' ? rawPreset : null;
		const nextDensity = themeDef?.particles.density ?? 1;
		const nextDecor: SeasonDecorMode = resolved === 'default' ? 'particles' : decor;
		const nextScope: AtmosphereScope = resolved !== 'default' && scope === 'full' ? 'full' : 'topbar';
		const nextIntensity: AtmosphereIntensity =
			intensity === 'subtle' || intensity === 'vivid' ? intensity : 'balanced';
		const changedSeason =
			this.season !== resolved ||
			this.particlePreset !== nextPreset ||
			this.particleDensity !== nextDensity;
		const changedFestive = (this.decor === 'festive') !== (nextDecor === 'festive');
		const changedDensity =
			this.scope !== nextScope ||
			(nextScope === 'full' && this.intensity !== nextIntensity);
		this.season = resolved;
		this.particlePreset = nextPreset;
		this.particleDensity = nextDensity;
		this.decor = nextDecor;
		this.scope = nextScope;
		this.intensity = nextIntensity;
		this.animated = animated;
		this.host.dataset.season = resolved;
		this.host.dataset.seasonDecor = nextDecor;
		this.host.dataset.ambientScope = nextScope;
		this.host.dataset.ambientIntensity = nextIntensity;

		this.syncSceneBackdrop();
		this.syncSceneMediaPlayback();

		if (!this.resizeObs) {
			this.resize();
		}
		if (changedSeason || changedFestive || changedDensity) {
			this.clearResizeTimer();
			this.initSeason();
		}
		this.syncLoop();
	}

	private getIntensityScale(): number {
		if (this.scope !== 'full') return 1;
		if (this.intensity === 'subtle') return 0.65;
		if (this.intensity === 'vivid') return 1.35;
		return 1;
	}

	private shouldPlaySceneVideo(): boolean {
		return !this.destroyed && !this.doc.hidden && this.animated && !this.prefersReducedMotion;
	}

	private syncSceneMediaPlayback(): void {
		const hidden = this.doc.hidden;
		if (this.sceneEl) {
			this.sceneEl.classList.toggle('is-doc-hidden', hidden);
		}
		const shouldPlay = this.shouldPlaySceneVideo();
		const syncVideo = (vid: HTMLVideoElement) => {
			vid.autoplay = shouldPlay;
			if (shouldPlay) {
				if (vid.paused) void vid.play().catch(() => {});
			} else if (!vid.paused) {
				vid.pause();
			}
		};
		if (this.sceneVideoEl && this.sceneVideoEl.isConnected) {
			syncVideo(this.sceneVideoEl);
		}
		const topBarSky = this.host.querySelector<HTMLElement>('.bc-topbar-festive-sky');
		if (topBarSky) {
			topBarSky.classList.toggle('is-doc-hidden', hidden);
			const topBarVideos = topBarSky.querySelectorAll<HTMLVideoElement>('video.bc-topbar-custom-video');
			for (const vid of Array.from(topBarVideos)) {
				syncVideo(vid);
			}
		}
	}

	private syncSceneBackdrop(): void {
		const shouldShow = this.scope === 'full' && this.season !== 'default';
		if (!shouldShow) {
			if (this.sceneVideoEl) {
				this.sceneVideoEl.pause();
				this.sceneVideoEl = null;
			}
			if (this.sceneEl) {
				this.sceneEl.remove();
				this.sceneEl = null;
			}
			this.sceneTheme = 'default';
			this.sceneKey = '';
			return;
		}
		const def = getAtmosphereTheme(this.season);
		const nextKey = `${this.season}|${def?.artwork.fullCanvasImage ?? ''}`;
		if (
			this.sceneEl &&
			this.sceneEl.isConnected &&
			this.sceneTheme === this.season &&
			this.sceneKey === nextKey
		) {
			return;
		}
		if (this.sceneVideoEl) {
			this.sceneVideoEl.pause();
			this.sceneVideoEl = null;
		}
		if (this.sceneEl) {
			this.sceneEl.remove();
			this.sceneEl = null;
		}
		const built = renderFullCanvasBackdrop(this.host, this.season, this.shouldPlaySceneVideo());
		if (built) {
			this.host.prepend(built);
			this.sceneEl = built;
			this.sceneVideoEl = built.querySelector<HTMLVideoElement>('video');
			this.sceneTheme = this.season;
			this.sceneKey = nextKey;
		} else {
			this.sceneTheme = 'default';
			this.sceneKey = '';
		}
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
		this.snowflakeSpriteLight = null;
		this.snowBokehSprite = null;
		this.snowBokehSpriteLight = null;
		this.leafSprites = [];
		this.sakuraSprites = [];
		this.moteSprites = [];
		this.sunsetMoteSprites = [];
		this.sunGlowSprite = null;
		this.sunRaySprite = null;
		this.sunsetGlowSprite = null;
		this.starSparkleSprite = null;
		this.meteorSprite = null;
		this.meteorSpriteLight = null;
		this.snow = [];
		this.leaves = [];
		this.petals = [];
		this.motes = [];
		this.rain = [];
		this.stars = [];
		this.meteors = [];
		this.ctx = null;
		if (this.sceneVideoEl) {
			this.sceneVideoEl.pause();
			this.sceneVideoEl = null;
		}
		this.sceneEl?.remove();
		this.sceneEl = null;
		this.sceneTheme = 'default';
		this.sceneKey = '';
		this.canvas.remove();
	}

	private isLightMode(): boolean {
		if (this.host.dataset.mode === 'light') return true;
		const root = this.host.closest('.curio-root');
		return root?.getAttribute('data-mode') === 'light';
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
		const dpr = Math.min(2, this.win.devicePixelRatio || 1);
		if (cw === this.hostWidth && ch === this.hostHeight && dpr === this.dpr) {
			this.syncLoop();
			return;
		}
		const sizeChanged = cw !== this.hostWidth || ch !== this.hostHeight;
		this.hostWidth = cw;
		this.hostHeight = ch;
		this.dpr = dpr;
		if (cw <= 0 || ch <= 0) {
			this.clearResizeTimer();
			this.syncLoop();
			return;
		}
		this.canvas.setCssProps({
			width: `${cw}px`,
			height: `${ch}px`,
		});
		const pixelW = Math.round(cw * dpr);
		const pixelH = Math.round(ch * dpr);
		if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
			this.canvas.width = pixelW;
			this.canvas.height = pixelH;
			this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
			if (sizeChanged && this.season !== 'default' && this.particlePreset) {
				this.clearResizeTimer();
				this.resizeTimer = this.win.setTimeout(() => {
					this.resizeTimer = null;
					if (!this.destroyed && this.season !== 'default' && this.particlePreset) {
						this.initSeason();
					}
				}, RESIZE_DEBOUNCE_MS);
			}
		} else {
			this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
		}
		this.syncLoop();
	}

	private ensureSnowflakeSprite(isLight = false): HTMLCanvasElement {
		if (isLight) {
			if (this.snowflakeSpriteLight) return this.snowflakeSpriteLight;
		} else if (this.snowflakeSprite) {
			return this.snowflakeSprite;
		}
		const s = createEl('canvas');
		s.width = 32;
		s.height = 32;
		const c = s.getContext('2d');
		if (c) {
			c.translate(16, 16);
			c.strokeStyle = isLight ? 'rgba(71, 118, 168, 0.88)' : 'rgba(225, 242, 255, 0.95)';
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
		if (isLight) this.snowflakeSpriteLight = s;
		else this.snowflakeSprite = s;
		return s;
	}

	private ensureSnowBokehSprite(isLight = false): HTMLCanvasElement {
		if (isLight) {
			if (this.snowBokehSpriteLight) return this.snowBokehSpriteLight;
		} else if (this.snowBokehSprite) {
			return this.snowBokehSprite;
		}
		const s = createEl('canvas');
		s.width = 32;
		s.height = 32;
		const c = s.getContext('2d');
		if (c) {
			const grad = c.createRadialGradient(16, 16, 0, 16, 16, 16);
			if (isLight) {
				grad.addColorStop(0, 'rgba(94, 140, 190, 0.72)');
				grad.addColorStop(1, 'rgba(126, 168, 214, 0)');
			} else {
				grad.addColorStop(0, 'rgba(230, 245, 255, 0.95)');
				grad.addColorStop(1, 'rgba(180, 220, 248, 0)');
			}
			c.fillStyle = grad;
			c.fillRect(0, 0, 32, 32);
		}
		if (isLight) this.snowBokehSpriteLight = s;
		else this.snowBokehSprite = s;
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

	private ensureSunsetMoteSprites(): HTMLCanvasElement[] {
		if (this.sunsetMoteSprites.length) return this.sunsetMoteSprites;
		this.sunsetMoteSprites = SUNSET_MOTE_COLORS.map(coreCol => {
			const s = createEl('canvas');
			s.width = 48;
			s.height = 48;
			const c = s.getContext('2d');
			if (c) {
				const grad = c.createRadialGradient(24, 24, 0, 24, 24, 24);
				grad.addColorStop(0, `rgba(${coreCol}, 1)`);
				grad.addColorStop(0.45, `rgba(${coreCol}, 0.32)`);
				grad.addColorStop(1, `rgba(${coreCol}, 0)`);
				c.fillStyle = grad;
				c.fillRect(0, 0, 48, 48);
			}
			return s;
		});
		return this.sunsetMoteSprites;
	}

	private ensureSunsetGlowSprite(): HTMLCanvasElement {
		if (this.sunsetGlowSprite) return this.sunsetGlowSprite;
		const s = createEl('canvas');
		s.width = 128;
		s.height = 128;
		const c = s.getContext('2d');
		if (c) {
			const grad = c.createRadialGradient(64, 64, 4, 64, 64, 64);
			grad.addColorStop(0, 'rgba(253, 210, 132, 1)');
			grad.addColorStop(0.4, 'rgba(244, 130, 88, 0.45)');
			grad.addColorStop(0.75, 'rgba(156, 62, 108, 0.16)');
			grad.addColorStop(1, 'rgba(156, 62, 108, 0)');
			c.fillStyle = grad;
			c.fillRect(0, 0, 128, 128);
		}
		this.sunsetGlowSprite = s;
		return s;
	}

	private ensureStarSparkleSprite(): HTMLCanvasElement {
		if (this.starSparkleSprite) return this.starSparkleSprite;
		const s = createEl('canvas');
		s.width = 32;
		s.height = 32;
		const c = s.getContext('2d');
		if (c) {
			const grad = c.createRadialGradient(16, 16, 0, 16, 16, 14);
			grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
			grad.addColorStop(0.32, 'rgba(224, 231, 255, 0.52)');
			grad.addColorStop(1, 'rgba(196, 181, 253, 0)');
			c.fillStyle = grad;
			c.fillRect(0, 0, 32, 32);

			// Delicate 4-point star cross
			c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
			c.lineWidth = 1.1;
			c.lineCap = 'round';
			c.beginPath();
			c.moveTo(16, 5);
			c.lineTo(16, 27);
			c.moveTo(5, 16);
			c.lineTo(27, 16);
			c.stroke();
		}
		this.starSparkleSprite = s;
		return s;
	}

	private ensureMeteorSprite(isLight = false): HTMLCanvasElement {
		if (isLight) {
			if (this.meteorSpriteLight) return this.meteorSpriteLight;
		} else if (this.meteorSprite) {
			return this.meteorSprite;
		}
		const s = createEl('canvas');
		s.width = 128;
		s.height = 16;
		const c = s.getContext('2d');
		if (c) {
			const grad = c.createLinearGradient(0, 8, 124, 8);
			if (isLight) {
				grad.addColorStop(0, 'rgba(99, 102, 241, 0)');
				grad.addColorStop(0.55, 'rgba(79, 70, 229, 0.4)');
				grad.addColorStop(0.92, 'rgba(55, 48, 163, 0.88)');
				grad.addColorStop(1, 'rgba(49, 46, 129, 0.96)');
			} else {
				grad.addColorStop(0, 'rgba(196, 181, 253, 0)');
				grad.addColorStop(0.55, 'rgba(224, 231, 255, 0.42)');
				grad.addColorStop(0.92, 'rgba(255, 255, 255, 0.92)');
				grad.addColorStop(1, 'rgba(255, 255, 255, 1)');
			}
			c.fillStyle = grad;
			c.beginPath();
			c.moveTo(0, 8);
			c.lineTo(122, 6.2);
			c.arc(122, 8, 1.9, -Math.PI / 2, Math.PI / 2);
			c.lineTo(0, 8);
			c.closePath();
			c.fill();
		}
		if (isLight) this.meteorSpriteLight = s;
		else this.meteorSprite = s;
		return s;
	}

	private initSeason(): void {
		const w = Math.max(400, this.hostWidth);
		const h = Math.max(300, this.hostHeight);
		this.snow = [];
		this.leaves = [];
		this.petals = [];
		this.motes = [];
		this.rain = [];
		this.stars = [];
		this.meteors = [];
		this.nextMeteorTime = this.time + 2.2 + Math.random() * 2.5;

		const festive = this.decor === 'festive';
		const densityScale = this.getIntensityScale() * this.particleDensity;
		const scaleCount = (n: number): number => Math.max(6, Math.round(n * densityScale));
		const scaleAlpha = (a: number): number => Math.min(0.95, a * densityScale);

		if (this.particlePreset === 'snow') {
			this.ensureSnowflakeSprite();
			this.ensureSnowBokehSprite();
			const total = scaleCount(festive ? 76 : 44);
			const crystalCount = scaleCount(festive ? 32 : 16);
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
					alpha: scaleAlpha(crystalline
						? (festive ? 0.48 + Math.random() * 0.38 : 0.28 + Math.random() * 0.32)
						: (festive ? 0.24 + Math.random() * 0.34 : 0.16 + Math.random() * 0.28)),
					crystalline,
				});
			}
		} else if (this.particlePreset === 'leaves') {
			this.ensureLeafSprites();
			const count = scaleCount(festive ? 34 : 22);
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
					alpha: scaleAlpha(festive ? 0.46 + Math.random() * 0.38 : 0.28 + Math.random() * 0.34),
				});
			}
		} else if (this.particlePreset === 'petals' || this.particlePreset === 'sakura') {
			this.ensureSakuraSprites();
			const isSakura = this.particlePreset === 'sakura';
			const count = scaleCount(festive ? (isSakura ? 52 : 48) : (isSakura ? 34 : 32));
			for (let i = 0; i < count; i++) {
				this.petals.push({
					x: Math.random() * w,
					y: Math.random() * h,
					size: festive ? 9 + Math.random() * 9 : 8 + Math.random() * 8,
					vy: 0.34 + Math.random() * 0.48,
					vx: isSakura ? -(0.26 + Math.random() * 0.42) : (0.24 + Math.random() * 0.42),
					swayAmp: 0.45 + Math.random() * 0.72,
					swayFreq: 0.014 + Math.random() * 0.018,
					phase: Math.random() * Math.PI * 2,
					tumble: Math.random() * Math.PI * 2,
					tumbleSpeed: 0.02 + Math.random() * 0.03,
					rot: Math.random() * Math.PI * 2,
					rotSpeed: (Math.random() - 0.5) * 0.024,
					spriteIdx: i % SAKURA_COLORS.length,
					alpha: scaleAlpha(festive ? 0.48 + Math.random() * 0.34 : 0.3 + Math.random() * 0.34),
				});
			}
		} else if (this.particlePreset === 'motes') {
			this.ensureMoteSprites();
			this.ensureSunGlowSprite();
			this.ensureSunRaySprite();
			const count = scaleCount(festive ? 44 : 28);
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
		} else if (this.particlePreset === 'rain') {
			const count = scaleCount(festive ? 76 : 48);
			for (let i = 0; i < count; i++) {
				const speed = 5.6 + Math.random() * 4.2;
				this.rain.push({
					x: Math.random() * (w + 160) - 40,
					y: Math.random() * h,
					len: 14 + Math.random() * 14,
					vx: -(speed * 0.22),
					vy: speed,
					width: 0.85 + Math.random() * 0.5,
					alpha: scaleAlpha(festive ? 0.16 + Math.random() * 0.2 : 0.1 + Math.random() * 0.16),
				});
			}
		} else if (this.particlePreset === 'starry') {
			this.ensureStarSparkleSprite();
			this.ensureMeteorSprite();
			const count = scaleCount(festive ? 90 : 58);
			for (let i = 0; i < count; i++) {
				this.stars.push({
					x: Math.random() * w,
					y: Math.random() * h * 0.88,
					r: 0.7 + Math.random() * 1.4,
					phase: Math.random() * Math.PI * 2,
					speed: 0.014 + Math.random() * 0.026,
					baseAlpha: scaleAlpha(festive ? 0.24 + Math.random() * 0.42 : 0.16 + Math.random() * 0.34),
					tintIdx: i % STAR_COLORS_DARK.length,
					sparkle: i < scaleCount(festive ? 16 : 9),
				});
			}
		} else if (this.particlePreset === 'sunset') {
			this.ensureSunsetGlowSprite();
			this.ensureSunsetMoteSprites();
			const count = scaleCount(festive ? 38 : 24);
			for (let i = 0; i < count; i++) {
				this.motes.push({
					x: Math.random() * w,
					y: Math.random() * h,
					r: festive ? 1.6 + Math.random() * 2.8 : 1.3 + Math.random() * 2.3,
					vx: 0.06 + (Math.random() - 0.5) * 0.2,
					vy: -0.1 - Math.random() * 0.2,
					phase: Math.random() * Math.PI * 2,
					pulseSpeed: 0.015 + Math.random() * 0.022,
					warmth: Math.random(),
				});
			}
		} else if (this.particlePreset === 'moonlit') {
			this.ensureStarSparkleSprite();
			this.ensureSnowBokehSprite();
			this.ensureSakuraSprites();
			const starCount = scaleCount(festive ? 48 : 30);
			for (let i = 0; i < starCount; i++) {
				this.stars.push({
					x: Math.random() * w,
					y: Math.random() * h * 0.62,
					r: 0.65 + Math.random() * 1.25,
					phase: Math.random() * Math.PI * 2,
					speed: 0.014 + Math.random() * 0.022,
					baseAlpha: scaleAlpha(festive ? 0.22 + Math.random() * 0.34 : 0.15 + Math.random() * 0.28),
					tintIdx: i % STAR_COLORS_DARK.length,
					sparkle: i < scaleCount(festive ? 8 : 5),
				});
			}
			const snowCount = scaleCount(festive ? 28 : 16);
			for (let i = 0; i < snowCount; i++) {
				this.snow.push({
					x: Math.random() * w,
					y: Math.random() * h,
					size: 1.8 + Math.random() * 3.4,
					vy: 0.22 + Math.random() * 0.4,
					vx: -0.14 - Math.random() * 0.16,
					swayAmp: 0.25 + Math.random() * 0.45,
					swayFreq: 0.012 + Math.random() * 0.014,
					phase: Math.random() * Math.PI * 2,
					rot: 0,
					rotSpeed: 0,
					alpha: scaleAlpha(festive ? 0.2 + Math.random() * 0.26 : 0.14 + Math.random() * 0.2),
					crystalline: false,
				});
			}
			const petalCount = scaleCount(festive ? 32 : 20);
			for (let i = 0; i < petalCount; i++) {
				this.petals.push({
					x: Math.random() * w,
					y: Math.random() * h,
					size: festive ? 8.5 + Math.random() * 8.5 : 7.5 + Math.random() * 7.5,
					vy: 0.3 + Math.random() * 0.42,
					vx: -(0.28 + Math.random() * 0.38),
					swayAmp: 0.4 + Math.random() * 0.65,
					swayFreq: 0.014 + Math.random() * 0.016,
					phase: Math.random() * Math.PI * 2,
					tumble: Math.random() * Math.PI * 2,
					tumbleSpeed: 0.02 + Math.random() * 0.028,
					rot: Math.random() * Math.PI * 2,
					rotSpeed: (Math.random() - 0.5) * 0.024,
					spriteIdx: i % SAKURA_COLORS.length,
					alpha: scaleAlpha(festive ? 0.42 + Math.random() * 0.32 : 0.28 + Math.random() * 0.3),
				});
			}
		}
	}

	private shouldAnimate(): boolean {
		if (this.destroyed || this.season === 'default' || !this.particlePreset || !this.animated || this.doc.hidden) return false;
		if (this.hostWidth <= 0 || this.hostHeight <= 0) return false;
		if (this.prefersReducedMotion) return false;
		return this.canvas.isConnected;
	}

	private syncLoop(): void {
		if (!this.shouldAnimate()) {
			this.stopLoop();
			if (this.ctx) {
				this.ctx.save();
				this.ctx.setTransform(1, 0, 0, 1, 0, 0);
				this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
				this.ctx.restore();
			}
			return;
		}
		if (this.rafId === null) {
			this.lastTs = 0;
			this.rafId = this.win.requestAnimationFrame(this.tick);
		}
	}

	private stopLoop(): void {
		if (this.rafId !== null) {
			this.win.cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
		this.lastTs = 0;
	}

	private tick = (now: number): void => {
		this.rafId = null;
		if (!this.shouldAnimate() || !this.ctx) {
			this.lastTs = 0;
			return;
		}

		const dt = this.lastTs > 0
			? Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000))
			: 1 / 60;
		this.lastTs = now;
		const step = dt * 60;

		const ctx = this.ctx;
		const w = this.hostWidth;
		const h = this.hostHeight;
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		this.time += 0.012 * step;
		ctx.clearRect(0, 0, w, h);

		if (this.particlePreset === 'snow') this.drawWinter(ctx, w, h, step);
		else if (this.particlePreset === 'leaves') this.drawAutumn(ctx, w, h, step);
		else if (this.particlePreset === 'petals' || this.particlePreset === 'sakura') this.drawSpringSakura(ctx, w, h, step);
		else if (this.particlePreset === 'motes') this.drawSummerSun(ctx, w, h, step);
		else if (this.particlePreset === 'rain') this.drawRain(ctx, w, h, step);
		else if (this.particlePreset === 'starry') this.drawStarry(ctx, w, h, step);
		else if (this.particlePreset === 'sunset') this.drawSunset(ctx, w, h, step);
		else if (this.particlePreset === 'moonlit') this.drawMoonlit(ctx, w, h, step);

		this.rafId = this.win.requestAnimationFrame(this.tick);
	};

	private drawWinter(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
		const isLight = this.isLightMode();
		const sprite = this.ensureSnowflakeSprite(isLight);
		const bokehSprite = this.ensureSnowBokehSprite(isLight);
		const alphaScale = isLight ? 0.85 : 1;
		for (const p of this.snow) {
			p.phase += p.swayFreq * step;
			p.rot += p.rotSpeed * step;
			p.x += (p.vx + Math.sin(p.phase) * p.swayAmp) * step;
			p.y += p.vy * step;
			if (p.y > h + 20) { p.y = -20; p.x = Math.random() * w; }
			if (p.x > w + 20) p.x = -20;
			if (p.x < -20) p.x = w + 20;

			if (p.crystalline) {
				ctx.save();
				ctx.globalAlpha = p.alpha * alphaScale;
				ctx.translate(p.x, p.y);
				ctx.rotate(p.rot);
				ctx.drawImage(sprite, -p.size / 2, -p.size / 2, p.size, p.size);
				ctx.restore();
			} else {
				ctx.globalAlpha = p.alpha * alphaScale;
				const d = p.size * 2;
				ctx.drawImage(bokehSprite, p.x - p.size, p.y - p.size, d, d);
			}
		}
		ctx.globalAlpha = 1;
	}

	private drawAutumn(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
		const sprites = this.ensureLeafSprites();
		for (const lf of this.leaves) {
			lf.phase += 0.018 * step;
			lf.tumble += lf.tumbleSpeed * step;
			lf.rot += lf.rotSpeed * step;
			lf.x += (lf.vx + Math.sin(lf.phase) * lf.swayAmp) * step;
			lf.y += (lf.vy + Math.cos(lf.phase * 1.3) * 0.14) * step;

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

	private drawSpringSakura(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
		const sprites = this.ensureSakuraSprites();
		for (const pt of this.petals) {
			pt.phase += pt.swayFreq * step;
			pt.tumble += pt.tumbleSpeed * step;
			pt.rot += pt.rotSpeed * step;
			pt.x += (pt.vx + Math.sin(pt.phase) * pt.swayAmp) * step;
			pt.y += (pt.vy + Math.cos(pt.phase * 1.2) * 0.12) * step;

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

	private drawSummerSun(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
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
		const moteAlphaScale = this.getIntensityScale();
		for (const m of this.motes) {
			m.phase += m.pulseSpeed * step;
			m.x += (m.vx + Math.sin(m.phase * 0.8) * 0.16) * step;
			m.y += m.vy * step;
			if (m.y < -14) { m.y = h + 14; m.x = Math.random() * w; }
			if (m.x < -14) m.x = w + 14;
			if (m.x > w + 14) m.x = -14;

			const glowAlpha = (0.14 + ((Math.sin(m.phase * 1.6) + 1) * 0.24)) * moteAlphaScale;
			const haloR = m.r * 3.6;
			const d = haloR * 2;
			ctx.globalAlpha = Math.min(0.95, glowAlpha * 1.15);
			ctx.drawImage(moteSprites[m.warmth > 0.5 ? 0 : 1], m.x - haloR, m.y - haloR, d, d);
		}
		ctx.restore();
	}

	private drawRain(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
		const isLight = this.isLightMode();
		const baseRgb = isLight ? '58, 102, 168' : '168, 208, 255';
		ctx.save();
		ctx.lineCap = 'round';
		for (const d of this.rain) {
			d.x += d.vx * step;
			d.y += d.vy * step;
			if (d.y > h + d.len) {
				d.y = -d.len - Math.random() * 40;
				d.x = Math.random() * (w + 160) - 40;
			}
			if (d.x < -40) d.x = w + 60;

			const dx = d.vx * 2.2;
			const dy = d.len;
			ctx.strokeStyle = `rgba(${baseRgb}, ${d.alpha.toFixed(3)})`;
			ctx.lineWidth = d.width;
			ctx.beginPath();
			ctx.moveTo(d.x, d.y);
			ctx.lineTo(d.x + dx, d.y + dy);
			ctx.stroke();
		}
		ctx.restore();
	}

	private drawStarsLayer(ctx: CanvasRenderingContext2D, isLight: boolean, step: number): void {
		const palette = isLight ? STAR_COLORS_LIGHT : STAR_COLORS_DARK;
		const sparkleSprite = this.ensureStarSparkleSprite();
		for (const st of this.stars) {
			st.phase += st.speed * step;
			const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(st.phase));
			const alpha = st.baseAlpha * twinkle * (isLight ? 0.62 : 1);
			if (st.sparkle && !isLight) {
				const sz = st.r * 7.5;
				ctx.globalAlpha = Math.min(0.75, alpha * 1.05);
				ctx.drawImage(sparkleSprite, st.x - sz / 2, st.y - sz / 2, sz, sz);
			} else {
				ctx.fillStyle = `rgba(${palette[st.tintIdx]}, ${alpha.toFixed(3)})`;
				ctx.beginPath();
				ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
				ctx.fill();
			}
		}
		ctx.globalAlpha = 1;
	}

	private drawStarry(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
		const isLight = this.isLightMode();
		const festive = this.decor === 'festive';
		ctx.save();
		this.drawStarsLayer(ctx, isLight, step);

		// Occasional subtle diagonal shooting star / meteor
		if (this.time >= this.nextMeteorTime && this.meteors.length < (festive ? 2 : 1)) {
			const startX = w * (0.18 + Math.random() * 0.68);
			const startY = h * (0.04 + Math.random() * 0.28);
			const speed = 7.2 + Math.random() * 3.4;
			const angle = 0.42 + Math.random() * 0.22; // gentle diagonal downward-right
			this.meteors.push({
				x: startX,
				y: startY,
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				len: 74 + Math.random() * 44,
				age: 0,
				life: 36 + Math.random() * 18,
			});
			this.nextMeteorTime = this.time + (festive ? 2.4 + Math.random() * 2.6 : 4.2 + Math.random() * 3.6);
		}

		const meteorSprite = this.ensureMeteorSprite(isLight);
		for (let i = this.meteors.length - 1; i >= 0; i--) {
			const m = this.meteors[i];
			m.x += m.vx * step;
			m.y += m.vy * step;
			m.age += step;
			const progress = m.age / m.life;
			if (progress >= 1 || m.x > w + m.len || m.y > h + m.len) {
				this.meteors.splice(i, 1);
				continue;
			}
			const fade = Math.sin(progress * Math.PI);
			const angle = Math.atan2(m.vy, m.vx);
			ctx.save();
			ctx.globalAlpha = fade * (isLight ? 0.58 : 0.72);
			ctx.translate(m.x, m.y);
			ctx.rotate(angle);
			ctx.drawImage(meteorSprite, -m.len, -5, m.len, 10);
			ctx.restore();
		}
		ctx.restore();
	}

	private drawSunset(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
		const isLight = this.isLightMode();
		const festive = this.decor === 'festive';
		const glowSprite = this.ensureSunsetGlowSprite();
		const moteSprites = this.ensureSunsetMoteSprites();

		ctx.save();
		// Soft breathing dusk sun glow in upper-right sky
		const sunX = w * 0.78;
		const sunY = h * 0.04;
		const sunR = Math.max(w, h) * 0.46;
		const pulse = (festive ? 0.14 : 0.08) + Math.sin(this.time * 0.65) * 0.022;
		ctx.globalAlpha = isLight ? pulse * 0.8 : pulse;
		ctx.drawImage(glowSprite, sunX - sunR, sunY - sunR, sunR * 2, sunR * 2);

		// Subtle horizontal dusk shimmer ribbons along lower horizon
		const shimmerColor = isLight ? '234, 88, 12' : '253, 200, 124';
		for (let i = 0; i < 4; i++) {
			const y = h - 22 - i * 16;
			const span = w * (0.22 + i * 0.07);
			const cx = w * 0.52 + Math.sin(this.time * 0.55 + i * 1.4) * 34;
			const alpha = (0.045 + 0.035 * (0.5 + 0.5 * Math.sin(this.time * 1.1 + i * 1.7))) * (festive ? 1.35 : 1);
			ctx.strokeStyle = `rgba(${shimmerColor}, ${alpha.toFixed(3)})`;
			ctx.lineWidth = 1.6;
			ctx.lineCap = 'round';
			ctx.beginPath();
			ctx.moveTo(cx - span / 2, y);
			ctx.lineTo(cx + span / 2, y);
			ctx.stroke();
		}

		// Warm drifting amber & rose-gold motes
		const sunsetAlphaScale = this.getIntensityScale();
		for (const m of this.motes) {
			m.phase += m.pulseSpeed * step;
			m.x += (m.vx + Math.sin(m.phase * 0.8) * 0.14) * step;
			m.y += m.vy * step;
			if (m.y < -14) { m.y = h + 14; m.x = Math.random() * w; }
			if (m.x < -14) m.x = w + 14;
			if (m.x > w + 14) m.x = -14;

			const glowAlpha = (0.12 + ((Math.sin(m.phase * 1.5) + 1) * 0.2)) * (isLight ? 0.78 : 1) * sunsetAlphaScale;
			const haloR = m.r * 3.4;
			const d = haloR * 2;
			ctx.globalAlpha = Math.min(0.92, glowAlpha);
			ctx.drawImage(moteSprites[m.warmth > 0.5 ? 0 : 1], m.x - haloR, m.y - haloR, d, d);
		}
		ctx.restore();
	}

	private drawMoonlit(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
		const isLight = this.isLightMode();
		ctx.save();
		// 1. Gentle upper-sky starlight
		this.drawStarsLayer(ctx, isLight, step);

		// 2. Soft pale snow dust
		const bokehSprite = this.ensureSnowBokehSprite(isLight);
		for (const p of this.snow) {
			p.phase += p.swayFreq * step;
			p.x += (p.vx + Math.sin(p.phase) * p.swayAmp) * step;
			p.y += p.vy * step;
			if (p.y > h + 16) { p.y = -16; p.x = Math.random() * w; }
			if (p.x < -16) p.x = w + 16;
			if (p.x > w + 16) p.x = -16;

			ctx.globalAlpha = p.alpha * (isLight ? 0.72 : 0.9);
			const d = p.size * 2;
			ctx.drawImage(bokehSprite, p.x - p.size, p.y - p.size, d, d);
		}

		// 3. Drifting moonlit sakura petals
		this.drawSpringSakura(ctx, w, h, step);
		ctx.restore();
	}
}
