import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type BeaconPlugin from '../main';
import type { LocaleCode, ThemeMode } from '../types';
import { AVAILABLE_LOCALES, setLocale, t } from '../i18n';
import { exportSettingsToClipboard, importSettingsFromClipboard } from './backupUtils';

interface ObsidianAppWithSetting {
	setting?: { close?: () => void };
}

function closeObsidianSettings(app: App): void {
	(app as ObsidianAppWithSetting).setting?.close?.();
}

/**
 * Native Obsidian Settings tab (Seçenek A):
 * Uses 100% standard Obsidian `Setting` controls so it blends naturally with every
 * Obsidian theme, while bridging directly into Beacon Studio's visual `Settings` view.
 */
export class BeaconSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: BeaconPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const settings = this.plugin.settings;
		containerEl.empty();

		new Setting(containerEl)
			.setName(t('set_studio_banner_title'))
			.setDesc(t('set_studio_banner_desc'))
			.addButton(btn => btn
				.setButtonText(t('set_open_studio'))
				.setCta()
				.onClick(() => {
					closeObsidianSettings(this.app);
					void this.plugin.openStudio('settings');
				}),
			);

		new Setting(containerEl).setName(t('set_tab_appearance')).setHeading();

		new Setting(containerEl)
			.setName(t('set_language'))
			.addDropdown(dd => {
				for (const loc of AVAILABLE_LOCALES) dd.addOption(loc.code, loc.nativeName);
				dd.setValue(settings.locale);
				dd.onChange(async (val) => {
					settings.locale = val as LocaleCode;
					setLocale(settings.locale);
					await this.plugin.saveSettings(true);
					this.display();
				});
			});

		new Setting(containerEl)
			.setName(t('set_theme_mode'))
			.addDropdown(dd => {
				dd.addOption('system', t('set_theme_system'));
				dd.addOption('dark', t('set_theme_dark'));
				dd.addOption('light', t('set_theme_light'));
				dd.setValue(settings.themeMode);
				dd.onChange(async (val) => {
					settings.themeMode = val as ThemeMode;
					this.plugin.refreshLiveTheme();
					await this.plugin.saveSettings(false);
				});
			});

		new Setting(containerEl)
			.setName(t('set_hide_view_header'))
			.setDesc(t('set_hide_view_header_desc'))
			.addToggle(tg => {
				tg.setValue(settings.hideViewHeader ?? true);
				tg.onChange(async (val) => {
					settings.hideViewHeader = val;
					this.plugin.refreshLiveTheme();
					await this.plugin.saveSettings(false);
				});
			});

		new Setting(containerEl).setName(t('set_spaces_heading')).setHeading();

		if (!settings.spaces.length) {
			new Setting(containerEl)
				.setName(t('set_no_spaces'))
				.setDesc(t('set_select_space'))
				.addButton(btn => btn
					.setButtonText(t('set_new_space'))
					.onClick(() => {
						closeObsidianSettings(this.app);
						void this.plugin.openStudio('settings');
					}),
				);
		} else {
			for (const sp of settings.spaces) {
				const count = this.plugin.spaceIndex.getBaseRecords(sp).length;
				const src = sp.source.mode === 'property'
					? `${sp.source.propertyKey ?? ''}=${sp.source.propertyValue ?? ''}`
					: (sp.source.value || '—');
				const modeLabel = sp.source.mode === 'folder'
					? t('set_source_folder')
					: sp.source.mode === 'tag'
					? t('set_source_tag')
					: t('set_source_property');
				new Setting(containerEl)
					.setName(sp.name)
					.setDesc(`${modeLabel}: ${src} · ${t('notes_count', { count })}`)
					.addButton(btn => btn
						.setButtonText(t('set_open_space'))
						.onClick(() => {
							settings.activeSpaceId = sp.id;
							closeObsidianSettings(this.app);
							void this.plugin.openStudio('dashboard');
						}),
					);
			}
		}

		new Setting(containerEl).setName(t('set_backup')).setHeading();

		const notify = (message: string) => { new Notice(message); };

		new Setting(containerEl)
			.setName(t('set_backup'))
			.setDesc(t('set_backup_desc'))
			.addButton(btn => btn
				.setButtonText(t('set_export_json'))
				.onClick(async () => {
					await exportSettingsToClipboard(settings, notify);
				}),
			)
			.addButton(btn => btn
				.setButtonText(t('set_import_json'))
				.onClick(async () => {
					await importSettingsFromClipboard({
						settings,
						spaceIndex: this.plugin.spaceIndex,
						onSave: (full) => this.plugin.saveSettings(full),
						onImported: () => this.display(),
						onNotice: notify,
					});
				}),
			);
	}
}
