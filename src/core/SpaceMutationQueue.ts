import { type App, TFile } from 'obsidian';
import type { PropertyDescriptor, PropertyType, SpaceConfig, VaultRecord } from '../types';
import { isStrictDateString } from './DateUtils';
import { curioExtensions } from './ExtensionRegistry';
import { isRecordFavorite } from './FavoritesUtils';
import { isWritableFrontmatterKey, safeStr } from './utils';

const SINGLE_SELF_WRITE_TTL_MS = 2200;
const BATCH_SELF_WRITE_TTL_MS = 6000;
const BATCH_CONCURRENCY = 5;

export type BatchPropertyOp =
	| { mode: 'set'; value: unknown }
	| { mode: 'clear' }
	| { mode: 'list_append'; values: string[] }
	| { mode: 'list_remove'; values: string[] };

export interface MutableSpaceCacheEntry {
	space: SpaceConfig;
	records: VaultRecord[];
	byPath: Map<string, VaultRecord>;
	schema: PropertyDescriptor[];
	schemaKeys: Set<string>;
	schemaByKey: Map<string, PropertyDescriptor>;
}

export interface SpaceMutationCallbacks {
	getCachedSpaces: () => Iterable<MutableSpaceCacheEntry>;
	onMutationCommitted: () => void;
}

export function normalizeListFrontmatterValue(raw: unknown): string[] {
	if (raw === null || raw === undefined || raw === '') return [];
	if (Array.isArray(raw)) {
		const out: string[] = [];
		for (let i = 0; i < raw.length; i++) {
			const s = safeStr(raw[i]).trim();
			if (s) out.push(s);
		}
		return out;
	}
	const s = safeStr(raw).trim();
	return s ? [s] : [];
}

export function applyRecordMutationInPlace(
	entries: Iterable<MutableSpaceCacheEntry>,
	filePath: string,
	key: string,
	storedValue: unknown,
	shouldDelete: boolean,
): void {
	for (const cached of entries) {
		const rec = cached.byPath.get(filePath);
		if (!rec) continue;
		if (shouldDelete) delete rec.fields[key];
		else rec.fields[key] = Array.isArray(storedValue) ? [...(storedValue as unknown[])] : storedValue;
		rec.fileFields['file.favorite'] = isRecordFavorite(cached.space, rec);
		if (key === 'title' && typeof storedValue === 'string' && storedValue.trim()) {
			rec.title = storedValue.trim();
		}
		if (!shouldDelete && !cached.schemaKeys.has(key)) {
			cached.schemaKeys.add(key);
			const inferredType: PropertyType = typeof storedValue === 'boolean'
				? 'boolean'
				: typeof storedValue === 'number'
					? 'number'
					: Array.isArray(storedValue)
						? 'list'
						: (typeof storedValue === 'string' && isStrictDateString(storedValue) ? 'date' : 'text');
			const desc: PropertyDescriptor = {
				key,
				kind: 'note',
				type: inferredType,
				coverage: cached.records.length > 0 ? 1 / cached.records.length : 1,
				sampleValues: [safeStr(storedValue)].filter(Boolean),
			};
			cached.schema.push(desc);
			cached.schemaByKey.set(key, desc);
		}
	}
}

/**
 * Serialized frontmatter mutation queue with self-write echo suppression and in-place cache updates.
 * Ensures per-file `processFrontMatter` calls never race and preserves YAML property ordering.
 */
export class SpaceMutationQueue {
	private recentSelfWrites = new Map<string, number>();
	private writeQueues = new Map<string, Promise<boolean>>();

	constructor(
		private app: App,
		private callbacks: SpaceMutationCallbacks,
	) {}

	private enqueueFileWrite(filePath: string, task: () => Promise<boolean>): Promise<boolean> {
		const prev = this.writeQueues.get(filePath) ?? Promise.resolve(true);
		const next = prev.catch(() => true).then(task);
		this.writeQueues.set(filePath, next);
		void next.finally(() => {
			if (this.writeQueues.get(filePath) === next) {
				this.writeQueues.delete(filePath);
			}
		});
		return next;
	}

	/**
	 * Prunes expired echo-suppression windows and consumes an active quiet self-write marker
	 * for `filePath` when a matching in-place metadata `changed` event arrives.
	 */
	consumeQuietSelfWrite(
		filePath: string,
		kind: 'changed' | 'create' | 'delete' | 'rename',
		oldPath?: string,
	): boolean {
		const now = Date.now();
		if (this.recentSelfWrites.size > 0) {
			for (const [p, expiresAt] of this.recentSelfWrites.entries()) {
				if (now > expiresAt) this.recentSelfWrites.delete(p);
			}
		}
		const isQuietSelfWrite = kind === 'changed' && !oldPath && filePath !== '' && this.recentSelfWrites.has(filePath);
		if (isQuietSelfWrite) {
			this.recentSelfWrites.delete(filePath);
		}
		return isQuietSelfWrite;
	}

	updateNoteProperty(
		filePath: string,
		key: string,
		nextValue: unknown,
		opts?: { quiet?: boolean },
	): Promise<boolean> {
		if (!filePath || !isWritableFrontmatterKey(key) || curioExtensions.isAddonFieldKey(key.trim())) {
			return Promise.resolve(false);
		}
		const cleanKey = key.trim();
		const quiet = opts?.quiet ?? true;

		return this.enqueueFileWrite(filePath, () =>
			this.executeNotePropertyWrite(filePath, cleanKey, nextValue, quiet),
		);
	}

	async batchUpdateNoteProperty(
		filePaths: string[],
		key: string,
		op: BatchPropertyOp,
		opts?: { onProgress?: (done: number, total: number) => void },
	): Promise<{ updated: number; failed: number }> {
		const uniquePaths: string[] = [];
		const seen = new Set<string>();
		for (let i = 0; i < filePaths.length; i++) {
			const fp = filePaths[i];
			if (fp && !seen.has(fp)) {
				seen.add(fp);
				uniquePaths.push(fp);
			}
		}
		const total = uniquePaths.length;
		if (total === 0) return { updated: 0, failed: 0 };

		if (!isWritableFrontmatterKey(key) || curioExtensions.isAddonFieldKey(key.trim())) {
			try { opts?.onProgress?.(total, total); } catch { /* isolate callback */ }
			return { updated: 0, failed: total };
		}
		const cleanKey = key.trim();

		let updated = 0;
		let failed = 0;
		let done = 0;
		let cursor = 0;
		const workerCount = Math.min(BATCH_CONCURRENCY, total);

		const runWorker = async (): Promise<void> => {
			while (cursor < total) {
				const fp = uniquePaths[cursor++];
				const ok = await this.enqueueFileWrite(fp, () =>
					this.executeBatchFileWrite(fp, cleanKey, op),
				);
				if (ok) updated++;
				else failed++;
				done++;
				try { opts?.onProgress?.(done, total); } catch { /* isolate callback */ }
			}
		};

		const workers: Promise<void>[] = [];
		for (let i = 0; i < workerCount; i++) {
			workers.push(runWorker());
		}
		await Promise.all(workers);

		if (updated > 0) {
			this.callbacks.onMutationCommitted();
		}
		return { updated, failed };
	}

	private async executeBatchFileWrite(
		filePath: string,
		key: string,
		op: BatchPropertyOp,
	): Promise<boolean> {
		const af = this.app.vault.getAbstractFileByPath(filePath);
		if (!(af instanceof TFile)) return false;

		let nextRecordVal: unknown = undefined;
		let shouldDeleteFromRecord = false;
		let didMutate = true;

		try {
			// Guard against synchronous metadataCache echo before processFrontMatter resolves
			this.recentSelfWrites.set(filePath, Date.now() + BATCH_SELF_WRITE_TTL_MS);
			await this.app.fileManager.processFrontMatter(af, (fm: Record<string, unknown>) => {
				const hasKey = Object.prototype.hasOwnProperty.call(fm, key);
				if (op.mode === 'clear') {
					// Preserve YAML property order: clear existing keys in-place instead of deleting
					if (hasKey) fm[key] = null;
					shouldDeleteFromRecord = true;
					return;
				}
				if (op.mode === 'set') {
					const val = op.value;
					const isEmpty = val === undefined
						|| val === null
						|| val === ''
						|| (Array.isArray(val) && val.length === 0);
					if (isEmpty) {
						if (hasKey) fm[key] = null;
						shouldDeleteFromRecord = true;
					} else if (Array.isArray(val)) {
						const arr = val as unknown[];
						fm[key] = [...arr];
						nextRecordVal = [...arr];
						shouldDeleteFromRecord = false;
					} else {
						fm[key] = val;
						nextRecordVal = val;
						shouldDeleteFromRecord = false;
					}
					return;
				}
				if (op.mode === 'list_append') {
					const existing = normalizeListFrontmatterValue(hasKey ? fm[key] : undefined);
					const seenLower = new Set(existing.map(v => v.toLowerCase()));
					for (let i = 0; i < op.values.length; i++) {
						const trimmed = op.values[i].trim();
						if (!trimmed) continue;
						const low = trimmed.toLowerCase();
						if (!seenLower.has(low)) {
							seenLower.add(low);
							existing.push(trimmed);
						}
					}
					if (existing.length === 0) {
						if (hasKey) fm[key] = null;
						shouldDeleteFromRecord = true;
					} else {
						fm[key] = existing;
						nextRecordVal = [...existing];
						shouldDeleteFromRecord = false;
					}
					return;
				}
				// op.mode === 'list_remove'
				const removeSet = new Set(
					op.values.map(v => v.trim().toLowerCase()).filter(Boolean),
				);
				if (!hasKey || removeSet.size === 0) {
					didMutate = false;
					return;
				}
				const rawCur = fm[key];
				if (Array.isArray(rawCur)) {
					const remaining = (rawCur as unknown[]).filter(
						item => !removeSet.has(safeStr(item).trim().toLowerCase()),
					);
					if (remaining.length === 0) {
						fm[key] = null;
						shouldDeleteFromRecord = true;
					} else {
						fm[key] = remaining;
						nextRecordVal = [...remaining];
						shouldDeleteFromRecord = false;
					}
				} else if (rawCur !== null && rawCur !== undefined && rawCur !== '') {
					if (removeSet.has(safeStr(rawCur).trim().toLowerCase())) {
						fm[key] = null;
						shouldDeleteFromRecord = true;
					} else {
						didMutate = false;
					}
				} else {
					didMutate = false;
				}
			});

			// Stamp AFTER processFrontMatter resolves with full 6000ms echo-suppression window
			this.recentSelfWrites.set(filePath, Date.now() + BATCH_SELF_WRITE_TTL_MS);

			if (didMutate) {
				applyRecordMutationInPlace(
					this.callbacks.getCachedSpaces(),
					filePath,
					key,
					nextRecordVal,
					shouldDeleteFromRecord,
				);
			}
			return true;
		} catch (err) {
			this.recentSelfWrites.delete(filePath);
			console.error('[Curio] Failed batch frontmatter update:', key, filePath, err);
			return false;
		}
	}

	private async executeNotePropertyWrite(
		filePath: string,
		key: string,
		nextValue: unknown,
		quiet: boolean,
	): Promise<boolean> {
		const af = this.app.vault.getAbstractFileByPath(filePath);
		if (!(af instanceof TFile)) return false;

		const shouldDelete =
			nextValue === undefined
			|| nextValue === null
			|| nextValue === ''
			|| (Array.isArray(nextValue) && nextValue.length === 0);
		const storedValue = Array.isArray(nextValue) ? [...(nextValue as unknown[])] : nextValue;

		try {
			if (quiet) this.recentSelfWrites.set(filePath, Date.now() + SINGLE_SELF_WRITE_TTL_MS);
			await this.app.fileManager.processFrontMatter(af, (fm: Record<string, unknown>) => {
				if (shouldDelete) {
					// Preserve original YAML property order: clear existing keys in-place instead of deleting them!
					if (Object.prototype.hasOwnProperty.call(fm, key)) fm[key] = null;
				} else {
					fm[key] = storedValue;
				}
			});
			if (quiet) this.recentSelfWrites.set(filePath, Date.now() + SINGLE_SELF_WRITE_TTL_MS);
			applyRecordMutationInPlace(
				this.callbacks.getCachedSpaces(),
				filePath,
				key,
				storedValue,
				shouldDelete,
			);
			this.callbacks.onMutationCommitted();
			return true;
		} catch (err) {
			if (quiet) this.recentSelfWrites.delete(filePath);
			console.error('[Curio] Failed to update frontmatter:', key, err);
			return false;
		}
	}
}
