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

import { TFile, TFolder, type App, type TAbstractFile } from 'obsidian';
import {
	SpaceIndex,
	isPathExcluded,
	resolveSourceValues,
} from '../src/core/SpaceIndex';
import { sanitizeImportedSettings } from '../src/settings/backupUtils';
import type { SpaceConfig, SpaceSourceConfig } from '../src/types';

const MockTFile = TFile as unknown as new (path: string) => TFile;
const MockTFolder = TFolder as unknown as new (path: string, children?: TAbstractFile[]) => TFolder;

function makeSpace(source: SpaceSourceConfig, id = 'sp-test'): SpaceConfig {
	return {
		id,
		name: 'Test Space',
		source,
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

interface MockNoteSpec {
	path: string;
	frontmatter?: Record<string, unknown>;
	tags?: string[];
}

function buildMockVault(notes: MockNoteSpec[]) {
	const files: TFile[] = [];
	const byPath = new Map<string, TAbstractFile>();
	const folderMap = new Map<string, TFolder>();
	const cacheMap = new Map<string, { frontmatter?: Record<string, unknown>; tags?: Array<{ tag: string }> }>();

	const ensureFolder = (folderPath: string): TFolder => {
		const existing = folderMap.get(folderPath);
		if (existing) return existing;
		const folder = new MockTFolder(folderPath, []);
		folderMap.set(folderPath, folder);
		byPath.set(folderPath, folder);
		const slashIdx = folderPath.lastIndexOf('/');
		if (slashIdx > 0) {
			const parentPath = folderPath.slice(0, slashIdx);
			const parent = ensureFolder(parentPath);
			folder.parent = parent;
			parent.children.push(folder);
		}
		return folder;
	};

	const addNote = (spec: MockNoteSpec): TFile => {
		const file = new MockTFile(spec.path);
		files.push(file);
		byPath.set(file.path, file);
		const slashIdx = spec.path.lastIndexOf('/');
		if (slashIdx > 0) {
			const parent = ensureFolder(spec.path.slice(0, slashIdx));
			file.parent = parent;
			parent.children.push(file);
		}
		cacheMap.set(file.path, {
			frontmatter: spec.frontmatter,
			tags: spec.tags?.map(tag => ({ tag })),
		});
		return file;
	};

	for (const spec of notes) {
		addNote(spec);
	}

	const getMarkdownFiles = vi.fn(() => files.filter(f => f.extension.toLowerCase() === 'md'));
	const app = {
		vault: {
			getAbstractFileByPath: (p: string) => byPath.get(p) ?? null,
			getMarkdownFiles,
			getResourcePath: (f: TFile) => `app://local/${f.path}`,
		},
		metadataCache: {
			getFileCache: (f: TFile) => cacheMap.get(f.path) ?? null,
			resolvedLinks: {},
		},
	} as unknown as App;

	return { app, files, byPath, cacheMap, getMarkdownFiles, addNote };
}

describe('resolveSourceValues & isPathExcluded helpers', () => {
	it('falls back to legacy single value / propertyValue and deduplicates normalized values', () => {
		expect(resolveSourceValues({ mode: 'folder', value: ' /database/games/ ' })).toEqual(['database/games']);
		expect(resolveSourceValues({
			mode: 'folder',
			value: 'database/games',
			values: [' /database/games/ ', 'database/indie', 'DATABASE/GAMES', '', '   '],
		})).toEqual(['database/games', 'database/indie']);

		expect(resolveSourceValues({ mode: 'tag', value: 'game' })).toEqual(['#game']);
		expect(resolveSourceValues({
			mode: 'tag',
			value: '#game',
			values: ['game', '#Game', '#boardgame', '#', '  '],
		})).toEqual(['#game', '#boardgame']);

		expect(resolveSourceValues({
			mode: 'property',
			value: '',
			propertyKey: 'type',
			propertyValue: ' game ',
		})).toEqual(['game']);
		expect(resolveSourceValues({
			mode: 'property',
			value: 'type=legacyGame',
			propertyKey: 'type',
		})).toEqual(['legacyGame']);
		expect(resolveSourceValues({
			mode: 'property',
			value: '',
			propertyKey: 'type',
			propertyValue: 'game',
			values: ['game', 'DLC', 'GAME', '  '],
		})).toEqual(['game', 'DLC']);
	});

	it('matches excluded folder prefixes case-insensitively without false partial prefix matches', () => {
		expect(isPathExcluded('Templates/Game.md', ['Templates'])).toBe(true);
		expect(isPathExcluded('templates/nested/Game.md', ['/Templates/'])).toBe(true);
		expect(isPathExcluded('Archive\\2024\\Note.md', ['archive/2024'])).toBe(true);
		expect(isPathExcluded('Templates', ['templates'])).toBe(true);
		expect(isPathExcluded('TemplatesExtra/Game.md', ['Templates'])).toBe(false);
		expect(isPathExcluded('Games/Hades.md', [])).toBe(false);
		expect(isPathExcluded('Games/Hades.md', undefined)).toBe(false);
	});
});

describe('SpaceIndex — Multi-Source Spaces & Exclude Folders', () => {
	it('maintains 100% backward compatibility with legacy single-value Folder, Tag, and Property Spaces', () => {
		const { app } = buildMockVault([
			{ path: 'Games/Hades.md', frontmatter: { title: 'Hades', kind: 'game' }, tags: ['#game/roguelike'] },
			{ path: 'Books/Dune.md', frontmatter: { title: 'Dune', kind: 'book' }, tags: ['#book'] },
		]);
		const index = new SpaceIndex(app);

		const folderRecs = index.getBaseRecords(makeSpace({ mode: 'folder', value: 'Games' }, 'sp-f'));
		expect(folderRecs.map(r => r.filePath)).toEqual(['Games/Hades.md']);

		const tagRecs = index.getBaseRecords(makeSpace({ mode: 'tag', value: '#game' }, 'sp-t'));
		expect(tagRecs.map(r => r.filePath)).toEqual(['Games/Hades.md']);

		const propRecs = index.getBaseRecords(makeSpace({
			mode: 'property',
			value: '',
			propertyKey: 'kind',
			propertyValue: 'book',
		}, 'sp-p'));
		expect(propRecs.map(r => r.filePath)).toEqual(['Books/Dune.md']);
	});

	it('discovers multi-folder OR spaces via direct TFolder traversal with deduplication and excludeFolders', () => {
		const { app, getMarkdownFiles } = buildMockVault([
			{ path: 'database/games/Hades.md', frontmatter: { title: 'Hades' } },
			{ path: 'database/games/rpg/Witcher.md', frontmatter: { title: 'Witcher' } },
			{ path: 'database/games/templates/GameTemplate.md', frontmatter: { title: 'Template' } },
			{ path: 'database/indie/Celeste.md', frontmatter: { title: 'Celeste' } },
			{ path: 'database/indie/archive/OldDemo.md', frontmatter: { title: 'OldDemo' } },
			{ path: 'database/movies/Dune.md', frontmatter: { title: 'Dune' } },
		]);
		const index = new SpaceIndex(app);

		// Include overlapping parent + child folder to verify Set deduplication, plus missing folder
		const space = makeSpace({
			mode: 'folder',
			value: 'database/games',
			values: ['database/games', 'database/games/rpg', 'database/indie', 'database/nonexistent'],
			excludeFolders: ['database/games/templates', '/database/indie/archive/'],
		}, 'sp-multi-folder');

		const records = index.getBaseRecords(space);
		expect(getMarkdownFiles).not.toHaveBeenCalled();
		expect(records.map(r => r.filePath)).toEqual([
			'database/games/Hades.md',
			'database/games/rpg/Witcher.md',
			'database/indie/Celeste.md',
		]);

		// Empty folder source matches all non-excluded markdown files
		const allSpace = makeSpace({
			mode: 'folder',
			value: '',
			values: [],
			excludeFolders: ['database/movies', 'database/games/templates', 'database/indie/archive'],
		}, 'sp-all-excluded');
		const allRecords = index.getBaseRecords(allSpace);
		expect(allRecords.map(r => r.filePath)).toEqual([
			'database/games/Hades.md',
			'database/games/rpg/Witcher.md',
			'database/indie/Celeste.md',
		]);
	});

	it('matches multi-tag OR spaces with nested tag prefix matching and excludeFolders', () => {
		const { app } = buildMockVault([
			{ path: 'Vault/Hades.md', frontmatter: { title: 'Hades' }, tags: ['#Game/Action'] },
			{ path: 'Vault/Catan.md', frontmatter: { title: 'Catan' }, tags: ['#boardgame'] },
			{ path: 'Templates/GameTpl.md', frontmatter: { title: 'Tpl' }, tags: ['#game'] },
			{ path: 'Vault/Dune.md', frontmatter: { title: 'Dune' }, tags: ['#book'] },
		]);
		const index = new SpaceIndex(app);

		const space = makeSpace({
			mode: 'tag',
			value: '#game',
			values: ['game', '#boardgame'],
			excludeFolders: ['Templates'],
		}, 'sp-multi-tag');

		const records = index.getBaseRecords(space);
		expect(records.map(r => r.filePath)).toEqual([
			'Vault/Hades.md',
			'Vault/Catan.md',
		]);
	});

	it('matches multi-property-value OR spaces (scalar & list), non-empty fallback, and excludeFolders', () => {
		const { app } = buildMockVault([
			{ path: 'Media/Hades.md', frontmatter: { title: 'Hades', type: 'Game' } },
			{ path: 'Media/PhantomLiberty.md', frontmatter: { title: 'Phantom Liberty', type: ['expansion', 'DLC'] } },
			{ path: 'Templates/Item.md', frontmatter: { title: 'Template', type: 'game' } },
			{ path: 'Media/Dune.md', frontmatter: { title: 'Dune', type: 'book' } },
			{ path: 'Media/Blank.md', frontmatter: { title: 'Blank', type: '' } },
		]);
		const index = new SpaceIndex(app);

		const multiProp = makeSpace({
			mode: 'property',
			value: '',
			propertyKey: 'type',
			propertyValue: 'game',
			values: ['game', 'dlc'],
			excludeFolders: ['Templates'],
		}, 'sp-multi-prop');

		expect(index.getBaseRecords(multiProp).map(r => r.filePath)).toEqual([
			'Media/Hades.md',
			'Media/PhantomLiberty.md',
		]);

		// Empty values array -> matches any non-empty property value (still honoring excludeFolders)
		const anyNonEmpty = makeSpace({
			mode: 'property',
			value: '',
			propertyKey: 'type',
			propertyValue: '',
			values: [],
			excludeFolders: ['Templates'],
		}, 'sp-any-prop');

		expect(index.getBaseRecords(anyNonEmpty).map(r => r.filePath)).toEqual([
			'Media/Hades.md',
			'Media/PhantomLiberty.md',
			'Media/Dune.md',
		]);
	});

	it('invalidates cached multi-folder Spaces cleanly on live file events in ANY active folder', () => {
		const { app, addNote, cacheMap } = buildMockVault([
			{ path: 'database/games/Hades.md', frontmatter: { title: 'Hades', rating: 9 } },
			{ path: 'database/indie/Celeste.md', frontmatter: { title: 'Celeste', rating: 10 } },
			{ path: 'database/games/templates/Tpl.md', frontmatter: { title: 'Tpl', rating: 1 } },
			{ path: 'other/Note.md', frontmatter: { title: 'Other', rating: 5 } },
		]);
		const index = new SpaceIndex(app);
		const space = makeSpace({
			mode: 'folder',
			value: 'database/games',
			values: ['database/games', 'database/indie'],
			excludeFolders: ['database/games/templates'],
		}, 'sp-live');

		expect(index.getBaseRecords(space)).toHaveLength(2);

		// Creating a note in an unrelated folder does NOT invalidate
		const unrelated = addNote({ path: 'other/NewNote.md', frontmatter: { title: 'NewNote' } });
		expect(index.handleFileChange(unrelated, undefined, 'create')).toBe('none');

		// Creating a note inside an excluded subfolder does NOT invalidate
		const excludedNew = addNote({ path: 'database/games/templates/NewTpl.md', frontmatter: { title: 'NewTpl' } });
		expect(index.handleFileChange(excludedNew, undefined, 'create')).toBe('none');

		// Creating a note in the SECOND folder invalidates and appears on re-index
		const indieNew = addNote({ path: 'database/indie/HollowKnight.md', frontmatter: { title: 'Hollow Knight', rating: 10 } });
		expect(index.handleFileChange(indieNew, undefined, 'create')).toBe('changed');
		expect(index.getBaseRecords(space).map(r => r.filePath)).toEqual([
			'database/games/Hades.md',
			'database/indie/Celeste.md',
			'database/indie/HollowKnight.md',
		]);

		// In-place frontmatter edit in the SECOND folder patches live without dropping membership
		cacheMap.set(indieNew.path, { frontmatter: { title: 'Hollow Knight: Silksong', rating: 10 } });
		expect(index.handleFileChange(indieNew, undefined, 'changed')).toBe('changed');
		expect(index.getBaseRecords(space).find(r => r.filePath === indieNew.path)?.title).toBe('Hollow Knight: Silksong');
	});
});

describe('backupUtils.sanitizeImportedSettings — Multi-Source Space preservation', () => {
	it('preserves and sanitizes source.values and source.excludeFolders while keeping legacy spaces clean', () => {
		const raw = JSON.stringify({
			schemaVersion: 2,
			spaces: [
				{
					id: 'sp-multi',
					name: 'Games',
					source: {
						mode: 'folder',
						value: 'database/games',
						values: [' database/games ', '', 42, 'database/indie', 'DATABASE/GAMES'],
						excludeFolders: [' Templates ', null, 'database/games/archive', 'templates'],
					},
					roles: {},
					features: { calendarEnabled: true, diaryEnabled: false },
					globalFilters: { logic: 'and', rules: [] },
					formulas: {},
					indexStrip: [],
					widgets: [],
					baseViews: [],
				},
				{
					id: 'sp-legacy',
					name: 'Books',
					source: {
						mode: 'folder',
						value: 'Books',
					},
					roles: {},
					features: { calendarEnabled: true, diaryEnabled: false },
					globalFilters: { logic: 'and', rules: [] },
					formulas: {},
					indexStrip: [],
					widgets: [],
					baseViews: [],
				},
			],
		});

		const clean = sanitizeImportedSettings(raw);
		expect(clean.spaces).toHaveLength(2);
		expect(clean.spaces[0].source.values).toEqual(['database/games', 'database/indie']);
		expect(clean.spaces[0].source.excludeFolders).toEqual(['Templates', 'database/games/archive']);
		expect(clean.spaces[1].source.values).toBeUndefined();
		expect(clean.spaces[1].source.excludeFolders).toBeUndefined();
	});
});
