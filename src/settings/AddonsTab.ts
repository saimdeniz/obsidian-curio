import { Notice, requestUrl } from 'obsidian';
import type { CurioSettings } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { curioExtensions } from '../core/ExtensionRegistry';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialToggle,
	createIcon,
} from '../ui/primitives';
import { formatLocaleNumber, t, type I18nKey } from '../i18n';
import { createSettingsContextBar, createTraktRow, createTraktSectionHead } from './SettingsRenderer';
import { extractManifestVersion, isNewerVersion, normalizeSemver } from './addonVersionUtils';

interface OfficialAddonEntry {
	id: string;
	name: string;
	icon: string;
	descKey: I18nKey;
	repoUrl: string;
	manifestUrl: string;
	latestVersion: string;
	tag: string;
}

const OFFICIAL_ADDONS: readonly OfficialAddonEntry[] = [
	{
		id: 'folio',
		name: 'Folio',
		icon: 'image',
		descKey: 'set_addons_folio_desc',
		repoUrl: 'https://github.com/saimdeniz/obsidian-folio',
		manifestUrl: 'https://raw.githubusercontent.com/saimdeniz/obsidian-folio/main/manifest.json',
		latestVersion: '1.0.0',
		tag: 'Gallery · Local Media',
	},
	{
		id: 'lootar',
		name: 'Lootar',
		icon: 'tag',
		descKey: 'set_addons_lootar_desc',
		repoUrl: 'https://github.com/saimdeniz/obsidian-lootar',
		manifestUrl: 'https://raw.githubusercontent.com/saimdeniz/obsidian-lootar/main/manifest.json',
		latestVersion: '1.0.4',
		tag: 'Steam · ITAD Deals',
	},
];

// Session-only on-demand update cache (zero automatic network requests!)
const remoteAddonVersions = new Map<string, string>();
let checkingAddonUpdates = false;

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
 * Renders Settings -> Addons mirroring SpacesTab's scalable single-row Context Switcher:
 * 1) Sleek single-row Addon Switcher Bar (puzzle icon, active addon name, status/metric + linked spaces
 *    summary, searchable dropdown popover when 2+ addons are installed, and master Enable toggle right on the bar)
 * 2) Clean Curio-owned Linked Spaces card for ONLY the currently selected addon
 * 3) Open airy addon-provided settings host (zero boxed card trap so sticky Card Studio Live Preview works 100%)
 */
export function renderAddonsTab(params: AddonsTabParams): (() => void) | null {
	const { parent, settings, spaceIndex, editingAddonId, onSelectAddon, rerender, onSave } = params;
	let addonSettingsCleanup: (() => void) | null = null;

	const sec = parent.createDiv('bc-settings-section');

	const addons = curioExtensions.getAddons();
	const installedMap = new Map(addons.map(a => [a.id, a]));

	const checkAddonUpdatesNow = async () => {
		if (checkingAddonUpdates) return;
		checkingAddonUpdates = true;
		rerender();

		let reachable = 0;
		let updatesFound = 0;

		await Promise.allSettled(
			OFFICIAL_ADDONS.map(async (item) => {
				try {
					const resp = await requestUrl({
						url: item.manifestUrl,
						method: 'GET',
						throw: false,
					});
					if (resp.status >= 200 && resp.status < 300) {
						const parsed: unknown = resp.json ?? JSON.parse(resp.text);
						const ver = extractManifestVersion(parsed);
						if (ver) {
							reachable++;
							remoteAddonVersions.set(item.id, ver);
							const installed = installedMap.get(item.id);
							if (installed && isNewerVersion(ver, installed.version)) {
								updatesFound++;
							}
						}
					}
				} catch {
					// Ignore unreachable single addon manifest safely
				}
			}),
		);

		checkingAddonUpdates = false;
		if (reachable === 0) {
			new Notice(t('set_addons_check_failed'));
		} else if (updatesFound > 0) {
			new Notice(t('set_addons_updates_found', { count: updatesFound }));
		} else {
			new Notice(t('set_addons_up_to_date'));
		}
		rerender();
	};

	const renderAvailableAddonsSection = (target: HTMLElement, selectedAddonId?: string) => {
		const catWrap = target.createDiv('bc-addon-catalog-wrap');
		const headRow = catWrap.createDiv('bc-addon-catalog-head');
		createTraktSectionHead(headRow, t('set_addons_discover_heading'));

		const headRight = headRow.createDiv('bc-addon-catalog-head-r');
		headRight.createSpan({
			text: t('set_addons_discover_hint'),
			cls: 'bc-addon-catalog-hint bc-mono',
		});

		const checkBtn = headRight.createEl('button', {
			type: 'button',
			cls: checkingAddonUpdates
				? 'bc-btn bc-btn-ghost bc-addon-check-btn is-checking'
				: 'bc-btn bc-btn-ghost bc-addon-check-btn',
			attr: { 'aria-label': t('set_addons_check_updates') },
		});
		checkBtn.disabled = checkingAddonUpdates;
		createIcon(checkBtn, 'refresh-cw', 12, 'bc-addon-check-ico');
		checkBtn.createSpan({
			text: checkingAddonUpdates ? t('set_addons_checking_updates') : t('set_addons_check_updates'),
		});
		checkBtn.onclick = () => { void checkAddonUpdatesNow(); };

		const grid = catWrap.createDiv('bc-addon-catalog-grid');
		for (const item of OFFICIAL_ADDONS) {
			const installed = installedMap.get(item.id);
			const isInstalled = Boolean(installed);
			const isSelected = isInstalled && selectedAddonId === item.id;
			const installedVer = normalizeSemver(installed?.version);
			const knownLatest = remoteAddonVersions.get(item.id) ?? item.latestVersion;
			const hasUpdate = Boolean(installedVer && isNewerVersion(knownLatest, installedVer));

			const card = grid.createDiv('bc-addon-catalog-card');
			if (isInstalled) card.dataset.installed = 'true';
			if (isSelected) card.dataset.selected = 'true';
			if (hasUpdate) card.dataset.update = 'true';

			const top = card.createDiv('bc-addon-catalog-top');
			const titleGrp = top.createDiv('bc-addon-catalog-title-grp');
			const icoBox = titleGrp.createDiv('bc-addon-catalog-ico');
			createIcon(icoBox, item.icon, 15);
			const nameStack = titleGrp.createDiv('bc-addon-catalog-names');
			const nameRow = nameStack.createDiv('bc-addon-catalog-name-row');
			nameRow.createDiv({ text: item.name, cls: 'bc-addon-catalog-name' });
			const verText = hasUpdate && installedVer
				? `v${installedVer} → v${knownLatest}`
				: `v${installedVer ?? knownLatest}`;
			const verPill = nameRow.createSpan({
				text: verText,
				cls: 'bc-addon-catalog-ver bc-mono',
			});
			if (hasUpdate) verPill.dataset.update = 'true';
			nameStack.createDiv({ text: item.tag, cls: 'bc-addon-catalog-tag bc-mono' });

			const rightGrp = top.createDiv('bc-addon-catalog-actions');
			if (hasUpdate) {
				const updLink = rightGrp.createEl('a', {
					cls: 'bc-addon-catalog-update bc-mono',
					attr: {
						href: `${item.repoUrl}/releases/latest`,
						target: '_blank',
						rel: 'noopener noreferrer',
						'aria-label': t('set_addons_update_tip', { name: item.name, version: knownLatest }),
					},
				});
				createIcon(updLink, 'arrow-up-circle', 11);
				updLink.createSpan({ text: t('set_addons_update_badge', { version: knownLatest }) });
				updLink.onclick = (e) => { e.stopPropagation(); };
			} else if (isInstalled) {
				const badge = rightGrp.createSpan('bc-addon-catalog-installed bc-mono');
				createIcon(badge, 'check', 11);
				badge.createSpan({ text: t('set_addons_installed_badge') });
			}
			const ghLink = rightGrp.createEl('a', {
				cls: isInstalled ? 'bc-addon-catalog-gh is-subtle' : 'bc-addon-catalog-gh',
				attr: {
					href: item.repoUrl,
					target: '_blank',
					rel: 'noopener noreferrer',
					'aria-label': item.repoUrl,
				},
			});
			ghLink.createSpan({ text: t('set_addons_open_github') });
			createIcon(ghLink, 'external-link', 12);
			ghLink.onclick = (e) => { e.stopPropagation(); };

			card.createDiv({ text: t(item.descKey), cls: 'bc-addon-catalog-desc' });

			if (isInstalled && !isSelected) {
				card.classList.add('is-clickable');
				card.onclick = () => {
					onSelectAddon(item.id);
					rerender();
				};
			}
		}
	};

	if (!addons.length) {
		createSettingsContextBar({
			parent: sec,
			icon: 'puzzle',
			title: t('set_addons_heading'),
			meta: `${formatLocaleNumber(0)} ${t('set_addon_active').toLowerCase()}`,
		});

		const empty = sec.createDiv('bc-empty-state bc-trakt-group');
		const ico = empty.createDiv('bc-s-7');
		createIcon(ico, 'puzzle', 22);
		empty.createDiv({ text: t('set_addons_heading'), cls: 'bc-empty-title' });
		empty.createDiv({ text: t('set_addons_empty'), cls: 'bc-empty-desc' });
		renderAvailableAddonsSection(sec);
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

	const formatLinkedSummary = (ids: string[]): string => {
		if (!ids.length) return t('set_addon_no_spaces');
		const names = ids
			.map(id => settings.spaces.find(sp => sp.id === id)?.name)
			.filter((n): n is string => Boolean(n));
		if (!names.length) return t('set_addon_no_spaces');
		if (names.length <= 2) return names.join(', ');
		return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
	};

	const ensureAddonCfg = (addonId: string) => {
		if (!settings.addonConfig) settings.addonConfig = {};
		if (!settings.addonConfig[addonId]) {
			settings.addonConfig[addonId] = { enabled: true };
		}
		return settings.addonConfig[addonId];
	};

	const enabled = curioExtensions.isAddonEnabled(activeAddon.id);
	const linkedIds = resolveLinkedIds(activeAddon.id);
	const statusText = activeAddon.getStatusText?.();
	const linkedLabel = t('set_addon_linked_prefix', { spaces: formatLinkedSummary(linkedIds) });
	const metaParts = [
		enabled ? t('set_addon_active') : t('set_addon_disabled'),
		...(statusText ? [statusText] : []),
		linkedLabel,
	];

	// ── 1. Scalable Single-Row Addon Context Switcher Bar (Mirrors SpacesTab) ──
	const ctxHead = sec.createDiv('bc-space-ctx-head');
	ctxHead.dataset.setAnchor = `addon-${activeAddon.id}`;
	const ctxLeft = ctxHead.createDiv('bc-space-ctx-left');

	const pickerBtn = ctxLeft.createEl('button', {
		type: 'button',
		cls: 'bc-space-picker-btn',
		attr: { 'aria-label': `${activeAddon.name} · v${activeAddon.version}` },
	});
	pickerBtn.dataset.single = String(addons.length <= 1);
	const statusDot = pickerBtn.createSpan('bc-addon-dot');
	statusDot.dataset.enabled = String(enabled);
	const pickerIco = pickerBtn.createSpan('bc-space-picker-ico');
	createIcon(pickerIco, activeAddon.icon || 'puzzle', 14);
	pickerBtn.createSpan({ text: activeAddon.name, cls: 'bc-space-picker-name' });

	if (addons.length > 1) {
		const chev = pickerBtn.createSpan('bc-space-picker-chev');
		createIcon(chev, 'chevron-down', 14);
	}

	pickerBtn.createSpan({
		text: metaParts.join(' · '),
		cls: 'bc-space-picker-meta bc-mono',
	});

	if (addons.length > 1) {
		pickerBtn.onclick = (e) => {
			e.stopPropagation();
			const popKey = 'curio-addon-picker';
			if (closePopoverForHost(pickerBtn, popKey)) return;
			const { el: pop, close } = createAnchoredPopover({
				host: pickerBtn,
				key: popKey,
				align: 'left',
				width: '340px',
				maxHeight: 380,
			});
			pop.addClass('bc-space-picker-pop');

			let filterVal = '';
			const sWrap = pop.createDiv('bc-space-pop-search');
			const sIco = sWrap.createSpan('bc-set-search-ico');
			createIcon(sIco, 'search', 12);
			const searchIn = sWrap.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-space-pop-search-in',
				placeholder: t('set_addon_filter_ph'),
			});

			const listEl = pop.createDiv('bc-space-pop-list bc-scroll');
			const paintList = () => {
				listEl.empty();
				const q = filterVal.trim().toLowerCase();
				const filtered = q
					? addons.filter(a =>
						a.name.toLowerCase().includes(q)
						|| (a.description || '').toLowerCase().includes(q)
						|| (a.getStatusText?.() || '').toLowerCase().includes(q),
					)
					: addons;

				if (!filtered.length) {
					listEl.createDiv({ text: t('empty_records'), cls: 'bc-set-jump-empty bc-mono' });
					return;
				}

				for (const addon of filtered) {
					const aEnabled = curioExtensions.isAddonEnabled(addon.id);
					const aLinked = resolveLinkedIds(addon.id);
					const aMetric = addon.getStatusText?.();
					const aSubParts = [
						aEnabled ? t('set_addon_active') : t('set_addon_disabled'),
						...(aMetric ? [aMetric] : []),
						formatLinkedSummary(aLinked),
					];

					const opt = listEl.createEl('button', { type: 'button', cls: 'bc-space-pop-item' });
					opt.dataset.active = String(addon.id === activeAddon.id);

					const optL = opt.createDiv('bc-space-pop-item-l');
					const nameRow = optL.createDiv('bc-space-pop-name');
					const dot = nameRow.createSpan('bc-addon-dot');
					dot.dataset.enabled = String(aEnabled);
					nameRow.createSpan({ text: ` ${addon.name}` });
					optL.createDiv({ text: aSubParts.join(' · '), cls: 'bc-space-pop-src bc-mono' });

					opt.createSpan({ text: `v${addon.version}`, cls: 'bc-space-pop-cnt bc-mono' });
					opt.onclick = () => {
						close();
						if (addon.id === activeAddon.id) return;
						onSelectAddon(addon.id);
						rerender();
					};
				}
			};

			searchIn.addEventListener('input', () => {
				filterVal = searchIn.value;
				paintList();
			});
			window.requestAnimationFrame(() => { if (searchIn.isConnected) searchIn.focus(); });
			paintList();
		};
	}

	// Right side: Version + Status pill & Master Enable Toggle
	const ctxRight = ctxHead.createDiv('bc-space-ctx-right');
	const verPill = ctxRight.createSpan({
		text: `v${activeAddon.version} · ${enabled ? t('set_addon_active') : t('set_addon_disabled')}`,
		cls: `bc-set-pill bc-mono bc-addon-inline-pill${enabled ? '' : ' bc-dim-60'}`,
	});
	verPill.dataset.enabled = String(enabled);

	createEditorialToggle({
		parent: ctxRight,
		checked: enabled,
		ariaLabel: `${activeAddon.name} · ${t('set_addon_enabled')}`,
		onChange: async (on) => {
			const cfg = ensureAddonCfg(activeAddon.id);
			cfg.enabled = on;
			await onSave(true);
			curioExtensions.emitChange();
			rerender();
		},
	});

	// ── 2. Curio-Owned Linked Spaces Builder (Mountable Inside Addon Sub-Tabs) ──
	const renderLinkedSpacesInto = (targetParent: HTMLElement) => {
		const linkGroup = targetParent.createDiv('bc-trakt-group');
		const linkRow = createTraktRow({
			parent: linkGroup,
			icon: 'layers',
			activeIcon: linkedIds.length > 0,
			title: t('set_addon_linked_spaces'),
			desc: t('set_addon_linked_spaces_desc'),
			withSubpanel: true,
		});
		linkRow.ctrl.createSpan({
			text: t('set_addon_linked_count', { count: formatLocaleNumber(linkedIds.length) }),
			cls: 'bc-set-pill bc-mono',
		});

		const chipsWrap = linkRow.subpanel!.createDiv('bc-addon-space-chips');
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

		const rawCfg = settings.addonConfig?.[activeAddon.id];
		const isPinned =
			typeof rawCfg?.pinToArchiveBar === 'boolean'
				? rawCfg.pinToArchiveBar
				: Boolean(activeAddon.defaultPinToArchiveBar);
		const pinRow = createTraktRow({
			parent: linkGroup,
			icon: 'pin',
			activeIcon: isPinned,
			title: t('set_addon_pin_archive'),
			desc: t('set_addon_pin_archive_desc'),
		});
		createEditorialToggle({
			parent: pinRow.ctrl,
			checked: isPinned,
			ariaLabel: `${activeAddon.name} · ${t('set_addon_pin_archive')}`,
			onChange: async (on) => {
				const cfg = ensureAddonCfg(activeAddon.id);
				cfg.pinToArchiveBar = on;
				await onSave(true);
				curioExtensions.emitChange();
				rerender();
			},
		});
	};

	// Fallback host sits above bodyHost only when the addon does not claim mountLinkedSpaces
	const fallbackLinkedHost = sec.createDiv('bc-addon-linked-fallback');
	let linkedSpacesClaimed = false;

	// ── 3. Open Airy Addon-Provided Settings Canvas (Zero Nested Card Trap!) ──
	const bodyHost = sec.createDiv('bc-addon-settings-body');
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
				mountLinkedSpaces: (target) => {
					linkedSpacesClaimed = true;
					renderLinkedSpacesInto(target);
				},
			});
			if (typeof cleanup === 'function') addonSettingsCleanup = cleanup;
		} catch (err) {
			console.error(`[Curio] Addon "${activeAddon.id}" settings failed:`, err);
			bodyHost.createDiv({ text: t('addon_unavailable'), cls: 'bc-mono' });
		}
	} else {
		const noSetGroup = bodyHost.createDiv('bc-trakt-group bc-trakt-group-pad');
		const noSet = noSetGroup.createDiv({ text: t('set_addon_no_settings'), cls: 'bc-mono' });
		noSet.classList.add('bc-s-12');
	}

	if (!linkedSpacesClaimed) {
		renderLinkedSpacesInto(fallbackLinkedHost);
	} else {
		fallbackLinkedHost.remove();
		bodyHost.dataset.linkedClaimed = 'true';
	}

	renderAvailableAddonsSection(sec, activeAddon.id);

	return addonSettingsCleanup;
}
