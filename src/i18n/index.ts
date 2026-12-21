import type { LocaleCode } from '../types';
import { en, type I18nKey, type LocaleDictionary } from './locales/en';
import { tr } from './locales/tr';

export type { I18nKey, LocaleDictionary };

export interface LocaleMeta {
	code: LocaleCode;
	nativeName: string;
}

export const AVAILABLE_LOCALES: readonly LocaleMeta[] = [
	{ code: 'en', nativeName: 'English' },
	{ code: 'tr', nativeName: 'Türkçe' },
];

const REGISTRIES: Record<LocaleCode, LocaleDictionary> = {
	en,
	tr,
};

let activeLocale: LocaleCode = 'en';

export function setLocale(code: LocaleCode): void {
	activeLocale = code in REGISTRIES ? code : 'en';
}

export function getLocale(): LocaleCode {
	return activeLocale;
}

/** Resolve a localized string with optional `{placeholder}` interpolation. */
export function t(key: I18nKey, vars?: Record<string, string | number>): string {
	const dict = REGISTRIES[activeLocale] ?? en;
	const raw = dict[key] ?? en[key];
	if (typeof raw !== 'string') return String(key);
	if (!vars) return raw;
	return raw.replace(/\{(\w+)\}/g, (_, k: string) =>
		vars[k] !== undefined ? String(vars[k]) : `{${k}}`,
	);
}

/** Resolve localized array keys (days_short, months_short, months_full). */
export function tList(key: 'days_short' | 'months_short' | 'months_full'): readonly string[] {
	const dict = REGISTRIES[activeLocale] ?? en;
	return dict[key] ?? en[key];
}

/** Format a number using the active Curio locale (`tr-TR` or `en-US`). */
export function formatLocaleNumber(val: number, opts?: Intl.NumberFormatOptions): string {
	return val.toLocaleString(getLocale() === 'tr' ? 'tr-TR' : 'en-US', opts);
}
