import type { PropertyDescriptor, PropertyType } from '../../types';
import { t } from '../../i18n';

export interface SpacePropertyOption {
	value: string;
	label: string;
	meta?: string;
}

/**
 * Returns properties matching `targetType` first, followed by empty note properties
 * (`nonEmptyCount === 0`, whose type cannot yet be inferred from values) so users can
 * bind roles like `personalRating`, `startDate`, or `endDate` on fresh Spaces before
 * populating their first note. Zero domain hardcoding.
 */
export function buildTypedPropertyOptions(
	props: PropertyDescriptor[],
	targetType: PropertyType,
	opts?: {
		includeFormulas?: boolean;
		includeFileProps?: boolean;
		currentValue?: string;
		emptyLabel?: string;
	},
): SpacePropertyOption[] {
	const includeFormulas = opts?.includeFormulas ?? false;
	const includeFileProps = opts?.includeFileProps ?? false;
	const emptyTag = opts?.emptyLabel ?? t('set_prop_empty_meta');

	const allowed = (p: PropertyDescriptor): boolean =>
		p.kind === 'note'
		|| (includeFormulas && p.kind === 'formula')
		|| (includeFileProps && p.kind === 'file');

	const typedNote: SpacePropertyOption[] = [];
	const typedOther: SpacePropertyOption[] = [];
	const empty: SpacePropertyOption[] = [];
	const seen = new Set<string>();

	for (const p of props) {
		if (!allowed(p) || seen.has(p.key)) continue;
		if (p.type === targetType) {
			seen.add(p.key);
			const opt: SpacePropertyOption = {
				value: p.key,
				label: p.key,
				meta: p.nonEmptyCount === 0 && p.kind === 'note' ? emptyTag : (includeFileProps ? p.kind : undefined),
			};
			if (p.kind === 'note') typedNote.push(opt);
			else typedOther.push(opt);
		}
	}

	// Only include empty properties whose type is genuinely unknown ('text'), never properties
	// explicitly assigned a conflicting type (e.g. 'date', 'list', 'boolean', 'number') by Obsidian.
	for (const p of props) {
		if (p.kind !== 'note' || seen.has(p.key)) continue;
		if (p.nonEmptyCount === 0 && p.type === 'text') {
			seen.add(p.key);
			empty.push({ value: p.key, label: p.key, meta: emptyTag });
		}
	}

	const cur = (opts?.currentValue ?? '').trim();
	if (cur && !seen.has(cur)) {
		const hit = props.find(p => p.key === cur);
		empty.unshift({ value: cur, label: cur, meta: hit?.type });
	}

	return [...typedNote, ...typedOther, ...empty];
}
