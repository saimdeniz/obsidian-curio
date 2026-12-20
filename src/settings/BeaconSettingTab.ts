import {
	App,
	Notice,
	PluginSettingTab,
	Setting,
	requireApiVersion,
	type SettingDefinitionItem,
	type SettingGroupItem,
} from 'obsidian';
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
 * Native Obsidian Settings tab:
 * Implements the declarative `getSettingDefinitions()` API for Obsidian 1.13+
 * (enabling Settings Search indexing) while keeping a `display()` fallback
 * for Obsidian versions down to `minAppVersion` (1.7.0).
 */
export class BeaconSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: BeaconPlugin) {
		super(app, plugin);
	}

	private refreshTab(): void {
		if (requireApiVersion('1.13.0')) {
			this.update();
		} else {
			this.renderLegacy();
		}
	}

	private describeSpace(sp: BeaconPlugin['settings']['spaces'][number]): string {
		const count = this.plugin.spaceIndex.getBaseRecords(sp).length;
		const src = sp.source.mode === 'property'
			? `${sp.source.propertyKey ?? ''}=${sp.source.propertyValue ?? ''}`
			: (sp.source.value || '—');
		const modeLabel = sp.source.mode === 'folder'
			? t('set_source_folder')
			: sp.source.mode === 'tag'
			? t('set_source_tag')
			: t('set_source_property');
		return `${modeLabel}: ${src} · ${t('notes_count', { count })}`;
	}

	override getControlValue(key: string): unknown {
		const settings = this.plugin.settings;
		if (key === 'locale') return settings.locale;
		if (key === 'themeMode') return settings.themeMode;
		if (key === 'hideViewHeader') return settings.hideViewHeader ?? true;
		return undefined;
	}

	override async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings;
		if (key === 'locale') {
			settings.locale = value as LocaleCode;
			setLocale(settings.locale);
			await this.plugin.saveSettings(true);
			this.refreshTab();
			return;
		}
		if (key === 'themeMode') {
			settings.themeMode = value as ThemeMode;
			this.plugin.refreshLiveTheme();
			await this.plugin.saveSettings(false);
			return;
		}
		if (key === 'hideViewHeader') {
			settings.hideViewHeader = Boolean(value);
			this.plugin.refreshLiveTheme();
			await this.plugin.saveSettings(false);
		}
	}

	override getSettingDefinitions(): SettingDefinitionItem[] {
		const settings = this.plugin.settings;
		const localeOptions: Record<string, string> = {};
		for (const loc of AVAILABLE_LOCALES) {
			localeOptions[loc.code] = loc.nativeName;
		}

		const spaceItems: SettingGroupItem[] = !settings.spaces.length
			? [
				{
					id: 'empty-spaces',
					name: t('set_no_spaces'),
					desc: t('set_select_space'),
					render: (setting) => {
						setting.addButton((btn) =>
							btn
								.setButtonText(t('set_new_space'))
								.onClick(() => {
									closeObsidianSettings(this.app);
									void this.plugin.openStudio('settings');
								}),
						);
					},
				},
			]
			: settings.spaces.map((sp) => ({
				id: `space-${sp.id}`,
				name: sp.name,
				desc: this.describeSpace(sp),
				render: (setting) => {
					setting.addButton((btn) =>
						btn
							.setButtonText(t('set_open_space'))
							.onClick(() => {
								settings.activeSpaceId = sp.id;
								closeObsidianSettings(this.app);
								void this.plugin.openStudio('dashboard');
							}),
					);
				},
			}));

		const notify = (message: string) => { new Notice(message); };

		return [
			{
				id: 'open-studio',
				name: t('set_studio_banner_title'),
				desc: t('set_studio_banner_desc'),
				render: (setting) => {
					setting.addButton((btn) =>
						btn
							.setButtonText(t('set_open_studio'))
							.setCta()
							.onClick(() => {
								closeObsidianSettings(this.app);
								void this.plugin.openStudio('settings');
							}),
					);
				},
			},
			{
				type: 'group',
				id: 'appearance',
				heading: t('set_tab_appearance'),
				items: [
					{
						id: 'locale',
						name: t('set_language'),
						control: {
							type: 'dropdown',
							key: 'locale',
							options: localeOptions,
						},
					},
					{
						id: 'themeMode',
						name: t('set_theme_mode'),
						control: {
							type: 'dropdown',
							key: 'themeMode',
							options: {
								system: t('set_theme_system'),
								dark: t('set_theme_dark'),
								light: t('set_theme_light'),
							},
						},
					},
					{
						id: 'hideViewHeader',
						name: t('set_hide_view_header'),
						desc: t('set_hide_view_header_desc'),
						control: {
							type: 'toggle',
							key: 'hideViewHeader',
							defaultValue: true,
						},
					},
				],
			},
			{
				type: 'group',
				id: 'spaces',
				heading: t('set_spaces_heading'),
				items: spaceItems,
			},
			{
				type: 'group',
				id: 'backup',
				heading: t('set_backup'),
				items: [
					{
						id: 'backup-actions',
						name: t('set_backup'),
						desc: t('set_backup_desc'),
						render: (setting) => {
							setting
								.addButton((btn) =>
									btn
										.setButtonText(t('set_export_json'))
										.onClick(async () => {
											await exportSettingsToClipboard(settings, notify);
										}),
								)
								.addButton((btn) =>
									btn
										.setButtonText(t('set_import_json'))
										.onClick(async () => {
											await importSettingsFromClipboard({
												settings,
												spaceIndex: this.plugin.spaceIndex,
												onSave: (full) => this.plugin.saveSettings(full),
												onImported: () => this.refreshTab(),
												onNotice: notify,
											});
										}),
								);
						},
					},
				],
			},
		];
	}

	display(): void {
		this.renderLegacy();
	}

	private renderLegacy(): void {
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
					this.renderLegacy();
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
				new Setting(containerEl)
					.setName(sp.name)
					.setDesc(this.describeSpace(sp))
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
						onImported: () => this.renderLegacy(),
						onNotice: notify,
					});
				}),
			);
	}
}
