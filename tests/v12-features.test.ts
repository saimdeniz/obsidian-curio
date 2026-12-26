import { describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', () => {
	class Notice {
		message: unknown;
		timeout?: number;

		constructor(message: unknown, timeout?: number) {
			this.message = message;
			this.timeout = timeout;
		}

		hide(): void {}
	}

	class TFile {
		path: string;
		basename: string;
		extension: string;
		parent: { path: string };
		stat: { size: number; ctime: number; mtime: number };

		constructor(path = '') {
			this.path = path;
			const fileName = path.split('/').pop() ?? path;
			const dotIdx = fileName.lastIndexOf('.');
			this.extension = dotIdx >= 0 ? fileName.slice(dotIdx + 1) : 'md';
			this.basename = dotIdx >= 0 ? fileName.slice(0, dotIdx) : fileName;
			const slashIdx = path.lastIndexOf('/');
			this.parent = { path: slashIdx >= 0 ? path.slice(0, slashIdx) : '' };
			const now = Date.UTC(2026, 3, 15);
			this.stat = { size: 512, ctime: now, mtime: now };
		}
	}

	return {
		Notice,
		TFile,
		Platform: { isMobile: false },
		getAllTags: () => [],
		setIcon: () => {},
	};
});

import { TFile, type App } from 'obsidian';
import { MOBILE_AUTO_BREAKPOINT, resolveEffectiveUiMode } from '../src/core/UiMode';
import { SpaceIndex } from '../src/core/SpaceIndex';
import {
	createShelfRowContext,
	normalizeShelfMaterial,
	normalizeShelfSpineFinish,
	packRecordsForShelfMode,
} from '../src/views/records/ShelfRenderer';
import {
	buildTableGridTemplate,
	resolveTableColumnWidth,
} from '../src/views/records/VirtualTableRenderer';
import { en } from '../src/i18n/locales/en';
import { tr } from '../src/i18n/locales/tr';
import type { PropertyType, SavedBaseView, SpaceConfig, VaultRecord } from '../src/types';

function makeMockSpace(overrides: Partial<SpaceConfig> = {}): SpaceConfig {
	return {
		id: 'sp-v12',
		name: 'Books',
		source: { mode: 'folder', value: 'Library' },
		roles: { coverImage: 'cover' },
		features: {
			calendarEnabled: true,
			diaryEnabled: true,
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [],
		...overrides,
	};
}

function makeMockBaseView(overrides: Partial<SavedBaseView> = {}): SavedBaseView {
	return {
		id: 'view-shelf',
		name: 'Shelf',
		layout: 'shelf',
		shelfMode: 'bookshelf',
		imageProperty: 'cover',
		imageFit: 'cover',
		cardSize: 168,
		aspectRatio: 1.5,
		visibleProperties: [],
		filters: { logic: 'and', rules: [] },
		sorts: [],
		...overrides,
	};
}

function makeVaultRecord(id: string, fields: Record<string, unknown> = {}): VaultRecord {
	return {
		filePath: `Library/${id}.md`,
		basename: id,
		title: id,
		fields,
		fileFields: {
			'file.name': id,
			'file.folder': 'Library',
			'file.path': `Library/${id}.md`,
		},
	};
}

function createMockBatchApp(
	initialFiles: Array<{ path: string; fm: Record<string, unknown> }>,
	resolvedLinks: Record<string, Record<string, number>> = {},
) {
	const filesByPath = new Map<string, { file: TFile; fm: Record<string, unknown> }>();

	for (const entry of initialFiles) {
		const MockCtor = TFile as unknown as new (path: string) => TFile;
		const file = new MockCtor(entry.path);
		filesByPath.set(entry.path, { file, fm: { ...entry.fm } });
	}

	const app = {
		vault: {
			getAbstractFileByPath: (p: string) => filesByPath.get(p)?.file ?? null,
			getMarkdownFiles: () => Array.from(filesByPath.values()).map(v => v.file),
			getResourcePath: (file: TFile) => `app://local/${file.path}`,
		},
		fileManager: {
			processFrontMatter: async (file: TFile, fn: (fm: Record<string, unknown>) => void) => {
				const entry = filesByPath.get(file.path);
				if (!entry) throw new Error(`File not found: ${file.path}`);
				await Promise.resolve();
				fn(entry.fm);
			},
		},
		metadataCache: {
			resolvedLinks,
			getFirstLinkpathDest: () => null,
			getFileCache: (file: TFile) => {
				const entry = filesByPath.get(file.path);
				return entry ? { frontmatter: entry.fm } : null;
			},
		},
	} as unknown as App;

	return {
		app,
		getFm: (path: string) => filesByPath.get(path)!.fm,
	};
}

describe('v1.2 Mobile Mode: resolveEffectiveUiMode', () => {
	it('resolves auto mode accurately for desktop widths, narrow widths (<= 640px), and mobile platforms', () => {
		expect(MOBILE_AUTO_BREAKPOINT).toBe(640);

		// Auto on desktop width (> 640px, non-mobile platform) -> desktop
		expect(resolveEffectiveUiMode('auto', 1280, false)).toBe('desktop');
		expect(resolveEffectiveUiMode('auto', 641, false)).toBe('desktop');
		expect(resolveEffectiveUiMode(undefined, 1024, false)).toBe('desktop');

		// Unmeasured width (0px) on desktop stays desktop
		expect(resolveEffectiveUiMode('auto', 0, false)).toBe('desktop');

		// Auto at or below 640px -> mobile
		expect(resolveEffectiveUiMode('auto', 640, false)).toBe('mobile');
		expect(resolveEffectiveUiMode('auto', 480, false)).toBe('mobile');
		expect(resolveEffectiveUiMode(undefined, 390, false)).toBe('mobile');

		// Auto on mobile platform (even with wide tablet/landscape container) -> mobile
		expect(resolveEffectiveUiMode('auto', 1280, true)).toBe('mobile');
		expect(resolveEffectiveUiMode('auto', 0, true)).toBe('mobile');
	});

	it('honors explicit desktop and mobile overrides regardless of width or platform', () => {
		expect(resolveEffectiveUiMode('desktop', 390, true)).toBe('desktop');
		expect(resolveEffectiveUiMode('desktop', 640, false)).toBe('desktop');

		expect(resolveEffectiveUiMode('mobile', 1920, false)).toBe('mobile');
		expect(resolveEffectiveUiMode('mobile', 0, false)).toBe('mobile');
	});
});

describe('v1.2 Core Batch YAML Writes: SpaceIndex.batchUpdateNoteProperty', () => {
	it('applies set across multiple notes, mutates cached records in place, and increments getVersion() only ONCE', async () => {
		const { app, getFm } = createMockBatchApp([
			{ path: 'Library/A.md', fm: { title: 'A', status: 'Queued', rating: 7 } },
			{ path: 'Library/B.md', fm: { title: 'B', status: 'Queued', rating: 8 } },
			{ path: 'Library/C.md', fm: { title: 'C', status: 'Reading', rating: 9 } },
		]);
		const index = new SpaceIndex(app);
		const space = makeMockSpace();

		// Warm cache so we can verify in-place record updates
		const cached = index.getBaseRecords(space);
		expect(cached).toHaveLength(3);

		const vBefore = index.getVersion();
		const progressEvents: Array<[number, number]> = [];
		const res = await index.batchUpdateNoteProperty(
			['Library/A.md', 'Library/B.md', 'Library/C.md'],
			'status',
			{ mode: 'set', value: 'Completed' },
			{ onProgress: (done, total) => progressEvents.push([done, total]) },
		);

		expect(res).toEqual({ updated: 3, failed: 0 });
		expect(progressEvents).toHaveLength(3);
		expect(progressEvents[progressEvents.length - 1]).toEqual([3, 3]);
		expect(index.getVersion()).toBe(vBefore + 1);

		expect(getFm('Library/A.md').status).toBe('Completed');
		expect(getFm('Library/B.md').status).toBe('Completed');
		expect(getFm('Library/C.md').status).toBe('Completed');
		expect(index.getBaseRecords(space).every(r => r.fields.status === 'Completed')).toBe(true);
	});

	it('clear preserves YAML key order via null (never delete) and increments getVersion() only ONCE', async () => {
		const { app, getFm } = createMockBatchApp([
			{ path: 'Library/A.md', fm: { title: 'A', rating: 9, status: 'Done' } },
			{ path: 'Library/B.md', fm: { title: 'B', rating: 6, status: 'Done' } },
		]);
		const index = new SpaceIndex(app);
		const space = makeMockSpace();
		index.getBaseRecords(space);

		const vBefore = index.getVersion();
		const res = await index.batchUpdateNoteProperty(
			['Library/A.md', 'Library/B.md'],
			'rating',
			{ mode: 'clear' },
		);

		expect(res).toEqual({ updated: 2, failed: 0 });
		expect(index.getVersion()).toBe(vBefore + 1);

		for (const fp of ['Library/A.md', 'Library/B.md']) {
			const fm = getFm(fp);
			expect(Object.prototype.hasOwnProperty.call(fm, 'rating')).toBe(true);
			expect(fm.rating).toBeNull();
			expect(Object.keys(fm)).toEqual(['title', 'rating', 'status']);
		}
		expect(index.getBaseRecords(space).every(r => !('rating' in r.fields))).toBe(true);
	});

	it('list_append deduplicates case-insensitively across existing values and incoming payload', async () => {
		const { app, getFm } = createMockBatchApp([
			{ path: 'Library/A.md', fm: { title: 'A', tags: ['Sci-Fi', 'Classic'] } },
			{ path: 'Library/B.md', fm: { title: 'B', tags: 'Award' } },
			{ path: 'Library/C.md', fm: { title: 'C', tags: null } },
		]);
		const index = new SpaceIndex(app);
		const vBefore = index.getVersion();

		const res = await index.batchUpdateNoteProperty(
			['Library/A.md', 'Library/B.md', 'Library/C.md'],
			'tags',
			{ mode: 'list_append', values: ['sci-fi', 'Award', 'CLASSIC', '  award  ', 'Hugo'] },
		);

		expect(res).toEqual({ updated: 3, failed: 0 });
		expect(index.getVersion()).toBe(vBefore + 1);
		expect(getFm('Library/A.md').tags).toEqual(['Sci-Fi', 'Classic', 'Award', 'Hugo']);
		expect(getFm('Library/B.md').tags).toEqual(['Award', 'sci-fi', 'CLASSIC', 'Hugo']);
		expect(getFm('Library/C.md').tags).toEqual(['sci-fi', 'Award', 'CLASSIC', 'Hugo']);
	});

	it('list_remove removes case-insensitively and writes null (never delete) when emptied', async () => {
		const { app, getFm } = createMockBatchApp([
			{ path: 'Library/A.md', fm: { title: 'A', tags: ['Sci-Fi', 'Classic'], rating: 9 } },
			{ path: 'Library/B.md', fm: { title: 'B', tags: ['Sci-Fi'], rating: 8 } },
			{ path: 'Library/C.md', fm: { title: 'C', tags: 'SCI-FI', rating: 7 } },
		]);
		const index = new SpaceIndex(app);
		const space = makeMockSpace();
		index.getBaseRecords(space);

		const vBefore = index.getVersion();
		const res = await index.batchUpdateNoteProperty(
			['Library/A.md', 'Library/B.md', 'Library/C.md'],
			'tags',
			{ mode: 'list_remove', values: ['sci-fi'] },
		);

		expect(res).toEqual({ updated: 3, failed: 0 });
		expect(index.getVersion()).toBe(vBefore + 1);

		// A still has 'Classic'
		expect(getFm('Library/A.md').tags).toEqual(['Classic']);

		// B and C became empty -> set to null in-place, preserving key order!
		for (const fp of ['Library/B.md', 'Library/C.md']) {
			const fm = getFm(fp);
			expect(Object.prototype.hasOwnProperty.call(fm, 'tags')).toBe(true);
			expect(fm.tags).toBeNull();
			expect(Object.keys(fm)).toEqual(['title', 'tags', 'rating']);
		}

		const byPath = new Map(index.getBaseRecords(space).map(r => [r.filePath, r]));
		expect(byPath.get('Library/A.md')?.fields.tags).toEqual(['Classic']);
		expect('tags' in (byPath.get('Library/B.md')?.fields ?? {})).toBe(false);
		expect('tags' in (byPath.get('Library/C.md')?.fields ?? {})).toBe(false);
	});

	it('rejects non-writable keys without mutating frontmatter or bumping getVersion()', async () => {
		const { app } = createMockBatchApp([
			{ path: 'Library/A.md', fm: { title: 'A' } },
			{ path: 'Library/B.md', fm: { title: 'B' } },
		]);
		const index = new SpaceIndex(app);
		const vBefore = index.getVersion();

		expect(await index.batchUpdateNoteProperty(['Library/A.md', 'Library/B.md'], 'file.name', { mode: 'set', value: 'X' }))
			.toEqual({ updated: 0, failed: 2 });
		expect(await index.batchUpdateNoteProperty(['Library/A.md'], 'formula.score', { mode: 'clear' }))
			.toEqual({ updated: 0, failed: 1 });
		expect(await index.batchUpdateNoteProperty(['Library/A.md'], '__proto__', { mode: 'set', value: 'bad' }))
			.toEqual({ updated: 0, failed: 1 });
		expect(index.getVersion()).toBe(vBefore);
	});

	it('caches getSchemaMap and O(1) getIncomingBacklinkSources cleanly', () => {
		const { app } = createMockBatchApp(
			[
				{ path: 'Library/A.md', fm: { title: 'A', pages: 320 } },
				{ path: 'Library/B.md', fm: { title: 'B', pages: 410 } },
			],
			{
				'Library/A.md': { 'Library/B.md': 1, 'Library/A.md': 1 },
				'Library/B.md': { 'Library/A.md': 1 },
			},
		);
		const index = new SpaceIndex(app);
		const space = makeMockSpace({ formulas: { doubled: 'pages * 2' } });

		const map1 = index.getSchemaMap(space);
		const map2 = index.getSchemaMap(space);
		expect(map1).toBe(map2);
		expect(map1.get('pages')?.type).toBe('number');
		expect(map1.get('formula.doubled')?.kind).toBe('formula');

		// Self-links excluded
		expect(index.getIncomingBacklinkSources('Library/B.md')).toEqual(['Library/A.md']);
		expect(index.getIncomingBacklinkSources('Library/A.md')).toEqual(['Library/B.md']);
		expect(index.getIncomingBacklinkSources('Library/Missing.md')).toEqual([]);
	});
});

describe('v1.2 Customizable Bookshelf Studio: materials, finishes & faceOutFavorites packing', () => {
	it('normalizes shelf materials and spine finishes with safe fallbacks', () => {
		expect(normalizeShelfMaterial(undefined)).toBe('hairline');
		expect(normalizeShelfMaterial('invalid')).toBe('hairline');
		expect(normalizeShelfMaterial('hairline')).toBe('hairline');
		expect(normalizeShelfMaterial('walnut')).toBe('walnut');
		expect(normalizeShelfMaterial('oak')).toBe('oak');
		expect(normalizeShelfMaterial('slate')).toBe('slate');
		expect(normalizeShelfMaterial('alcove')).toBe('alcove');

		expect(normalizeShelfSpineFinish(undefined)).toBe('matte');
		expect(normalizeShelfSpineFinish('glossy')).toBe('matte');
		expect(normalizeShelfSpineFinish('matte')).toBe('matte');
		expect(normalizeShelfSpineFinish('ribbed')).toBe('ribbed');
		expect(normalizeShelfSpineFinish('foil')).toBe('foil');
		expect(normalizeShelfSpineFinish('linen')).toBe('linen');
	});

	it('packs favorited records with covers at 116px width when faceOutFavorites is enabled', () => {
		const { app } = createMockBatchApp([]);
		const spaceIndex = new SpaceIndex(app);

		const favPinnedWithCover = makeVaultRecord('Dune', {
			cover: 'https://example.com/dune.jpg',
		});
		const favPropWithCover = makeVaultRecord('Solaris', {
			cover: 'https://example.com/solaris.jpg',
			favorite: true,
		});
		const favNoCover = makeVaultRecord('NoCoverFav', {
			favorite: true,
		});
		const regularWithCover = makeVaultRecord('RegularBook', {
			cover: 'https://example.com/regular.jpg',
		});

		const items = [favPinnedWithCover, favPropWithCover, favNoCover, regularWithCover];

		const space = makeMockSpace({
			pinnedFavorites: [favPinnedWithCover.filePath],
			features: {
				calendarEnabled: true,
				diaryEnabled: true,
				favoriteProperty: 'favorite',
			},
			coverStudio: {
				shelf: {
					mode: 'bookshelf',
					material: 'walnut',
					spineFinish: 'foil',
					leanEndBook: true,
					shelfGlow: true,
					faceOutFavorites: true,
				},
			},
		});
		const view = makeMockBaseView();

		const ctx = createShelfRowContext({
			space,
			view,
			items,
			allSorted: items,
			spaceIndex,
			onOpenInspector: () => {},
		});

		expect(ctx.material).toBe('walnut');
		expect(ctx.spineFinish).toBe('foil');
		expect(ctx.leanEndBook).toBe(true);
		expect(ctx.shelfGlow).toBe(true);
		expect(ctx.faceOutFavorites).toBe(true);

		// Favorited items WITH resolvable covers pack at exactly 116px
		expect(ctx.widthByPath.get(favPinnedWithCover.filePath)).toBe(116);
		expect(ctx.widthByPath.get(favPropWithCover.filePath)).toBe(116);
		expect(ctx.faceOutByPath.get(favPinnedWithCover.filePath)).toBe('https://example.com/dune.jpg');
		expect(ctx.faceOutByPath.get(favPropWithCover.filePath)).toBe('https://example.com/solaris.jpg');

		// Favorited item WITHOUT cover & non-favorited item WITH cover remain regular spines (< 116px)
		expect(ctx.faceOutByPath.has(favNoCover.filePath)).toBe(false);
		expect(ctx.faceOutByPath.has(regularWithCover.filePath)).toBe(false);
		expect(ctx.widthByPath.get(favNoCover.filePath)).toBeLessThan(60);
		expect(ctx.widthByPath.get(regularWithCover.filePath)).toBeLessThan(60);

		// At 240px width: 116 + 4 + 116 = 236 <= 240 -> both face-outs fit on row 1, spines wrap to row 2
		const rows240 = packRecordsForShelfMode(ctx, items, 240);
		expect(ctx.lastAvailRowWidth).toBe(240);
		expect(rows240).toHaveLength(2);
		expect(rows240[0].map(r => r.title)).toEqual(['Dune', 'Solaris']);
		expect(rows240[1].map(r => r.title)).toEqual(['NoCoverFav', 'RegularBook']);

		// At 230px width: 116 + 4 + 116 = 236 > 230 -> second 116px face-out wraps to row 2
		const rows230 = packRecordsForShelfMode(ctx, items, 230);
		expect(rows230[0].map(r => r.title)).toEqual(['Dune']);
		expect(rows230[1].map(r => r.title)).toEqual(['Solaris', 'NoCoverFav', 'RegularBook']);

		// When faceOutFavorites is disabled, all 4 spines easily fit on a single 230px row
		const spaceNoFaceOut = makeMockSpace({
			...space,
			coverStudio: {
				shelf: {
					...space.coverStudio!.shelf!,
					mode: 'bookshelf',
					faceOutFavorites: false,
				},
			},
		});
		const ctxOff = createShelfRowContext({
			space: spaceNoFaceOut,
			view,
			items,
			allSorted: items,
			spaceIndex,
			onOpenInspector: () => {},
		});
		expect(ctxOff.faceOutByPath.size).toBe(0);
		expect(packRecordsForShelfMode(ctxOff, items, 230)).toHaveLength(1);
	});
});

describe('v1.2 Bulk Edit Table Grid: buildTableGridTemplate with selectionEnabled', () => {
	it('prepends the 32px __select__ column when selectionEnabled is true without duplicating it', () => {
		const types = new Map<string, PropertyType>([
			['rating', 'number'],
			['tags', 'list'],
			['done', 'boolean'],
		]);

		expect(resolveTableColumnWidth('__select__', 'unknown')).toEqual({
			minPx: 32,
			track: '32px',
		});

		const cols = ['__title__', 'rating', 'tags', 'done'];
		const withoutSel = buildTableGridTemplate(cols, types, undefined, false);
		const withSel = buildTableGridTemplate(cols, types, undefined, true);

		expect(withSel.minWidthPx).toBe(withoutSel.minWidthPx + 32);
		expect(withSel.gridTemplate).toBe(`32px ${withoutSel.gridTemplate}`);
		expect(withoutSel.gridTemplate.startsWith('32px')).toBe(false);

		// Already-prepended '__select__' must not be duplicated
		const alreadyHasSelect = buildTableGridTemplate(['__select__', ...cols], types, undefined, true);
		expect(alreadyHasSelect).toEqual(withSel);
	});
});

describe('v1.2 i18n Locale Parity: en.ts vs tr.ts', () => {
	it('maintains 100% exact key parity and placeholder parity across all keys including v1.2 additions', () => {
		const enKeys = Object.keys(en).sort();
		const trKeys = Object.keys(tr).sort();
		expect(trKeys).toEqual(enKeys);

		const v12RequiredKeys = [
			// Mobile / Interface Mode (15)
			'set_ui_mode', 'set_ui_mode_desc', 'set_ui_mode_auto', 'set_ui_mode_desktop', 'set_ui_mode_mobile',
			'mob_nav_home', 'mob_nav_library', 'mob_nav_collection', 'mob_nav_stats', 'mob_nav_more',
			'mob_flyout_spaces', 'mob_flyout_views', 'mob_flyout_settings', 'mob_flyout_quick_actions', 'mob_sheet_close',
			// Customizable Bookshelf (14)
			'cs_shelf_material', 'cs_shelf_mat_hairline', 'cs_shelf_mat_walnut', 'cs_shelf_mat_oak',
			'cs_shelf_mat_slate', 'cs_shelf_mat_alcove', 'cs_shelf_finish', 'cs_shelf_fin_matte',
			'cs_shelf_fin_ribbed', 'cs_shelf_fin_foil', 'cs_shelf_fin_linen', 'cs_shelf_lean',
			'cs_shelf_glow', 'cs_shelf_faceout',
			// Minimal Bulk Edit (15)
			'bulk_selected', 'bulk_set_prop', 'bulk_add_list', 'bulk_toggle_fav', 'bulk_clear',
			'bulk_select_all', 'bulk_select_group', 'bulk_list_mode_append', 'bulk_list_mode_replace',
			'bulk_list_mode_remove', 'bulk_apply', 'bulk_applied', 'bulk_value_ph', 'bulk_clear_value', 'bulk_hint',
		] as const;

		for (const key of v12RequiredKeys) {
			const enVal = en[key];
			const trVal = tr[key];
			expect(typeof enVal, `en.${key}`).toBe('string');
			expect(typeof trVal, `tr.${key}`).toBe('string');
			expect(enVal.trim().length, `en.${key} non-empty`).toBeGreaterThan(0);
			expect(trVal.trim().length, `tr.${key} non-empty`).toBeGreaterThan(0);

			const enTokens = (enVal.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort();
			const trTokens = (trVal.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort();
			expect(trTokens, `placeholder parity for ${key}`).toEqual(enTokens);
		}
	});
});
