import { afterEach, describe, expect, it } from 'vitest';
import { curioExtensions } from '../src/core/ExtensionRegistry';
import { sanitizeImportedSettings } from '../src/settings/backupUtils';
import type { AddonUserConfig, SpaceConfig, VaultRecord } from '../src/types';

function makeSpace(id: string, name: string): SpaceConfig {
	return {
		id,
		name,
		source: { mode: 'folder', value: name },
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

function configureAddonConfigs(configs: Record<string, AddonUserConfig>): void {
	curioExtensions.configureHost({
		getTheme: () => ({
			mode: 'dark',
			accentHex: '#C4452B',
			locale: 'en',
			background: { mode: 'default', colorA: '#1E1A17', colorB: '#131920', style: 'top-glow', intensity: 0.35 },
		}),
		getAddonConfig: (addonId) => configs[addonId],
		openAddonView: () => {},
		openAddonSettings: () => {},
		renderCollectionView: () => () => {},
	});
}

afterEach(() => {
	curioExtensions.clearAll();
});

describe('ExtensionRegistry: Pin to Archive Bar', () => {
	it('evaluates isAddonPinnedToArchiveBar across defaults, manifest flags, user overrides, and disabled state', () => {
		const api = curioExtensions.createPublicAPI();
		const configs: Record<string, AddonUserConfig> = {};
		configureAddonConfigs(configs);

		api.registerAddon({
			id: 'plain-addon',
			name: 'Plain Addon',
			version: '1.0.0',
			description: 'Not pinned by default',
		});
		api.registerAddon({
			id: 'default-pinned',
			name: 'Default Pinned',
			version: '1.0.0',
			description: 'Pinned by manifest default',
			defaultPinToArchiveBar: true,
		});

		// Default false when manifest does not opt in
		expect(curioExtensions.isAddonPinnedToArchiveBar('plain-addon')).toBe(false);
		expect(curioExtensions.isAddonPinnedToArchiveBar('unknown-addon')).toBe(false);

		// Manifest defaultPinToArchiveBar: true
		expect(curioExtensions.isAddonPinnedToArchiveBar('default-pinned')).toBe(true);

		// Explicit user override true on non-default addon
		configs['plain-addon'] = { enabled: true, pinToArchiveBar: true };
		expect(curioExtensions.isAddonPinnedToArchiveBar('plain-addon')).toBe(true);

		// Explicit user override false on manifest default-pinned addon
		configs['default-pinned'] = { enabled: true, pinToArchiveBar: false };
		expect(curioExtensions.isAddonPinnedToArchiveBar('default-pinned')).toBe(false);

		// Disabled addon always returns false regardless of manifest default or explicit pinToArchiveBar: true
		configs['plain-addon'] = { enabled: false, pinToArchiveBar: true };
		configs['default-pinned'] = { enabled: false };
		expect(curioExtensions.isAddonPinnedToArchiveBar('plain-addon')).toBe(false);
		expect(curioExtensions.isAddonPinnedToArchiveBar('default-pinned')).toBe(false);
	});

	it('returns pinned Space-matched addon groups with manifest -> view -> puzzle icon fallback', () => {
		const api = curioExtensions.createPublicAPI();
		const configs: Record<string, AddonUserConfig> = {
			'override-pinned': { enabled: true, pinToArchiveBar: true },
			'disabled-pinned': { enabled: false, pinToArchiveBar: true },
		};
		configureAddonConfigs(configs);

		const booksSpace = makeSpace('books', 'Books');
		const gamesSpace = makeSpace('games', 'Games');
		const records: VaultRecord[] = [];

		api.registerAddon({
			id: 'manifest-icon-addon',
			name: 'Reader Notes',
			version: '1.0.0',
			description: 'Pinned with manifest icon',
			icon: 'book-open',
			defaultPinToArchiveBar: true,
			defaultMatchesSpace: (sp) => sp.id === 'books',
		});
		api.registerSpaceView({
			id: 'manifest-icon-addon:main',
			addonId: 'manifest-icon-addon',
			addonName: 'Reader Notes',
			label: 'Notes',
			icon: 'file-text',
			matchesSpace: () => true,
			render: () => {},
		});

		api.registerAddon({
			id: 'override-pinned',
			name: 'View Icon Addon',
			version: '1.0.0',
			description: 'No manifest icon, uses view icon',
		});
		api.registerSpaceView({
			id: 'override-pinned:v1',
			addonId: 'override-pinned',
			addonName: 'View Icon Addon',
			label: 'Board',
			icon: 'kanban',
			matchesSpace: () => true,
			render: () => {},
		});

		api.registerAddon({
			id: 'fallback-icon',
			name: 'Fallback Icon',
			version: '1.0.0',
			description: 'Neither manifest nor view icon set',
			defaultPinToArchiveBar: true,
		});
		api.registerSpaceView({
			id: 'fallback-icon:v1',
			addonId: 'fallback-icon',
			addonName: 'Fallback Icon',
			label: 'Main',
			icon: '',
			matchesSpace: () => true,
			render: () => {},
		});

		api.registerAddon({
			id: 'unpinned-addon',
			name: 'Unpinned',
			version: '1.0.0',
			description: 'Not pinned',
		});
		api.registerSpaceView({
			id: 'unpinned-addon:v1',
			addonId: 'unpinned-addon',
			addonName: 'Unpinned',
			label: 'Main',
			icon: 'star',
			matchesSpace: () => true,
			render: () => {},
		});

		api.registerAddon({
			id: 'disabled-pinned',
			name: 'Disabled Pinned',
			version: '1.0.0',
			description: 'Disabled',
			defaultPinToArchiveBar: true,
		});
		api.registerSpaceView({
			id: 'disabled-pinned:v1',
			addonId: 'disabled-pinned',
			addonName: 'Disabled Pinned',
			label: 'Main',
			icon: 'zap',
			matchesSpace: () => true,
			render: () => {},
		});

		expect(curioExtensions.getPinnedArchiveAddonsFor(null, records)).toEqual([]);

		const booksPinned = curioExtensions.getPinnedArchiveAddonsFor(booksSpace, records);
		expect(booksPinned.map(g => ({ id: g.addonId, name: g.addonName, icon: g.icon, views: g.views.length }))).toEqual([
			{ id: 'manifest-icon-addon', name: 'Reader Notes', icon: 'book-open', views: 1 },
			{ id: 'override-pinned', name: 'View Icon Addon', icon: 'kanban', views: 1 },
			{ id: 'fallback-icon', name: 'Fallback Icon', icon: 'puzzle', views: 1 },
		]);

		// manifest-icon-addon only matches booksSpace
		const gamesPinned = curioExtensions.getPinnedArchiveAddonsFor(gamesSpace, records);
		expect(gamesPinned.map(g => g.addonId)).toEqual(['override-pinned', 'fallback-icon']);
	});
});

describe('backupUtils: addonConfig pinToArchiveBar sanitization', () => {
	it('preserves boolean pinToArchiveBar and sanitizes malformed addonConfig entries', () => {
		const raw = JSON.stringify({
			spaces: [],
			addonConfig: {
				'alpha-addon': { enabled: true, linkedSpaceIds: ['sp-1', '', 42], pinToArchiveBar: true },
				'beta-addon': { enabled: false, linkedSpaceIds: [], pinToArchiveBar: false },
				'gamma-addon': { enabled: true, pinToArchiveBar: 'yes' },
			},
		});

		const clean = sanitizeImportedSettings(raw);
		expect(clean.addonConfig).toEqual({
			'alpha-addon': { enabled: true, linkedSpaceIds: ['sp-1'], pinToArchiveBar: true },
			'beta-addon': { enabled: false, linkedSpaceIds: [], pinToArchiveBar: false },
			'gamma-addon': { enabled: true },
		});
	});
});
