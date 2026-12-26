import { Notice } from 'obsidian';
import type { CurioSettings } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { downloadJsonFile, pickJsonFileText } from '../core/ExportUtils';
import { formatLocaleNumber, setLocale, t } from '../i18n';
import { createIcon, setButtonContent } from '../ui/primitives';
import { exportSettingsToClipboard, importSettingsFromClipboard, sanitizeImportedSettings } from './backupUtils';
import { createSettingsContextBar, createTraktRow, createTraktSectionHead } from './SettingsRenderer';

export interface BackupTabParams {
	parent: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/**
 * Settings -> Backup & Restore (Trakt Calm Grouped Row-List):
 * - Flat hairline-divided Snapshot Overview strip
 * - Backup File (.json) flat action rows
 * - Quick Clipboard Transfer flat action rows
 * - Vault-safe guarantee strip
 */
export function renderBackupTab(params: BackupTabParams): void {
	const { parent, settings, spaceIndex, rerender, onSave } = params;

	const sec = parent.createDiv('bc-settings-section');

	// Live snapshot stats
	const totalSpaces = settings.spaces.length;
	let totalWidgets = 0;
	let totalViews = 0;
	for (const sp of settings.spaces) {
		const tabWidgets = (sp.dashboardTabs ?? []).reduce((sum, tab) => sum + (tab.widgets?.length ?? 0), 0);
		totalWidgets += (tabWidgets || (sp.widgets?.length ?? 0))
			+ (sp.homeWidgets?.length ?? 0)
			+ (sp.profileWidgets?.length ?? 0);
		totalViews += sp.baseViews?.length ?? 0;
	}
	const hasProfileMedia = Boolean(settings.profile?.avatarPath || settings.profile?.bannerPath);
	const themeSummary = settings.background?.mode === 'gradient'
		? t('set_bg_gradient')
		: settings.background?.mode === 'solid'
			? t('set_bg_solid')
			: t(
				settings.themeMode === 'light'
					? 'set_theme_light'
					: settings.themeMode === 'system'
						? 'set_theme_system'
						: 'set_theme_dark',
			);

	const downloadBackup = () => {
		const today = new Date().toISOString().slice(0, 10);
		downloadJsonFile(`curio-backup-${today}.json`, settings);
	};

	// Unified 40px Context Pill Bar (Option A) + Quick Download CTA
	const backupMeta = `${formatLocaleNumber(totalSpaces)} ${t('set_tab_spaces').toLowerCase()} · ${t('tpl_widget_count', { count: formatLocaleNumber(totalWidgets) })} · ${t('prop_schema_label')} v${settings.schemaVersion}`;
	const ctxBar = createSettingsContextBar({
		parent: sec,
		icon: 'save',
		title: t('set_tab_backup'),
		meta: backupMeta,
	});
	const topDlBtn = ctxBar.right.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-accent bc-mono bc-space-new-btn',
	});
	setButtonContent(topDlBtn, 'download', t('set_backup_download'), 13);
	topDlBtn.onclick = downloadBackup;

	// ── Group 1: Snapshot Summary Strip (Zero Nested Boxes) ─────────────────
	createTraktSectionHead(sec, t('set_backup_snapshot'), t('set_backup_snapshot_desc'));
	const snapGroup = sec.createDiv('bc-trakt-group');
	const snapGrid = snapGroup.createDiv('bc-snap-strip');
	const snapItems = [
		{ k: t('set_tab_spaces'), v: formatLocaleNumber(totalSpaces), s: t('bak_snap_spaces_sub') },
		{ k: t('add_widget').replace(/^\+\s*/, ''), v: formatLocaleNumber(totalWidgets), s: t('bak_snap_widgets_sub') },
		{ k: t('set_backup_snap_views'), v: formatLocaleNumber(totalViews), s: t('bak_snap_views_sub') },
		{ k: t('set_tab_profile'), v: settings.profile?.displayName || t('bak_snap_explorer_sub'), s: hasProfileMedia ? t('bak_snap_profile_sub') : t('bak_snap_profile_id_sub') },
		{ k: t('set_backup_snap_theme'), v: themeSummary, s: t('bak_snap_theme_sub') },
	];
	for (const it of snapItems) {
		const cell = snapGrid.createDiv('bc-snap-cell');
		cell.createSpan({ text: it.k, cls: 'bc-snap-k' });
		cell.createSpan({ text: it.v, cls: 'bc-snap-v' });
		cell.createSpan({ text: it.s, cls: 'bc-snap-s' });
	}

	const notify = (message: string) => { new Notice(message); };

	// ── Group 2: Backup File (.json) ────────────────────────────────────────
	const { right: fileHeadR } = createTraktSectionHead(sec, t('set_backup_file_title'), t('set_backup_file_desc'));
	fileHeadR.createSpan({ text: t('set_backup_recommended'), cls: 'bc-set-pill' });

	const fileGroup = sec.createDiv('bc-trakt-group');
	fileGroup.dataset.setAnchor = 'bak-file';

	const dlRow = createTraktRow({
		parent: fileGroup,
		icon: 'download',
		activeIcon: true,
		title: t('set_backup_download'),
		desc: t('set_backup_file_body'),
	});
	const dlBtn = dlRow.ctrl.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
	setButtonContent(dlBtn, 'download', t('set_backup_download'), 13);
	dlBtn.onclick = downloadBackup;

	const ulRow = createTraktRow({
		parent: fileGroup,
		icon: 'upload',
		title: t('set_backup_upload'),
		desc: t('set_backup_sub'),
	});
	const ulBtn = ulRow.ctrl.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(ulBtn, 'upload', t('set_backup_upload'), 13);
	ulBtn.onclick = async () => {
		const raw = await pickJsonFileText();
		if (raw === null) return;
		let clean: CurioSettings;
		try {
			clean = sanitizeImportedSettings(raw);
		} catch {
			notify(t('set_import_error'));
			return;
		}
		Object.assign(settings, clean);
		setLocale(settings.locale);
		spaceIndex.invalidate();
		await onSave(true);
		notify(t('set_imported'));
		rerender();
	};

	// ── Group 3: Quick Clipboard Transfer ───────────────────────────────────
	createTraktSectionHead(sec, t('set_backup_clip_title'), t('set_backup_clip_desc'));
	const clipGroup = sec.createDiv('bc-trakt-group');

	const expRow = createTraktRow({
		parent: clipGroup,
		icon: 'copy',
		title: t('set_export_json'),
		desc: t('set_backup_clip_body'),
	});
	const expBtn = expRow.ctrl.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(expBtn, 'copy', t('set_export_json'), 13);
	expBtn.onclick = async () => {
		await exportSettingsToClipboard(settings, notify);
	};

	const impRow = createTraktRow({
		parent: clipGroup,
		icon: 'clipboard',
		title: t('set_import_json'),
		desc: t('set_backup_desc'),
	});
	const impBtn = impRow.ctrl.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(impBtn, 'clipboard', t('set_import_json'), 13);
	impBtn.onclick = async () => {
		await importSettingsFromClipboard({
			settings,
			spaceIndex,
			onSave,
			onImported: rerender,
			onNotice: notify,
		});
	};

	// Footer Safety Notice
	const safety = sec.createDiv('bc-set-safety');
	const safetyLeft = safety.createDiv('bc-s-18');
	createIcon(safetyLeft, 'shield', 14);
	safetyLeft.createSpan({ text: t('set_backup_safety') });
	safety.createSpan({ text: t('bak_local_state_meta'), cls: 'bc-mono bc-u-faint-xxs' });
}
