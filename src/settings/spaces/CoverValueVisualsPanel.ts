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
	contrastInkForHex,
	makeValueStyleKey,
	resolveCoverLogo,
	resolveStripeBrand,
} from '../../core/CoverStudio';
import { openLocalImageUploader, resolveDefaultMediaFolder } from '../ProfileMediaUpload';
import { getVaultImages } from '../VaultSuggester';
import {
	attachEditorialSuggester,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialColorPicker,
	createEditorialDropdown,
	createIcon,
} from '../../ui/primitives';
import { renderLucideIconPicker } from './CoverIconPicker';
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

function firstStr(raw: unknown): string {
	if (raw === null || raw === undefined) return '';
	if (typeof raw === 'string') return raw.replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim();
	if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
	return '';
}

/** Collects unique vault values + record counts for a chosen property (zero hardcoding). */
function collectPropertyValues(
	records: VaultRecord[],
	propKey: string,
	studio: CoverStudioConfig,
): { value: string; lower: string; count: number }[] {
	const counts = new Map<string, { value: string; count: number }>();
	for (const rec of records) {
		const raw = rec.fields[propKey];
		if (raw === null || raw === undefined) continue;
		const items = Array.isArray(raw) ? raw : [raw];
		for (const it of items) {
			const s = firstStr(it);
			if (!s) continue;
			const low = s.toLowerCase();
			const hit = counts.get(low);
			if (hit) hit.count++;
			else counts.set(low, { value: s, count: 1 });
		}
	}

	// Include any custom property-scoped values that might not yet exist on notes
	const prefix = `${propKey.trim().toLowerCase()}::`;
	for (const fullKey of Object.keys(studio.valueStyles ?? {})) {
		if (!fullKey.startsWith(prefix)) continue;
		const low = fullKey.slice(prefix.length);
		if (low && !counts.has(low)) {
			counts.set(low, { value: low, count: 0 });
		}
	}

	return Array.from(counts.entries())
		.map(([lower, info]) => ({ value: info.value, lower, count: info.count }))
		.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/**
 * Property-First Value Visuals Panel (Replaces Hardcoded Logo Packs):
 * Pick ANY Space property -> see its real vault values with note counts ->
 * assign a Lucide icon, uploaded PNG/SVG logo, 2D brand color, or Hide toggle per value.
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
	let expandedValKey: string | null = null;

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
	const drawerHost = box.createDiv();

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
		studio.valueStyles![key] = cur;
		// Keep legacy valueColors / logoMappings in sync if key already existed there
		const low = rawVal.trim().toLowerCase();
		if (patch.color !== undefined && studio.valueColors && low in studio.valueColors) {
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
				expandedValKey = null;
				onSelectProperty(next);
				renderValues();
			},
		});
	};

	const renderInlineDrawer = () => {
		drawerHost.empty();
		if (!expandedValKey || !activeProp) return;
		const rawVal = expandedValKey;
		const cur = getEffectiveStyle(activeProp, rawVal);

		const drawer = drawerHost.createDiv('bc-cs-vv-drawer');
		const head = drawer.createDiv('bc-cs-vv-drawer-head');
		const titleL = head.createDiv('bc-cs-vv-drawer-title');
		titleL.createSpan({ text: activeProp, cls: 'bc-cs-slot-lbl bc-mono' });
		titleL.createSpan({ text: '→', cls: 'bc-text-faint' });
		titleL.createSpan({ text: rawVal, cls: 'bc-mono' });

		const headR = head.createDiv('bc-cs-vv-drawer-actions');
		const clearBtn = headR.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono',
			text: t('cs_mode_text'),
		});
		clearBtn.onclick = () => {
			patchStyle(activeProp, rawVal, { icon: '', image: '' });
			renderValues();
			onChanged();
		};
		const doneBtn = headR.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-accent bc-mono',
			text: t('done'),
		});
		doneBtn.onclick = () => {
			expandedValKey = null;
			renderValues();
		};

		// Custom PNG/SVG Upload or Vault Image path row
		const imgRow = drawer.createDiv('bc-cs-vv-img-row');
		const imgIn = imgRow.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('cs_img_path_ph'),
			value: cur.image ?? '',
		});
		attachEditorialSuggester({
			input: imgIn,
			cacheCandidates: true,
			getCandidates: () => getVaultImages(app),
			onSelect: (path) => {
				imgIn.value = path;
				patchStyle(activeProp, rawVal, { image: path, icon: '' });
				renderValues();
				onChanged();
			},
		});
		imgIn.addEventListener('change', () => {
			const clean = imgIn.value.trim();
			patchStyle(activeProp, rawVal, { image: clean, ...(clean ? { icon: '' } : {}) });
			renderValues();
			onChanged();
		});

		const upBtn = imgRow.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono',
			attr: { title: t('cs_upload_logo') },
		});
		createIcon(upBtn, 'upload', 12);
		upBtn.createSpan({ text: t('cs_upload_logo') });
		upBtn.onclick = () => {
			openLocalImageUploader({
				app,
				folder: resolveDefaultMediaFolder(app, settings.profile?.mediaFolder),
				prefix: 'logo',
				onUploaded: (savedPath) => {
					patchStyle(activeProp, rawVal, { image: savedPath, icon: '' });
					renderValues();
					onChanged();
				},
			});
		};

		// Searchable Lucide Icon Grid
		renderLucideIconPicker({
			parent: drawer,
			value: cur.icon ?? '',
			onSelect: (iconId) => {
				patchStyle(activeProp, rawVal, { icon: iconId, ...(iconId ? { image: '' } : {}) });
				renderValues();
				onChanged();
			},
		});
	};

	const renderValues = () => {
		grid.empty();
		if (!activeProp) {
			countEl.setText('0');
			drawerHost.empty();
			return;
		}
		const allVals = collectPropertyValues(baseRecords, activeProp, studio);
		const q = searchQuery.trim().toLowerCase();
		const filtered = q ? allVals.filter(v => v.lower.includes(q)) : allVals;
		countEl.setText(`${filtered.length}/${allVals.length}`);

		if (!filtered.length) {
			grid.createDiv({ text: t('empty_records'), cls: 'bc-set-row-desc bc-cs-vv-empty' });
			renderInlineDrawer();
			return;
		}

		for (const item of filtered.slice(0, 80)) {
			const eff = getEffectiveStyle(activeProp, item.value);
			const resolvedBrand = resolveStripeBrand(item.value, studio, spaceIndex, activeProp);
			const resolvedLogo = resolveCoverLogo(item.value, studio, spaceIndex, activeProp);
			const isExpanded = expandedValKey === item.value;

			const tile = grid.createDiv(`bc-cs-vv-tile${eff.hidden ? ' is-hidden-val' : ''}${isExpanded ? ' is-selected' : ''}`);

			// Preview badge
			const prev = tile.createDiv('bc-cs-vv-prev');
			prev.style.setProperty('--bc-brand-bg', resolvedBrand.color);
			prev.style.setProperty('--bc-brand-ink', resolvedBrand.ink);
			if (resolvedLogo?.kind === 'image') {
				prev.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: item.value, src: resolvedLogo.src } });
			} else if (resolvedLogo?.kind === 'icon') {
				createIcon(prev, resolvedLogo.icon, 13);
			} else {
				prev.createSpan({ text: item.value.slice(0, 2).toUpperCase(), cls: 'bc-mono' });
			}

			const info = tile.createDiv('bc-cs-vv-info');
			info.createDiv({ text: item.value, cls: 'bc-cs-val-name bc-mono', attr: { title: item.value } });
			if (item.count > 0) {
				info.createDiv({ text: `${item.count}`, cls: 'bc-cs-vv-cnt bc-mono' });
			}

			const acts = tile.createDiv('bc-cs-vv-acts');

			// Icon / Logo picker toggle
			const visBtn = acts.createEl('button', {
				type: 'button',
				cls: `bc-cs-mode-chip bc-mono${isExpanded ? ' is-active' : ''}`,
				attr: { title: t('cs_pick_visual') },
			});
			if (resolvedLogo?.kind === 'image') {
				visBtn.setText(t('cs_mode_logo'));
			} else if (resolvedLogo?.kind === 'icon') {
				createIcon(visBtn, resolvedLogo.icon, 11);
			} else {
				createIcon(visBtn, 'sparkles', 11);
			}
			visBtn.onclick = () => {
				expandedValKey = isExpanded ? null : item.value;
				renderValues();
			};

			// 2D Editorial ColorPicker trigger
			const colorBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-cs-val-color-btn',
				attr: { title: `${t('cs_band_color')}: ${resolvedBrand.color.toUpperCase()}`, 'aria-label': t('cs_band_color') },
			});
			colorBtn.style.setProperty('--bc-val-swatch', resolvedBrand.color);
			colorBtn.dataset.custom = String(Boolean(eff.color));
			colorBtn.onclick = (ev) => {
				ev.stopPropagation();
				const popKey = `cs-vv-color-${activeProp}-${item.lower}`;
				if (closePopoverForHost(colorBtn, popKey)) return;
				const { el: pop, close } = createAnchoredPopover({
					host: colorBtn,
					key: popKey,
					align: 'right',
					width: '280px',
				});
				pop.addClass('bc-sec-color-pop');

				createEditorialColorPicker({
					parent: pop,
					hex: eff.color ?? resolvedBrand.color,
					themeMode: settings.themeMode,
					onLiveChange: (hex) => {
						patchStyle(activeProp, item.value, { color: hex });
						colorBtn.style.setProperty('--bc-val-swatch', hex);
						colorBtn.dataset.custom = 'true';
						prev.style.setProperty('--bc-brand-bg', hex);
						prev.style.setProperty('--bc-brand-ink', contrastInkForHex(hex));
						onChanged();
					},
					onCommit: (hex) => {
						patchStyle(activeProp, item.value, { color: hex });
						colorBtn.style.setProperty('--bc-val-swatch', hex);
						colorBtn.dataset.custom = 'true';
						onChanged();
					},
				});

				const foot = pop.createDiv('bc-sec-color-foot');
				const resetBtn = foot.createEl('button', {
					type: 'button',
					text: t('cs_color_auto'),
					cls: 'bc-btn bc-btn-ghost bc-mono',
				});
				resetBtn.onclick = () => {
					patchStyle(activeProp, item.value, { color: undefined });
					close();
					renderValues();
					onChanged();
				};
			};

			// Visibility toggle (hide noisy values like Standalone/None on covers)
			const hideBtn = acts.createEl('button', {
				type: 'button',
				cls: 'bc-cs-badge-rm',
				attr: { title: eff.hidden ? t('cs_val_hidden_tip') : t('cs_val_visible_tip') },
			});
			createIcon(hideBtn, eff.hidden ? 'eye-off' : 'eye', 12);
			hideBtn.onclick = () => {
				patchStyle(activeProp, item.value, { hidden: !eff.hidden });
				renderValues();
				onChanged();
			};
		}

		renderInlineDrawer();
	};

	addBtn.onclick = () => {
		const v = customValIn.value.trim();
		if (!v || !activeProp) return;
		const key = makeValueStyleKey(activeProp, v);
		if (!studio.valueStyles![key]) {
			studio.valueStyles![key] = {};
		}
		customValIn.value = '';
		expandedValKey = v;
		renderValues();
		onChanged();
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
			expandedValKey = null;
			onSelectProperty(propKey);
			renderPropDropdown();
			renderValues();
			box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
		},
	};
}
