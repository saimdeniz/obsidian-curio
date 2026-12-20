import type { App } from 'obsidian';
import type { BeaconSettings, SavedBaseView, SpaceConfig } from '../types';
import { DEFAULT_BACKGROUND } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { applyStudioTheme } from '../core/ColorEngine';
import { setButtonContent } from '../ui/primitives';
import { t } from '../i18n';
import { renderSpacesTab, type SpaceSubTabId } from './SpacesTab';
import { renderAppearanceTab } from './AppearanceTab';
import { renderProfileTab } from './ProfileTab';
import { renderAddonsTab } from './AddonsTab';
import { renderBackupTab } from './BackupTab';

export function uid(prefix = 'id'): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultBaseView(name: string, coverRole = ''): SavedBaseView {
	return {
		id: uid('view'),
		name,
		layout: 'cards',
		cardSize: 180,
		imageProperty: coverRole,
		imageFit: 'cover',
		aspectRatio: 1.35,
		sorts: [],
		filters: { logic: 'and', rules: [] },
		visibleProperties: [],
		summaries: {},
	};
}

export function createEmptySpace(name: string): SpaceConfig {
	return {
		id: uid('sp'),
		name,
		source: { mode: 'folder', value: '' },
		roles: {},
		features: {
			calendarEnabled: true,
			diaryEnabled: false,
			diaryShowInProgress: true,
			diaryStartDate: undefined,
			diaryEndDate: undefined,
			diaryDisplayFields: [],
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [createDefaultBaseView(t('rec_view_all'))],
	};
}

export type SettingsTabId = 'spaces' | 'profile' | 'appearance' | 'addons' | 'backup';

export interface SettingsHostCallbacks {
	app: App;
	settings: BeaconSettings;
	spaceIndex: SpaceIndex;
	isEmbeddedInStudio: boolean;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onLiveThemeChange?: () => void;
	onCloseSettings?: () => void;
}

/**
 * Thin Editorial Settings shell mounted in Beacon Studio (`⚙`).
 * Delegates tab rendering cleanly to `SpacesTab`, `AppearanceTab`, and `BackupTab`.
 */
export class SettingsRenderer {
	private activeTab: SettingsTabId = 'spaces';
	private editingSpaceId: string | null = null;
	private editingAddonId: string | null = null;
	private addonSettingsCleanup: (() => void) | null = null;
	private spaceSubTab: SpaceSubTabId = 'general';
	private activeBgTone: 'A' | 'B' = 'A';
	private profilePreviewMode: 'expanded' | 'slim' = 'expanded';

	constructor(private cb: SettingsHostCallbacks) {
		this.editingSpaceId = cb.settings.spaces[0]?.id ?? null;
	}

	updateCallbacks(partial: Partial<SettingsHostCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	setActiveTab(tab: SettingsTabId, addonId?: string): void {
		this.activeTab = tab;
		if (addonId) this.editingAddonId = addonId;
	}

	private runAddonCleanup(): void {
		if (this.addonSettingsCleanup) {
			try { this.addonSettingsCleanup(); } catch { /* ignore */ }
			this.addonSettingsCleanup = null;
		}
	}

	render(container: HTMLElement): void {
		this.runAddonCleanup();
		const { app, settings, spaceIndex, isEmbeddedInStudio, onSave } = this.cb;
		if (!settings.background) settings.background = { ...DEFAULT_BACKGROUND };

		const scroller = container.closest<HTMLElement>('.bc-workspace') ?? container;
		const prevScroll = scroller.scrollTop;
		container.empty();

		const root = isEmbeddedInStudio
			? container.createDiv('bc-settings-wrap')
			: container.createDiv('beacon-root bc-settings-tab-host');

		const applySelfTheme = () => {
			if (!isEmbeddedInStudio) {
				applyStudioTheme(root, settings.themeMode, settings.accentHex, settings.background);
			}
			this.cb.onLiveThemeChange?.();
		};

		if (!isEmbeddedInStudio) {
			applyStudioTheme(root, settings.themeMode, settings.accentHex, settings.background);
		}
		const wrap = isEmbeddedInStudio ? root : root.createDiv('bc-settings-wrap');

		// Top Settings Sub-Navigation Tabs
		const tabBar = wrap.createDiv('bc-settings-tabs');
		const tabList = tabBar.createDiv('bc-settings-tab-list');

		const tabs: { id: SettingsTabId; label: string }[] = [
			{ id: 'spaces',     label: t('set_tab_spaces') },
			{ id: 'profile',    label: t('set_tab_profile') },
			{ id: 'appearance', label: t('set_tab_appearance') },
			{ id: 'addons',     label: t('set_tab_addons') },
			{ id: 'backup',     label: t('set_tab_backup') },
		];

		for (const tb of tabs) {
			const btn = tabList.createEl('button', { type: 'button', text: tb.label, cls: 'bc-settings-tab' });
			btn.dataset.active = String(this.activeTab === tb.id);
			btn.onclick = () => { this.activeTab = tb.id; this.render(container); };
		}

		if (isEmbeddedInStudio && this.cb.onCloseSettings) {
			const backBtn = tabBar.createEl('button', { type: 'button', cls: 'bc-btn' });
			setButtonContent(backBtn, 'arrow-left', t('set_back'), 13);
			backBtn.classList.add('bc-s-22');
			backBtn.onclick = () => this.cb.onCloseSettings?.();
		}

		const rerenderLocal = () => {
			if (!container.isConnected) return;
			this.render(container);
		};

		if (this.activeTab === 'spaces') {
			renderSpacesTab({
				parent: wrap,
				app,
				settings,
				spaceIndex,
				editingSpaceId: this.editingSpaceId,
				activeSubTab: this.spaceSubTab,
				onSelectSubTab: (tab) => { this.spaceSubTab = tab; },
				onSelectSpace: (id) => { this.editingSpaceId = id; },
				rerender: rerenderLocal,
				onSave,
			});
		} else if (this.activeTab === 'profile') {
			renderProfileTab({
				parent: wrap,
				app,
				settings,
				spaceIndex,
				previewMode: this.profilePreviewMode,
				onSelectPreviewMode: (mode) => { this.profilePreviewMode = mode; },
				onSave,
				rerender: rerenderLocal,
			});
		} else if (this.activeTab === 'appearance') {
			renderAppearanceTab({
				parent: wrap,
				settings,
				activeBgTone: this.activeBgTone,
				onSelectBgTone: (tone) => { this.activeBgTone = tone; },
				applyLiveTheme: applySelfTheme,
				rerender: rerenderLocal,
				onSave,
			});
		} else if (this.activeTab === 'addons') {
			this.addonSettingsCleanup = renderAddonsTab({
				parent: wrap,
				settings,
				spaceIndex,
				editingAddonId: this.editingAddonId,
				onSelectAddon: (id) => { this.editingAddonId = id; },
				rerender: rerenderLocal,
				onSave,
			});
		} else {
			renderBackupTab({ parent: wrap, settings, spaceIndex, rerender: rerenderLocal, onSave });
		}

		if (prevScroll > 0) scroller.scrollTop = prevScroll;
	}
}
