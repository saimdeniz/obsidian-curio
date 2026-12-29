import { describe, expect, it } from 'vitest';
import {
	compareSemver,
	extractManifestVersion,
	isNewerVersion,
	normalizeSemver,
	parseSemver,
} from '../src/settings/addonVersionUtils';

describe('addonVersionUtils', () => {
	it('parses valid semver strings and rejects malformed inputs', () => {
		expect(parseSemver('1.0.4')).toEqual([1, 0, 4]);
		expect(parseSemver('v2.10.3')).toEqual([2, 10, 3]);
		expect(parseSemver('1.2.3-beta.1')).toEqual([1, 2, 3]);
		expect(parseSemver('1.2')).toBeNull();
		expect(parseSemver('latest')).toBeNull();
		expect(parseSemver(undefined)).toBeNull();
	});

	it('compares multi-digit semver segments numerically', () => {
		expect(compareSemver('1.10.0', '1.9.9')).toBe(1);
		expect(compareSemver('1.0.4', '1.0.4')).toBe(0);
		expect(compareSemver('1.0.3', '1.0.4')).toBe(-1);
		expect(isNewerVersion('1.0.5', '1.0.4')).toBe(true);
		expect(isNewerVersion('1.0.4', '1.0.4')).toBe(false);
		expect(isNewerVersion('1.0.3', '1.0.4')).toBe(false);
	});

	it('normalizes and extracts manifest.json versions safely', () => {
		expect(normalizeSemver('v1.0.4')).toBe('1.0.4');
		expect(extractManifestVersion({ id: 'lootar', version: '1.0.5' })).toBe('1.0.5');
		expect(extractManifestVersion({ version: 'not-a-semver' })).toBeNull();
		expect(extractManifestVersion(null)).toBeNull();
		expect(extractManifestVersion(['1.0.5'])).toBeNull();
	});
});
