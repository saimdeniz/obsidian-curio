import { normalizeCoverSampledHex } from './CoverStudio';

const MAX_CACHE_ENTRIES = 2048;
const MAX_CONCURRENT_LOADS = 4;
const MAX_PENDING_JOBS = 80;
const SAMPLE_SIZE = 16;

const colorCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

interface QueueJob {
	src: string;
	shouldRun?: () => boolean;
	resolve: (hex: string | null) => void;
}

const pendingQueue: QueueJob[] = [];
let activeLoads = 0;
let sharedCanvas: HTMLCanvasElement | null = null;

function setCache(src: string, hex: string | null): void {
	if (colorCache.size >= MAX_CACHE_ENTRIES) {
		const oldest = colorCache.keys().next().value;
		if (oldest !== undefined) colorCache.delete(oldest);
	}
	colorCache.set(src, hex);
}

function getCanvasContext(): CanvasRenderingContext2D | null {
	if (typeof createEl !== 'function') return null;
	if (!sharedCanvas) {
		sharedCanvas = createEl('canvas');
		sharedCanvas.width = SAMPLE_SIZE;
		sharedCanvas.height = SAMPLE_SIZE;
	}
	return sharedCanvas.getContext('2d', { willReadFrequently: true });
}

/**
 * Pure pixel buffer dominant-color sampler (testable without DOM).
 * Weights colorful mid-tone pixels above dull borders/whites/blacks so book & game covers
 * produce recognizable, rich editorial spine hues.
 */
export function sampleDominantHexFromPixels(
	data: Uint8ClampedArray,
	width: number,
	height: number,
): string | null {
	if (!data.length || width <= 0 || height <= 0) return null;

	const padX = width >= 8 ? 2 : 0;
	const padY = height >= 8 ? 2 : 0;

	let wSum = 0;
	let rSum = 0;
	let gSum = 0;
	let bSum = 0;

	let fallbackCount = 0;
	let fbR = 0;
	let fbG = 0;
	let fbB = 0;

	for (let y = padY; y < height - padY; y++) {
		for (let x = padX; x < width - padX; x++) {
			const idx = (y * width + x) * 4;
			const a = data[idx + 3];
			if (a < 128) continue;

			const r = data[idx];
			const g = data[idx + 1];
			const b = data[idx + 2];

			fallbackCount++;
			fbR += r;
			fbG += g;
			fbB += b;

			const maxC = Math.max(r, g, b);
			const minC = Math.min(r, g, b);
			const chroma = maxC - minC;
			const lum = 0.299 * r + 0.587 * g + 0.114 * b;

			// Skip washed-out near-whites and near-blacks from primary weighted pass
			if (lum > 238 || lum < 18) continue;

			// Emphasize chromatic pixels while keeping mid-tone neutrals contributing slightly
			const weight = 0.25 + (chroma / 255) * 3.2;
			wSum += weight;
			rSum += r * weight;
			gSum += g * weight;
			bSum += b * weight;
		}
	}

	if (wSum > 0) {
		return normalizeCoverSampledHex(rSum / wSum, gSum / wSum, bSum / wSum);
	}
	if (fallbackCount > 0) {
		return normalizeCoverSampledHex(fbR / fallbackCount, fbG / fallbackCount, fbB / fallbackCount);
	}
	return null;
}

function runNext(): void {
	while (activeLoads < MAX_CONCURRENT_LOADS && pendingQueue.length > 0) {
		// LIFO: prioritize the most recently mounted (visible) shelf rows over scrolled-past rows
		const job = pendingQueue.pop();
		if (!job) break;
		if (job.shouldRun && !job.shouldRun()) {
			inflight.delete(job.src);
			job.resolve(null);
			continue;
		}
		activeLoads++;
		loadAndSample(job.src)
			.then((hex) => {
				setCache(job.src, hex);
				job.resolve(hex);
			})
			.catch(() => {
				setCache(job.src, null);
				job.resolve(null);
			})
			.finally(() => {
				activeLoads--;
				inflight.delete(job.src);
				runNext();
			});
	}
}

function loadAndSample(src: string): Promise<string | null> {
	return new Promise((resolve) => {
		if (typeof Image === 'undefined') {
			resolve(null);
			return;
		}
		const img = new Image();
		if (/^https?:\/\//i.test(src)) {
			img.crossOrigin = 'anonymous';
		}
		img.decoding = 'async';

		let settled = false;
		const finish = (hex: string | null) => {
			if (settled) return;
			settled = true;
			img.onload = null;
			img.onerror = null;
			resolve(hex);
		};

		img.onload = () => {
			try {
				const ctx = getCanvasContext();
				if (!ctx) {
					finish(null);
					return;
				}
				ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
				ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
				const imgData = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
				finish(sampleDominantHexFromPixels(imgData.data, SAMPLE_SIZE, SAMPLE_SIZE));
			} catch {
				// Canvas tainted by CORS or decode error -> silent fallback
				finish(null);
			}
		};
		img.onerror = () => finish(null);
		img.src = src;
	});
}

/** Synchronous cache lookup (returns undefined if not sampled yet, null if unavailable/CORS). */
export function getCachedCoverColor(src: string): string | null | undefined {
	if (!src) return null;
	return colorCache.get(src);
}

/**
 * Samples dominant spine color directly from an already-loaded DOM `<img>` element
 * (zero duplicate network/disk fetches!). Returns `undefined` if canvas is CORS-tainted
 * so callers can optionally fall back to `extractCoverDominantColor`.
 */
export function sampleDominantHexFromImage(
	img: HTMLImageElement,
	src: string,
): string | null | undefined {
	if (!src) return null;
	if (colorCache.has(src)) return colorCache.get(src) ?? null;
	if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return undefined;
	try {
		const ctx = getCanvasContext();
		if (!ctx) return null;
		ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
		ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
		const imgData = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
		const hex = sampleDominantHexFromPixels(imgData.data, SAMPLE_SIZE, SAMPLE_SIZE);
		setCache(src, hex);
		return hex;
	} catch {
		return undefined;
	}
}

/** Lazily extracts and caches a normalized editorial spine color from a cover image URL/path. */
export function extractCoverDominantColor(src: string, shouldRun?: () => boolean): Promise<string | null> {
	if (!src) return Promise.resolve(null);
	if (colorCache.has(src)) {
		return Promise.resolve(colorCache.get(src) ?? null);
	}
	const existing = inflight.get(src);
	if (existing) return existing;

	// Evict stale scrolled-past jobs when rapid scrolling saturates the queue
	while (pendingQueue.length >= MAX_PENDING_JOBS) {
		const dropped = pendingQueue.shift();
		if (dropped) {
			inflight.delete(dropped.src);
			dropped.resolve(null);
		}
	}

	const p = new Promise<string | null>((resolve) => {
		pendingQueue.push({ src, shouldRun, resolve });
		runNext();
	});
	inflight.set(src, p);
	return p;
}
