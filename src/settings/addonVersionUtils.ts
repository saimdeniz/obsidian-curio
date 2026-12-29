const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;

/**
 * Parses a strict semantic version string (`1.0.4`, `v1.0.4`, `1.2.3-beta.1`)
 * into a `[major, minor, patch]` numeric tuple, or `null` if invalid.
 */
export function parseSemver(raw?: string | null): [number, number, number] | null {
	if (typeof raw !== 'string') return null;
	const m = SEMVER_RE.exec(raw.trim());
	if (!m) return null;
	const major = Number(m[1]);
	const minor = Number(m[2]);
	const patch = Number(m[3]);
	if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
		return null;
	}
	return [major, minor, patch];
}

/**
 * Compares two semantic version strings (`a` vs `b`).
 * Returns `1` when `a > b`, `-1` when `a < b`, and `0` when equal or unparseable.
 */
export function compareSemver(a?: string | null, b?: string | null): number {
	const pa = parseSemver(a);
	const pb = parseSemver(b);
	if (!pa || !pb) return 0;
	for (let i = 0; i < 3; i++) {
		if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
	}
	return 0;
}

/** Returns true when `candidate` is strictly newer than `current`. */
export function isNewerVersion(candidate?: string | null, current?: string | null): boolean {
	return compareSemver(candidate, current) > 0;
}

/** Normalizes a valid semver string by stripping an optional leading `v`. */
export function normalizeSemver(raw?: string | null): string | null {
	if (typeof raw !== 'string') return null;
	const clean = raw.trim().replace(/^v/i, '');
	return parseSemver(clean) ? clean : null;
}

/** Safely extracts a validated semver `version` field from a remote `manifest.json` payload. */
export function extractManifestVersion(payload: unknown): string | null {
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
	const rec = payload as Record<string, unknown>;
	return typeof rec.version === 'string' ? normalizeSemver(rec.version) : null;
}
