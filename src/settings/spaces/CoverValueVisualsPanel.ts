import type { App } from 'obsidian';
import type {
	CurioSettings,
	CoverStudioConfig,
	CoverValueStyle,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	collectCoverPropertyValues,
	isTransparentColor,
	makeValueStyleKey,
	resolveCoverLogo,
	resolveStripeBrand,
	TRANSPARENT_COLOR,
} from '../../core/CoverStudio';
import { scrollElementInsideContainer } from '../../core/utils';
import {
	createEditorialDropdown,
	createIcon,
	openColorPickerPopover,
	openVisualStylePopover,
} from '../../ui/primitives';
import { t } from '../../i18n';

export interface CoverValueVisualsParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	space: SpaceConfig;
	studio: CoverStudioConfig;
	spaceIndex: SpaceIndex;
	schema: PropertyDescriptor[];
	baseRecords: VaultRecord[];
	selectedProperty: string;
	onSelectProperty: (propKey: string) => void;
	onChanged: () => void;
}

/**
 * Property-First Value Visuals Panel:
 * Pick ANY Space property -> see its real vault values with note counts ->
 * open a sleek frosted-glass popover per row to assign a Lucide icon, uploaded PNG/SVG logo,
 * Text Only, 2D brand/transparent color, or Hide toggle.
 */
export function renderCoverValueVisualsPanel(params: CoverValueVisualsParams): { setProperty: (propKey: string) => void } {
	const {
		parent,
		app,
		settings,
		studio,
		spaceIndex,
		schema,
		baseRecords,
		onSelectProperty,
		onChanged,
	} = params;

	if (!studio.valueStyles) studio.valueStyles = {};
	const propOptions = schema
		.filter(p => p.kind === 'note' || p.kind === 'formula')
		.map(p => ({ value: p.key, label: p.key, meta: p.type }));

	let activeProp = params.selectedProperty;
	if (!activeProp || !propOptions.some(o => o.value === activeProp)) {
		activeProp = studio.shelf?.stripeProperty
			|| studio.slots?.[0]?.property
			|| propOptions.find(p => p.meta === 'text' || p.meta === 'list')?.value
			|| propOptions[0]?.value
			|| '';
	}

	let searchQuery = '';
	let openValKey: string | null = null;
	const triggerByVal = new Map<string, HTMLButtonElement>();

	const box = parent.createDiv('bc-cs-vv-box');
	const toolbar = box.createDiv('bc-cs-vv-toolbar');
	const propHost = toolbar.createDiv('bc-cs-vv-prop-dd');
	const searchIn = toolbar.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-cs-vv-search',
		placeholder: t('cs_logos_search_ph'),
	});
	const countEl = toolbar.createSpan({ cls: 'bc-cs-map-count bc-mono' });

	const gridWrap = box.createDiv('bc-cs-map-scroll bc-scroll');
	const grid = gridWrap.createDiv('bc-cs-vv-grid');

	// Custom value quick-add row (for values not yet present in vault notes)
	const addRow = box.createDiv('bc-cs-vv-add');
	const customValIn = addRow.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono',
		placeholder: t('cs_add_custom_val_ph'),
	});
	const addBtn = addRow.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono',
		text: `+ ${t('add_btn')}`,
	});

	const getEffectiveStyle = (prop: string, rawVal: string): CoverValueStyle => {
		const key = makeValueStyleKey(prop, rawVal);
		const scoped = studio.valueStyles?.[key];
		if (scoped) return scoped;
		// Read legacy global mapping/color non-destructively so existing user logos stay visible!
		const low = rawVal.trim().toLowerCase();
		const legacyImg = studio.logoMappings?.[low];
		const legacyColor = studio.valueColors?.[low];
		const out: CoverValueStyle = {};
		if (legacyImg && !legacyImg.startsWith('pack:')) {
			if (legacyImg.startsWith('lucide:')) out.icon = legacyImg.slice(7);
			else out.image = legacyImg;
		}
		if (legacyColor) out.color = legacyColor;
		return out;
	};

	const patchStyle = (prop: string, rawVal: string, patch: Partial<CoverValueStyle>) => {
		const key = makeValueStyleKey(prop, rawVal);
		const cur = { ...getEffectiveStyle(prop, rawVal), ...patch };
		if ('color' in patch && !patch.color) delete cur.color;
		if ('icon' in patch && !patch.icon) delete cur.icon;
		if ('image' in patch && !patch.image) delete cur.image;
		studio.valueStyles![key] = cur;
		// Keep legacy valueColors / logoMappings in sync if key already existed there
		const low = rawVal.trim().toLowerCase();
		if ('color' in patch && studio.valueColors && low in studio.valueColors) {
			if (patch.color) studio.valueColors[low] = patch.color;
			else delete studio.valueColors[low];
		}
		if ((patch.image !== undefined || patch.icon !== undefined) && studio.logoMappings && low in studio.logoMappings) {
			if (cur.image) studio.logoMappings[low] = cur.image;
			else if (cur.icon) studio.logoMappings[low] = `lucide:${cur.icon}`;
			else delete studio.logoMappings[low];
		}
	};

	const renderPropDropdown = () => {
		propHost.empty();
		createEditorialDropdown({
			parent: propHost,
			fullWidth: true,
			searchable: true,
			mono: true,
			value: activeProp,
			options: propOptions,
			onChange: (next) => {
				activeProp = next;
				openValKey = null;
				onSelectProperty(next);
				renderValues();
			},
		});
	};

	const renderValues = () => {
		grid.empty();
		triggerByVal.clear();
		if (!activeProp) {
			countEl.setText('0');
			return;
		}
		const allVals = collectCoverPropertyValues(baseRecords, activeProp, studio.valueStyles);
		const q = searchQuery.trim().toLowerCase();
		const filtered = q ? allVals.filter(v => v.lower.includes(q)) : allVals;
		countEl.setText(`${filtered.length}/${allVals.length}`);

		if (!filtered.length) {
			grid.createDiv({ text: t('empty_records'), cls: 'bc-set-row-desc bc-cs-vv-empty' });
			return;
		}

		for (const item of filtered.slice(0, 80)) {
			const tile = grid.createDiv('bc-cs-vv-tile');
			const prev = tile.createDiv('bc-cs-vv-prev');

			const info = tile.createDiv('bc-cs-vv-info');
			info.createDiv({ text: item.value, cls: 'bc-cs-val-name bc-mono', attr: { 'aria-label': item.value } });
			if (item.count > 0) {
				info.createDiv({ text: `${item.count}`, cls: 'bc-cs-vv-cnt bc-mono' });
			}

			const acts = tile.createDiv('bc-cs-vv-acts');

			const visBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-cs-mode-chip bc-mono',
				attr: { 'aria-label': t('cs_pick_visual') },
			});
			triggerByVal.set(item.value, visBtn);

			const colorBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-cs-val-color-btn',
				attr: { 'aria-label': t('cs_band_color') },
			});

			const hideBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-cs-badge-rm',
			});

			const syncTileUI = () => {
				const eff = getEffectiveStyle(activeProp, item.value);
				const isTrans = isTransparentColor(eff.color);
				const resolvedBrand = resolveStripeBrand(item.value, studio, spaceIndex, activeProp);
				const resolvedLogo = resolveCoverLogo(item.value, studio, spaceIndex, activeProp);
				const isOpen = openValKey === item.value;

				tile.classList.toggle('is-hidden-val', Boolean(eff.hidden));
				tile.classList.toggle('is-selected', isOpen);

				prev.empty();
				prev.classList.toggle('is-transparent-bg', isTrans);
				if (isTrans) {
					prev.dataset.transparent = 'true';
					prev.setCssProps({ '--bc-brand-bg': '', '--bc-brand-ink': '' });
				} else {
					delete prev.dataset.transparent;
					prev.setCssProps({ '--bc-brand-bg': resolvedBrand.color, '--bc-brand-ink': resolvedBrand.ink });
				}
				if (resolvedLogo?.kind === 'image') {
					const img = prev.createEl('img');
					img.loading = 'lazy';
					img.decoding = 'async';
					img.alt = item.value;
					img.src = resolvedLogo.src;
				} else if (resolvedLogo?.kind === 'icon') {
					createIcon(prev, resolvedLogo.icon, 13);
				} else {
					prev.createSpan({ text: item.value.slice(0, 2).toUpperCase(), cls: 'bc-mono' });
				}

				visBtn.empty();
				visBtn.classList.toggle('is-active', isOpen);
				if (resolvedLogo?.kind === 'image') {
					visBtn.setText(t('cs_mode_logo'));
				} else if (resolvedLogo?.kind === 'icon') {
					createIcon(visBtn, resolvedLogo.icon, 11);
				} else {
					createIcon(visBtn, 'sparkles', 11);
				}

				colorBtn.classList.toggle('is-transparent', isTrans);
				colorBtn.setAttribute(
					'aria-label',
					isTrans
						? `${t('cs_band_color')}: ${t('color_transparent')}`
						: `${t('cs_band_color')}: ${resolvedBrand.color.toUpperCase()}`,
				);
				if (isTrans) {
					colorBtn.dataset.transparent = 'true';
					colorBtn.setCssProps({ '--bc-val-swatch': '' });
				} else {
					delete colorBtn.dataset.transparent;
					colorBtn.setCssProps({ '--bc-val-swatch': resolvedBrand.color });
				}
				colorBtn.dataset.custom = String(Boolean(eff.color));

				hideBtn.empty();
				hideBtn.setAttribute('aria-label', eff.hidden ? t('cs_val_hidden_tip') : t('cs_val_visible_tip'));
				createIcon(hideBtn, eff.hidden ? 'eye-off' : 'eye', 12);
			};

			// Frosted-glass Visual Style Popover (Lucide Icon | Logo | Text Only)
			visBtn.onclick = (ev) => {
				ev.stopPropagation();
				const cur = getEffectiveStyle(activeProp, item.value);
				const handle = openVisualStylePopover({
					host: visBtn,
					key: `cs-vv-vis-${activeProp}-${item.lower}`,
					app,
					spaceIndex,
					mediaFolder: settings.profile?.mediaFolder,
					scopeLabel: activeProp,
					label: item.value,
					image: cur.image,
					icon: cur.icon,
					color: cur.color,
					allowTextOnly: true,
					align: 'right',
					onImageChange: (clean) => {
						patchStyle(activeProp, item.value, { image: clean, ...(clean ? { icon: '' } : {}) });
						syncTileUI();
						onChanged();
					},
					onIconChange: (iconId) => {
						patchStyle(activeProp, item.value, { icon: iconId, ...(iconId ? { image: '' } : {}) });
						syncTileUI();
						onChanged();
					},
					onClear: () => {
						patchStyle(activeProp, item.value, { icon: '', image: '' });
						syncTileUI();
						onChanged();
					},
					onClose: () => {
						if (openValKey === item.value) openValKey = null;
						if (tile.isConnected) syncTileUI();
					},
				});
				if (handle) {
					openValKey = item.value;
					syncTileUI();
				}
			};

			// 2D Editorial ColorPicker trigger
			colorBtn.onclick = (ev) => {
				ev.stopPropagation();
				const eff = getEffectiveStyle(activeProp, item.value);
				const isTrans = isTransparentColor(eff.color);
				const resolvedBrand = resolveStripeBrand(item.value, studio, spaceIndex, activeProp);
				openColorPickerPopover({
					host: colorBtn,
					key: `cs-vv-color-${activeProp}-${item.lower}`,
					hex: !isTrans && eff.color ? eff.color : resolvedBrand.color,
					themeMode: settings.themeMode,
					align: 'right',
					isTransparent: isTrans,
					onLiveChange: (hex) => {
						patchStyle(activeProp, item.value, { color: hex });
						syncTileUI();
						onChanged();
					},
					onCommit: (hex) => {
						patchStyle(activeProp, item.value, { color: hex });
						syncTileUI();
						onChanged();
					},
					onTransparent: () => {
						patchStyle(activeProp, item.value, { color: TRANSPARENT_COLOR });
						syncTileUI();
						onChanged();
					},
					onReset: () => {
						patchStyle(activeProp, item.value, { color: undefined });
						syncTileUI();
						onChanged();
					},
				});
			};

			// Visibility toggle (hide noisy values like Standalone/None on covers)
			hideBtn.onclick = () => {
				const eff = getEffectiveStyle(activeProp, item.value);
				patchStyle(activeProp, item.value, { hidden: !eff.hidden });
				syncTileUI();
				onChanged();
			};

			syncTileUI();
		}
	};

	addBtn.onclick = () => {
		const v = customValIn.value.trim();
		if (!v || !activeProp) return;
		const key = makeValueStyleKey(activeProp, v);
		if (!studio.valueStyles![key]) {
			studio.valueStyles![key] = {};
		}
		customValIn.value = '';
		renderValues();
		onChanged();
		const btn = triggerByVal.get(v);
		if (btn) btn.click();
	};
	customValIn.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') { e.preventDefault(); addBtn.click(); }
	});

	searchIn.addEventListener('input', () => {
		searchQuery = searchIn.value;
		renderValues();
	});

	renderPropDropdown();
	renderValues();

	return {
		setProperty: (propKey: string) => {
			if (!propKey || !propOptions.some(o => o.value === propKey)) return;
			activeProp = propKey;
			openValKey = null;
			onSelectProperty(propKey);
			renderPropDropdown();
			renderValues();
			scrollElementInsideContainer(
				box.closest<HTMLElement>('.bc-workspace, .bc-modal-body, .bc-scroll'),
				box,
				{ behavior: 'smooth', block: 'nearest' },
			);
		},
	};
}
