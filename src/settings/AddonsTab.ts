import type { CurioSettings } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { curioExtensions } from '../core/ExtensionRegistry';
import { createEditorialToggle, createIcon } from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';

export interface AddonsTabParams {
	parent: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	editingAddonId: string | null;
	onSelectAddon: (id: string | null) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/**
 * Renders the Settings -> Addons Master-Detail tab (1:1 visual parity with SpacesTab):
 * - Left sticky rail: installed Curio addons with live status dot & linked space count
 * - Right Studio Card: Enable/Disable toggle + Curio-owned Linked Spaces selector + Addon settings UI
 */
export function renderAddonsTab(params: AddonsTabParams): (() => void) | null {
	const { parent, settings, spaceIndex, editingAddonId, onSelectAddon, rerender, onSave } = params;
	let addonSettingsCleanup: (() => void) | null = null;

	const sec = parent.createDiv('bc-settings-section');

	const head = sec.createDiv('bc-settings-head');
	const headLeft = head.createDiv('bc-settings-head-left');
	const h2 = headLeft.createDiv({ text: t('set_addons_heading'), cls: 'bc-display' });
	h2.classList.add('bc-u-page-title');
	headLeft.createDiv({ text: t('set_addons_sub'), cls: 'bc-settings-sub' });

	const addons = curioExtensions.getAddons();
	if (!addons.length) {
		const empty = sec.createDiv('bc-empty-state');
		const ico = empty.createDiv();
		ico.classList.add('bc-s-7');
		createIcon(ico, 'puzzle', 22);
		empty.createDiv({ text: t('set_addons_heading'), cls: 'bc-empty-title' });
		empty.createDiv({ text: t('set_addons_empty'), cls: 'bc-empty-desc' });
		return null;
	}

	const activeAddon = addons.find(a => a.id === editingAddonId) ?? addons[0];
	onSelectAddon(activeAddon.id);

	const resolveLinkedIds = (addonId: string): string[] => {
		const cfg = settings.addonConfig?.[addonId];
		if (Array.isArray(cfg?.linkedSpaceIds)) {
			return cfg.linkedSpaceIds.filter(id => settings.spaces.some(sp => sp.id === id));
		}
		const manifest = curioExtensions.getAddonById(addonId);
		const matched: string[] = [];
		for (const sp of settings.spaces) {
			const recs = spaceIndex.getBaseRecords(sp);
			try {
				if (manifest?.defaultMatchesSpace ? manifest.defaultMatchesSpace(sp, recs) : true) {
					matched.push(sp.id);
				}
			} catch { /* ignore matcher error */ }
		}
		return matched;
	};

	const ensureAddonCfg = (addonId: string) => {
		if (!settings.addonConfig) settings.addonConfig = {};
		if (!settings.addonConfig[addonId]) {
			settings.addonConfig[addonId] = { enabled: true };
		}
		return settings.addonConfig[addonId];
	};

	const layout = sec.createDiv('bc-spaces-layout');
	const listCol = layout.createDiv('bc-spaces-list');
	const editorCard = layout.createDiv('bc-set-card');

	// ── Left Sticky Addon Rail ──────────────────────────────────────────────
	for (const addon of addons) {
		const enabled = curioExtensions.isAddonEnabled(addon.id);
		const linkedIds = resolveLinkedIds(addon.id);
		const linkedNames = settings.spaces
			.filter(sp => linkedIds.includes(sp.id))
			.map(sp => sp.name);

		const item = listCol.createDiv('bc-space-item');
		item.dataset.active = String(addon.id === activeAddon.id);

		const left = item.createDiv();
		left.classList.add('bc-s-8');

		const nameRow = left.createDiv('bc-addon-rail-name');
		const dot = nameRow.createSpan('bc-addon-dot');
		dot.dataset.enabled = String(enabled);
		const nameEl = nameRow.createSpan({ text: addon.name });
		nameEl.classList.add('bc-s-9');

		const subTxt = `${linkedNames.length ? linkedNames.join(', ') : '—'} · v${addon.version}`;
		const metaEl = left.createDiv({ text: subTxt, cls: 'bc-mono' });
		metaEl.classList.add('bc-s-10');

		item.createSpan({ text: String(linkedIds.length), cls: 'bc-space-item-cnt' });
		item.onclick = () => {
			onSelectAddon(addon.id);
			rerender();
		};
	}

	// ── Right Unified Addon Detail Card (Matches SpacesTab .bc-set-card-head + .bc-set-card-body) ─
	const enabled = curioExtensions.isAddonEnabled(activeAddon.id);
	const linkedIds = resolveLinkedIds(activeAddon.id);

	const cardHead = editorCard.createDiv('bc-set-card-head bc-set-card-head-col');
	const topBar = cardHead.createDiv('bc-addon-detail-head');
	topBar.classList.add('bc-s-2');
	const topLeft = topBar.createDiv('bc-addon-detail-id');
	topLeft.createSpan({ text: activeAddon.name, cls: 'bc-addon-detail-title' });
	const statusText = activeAddon.getStatusText?.();
	const pillText = enabled
		? (statusText ? `${t('set_addon_active')} · ${statusText}` : `${t('set_addon_active')} · v${activeAddon.version}`)
		: t('set_addon_disabled');
	const statusPill = topLeft.createSpan({ text: pillText, cls: 'bc-set-pill bc-mono' });
	if (!enabled) statusPill.classList.add('bc-dim-60');

	const topRight = topBar.createDiv('bc-addon-detail-toggle');
	topRight.createSpan({ text: t('set_addon_enabled'), cls: 'bc-mono' }).classList.add('bc-s-3');
	createEditorialToggle({
		parent: topRight,
		checked: enabled,
		onChange: async (on) => {
			const cfg = ensureAddonCfg(activeAddon.id);
			cfg.enabled = on;
			await onSave(true);
			curioExtensions.emitChange();
			rerender();
		},
	});

	if (activeAddon.description) {
		cardHead.createDiv({ text: activeAddon.description, cls: 'bc-settings-sub' });
	}

	const cardBody = editorCard.createDiv('bc-set-card-body');

	// Curio-Owned Linked Spaces Selector
	const linkSec = cardBody.createDiv('bc-addon-link-sec');
	linkSec.classList.add('bc-s-4');
	const linkLbl = linkSec.createDiv({ text: t('set_addon_linked_spaces'), cls: 'bc-mono bc-addon-sec-lbl' });
	linkLbl.classList.add('bc-s-5');
	linkSec.createDiv({ text: t('set_addon_linked_spaces_desc'), cls: 'bc-settings-sub' }).classList.add('bc-s-6');

	const chipsWrap = linkSec.createDiv('bc-addon-space-chips');
	for (const sp of settings.spaces) {
		const isLinked = linkedIds.includes(sp.id);
		const cnt = spaceIndex.getBaseRecords(sp).length;
		const chip = chipsWrap.createEl('button', {
			type: 'button',
			cls: 'bc-addon-space-chip',
		});
		chip.dataset.active = String(isLinked);
		if (isLinked) createIcon(chip, 'check', 12);
		chip.createSpan({ text: sp.name });
		chip.createSpan({ text: formatLocaleNumber(cnt), cls: 'bc-mono bc-addon-space-cnt' });
		chip.onclick = async () => {
			const cfg = ensureAddonCfg(activeAddon.id);
			const next = new Set(resolveLinkedIds(activeAddon.id));
			if (next.has(sp.id)) next.delete(sp.id);
			else next.add(sp.id);
			cfg.linkedSpaceIds = Array.from(next);
			await onSave(true);
			curioExtensions.emitChange();
			rerender();
		};
	}

	// Addon-Provided Settings Body (rendered via Curio's api.ui primitives!)
	const bodyHost = cardBody.createDiv('bc-addon-settings-body');
	if (!enabled) {
		bodyHost.classList.add('bc-s-11');
	}

	if (activeAddon.renderSettings) {
		try {
			const cleanup = activeAddon.renderSettings({
				container: bodyHost,
				ui: curioExtensions.sharedUI,
				spaces: settings.spaces,
				linkedSpaceIds: linkedIds,
			});
			if (typeof cleanup === 'function') addonSettingsCleanup = cleanup;
		} catch (err) {
			console.error(`[Curio] Addon "${activeAddon.id}" settings failed:`, err);
			bodyHost.createDiv({ text: t('addon_unavailable'), cls: 'bc-mono' });
		}
	} else {
		const noSet = bodyHost.createDiv({ text: t('set_addon_no_settings'), cls: 'bc-mono' });
		noSet.classList.add('bc-s-12');
	}

	return addonSettingsCleanup;
}
