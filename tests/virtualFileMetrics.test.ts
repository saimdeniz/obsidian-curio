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

		constructor(path = '', size = 512, mtime = Date.UTC(2026, 3, 15)) {
			super(path);
			const dotIdx = this.name.lastIndexOf('.');
			this.extension = dotIdx >= 0 ? this.name.slice(dotIdx + 1) : 'md';
			this.basename = dotIdx >= 0 ? this.name.slice(0, dotIdx) : this.name;
			this.stat = { size, ctime: Date.UTC(2026, 3, 10), mtime };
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
		getAllTags: (cache: { tags?: Array<{ tag: string }>; frontmatter?: { tags?: string[] | string } } | null) => {
			if (!cache) return [];
			const out: string[] = [];
			if (Array.isArray(cache.tags)) {
				for (const entry of cache.tags) {
					if (entry?.tag) out.push(entry.tag);
				}
			}
			const fmTags = cache.frontmatter?.tags;
			if (Array.isArray(fmTags)) {
				for (const tg of fmTags) {
					const s = String(tg).trim();
					if (s) out.push(s.startsWith('#') ? s : `#${s}`);
				}
			} else if (typeof fmTags === 'string' && fmTags.trim()) {
				const s = fmTags.trim();
				out.push(s.startsWith('#') ? s : `#${s}`);
			}
			return out;
		},
		setIcon: () => {},
	};
});

import { TFile, TFolder, type App, type CachedMetadata, type TAbstractFile } from 'obsidian';
import {
	SpaceIndex,
	extractCacheFileMetrics,
	extractCleanMarkdownExcerpt,
} from '../src/core/SpaceIndex';
import type { SpaceConfig } from '../src/types';

const MockTFile = TFile as unknown as new (path: string, size?: number, mtime?: number) => TFile;
const MockTFolder = TFolder as unknown as new (path: string, children?: TAbstractFile[]) => TFolder;

function makeSpace(id = 'sp-metrics'): SpaceConfig {
	return {
		id,
		name: 'Notes Space',
		source: { mode: 'folder', value: 'Notes' },
		roles: {},
		features: {
			calendarEnabled: true,
			diaryEnabled: false,
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [],
	};
}

describe('extractCacheFileMetrics', () => {
	it('computes headings, embeds, tasks (open/done), image cover, and body-byte word/reading estimates', () => {
		const file = new MockTFile('Notes/Project.md', 1460);
		const fileCache = {
			frontmatterPosition: {
				start: { line: 0, col: 0, offset: 0 },
				end: { line: 5, col: 3, offset: 300 },
			},
			headings: [
				{ heading: 'Intro', level: 1, position: {} },
				{ heading: 'Plan', level: 2, position: {} },
				{ heading: 'Done', level: 2, position: {} },
			],
			embeds: [
				{ link: 'specs.pdf', original: '![[specs.pdf]]', position: {} },
				{ link: 'subnote.md', original: '![[subnote.md]]', position: {} },
				{ link: 'assets/banner.webp#center', original: '![[assets/banner.webp#center]]', position: {} },
				{ link: 'assets/second.png', original: '![[assets/second.png]]', position: {} },
			],
			listItems: [
				{ task: ' ', position: {} },
				{ task: 'x', position: {} },
				{ task: 'X', position: {} },
				{ task: '-', position: {} },
				{ task: ' ', position: {} },
				{ position: {} }, // plain bullet, not a task
			],
		} as unknown as CachedMetadata;

		const metrics = extractCacheFileMetrics(file, fileCache);
		// bodyBytes = 1460 - 300 = 1160 -> round(1160 / 5.8) = 200 words -> readingMin = max(1, round(200 / 220)) = 1
		expect(metrics.words).toBe(200);
		expect(metrics.readingMin).toBe(1);
		expect(metrics.headings).toBe(3);
		expect(metrics.embeds).toBe(4);
		expect(metrics.tasks).toBe(5);
		expect(metrics.tasksDone).toBe(3);
		expect(metrics.tasksOpen).toBe(2);
		expect(metrics.cover).toBe('[[assets/banner.webp#center]]');
	});

	it('handles empty body, null/undefined cache, non-image embeds, and multi-minute reading times', () => {
		const fmOnlyFile = new MockTFile('Notes/EmptyBody.md', 120);
		const fmOnlyCache = {
			frontmatterPosition: {
				start: { line: 0, col: 0, offset: 0 },
				end: { line: 4, col: 3, offset: 120 },
			},
			embeds: [
				{ link: 'deck.pdf|page=2', original: '![[deck.pdf|page=2]]', position: {} },
				{ link: 'clip.mp4', original: '![[clip.mp4]]', position: {} },
			],
		} as unknown as CachedMetadata;

		const emptyMetrics = extractCacheFileMetrics(fmOnlyFile, fmOnlyCache);
		expect(emptyMetrics.words).toBe(0);
		expect(emptyMetrics.readingMin).toBe(0);
		expect(emptyMetrics.cover).toBe('');
		expect(emptyMetrics.embeds).toBe(2);
		expect(emptyMetrics.tasks).toBe(0);
		expect(emptyMetrics.tasksDone).toBe(0);
		expect(emptyMetrics.tasksOpen).toBe(0);

		// Long note with null cache -> uses full file.stat.size
		// 5800 / 5.8 = 1000 words -> round(1000 / 220) = 5 min
		const longFile = new MockTFile('Notes/LongEssay.md', 5800);
		const longMetrics = extractCacheFileMetrics(longFile, null);
		expect(longMetrics.words).toBe(1000);
		expect(longMetrics.readingMin).toBe(5);
		expect(longMetrics.headings).toBe(0);
		expect(longMetrics.cover).toBe('');

		// Pipe alias on image embed is recognized cleanly
		const aliasedImgCache = {
			embeds: [{ link: 'photos/hero.JPG|400', original: '![[photos/hero.JPG|400]]', position: {} }],
		} as unknown as CachedMetadata;
		expect(extractCacheFileMetrics(longFile, aliasedImgCache).cover).toBe('[[photos/hero.JPG|400]]');
	});
});

describe('extractCleanMarkdownExcerpt', () => {
	it('strips YAML frontmatter, code blocks, embeds, markdown syntax, and converts links', () => {
		const raw = [
			'---',
			'title: Weekly Review',
			'tags: [work, review]',
			'---',
			'# Weekly Summary',
			'',
			'![[cover.png]]',
			'![diagram](assets/flow.webp)',
			'> Quoted **bold** and *italic* with `inline_code` here.',
			'- [x] Finished [[Architecture/Spec|the spec]]',
			'- [ ] Review [[Roadmap]] and [Obsidian](https://obsidian.md)',
			'```ts',
			'const ignoredCode = 12345;',
			'function shouldNotBeCounted() {}',
			'```',
			'Final note with snake_case_identifier.',
		].join('\n');

		const res = extractCleanMarkdownExcerpt(raw, 250);
		expect(res.excerpt).toBe(
			'Weekly Summary Quoted bold and italic with inline_code here. Finished the spec Review Roadmap and Obsidian Final note with snake_case_identifier.',
		);
		expect(res.exactWords).toBe(20);
		expect(res.excerpt).not.toContain('title:');
		expect(res.excerpt).not.toContain('ignoredCode');
		expect(res.excerpt).not.toContain('cover.png');
		expect(res.excerpt).not.toContain('flow.webp');
	});

	it('truncates cleanly on word boundary with ellipsis and returns exact full-body word count', () => {
		const raw = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda.';
		const res = extractCleanMarkdownExcerpt(raw, 26);

		expect(res.exactWords).toBe(11);
		expect(res.excerpt.endsWith('…')).toBe(true);
		expect(res.excerpt.length).toBeLessThanOrEqual(26);
		expect(res.excerpt).toBe('Alpha beta gamma delta…');
	});

	it('returns empty excerpt and 0 words for frontmatter-only or blank notes', () => {
		const fmOnly = '---\r\ntitle: Empty\r\n---\r\n   \r\n';
		expect(extractCleanMarkdownExcerpt(fmOnly)).toEqual({ excerpt: '', exactWords: 0 });
		expect(extractCleanMarkdownExcerpt('')).toEqual({ excerpt: '', exactWords: 0 });
	});
});

describe('SpaceIndex virtual file metrics & getNoteExcerpt', () => {
	function buildIndexFixture() {
		const noteA = new MockTFile('Notes/Alpha.md', 2320, 1000);
		const noteB = new MockTFile('Notes/Beta.md', 580, 2000);
		const folder = new MockTFolder('Notes', [noteA, noteB]);

		const byPath = new Map<string, TAbstractFile>([
			['Notes', folder],
			[noteA.path, noteA],
			[noteB.path, noteB],
		]);

		const metadataMap = new Map<string, CachedMetadata>([
			[
				noteA.path,
				{
					frontmatter: { title: 'Alpha Note', status: 'active' },
					frontmatterPosition: {
						start: { line: 0, col: 0, offset: 0 },
						end: { line: 3, col: 3, offset: 580 },
					},
					headings: [{ heading: 'Overview', level: 1, position: {} }],
					embeds: [{ link: 'img/alpha.png', original: '![[img/alpha.png]]', position: {} }],
					listItems: [
						{ task: 'x', position: {} },
						{ task: ' ', position: {} },
					],
				} as unknown as CachedMetadata,
			],
			[
				noteB.path,
				{
					frontmatter: { title: 'Beta Note' },
				} as unknown as CachedMetadata,
			],
		]);

		const bodyByPath = new Map<string, string>([
			[
				noteA.path,
				'---\ntitle: Alpha Note\nstatus: active\n---\n# Overview\nFirst **clean** excerpt with [[Target|alias]] and ten total words here.',
			],
			[noteB.path, 'Short beta body.'],
		]);

		const cachedRead = vi.fn(async (file: TFile) => bodyByPath.get(file.path) ?? '');

		const app = {
			vault: {
				getMarkdownFiles: () => [noteA, noteB],
				getAbstractFileByPath: (p: string) => byPath.get(p) ?? null,
				cachedRead,
			},
			metadataCache: {
				getFileCache: (file: TFile) => metadataMap.get(file.path) ?? null,
				resolvedLinks: {},
			},
		} as unknown as App;

		return {
			app,
			index: new SpaceIndex(app),
			space: makeSpace(),
			noteA,
			noteB,
			metadataMap,
			bodyByPath,
			cachedRead,
		};
	}

	it('registers all 8 virtual file.* fields in getSchema and populates them synchronously without disk reads', () => {
		const { index, space, cachedRead } = buildIndexFixture();
		const schema = index.getSchema(space);
		const byKey = new Map(schema.map(d => [d.key, d]));

		const expectedTypes: Record<string, string> = {
			'file.words': 'number',
			'file.readingMin': 'number',
			'file.headings': 'number',
			'file.embeds': 'number',
			'file.tasks': 'number',
			'file.tasksDone': 'number',
			'file.tasksOpen': 'number',
			'file.cover': 'text',
		};
		for (const [key, type] of Object.entries(expectedTypes)) {
			expect(byKey.get(key)).toBeDefined();
			expect(byKey.get(key)?.kind).toBe('file');
			expect(byKey.get(key)?.type).toBe(type);
		}

		// Zero disk reads during indexing!
		expect(cachedRead).not.toHaveBeenCalled();

		const records = index.getBaseRecords(space);
		const alpha = records.find(r => r.filePath === 'Notes/Alpha.md')!;
		// (2320 - 580) / 5.8 = 300 words -> readingMin = round(300 / 220) = 1
		expect(alpha.fileFields['file.words']).toBe(300);
		expect(alpha.fileFields['file.readingMin']).toBe(1);
		expect(alpha.fileFields['file.headings']).toBe(1);
		expect(alpha.fileFields['file.embeds']).toBe(1);
		expect(alpha.fileFields['file.tasks']).toBe(2);
		expect(alpha.fileFields['file.tasksDone']).toBe(1);
		expect(alpha.fileFields['file.tasksOpen']).toBe(1);
		expect(alpha.fileFields['file.cover']).toBe('[[img/alpha.png]]');
	});

	it('updates virtual file metrics in-place on incremental handleFileChange without disk reads', () => {
		const { index, space, noteA, metadataMap, cachedRead } = buildIndexFixture();
		index.getBaseRecords(space);

		noteA.stat.size = 4060; // (4060 - 580) / 5.8 = 600 words -> readingMin = 3
		noteA.stat.mtime = 1500;
		metadataMap.set(noteA.path, {
			frontmatter: { title: 'Alpha Note', status: 'done' },
			frontmatterPosition: {
				start: { line: 0, col: 0, offset: 0 },
				end: { line: 3, col: 3, offset: 580 },
			},
			headings: [
				{ heading: 'Overview', level: 1, position: {} },
				{ heading: 'Details', level: 2, position: {} },
			],
			embeds: [{ link: 'img/updated.jpg', original: '![[img/updated.jpg]]', position: {} }],
			listItems: [
				{ task: 'x', position: {} },
				{ task: 'x', position: {} },
			],
		} as unknown as CachedMetadata);

		expect(index.handleFileChange(noteA, undefined, 'changed')).toBe('changed');
		expect(cachedRead).not.toHaveBeenCalled();

		const alpha = index.getBaseRecords(space).find(r => r.filePath === noteA.path)!;
		expect(alpha.fileFields['file.words']).toBe(600);
		expect(alpha.fileFields['file.readingMin']).toBe(3);
		expect(alpha.fileFields['file.headings']).toBe(2);
		expect(alpha.fileFields['file.tasks']).toBe(2);
		expect(alpha.fileFields['file.tasksDone']).toBe(2);
		expect(alpha.fileFields['file.tasksOpen']).toBe(0);
		expect(alpha.fileFields['file.cover']).toBe('[[img/updated.jpg]]');
	});

	it('caches getNoteExcerpt by mtime, refines file.words & file.readingMin on cached records, and clears on invalidate()', async () => {
		const { index, space, noteA, bodyByPath, cachedRead } = buildIndexFixture();
		const alpha = index.getBaseRecords(space).find(r => r.filePath === noteA.path)!;
		expect(alpha.fileFields['file.words']).toBe(300);

		const excerpt1 = await index.getNoteExcerpt(noteA.path);
		expect(excerpt1).toBe('Overview First clean excerpt with alias and ten total words here.');
		expect(cachedRead).toHaveBeenCalledTimes(1);
		// Exact word count = 11 -> refined in-place on cached VaultRecord
		expect(alpha.fileFields['file.words']).toBe(11);
		expect(alpha.fileFields['file.readingMin']).toBe(1);

		// Second call with identical mtime hits cache (zero additional cachedRead calls)
		const excerpt2 = await index.getNoteExcerpt(noteA.path);
		expect(excerpt2).toBe(excerpt1);
		expect(cachedRead).toHaveBeenCalledTimes(1);

		// Updating mtime triggers a fresh read and refines file.words & file.readingMin again
		noteA.stat.mtime = 5000;
		const longBody = Array.from({ length: 440 }, (_, i) => `word${i}`).join(' ');
		bodyByPath.set(noteA.path, longBody);
		const excerpt3 = await index.getNoteExcerpt(noteA.path);
		expect(cachedRead).toHaveBeenCalledTimes(2);
		expect(excerpt3.endsWith('…')).toBe(true);
		expect(alpha.fileFields['file.words']).toBe(440);
		expect(alpha.fileFields['file.readingMin']).toBe(2);

		// invalidate() clears excerpt cache so next call re-reads even with same mtime
		index.invalidate();
		await index.getNoteExcerpt(noteA.path);
		expect(cachedRead).toHaveBeenCalledTimes(3);

		// Missing or folder path safely returns ''
		expect(await index.getNoteExcerpt('Notes/DoesNotExist.md')).toBe('');
		expect(await index.getNoteExcerpt('Notes')).toBe('');
	});
});
