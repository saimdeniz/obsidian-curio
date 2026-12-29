import { describe, expect, it } from 'vitest';
import type { SpaceConfig, VaultRecord } from '../src/types';
import {
	getEffectiveCoverKeys,
	getSpaceCoverKeys,
	hasSpaceCoverRole,
	resolveAvatarCrop,
	resolveRecordCoverSrc,
	type ImageSrcResolver,
} from '../src/core/CoverResolver';
import { sanitizeImportedSettings } from '../src/settings/backupUtils';
import { DEFAULT_SETTINGS } from '../src/types';

function makeSpace(roles: SpaceConfig['roles'] = {}): SpaceConfig {
	return {
		id: 'sp-test',
		name: 'Test',
		source: { mode: 'folder', value: 'Media' },
		roles,
		features: { calendarEnabled: true, diaryEnabled: false },
		globalFilters: { logic: 'and', rules: [] },
		indexStrip: [],
		widgets: [],
		baseViews: [],
		formulas: {},
	};
}

function makeRecord(
	fields: Record<string, unknown>,
	fileFields: Record<string, unknown> = {},
): VaultRecord {
	return {
		filePath: 'Media/Sample.md',
		basename: 'Sample',
		title: 'Sample',
		fields,
		fileFields: {
			'file.name': 'Sample',
			'file.folder': 'Media',
			'file.ext': 'md',
			...fileFields,
		},
	};
}

const mockResolver: ImageSrcResolver = {
	resolveImageSrc(raw: unknown): string | null {
		if (typeof raw !== 'string') return null;
		const s = raw.trim();
		if (!s || s === 'broken-value') return null;
		if (/^https?:\/\//i.test(s)) return s;
		if (s.startsWith('[[') && s.endsWith(']]')) return `app://local/${s.slice(2, -2)}`;
		return `app://local/${s}`;
	},
};

describe('CoverResolver — Fallback Cover Image Properties', () => {
	it('resolves primary coverImage first when present', () => {
		const sp = makeSpace({ coverImage: 'poster', coverImageFallbacks: ['coverUrl', 'file.cover'] });
		const rec = makeRecord(
			{ poster: 'https://img.example/poster.jpg', coverUrl: 'https://img.example/fallback.jpg' },
			{ 'file.cover': 'attachments/embed.png' },
		);
		expect(resolveRecordCoverSrc(sp, rec, mockResolver)).toBe('https://img.example/poster.jpg');
	});

	it('falls back to coverUrl when poster is missing or empty', () => {
		const sp = makeSpace({ coverImage: 'poster', coverImageFallbacks: ['coverUrl', 'image'] });
		const recMissing = makeRecord({ coverUrl: 'https://img.example/cover.webp' });
		const recEmpty = makeRecord({ poster: '   ', coverUrl: 'https://img.example/cover2.webp' });

		expect(resolveRecordCoverSrc(sp, recMissing, mockResolver)).toBe('https://img.example/cover.webp');
		expect(resolveRecordCoverSrc(sp, recEmpty, mockResolver)).toBe('https://img.example/cover2.webp');
	});

	it('skips unresolvable values and chains to later fallbacks including virtual file.cover', () => {
		const sp = makeSpace({ coverImage: 'poster', coverImageFallbacks: ['coverUrl', 'file.cover'] });
		const rec = makeRecord(
			{ poster: 'broken-value', coverUrl: '' },
			{ 'file.cover': 'attachments/first-embed.jpg' },
		);
		expect(resolveRecordCoverSrc(sp, rec, mockResolver)).toBe('app://local/attachments/first-embed.jpg');
	});

	it('respects explicit empty overrideKey (Library Image property: None)', () => {
		const sp = makeSpace({ coverImage: 'poster', coverImageFallbacks: ['coverUrl'] });
		const rec = makeRecord({ poster: 'https://img.example/a.jpg', coverUrl: 'https://img.example/b.jpg' });

		expect(getEffectiveCoverKeys(sp, '')).toEqual([]);
		expect(resolveRecordCoverSrc(sp, rec, mockResolver, '')).toBeNull();
	});

	it('chains fallbacks when Library view overrideKey matches Space primary coverImage', () => {
		const sp = makeSpace({ coverImage: 'poster', coverImageFallbacks: ['coverUrl'] });
		const rec = makeRecord({ coverUrl: 'https://img.example/from-fallback.jpg' });

		expect(getEffectiveCoverKeys(sp, 'poster')).toEqual(['poster', 'coverUrl']);
		expect(resolveRecordCoverSrc(sp, rec, mockResolver, 'poster')).toBe('https://img.example/from-fallback.jpg');
	});

	it('uses only the explicit overrideKey when Library view picks a non-primary property', () => {
		const sp = makeSpace({ coverImage: 'poster', coverImageFallbacks: ['coverUrl'] });
		const rec = makeRecord({ coverUrl: 'https://img.example/b.jpg' });

		expect(getEffectiveCoverKeys(sp, 'banner')).toEqual(['banner']);
		expect(resolveRecordCoverSrc(sp, rec, mockResolver, 'banner')).toBeNull();
	});

	it('deduplicates keys and detects cover role when only fallbacks are configured', () => {
		const sp = makeSpace({ coverImage: undefined, coverImageFallbacks: ['coverUrl', ' coverUrl ', 'image'] });
		expect(getSpaceCoverKeys(sp)).toEqual(['coverUrl', 'image']);
		expect(hasSpaceCoverRole(sp)).toBe(true);
		expect(hasSpaceCoverRole(makeSpace({}))).toBe(false);
	});

	it('preserves and sanitizes coverImageFallbacks during backup restore', () => {
		const payload = JSON.stringify({
			...DEFAULT_SETTINGS,
			spaces: [
				makeSpace({
					coverImage: 'poster',
					coverImageFallbacks: [' poster ', 'coverUrl', '', 'coverUrl', 'file.cover'],
				}),
			],
		});
		const parsed = sanitizeImportedSettings(payload);
		expect(parsed.spaces[0].roles.coverImage).toBe('poster');
		expect(parsed.spaces[0].roles.coverImageFallbacks).toEqual(['coverUrl', 'file.cover']);
	});

	it('clamps avatar crop X/Y/Zoom and preserves them during backup restore', () => {
		expect(resolveAvatarCrop(undefined)).toEqual({ x: 50, y: 50, zoom: 100 });
		expect(resolveAvatarCrop({ avatarFocusX: -20, avatarFocusY: 145, avatarZoom: 400 })).toEqual({
			x: 0,
			y: 100,
			zoom: 250,
		});
		expect(resolveAvatarCrop({ avatarFocusX: 32, avatarFocusY: 18, avatarZoom: 165 })).toEqual({
			x: 32,
			y: 18,
			zoom: 165,
		});

		const payload = JSON.stringify({
			...DEFAULT_SETTINGS,
			profile: {
				...DEFAULT_SETTINGS.profile,
				avatarPath: 'attachments/me.webp',
				avatarFocusX: 25,
				avatarFocusY: 80,
				avatarZoom: 175,
			},
		});
		const parsed = sanitizeImportedSettings(payload);
		expect(parsed.profile?.avatarFocusX).toBe(25);
		expect(parsed.profile?.avatarFocusY).toBe(80);
		expect(parsed.profile?.avatarZoom).toBe(175);
	});
});
