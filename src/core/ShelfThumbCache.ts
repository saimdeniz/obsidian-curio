/**
 * Persistent IndexedDB + RAM LRU micro-thumbnail cache & quiet idle pre-warmer
 * for dense Physical Shelves (~22–25 covers per row).
 *
 * - Stores tiny 64×88 WebP blobs (~1.8 KB each, ~3 MB for 1,600+ books) in a
 *   plugin-local IndexedDB database (`curio-shelf-thumbs-v1`) — never touches
 *   vault files or `data.json`, so Obsidian Sync / DropSync stay completely clean.
 * - Normalizes `app://` / `capacitor://` cache-buster query strings so thumbnails
 *   hit 100% across Obsidian restarts!
 * - Defers uncached cover fetches while actively scrolling (~75ms settle) for
 *   locked 60 FPS scroll, then quietly pre-warms the next 1–2 rows while idle.
 */

const IDB_NAME = 'curio-shelf-thumbs-v1';
const IDB_STORE = 'thumbs';
const MAX_MICRO_THUMBS = 1800;
const MAX_KNOWN_LOADED = 4096;
const THUMB_W = 64;
const THUMB_H = 88;
const MAX_PREWARM_CONCURRENT = 2;

const microThumbCache = new Map<string, string>();
const knownLoadedSet = new Set<string>();
const taintedSrcSet = new Set<string>();
const queuedDownscale = new Set<string>();

interface DownscaleJob {
	img: HTMLImageElement;
	key: string;
}

interface StoredThumbRecord {
	k: string;
	blob: Blob;
	ts: number;
}

const downscaleQueue: DownscaleJob[] = [];
let downscaleScheduled = false;
let sharedThumbCanvas: HTMLCanvasElement | null = null;

// IndexedDB lazy singleton
let dbPromise: Promise<IDBDatabase | null> | null = null;
let idbWarmStarted = false;
let idbWritesSincePrune = 0;

// Quiet idle pre-warmer state (aborted immediately on scroll start)
let prewarmTimer: number | null = null;
let prewarmQueue: string[] = [];
let prewarmActive = 0;
let prewarmGen = 0;

/**
 * Normalizes Obsidian `app://<host>/path?mtime` URLs to a restart-stable key while
 * PRESERVING `?mtime` so overwritten cover files bust the cache immediately!
 */
export function normalizeThumbCacheKey(rawSrc: string): string {
	if (!rawSrc) return '';
	if (rawSrc.startsWith('app://')) {
		return rawSrc.replace(/^app:\/\/[^/]+/, 'app://vault');
	}
	if (rawSrc.startsWith('capacitor://')) {
		return rawSrc.replace(/^capacitor:\/\/[^/]+/, 'capacitor://vault');
	}
	return rawSrc;
}

function getThumbCanvas(): HTMLCanvasElement | null {
	if (typeof createEl !== 'function') return null;
	if (!sharedThumbCanvas) {
		sharedThumbCanvas = createEl('canvas');
		sharedThumbCanvas.width = THUMB_W;
		sharedThumbCanvas.height = THUMB_H;
	}
	return sharedThumbCanvas;
}

function openThumbDb(): Promise<IDBDatabase | null> {
	if (dbPromise) return dbPromise;
	if (typeof indexedDB === 'undefined') {
		dbPromise = Promise.resolve(null);
		return dbPromise;
	}
	dbPromise = new Promise<IDBDatabase | null>((resolve) => {
		try {
			const req = indexedDB.open(IDB_NAME, 2);
			req.onupgradeneeded = (ev) => {
				const db = req.result;
				if (!db.objectStoreNames.contains(IDB_STORE)) {
					const store = db.createObjectStore(IDB_STORE, { keyPath: 'k' });
					store.createIndex('ts', 'ts', { unique: false });
				} else if (ev.oldVersion < 2) {
					// v1 keys stripped ?mtime — clear once so overwritten covers never serve stale blobs
					req.transaction?.objectStore(IDB_STORE).clear();
				}
			};
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
	return dbPromise;
}

function persistThumbToDb(key: string, blob: Blob): void {
	void openThumbDb().then((db) => {
		if (!db) return;
		try {
			const tx = db.transaction(IDB_STORE, 'readwrite');
			const store = tx.objectStore(IDB_STORE);
			store.put({ k: key, blob, ts: Date.now() } satisfies StoredThumbRecord);
			idbWritesSincePrune++;
			if (idbWritesSincePrune >= 80) {
				idbWritesSincePrune = 0;
				const countReq = store.count();
				countReq.onsuccess = () => {
					const excess = countReq.result - MAX_MICRO_THUMBS;
					if (excess <= 0) return;
					const tsIdx = store.index('ts');
					let deleted = 0;
					const curReq = tsIdx.openCursor();
					curReq.onsuccess = () => {
						const cursor = curReq.result;
						if (!cursor || deleted >= excess) return;
						cursor.delete();
						deleted++;
						cursor.continue();
					};
				};
			}
		} catch {
			// Ignore quota / transient IDB write errors
		}
	});
}

/** Lazily loads persisted 64×88 WebP micro-thumbnails from IndexedDB into RAM once per session. */
export function warmShelfThumbCacheFromDb(): void {
	if (idbWarmStarted) return;
	idbWarmStarted = true;
	void openThumbDb().then((db) => {
		if (!db || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
		try {
			const tx = db.transaction(IDB_STORE, 'readonly');
			const store = tx.objectStore(IDB_STORE);
			const req = store.openCursor();
			let loaded = 0;
			req.onsuccess = () => {
				const cursor = req.result;
				if (!cursor || loaded >= MAX_MICRO_THUMBS) return;
				const rec = cursor.value as StoredThumbRecord | undefined;
				if (rec?.k && rec.blob instanceof Blob && !microThumbCache.has(rec.k)) {
					const url = URL.createObjectURL(rec.blob);
					storeMicroThumb(rec.k, url);
					knownLoadedSet.add(rec.k);
					loaded++;
				}
				cursor.continue();
			};
		} catch {
			// Ignore read errors
		}
	});
}

function storeMicroThumb(key: string, blobUrl: string): void {
	const existing = microThumbCache.get(key);
	if (existing && existing !== blobUrl) {
		URL.revokeObjectURL(existing);
		microThumbCache.delete(key);
	}
	while (microThumbCache.size >= MAX_MICRO_THUMBS) {
		const oldest = microThumbCache.entries().next().value;
		if (!oldest) break;
		URL.revokeObjectURL(oldest[1]);
		microThumbCache.delete(oldest[0]);
	}
	microThumbCache.set(key, blobUrl);
}

function processDownscaleBatch(): void {
	downscaleScheduled = false;
	const canvas = getThumbCanvas();
	if (!canvas) {
		downscaleQueue.length = 0;
		queuedDownscale.clear();
		return;
	}
	const ctx = canvas.getContext('2d');
	if (!ctx) {
		downscaleQueue.length = 0;
		queuedDownscale.clear();
		return;
	}

	// Process at most 2 covers per idle slice so main-thread frame budget stays < 2ms
	let processed = 0;
	while (processed < 2 && downscaleQueue.length > 0) {
		const job = downscaleQueue.shift();
		if (!job) break;
		queuedDownscale.delete(job.key);
		if (microThumbCache.has(job.key) || taintedSrcSet.has(job.key)) continue;
		const { img, key } = job;
		if (!img.complete || img.naturalWidth <= THUMB_W * 1.5 || img.naturalHeight <= 0) continue;

		try {
			// Center-crop cover to match object-fit: cover; object-position: center 22%
			const srcW = img.naturalWidth;
			const srcH = img.naturalHeight;
			const targetAspect = THUMB_W / THUMB_H;
			const srcAspect = srcW / srcH;
			let sx = 0;
			let sy = 0;
			let sw = srcW;
			let sh = srcH;
			if (srcAspect > targetAspect) {
				sw = srcH * targetAspect;
				sx = (srcW - sw) * 0.5;
			} else {
				sh = srcW / targetAspect;
				sy = (srcH - sh) * 0.22;
			}

			ctx.clearRect(0, 0, THUMB_W, THUMB_H);
			ctx.drawImage(img, sx, sy, sw, sh, 0, 0, THUMB_W, THUMB_H);
			// Verify canvas isn't CORS-tainted before allocating blob
			ctx.getImageData(0, 0, 1, 1);

			canvas.toBlob(
				(blob) => {
					if (!blob) return;
					const url = URL.createObjectURL(blob);
					storeMicroThumb(key, url);
					persistThumbToDb(key, blob);
				},
				'image/webp',
				0.74,
			);
			processed++;
		} catch {
			taintedSrcSet.add(key);
		}
	}

	if (downscaleQueue.length > 0) {
		scheduleDownscale();
	}
}

function scheduleDownscale(): void {
	if (downscaleScheduled) return;
	downscaleScheduled = true;
	const win = typeof window !== 'undefined' ? window : null;
	if (win && typeof win.requestIdleCallback === 'function') {
		win.requestIdleCallback(() => processDownscaleBatch(), { timeout: 300 });
	} else if (win) {
		win.setTimeout(processDownscaleBatch, 32);
	} else {
		processDownscaleBatch();
	}
}

/** Looks up the fastest available src for a spine cover thumbnail. */
export function getShelfFastThumbSrc(rawSrc: string): { src: string; isCached: boolean } {
	if (!rawSrc) return { src: '', isCached: false };
	const key = normalizeThumbCacheKey(rawSrc);
	const micro = microThumbCache.get(key);
	if (micro) {
		// Refresh LRU recency
		microThumbCache.delete(key);
		microThumbCache.set(key, micro);
		return { src: micro, isCached: true };
	}
	if (knownLoadedSet.has(key)) {
		return { src: rawSrc, isCached: true };
	}
	return { src: rawSrc, isCached: false };
}

/** Records a loaded cover image and schedules a low-priority 64×88 WebP micro-thumbnail downscale + IDB persist. */
export function recordShelfCoverLoaded(img: HTMLImageElement, rawSrc: string): void {
	if (!rawSrc) return;
	const key = normalizeThumbCacheKey(rawSrc);
	if (knownLoadedSet.size >= MAX_KNOWN_LOADED) {
		const first = knownLoadedSet.values().next().value;
		if (first !== undefined) knownLoadedSet.delete(first);
	}
	knownLoadedSet.add(key);

	if (
		!microThumbCache.has(key)
		&& !taintedSrcSet.has(key)
		&& !queuedDownscale.has(key)
		&& img.naturalWidth > THUMB_W * 1.5
		&& downscaleQueue.length < 48
	) {
		queuedDownscale.add(key);
		downscaleQueue.push({ img, key });
		scheduleDownscale();
	}
}

/**
 * Hydrates deferred `img[data-defer-src]` spine covers once virtual scrolling settles,
 * prioritizing rows currently visible inside the viewport before overscan rows.
 */
export function hydrateDeferredShelfImages(stage: HTMLElement): void {
	if (!stage.isConnected) return;
	const deferred = stage.querySelectorAll<HTMLImageElement>('img[data-defer-src]');
	if (deferred.length === 0) return;

	const win = stage.ownerDocument.defaultView ?? window;
	const viewMid = (win.innerHeight || 900) * 0.5;

	const items: Array<{ img: HTMLImageElement; dist: number }> = [];
	for (let i = 0; i < deferred.length; i++) {
		const img = deferred[i];
		const rect = img.getBoundingClientRect();
		const dist = Math.abs((rect.top + rect.bottom) * 0.5 - viewMid);
		items.push({ img, dist });
	}
	items.sort((a, b) => a.dist - b.dist);

	for (let i = 0; i < items.length; i++) {
		const img = items[i].img;
		const rawSrc = img.dataset.deferSrc;
		if (!rawSrc) continue;
		delete img.dataset.deferSrc;
		const fast = getShelfFastThumbSrc(rawSrc);
		img.src = fast.src;
	}
}

function pumpPrewarm(gen: number): void {
	if (gen !== prewarmGen || typeof Image === 'undefined') return;
	while (prewarmActive < MAX_PREWARM_CONCURRENT && prewarmQueue.length > 0) {
		const rawSrc = prewarmQueue.shift();
		if (!rawSrc) break;
		const key = normalizeThumbCacheKey(rawSrc);
		if (microThumbCache.has(key) || knownLoadedSet.has(key)) continue;

		prewarmActive++;
		const img = new Image();
		img.decoding = 'async';
		const done = () => {
			img.onload = null;
			img.onerror = null;
			prewarmActive = Math.max(0, prewarmActive - 1);
			if (gen === prewarmGen) pumpPrewarm(gen);
		};
		img.onload = () => {
			recordShelfCoverLoaded(img, rawSrc);
			done();
		};
		img.onerror = done;
		img.src = rawSrc;
	}
}

/** Cancels any pending background pre-warming immediately when scrolling resumes. */
export function cancelShelfIdlePrewarm(): void {
	prewarmGen++;
	prewarmQueue = [];
	if (prewarmTimer !== null && typeof window !== 'undefined') {
		window.clearTimeout(prewarmTimer);
		prewarmTimer = null;
	}
}

/**
 * Quietly pre-warms upcoming 1–2 shelf rows' uncached covers once the user pauses (~260ms)
 * so the next scroll wheel step reveals covers immediately without competing with active scroll.
 */
export function scheduleShelfIdlePrewarm(upcomingSrcs: readonly string[]): void {
	cancelShelfIdlePrewarm();
	if (!upcomingSrcs.length || typeof window === 'undefined') return;

	const filtered: string[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < upcomingSrcs.length && filtered.length < 32; i++) {
		const src = upcomingSrcs[i];
		if (!src) continue;
		const key = normalizeThumbCacheKey(src);
		if (seen.has(key) || microThumbCache.has(key) || knownLoadedSet.has(key)) continue;
		seen.add(key);
		filtered.push(src);
	}
	if (!filtered.length) return;

	const gen = prewarmGen;
	prewarmTimer = window.setTimeout(() => {
		prewarmTimer = null;
		if (gen !== prewarmGen) return;
		prewarmQueue = filtered;
		if (typeof window.requestIdleCallback === 'function') {
			window.requestIdleCallback(() => pumpPrewarm(gen), { timeout: 500 });
		} else {
			pumpPrewarm(gen);
		}
	}, 260);
}

/** Invalidates any cached micro-thumbnails matching a modified, deleted, or renamed vault image path. */
export function invalidateShelfThumbByPath(vaultPath: string): void {
	const clean = vaultPath.replace(/^\/+/, '').trim();
	if (!clean) return;
	const encoded = encodeURIComponent(clean).replace(/%2F/g, '/').toLowerCase();
	const rawLow = clean.toLowerCase();
	const matchesKey = (k: string): boolean => {
		const base = k.split('?')[0].toLowerCase();
		return base.endsWith(`/${rawLow}`) || base.endsWith(`/${encoded}`) || base === rawLow;
	};

	const evictedKeys: string[] = [];
	for (const [k, url] of microThumbCache.entries()) {
		if (!matchesKey(k)) continue;
		if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
			URL.revokeObjectURL(url);
		}
		microThumbCache.delete(k);
		evictedKeys.push(k);
	}
	for (const k of Array.from(knownLoadedSet)) {
		if (matchesKey(k)) knownLoadedSet.delete(k);
	}
	for (const k of Array.from(taintedSrcSet)) {
		if (matchesKey(k)) taintedSrcSet.delete(k);
	}

	if (evictedKeys.length > 0) {
		void openThumbDb().then((db) => {
			if (!db) return;
			try {
				const tx = db.transaction(IDB_STORE, 'readwrite');
				const store = tx.objectStore(IDB_STORE);
				for (const k of evictedKeys) store.delete(k);
			} catch {
				// Ignore IDB cleanup error
			}
		});
	}
}

/** Clears cached RAM micro-thumbnails & revokes object URLs (for plugin unload / tests). */
export function clearShelfThumbCache(): void {
	cancelShelfIdlePrewarm();
	for (const url of microThumbCache.values()) {
		if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
			URL.revokeObjectURL(url);
		}
	}
	microThumbCache.clear();
	knownLoadedSet.clear();
	taintedSrcSet.clear();
	queuedDownscale.clear();
	downscaleQueue.length = 0;
	idbWarmStarted = false;
}
