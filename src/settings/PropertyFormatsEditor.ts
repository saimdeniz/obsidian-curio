import type { PropertyDescriptor, SpaceConfig } from '../types';
import { numberFormatFromPreset, numberFormatToPreset } from '../core/NumberFormat';
import { createEditorialDropdown, createIcon } from '../ui/primitives';
import { buildTypedPropertyOptions } from './spaces/SpacePropertyOptions';
import { t } from '../i18n';

/**
 * Compact "Number & Unit Formats" manager inside Settings -> Spaces.
 * Lets users inspect, add, edit, or reset Space-wide numeric display scales in one place.
 */
export function renderSpacePropertyFormats(params: {
	parent: HTMLElement;
	space: SpaceConfig;
	noteProps: PropertyDescriptor[];
	onSave: (fullRefresh?: boolean) => Promise<void>;
	rerender: () => void;
}): void {
	const { parent, space, noteProps, onSave, rerender } = params;
	const numOptions = buildTypedPropertyOptions(noteProps, 'number');
	const entries = Object.entries(space.propertyFormats ?? {});

	if (!numOptions.length && !entries.length) return;

	const block = parent.createDiv('bc-fmt-block');

	const head = block.createDiv('bc-fmt-head');
	head.createSpan({ text: t('set_prop_formats'), cls: 'bc-fmt-title bc-mono' });

	const unconfigured = numOptions.filter(o => !space.propertyFormats?.[o.value]);
	if (unconfigured.length > 0) {
		const dd = createEditorialDropdown({
			parent: head,
			align: 'right',
			minWidth: '116px',
			mono: true,
			searchable: unconfigured.length > 6,
			value: '',
			placeholder: t('set_prop_format_add'),
			options: unconfigured.map(o => {
				const desc = noteProps.find(p => p.key === o.value);
				return {
					value: o.value,
					label: o.label,
					meta: o.meta ?? (desc ? `${Math.round(desc.coverage * 100)}%` : undefined),
				};
			}),
			onChange: async (key) => {
				if (!key) return;
				if (!space.propertyFormats) space.propertyFormats = {};
				space.propertyFormats[key] = { mode: 'duration_min', display: 'h', decimals: 1 };
				await onSave(false);
				rerender();
			},
		});
		dd.button.classList.add('bc-fmt-dd-btn');
	}

	if (!entries.length) {
		block.createDiv({ text: t('set_prop_formats_empty'), cls: 'bc-fmt-empty bc-mono' });
		return;
	}

	const list = block.createDiv('bc-fmt-list');

	for (const [key, fmt] of entries) {
		const row = list.createDiv('bc-fmt-row');
		row.createSpan({ text: key, cls: 'bc-fmt-key bc-mono', attr: { 'aria-label': key } });

		const rawPreset = numberFormatToPreset(fmt);
		const preset = rawPreset === 'raw' ? 'custom' : rawPreset;
		const presetDd = createEditorialDropdown({
			parent: row,
			fullWidth: true,
			mono: true,
			value: preset,
			options: [
				{ value: 'min_h',  label: t('fmt_min_h') },
				{ value: 'min_hm', label: t('fmt_min_hm') },
				{ value: 'min_d',  label: t('fmt_min_d') },
				{ value: 'sec_h',  label: t('fmt_sec_h') },
				{ value: 'sec_m',  label: t('fmt_sec_m') },
				{ value: 'custom', label: t('fmt_custom_scale') },
			],
			onChange: async (next) => {
				if (!space.propertyFormats) space.propertyFormats = {};
				space.propertyFormats[key] = numberFormatFromPreset(next, fmt);
				await onSave(false);
				rerender();
			},
		});
		presetDd.wrap.addClass('bc-fmt-preset');

		if (preset === 'custom') {
			const divIn = row.createEl('input', {
				type: 'number',
				cls: 'bc-input bc-mono bc-fmt-num',
				placeholder: '÷ 60',
				value: String(fmt.divisor ?? 60),
			});
			divIn.addEventListener('change', () => {
				const n = Number(divIn.value);
				fmt.divisor = n && isFinite(n) ? n : 1;
				void onSave(false);
			});

			const uIn = row.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono bc-fmt-unit',
				placeholder: t('prop_unit_ph'),
				value: fmt.unit ?? '',
			});
			uIn.addEventListener('change', () => {
				fmt.unit = uIn.value.trim();
				void onSave(false);
			});
		}

		const delBtn = row.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-btn-icon bc-fmt-del',
			attr: { 'aria-label': t('remove_widget') },
		});
		createIcon(delBtn, 'x', 13);
		delBtn.onclick = async () => {
			if (space.propertyFormats) delete space.propertyFormats[key];
			await onSave(false);
			rerender();
		};
	}
}
