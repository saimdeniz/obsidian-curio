import { afterEach, describe, expect, it, vi } from 'vitest';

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

	class TAbstractFile {
		path: string;
		name: string;
		parent: TFolder | null = null;

		constructor(path = '') {
			this.path = path;
			this.name = path.split('/').pop() ?? path;
		}
	}

	class TFile extends TAbstractFile {
		basename: string;
		extension: string;
		stat: { size: number; ctime: number; mtime: number };

		constructor(path = '') {
			super(path);
			const dotIdx = this.name.lastIndexOf('.');
			this.extension = dotIdx >= 0 ? this.name.slice(dotIdx + 1) : 'md';
			this.basename = dotIdx >= 0 ? this.name.slice(0, dotIdx) : this.name;
			const now = Date.UTC(2026, 3, 15);
			this.stat = { size: 512, ctime: now, mtime: now };
		}
	}

	class TFolder extends TAbstractFile {
		children: TAbstractFile[] = [];

		constructor(path = '', children: TAbstractFile[] = []) {
			super(path);
			this.children = children;
			for (const child of children) {
				child.parent = this;
			}
		}
	}

	return {
		Notice,
		TAbstractFile,
		TFile,
		TFolder,
		Platform: { isMobile: false },
		getAllTags: (cache: { tags?: Array<{ tag: string }> } | null) =>
			cache?.tags?.map(t => t.tag) ?? [],
		setIcon: () => {},
	};
});

import { TFile, TFolder, type App, type TAbstractFile } from 'obsidian';
import {
	MAX_DATE_CACHE,
	extractDate,
	formatDateUTC,
	isStrictDateString,
} from '../src/core/DateUtils';
import { SpaceIndex } from '../src/core/SpaceIndex';
import {
	getVaultFolders,
	getVaultImages,
	getVaultPropertyKeys,
	getVaultPropertyValues,
	getVaultTags,
} from '../src/settings/VaultSuggester';
import type { SpaceConfig } from '../src/types';

const MockTFile = TFile as unknown as new (path: string) => TFile;
const MockTFolder = TFolder as unknown as new (path: string, children?: TAbstractFile[]) => TFolder;

function makeFolderSpace(folderPath: string, id = 'sp-perf'): SpaceConfig {
	return {
		id,
		name: 'Perf Space',
		source: { mode: 'folder', value: folderPath },
		roles: {},
		features: {
			calendarEnabled: true,
			diaryEnabled: true,
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [],
	};
}

describe('DateUtils.extractDate — pre-compiled regexes & bounded immutable cache', () => {
	it('returns fresh Date instances on both cache miss and cache hit so mutations never leak', () => {
		const d1 = extractDate('2025-07-19');
		expect(d1).not.toBeNull();
		expect(formatDateUTC(d1!)).toBe('2025-07-19');

		// Mutate first returned instance (returned on cache miss)
		d1!.setUTCFullYear(1999);

		const d2 = extractDate('2025-07-19');
		expect(d2).not.toBeNull();
		expect(d2).not.toBe(d1);
		expect(formatDateUTC(d2!)).toBe('2025-07-19');

		// Mutate second returned instance (returned on cache hit)
		d2!.setUTCFullYear(1984);

		const d3 = extractDate('  2025-07-19  ');
		expect(d3).not.toBeNull();
		expect(d3).not.toBe(d2);
		expect(formatDateUTC(d3!)).toBe('2025-07-19');
	});

	it('caches invalid date strings negatively without returning stale values', () => {
		const invalids = ['not-a-date', '2025-02-30', '31-02-2025', 'Foo 99, 2025', '2025-13'];
		for (const raw of invalids) {
			expect(extractDate(raw)).toBeNull();
			expect(extractDate(raw)).toBeNull();
		}
		// Valid formats still parse cleanly alongside isStrictDateString
		expect(formatDateUTC(extractDate('15.08.2024')!)).toBe('2024-08-15');
		expect(formatDateUTC(extractDate('2024-09')!)).toBe('2024-09-01');
		expect(formatDateUTC(extractDate('Oct 15, 2024')!)).toBe('2024-10-15');
		expect(isStrictDateString('15.08.2024')).toBe(true);
		expect(isStrictDateString('not-a-date')).toBe(false);
	});

	it('stays accurate and stable across MAX_DATE_CACHE evictions', () => {
		const total = MAX_DATE_CACHE + 300;
		for (let i = 0; i < total; i++) {
			const year = 1900 + Math.floor(i / 28);
			const day = (i % 28) + 1;
			const iso = `${year}-01-${String(day).padStart(2, '0')}`;
			const parsed = extractDate(iso);
			expect(parsed).not.toBeNull();
			expect(formatDateUTC(parsed!)).toBe(iso);
		}
		// Earlier evicted entry still re-parses identically and returns a fresh Date
		const early1 = extractDate('1900-01-01');
		expect(early1).not.toBeNull();
		expect(formatDateUTC(early1!)).toBe('1900-01-01');
		early1!.setUTCFullYear(1999);
		const early2 = extractDate('1900-01-01');
		expect(formatDateUTC(early2!)).toBe('1900-01-01');
	});
});

describe('SpaceIndex — direct TFolder traversal for folder-mode Spaces', () => {
	it('recursively walks TFolder children without calling vault.getMarkdownFiles()', () => {
		const dune = new MockTFile('Books/Dune.md');
		const cover = new MockTFile('Books/cover.png');
		const hyperion = new MockTFile('Books/SciFi/Hyperion.md');
		const upperMd = new MockTFile('Books/SciFi/Foundation.MD');
		const outside = new MockTFile('Notes/Outside.md');

		const sciFiFolder = new MockTFolder('Books/SciFi', [hyperion, upperMd]);
		const booksFolder = new MockTFolder('Books', [dune, cover, sciFiFolder]);

		const byPath = new Map<string, TAbstractFile>([
			['Books', booksFolder],
			['Books/SciFi', sciFiFolder],
			[dune.path, dune],
			[cover.path, cover],
			[hyperion.path, hyperion],
			[upperMd.path, upperMd],
			[outside.path, outside],
		]);

		const fmByPath = new Map<string, Record<string, unknown>>([
			[dune.path, { title: 'Dune', rating: 10 }],
			[hyperion.path, { title: 'Hyperion', rating: 9 }],
			[upperMd.path, { title: 'Foundation', rating: 9 }],
			[outside.path, { title: 'Outside', rating: 5 }],
		]);

		const getMarkdownFiles = vi.fn(() => [dune, hyperion, upperMd, outside]);
		const app = {
			vault: {
				getAbstractFileByPath: (p: string) => byPath.get(p) ?? null,
				getMarkdownFiles,
				getResourcePath: (f: TFile) => `app://local/${f.path}`,
			},
			metadataCache: {
				getFileCache: (f: TFile) => {
					const fm = fmByPath.get(f.path);
					return fm ? { frontmatter: fm } : null;
				},
				resolvedLinks: {},
			},
		} as unknown as App;

		const index = new SpaceIndex(app);
		const records = index.getBaseRecords(makeFolderSpace('/Books/'));

		expect(getMarkdownFiles).not.toHaveBeenCalled();
		expect(records.map(r => r.filePath)).toEqual([
			'Books/Dune.md',
			'Books/SciFi/Hyperion.md',
			'Books/SciFi/Foundation.MD',
		]);

		// Missing folder returns [] cleanly without falling back to full-vault scan
		const missingRecords = index.getBaseRecords(makeFolderSpace('MissingFolder', 'sp-missing'));
		expect(missingRecords).toEqual([]);
		expect(getMarkdownFiles).not.toHaveBeenCalled();

		// Direct TFile match (.md included, non-.md excluded) without full-vault scan
		const singleMd = index.getBaseRecords(makeFolderSpace('Books/Dune.md', 'sp-single-md'));
		expect(singleMd.map(r => r.filePath)).toEqual(['Books/Dune.md']);
		const singleImg = index.getBaseRecords(makeFolderSpace('Books/cover.png', 'sp-single-img'));
		expect(singleImg).toEqual([]);
		expect(getMarkdownFiles).not.toHaveBeenCalled();

		// Empty folder path legitimately queries all vault markdown files
		const allVault = index.getBaseRecords(makeFolderSpace('', 'sp-all'));
		expect(getMarkdownFiles).toHaveBeenCalledTimes(1);
		expect(allVault).toHaveLength(4);
	});
});

describe('VaultSuggester — WeakMap + 5s TTL memoization with fresh array copies', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('memoizes folder, tag, property, and image scans for 5s and isolates caller mutations', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-04-01T00:00:00Z'));

		const folderA = new MockTFolder('Books');
		const folderB = new MockTFolder('Games');
		const note1 = new MockTFile('Books/Dune.md');
		const img1 = new MockTFile('Assets/banner.png');
		const img2 = new MockTFile('Assets/avatar.webp');

		const foldersState: TAbstractFile[] = [folderA, note1];
		const mdState: TFile[] = [note1];
		const filesState: TFile[] = [note1, img1];

		const getAllLoadedFiles = vi.fn(() => [...foldersState]);
		const getMarkdownFiles = vi.fn(() => [...mdState]);
		const getFiles = vi.fn(() => [...filesState]);

		const app = {
			vault: {
				getAllLoadedFiles,
				getMarkdownFiles,
				getFiles,
			},
			metadataCache: {
				getFileCache: (f: TFile) => {
					if (f.path === 'Books/Dune.md') {
						return {
							frontmatter: { status: 'Done', genre: ['Sci-Fi'] },
							tags: [{ tag: '#book' }],
						};
					}
					return {
						frontmatter: { status: 'Queued', platform: 'PC' },
						tags: [{ tag: '#game' }],
					};
				},
			},
		} as unknown as App;

		// Initial scans populate cache
		const f1 = getVaultFolders(app);
		expect(f1).toEqual(['Books']);
		f1.push('MUTATED');

		const t1 = getVaultTags(app);
		expect(t1).toEqual(['#book']);
		t1.length = 0;

		const k1 = getVaultPropertyKeys(app);
		expect(k1).toEqual(['genre', 'status']);
		k1.push('hacked');

		const v1 = getVaultPropertyValues(app, 'status');
		expect(v1).toEqual(['Done']);
		v1.push('MUTATED');

		const i1 = getVaultImages(app);
		expect(i1).toEqual(['Assets/banner.png']);
		i1.push('MUTATED.png');

		expect(getAllLoadedFiles).toHaveBeenCalledTimes(1);
		expect(getMarkdownFiles).toHaveBeenCalledTimes(3); // tags + keys + values('status')
		expect(getFiles).toHaveBeenCalledTimes(1);

		// Within 5s TTL: cached values returned as fresh unmutated copies without re-scanning
		vi.advanceTimersByTime(3000);
		expect(getVaultFolders(app)).toEqual(['Books']);
		expect(getVaultTags(app)).toEqual(['#book']);
		expect(getVaultPropertyKeys(app)).toEqual(['genre', 'status']);
		expect(getVaultPropertyValues(app, 'status')).toEqual(['Done']);
		expect(getVaultImages(app)).toEqual(['Assets/banner.png']);

		expect(getAllLoadedFiles).toHaveBeenCalledTimes(1);
		expect(getMarkdownFiles).toHaveBeenCalledTimes(3);
		expect(getFiles).toHaveBeenCalledTimes(1);

		// After 5s TTL expires: vault changes are picked up cleanly
		const note2 = new MockTFile('Games/Hades.md');
		foldersState.push(folderB);
		mdState.push(note2);
		filesState.push(img2);

		vi.advanceTimersByTime(2500);
		expect(getVaultFolders(app)).toEqual(['Books', 'Games']);
		expect(getVaultTags(app)).toEqual(['#book', '#game']);
		expect(getVaultPropertyKeys(app)).toEqual(['status', 'genre', 'platform']);
		expect(getVaultPropertyValues(app, 'status')).toEqual(['Done', 'Queued']);
		expect(getVaultImages(app)).toEqual(['Assets/avatar.webp', 'Assets/banner.png']);

		expect(getAllLoadedFiles).toHaveBeenCalledTimes(2);
		expect(getMarkdownFiles).toHaveBeenCalledTimes(6);
		expect(getFiles).toHaveBeenCalledTimes(2);
	});

	it('getVaultImages does not truncate past 120 images and prioritizes preferredFolder ahead of other vault paths', () => {
		const filesState: TFile[] = [];
		for (let i = 0; i < 80; i++) {
			const idx = String(i).padStart(3, '0');
			filesState.push(new MockTFile(`attachments/cover-${idx}.jpg`));
		}
		for (let i = 0; i < 80; i++) {
			const idx = String(i).padStart(3, '0');
			filesState.push(new MockTFile(`database/images/item-${idx}.webp`));
		}
		filesState.push(new MockTFile('folio/zeta.png'));
		filesState.push(new MockTFile('folio/alpha.png'));
		filesState.push(new MockTFile('folio/sub/banner.avif'));
		filesState.push(new MockTFile('folio/readme.md')); // non-image ignored

		const getFiles = vi.fn(() => filesState);
		const app = {
			vault: {
				getAllLoadedFiles: () => filesState,
				getMarkdownFiles: () => [],
				getFiles,
			},
			metadataCache: {
				getFileCache: () => null,
			},
		} as unknown as App;

		// Without preferredFolder: returns all 163 images (no 120-item truncation), alphabetically sorted
		const all = getVaultImages(app);
		expect(all).toHaveLength(163);
		expect(all[0]).toBe('attachments/cover-000.jpg');
		expect(all).toContain('folio/alpha.png');
		expect(all).toContain('folio/zeta.png');
		expect(all).toContain('folio/sub/banner.avif');

		// With preferredFolder='folio': ranks folio/* first alphabetically, ahead of attachments/* and database/images/*
		const prioritized = getVaultImages(app, 'folio');
		expect(prioritized).toHaveLength(163);
		expect(prioritized.slice(0, 3)).toEqual([
			'folio/alpha.png',
			'folio/sub/banner.avif',
			'folio/zeta.png',
		]);
		expect(prioritized[3]).toBe('attachments/cover-000.jpg');
		expect(prioritized[83]).toBe('database/images/item-000.webp');

		// Handles trailing/leading slashes and still reuses the 5s vault file scan cache
		const slashNormalized = getVaultImages(app, '/folio/');
		expect(slashNormalized.slice(0, 3)).toEqual([
			'folio/alpha.png',
			'folio/sub/banner.avif',
			'folio/zeta.png',
		]);
		expect(getFiles).toHaveBeenCalledTimes(1);
	});
});
