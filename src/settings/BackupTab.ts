import { Notice } from 'obsidian';
import type { CurioSettings } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { downloadJsonFile, pickJsonFileText } from '../core/ExportUtils';
import { formatLocaleNumber, setLocale, t } from '../i18n';
import { createIcon, setButtonContent } from '../ui/primitives';
import { exportSettingsToClipboard, importSettingsFromClipboard, sanitizeImportedSettings } from './backupUtils';

export interface BackupTabParams {
	parent: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/**
 * Settings -> Backup & Restore tab (Unified Settings Studio v2):
 * Card 1: Live Included-in-Snapshot overview
 * Row 2: Dedicated 2-col File (.json) vs Quick Clipboard Transfer cards
 * Footer: Vault-safe guarantee strip
 */
export function renderBackupTab(params: BackupTabParams): void {
	const { parent, settings, spaceIndex, rerender, onSave } = params;

	const sec = parent.createDiv('bc-settings-section');

	// Page Header
	const head = sec.createDiv('bc-settings-head');
	const headLeft = head.createDiv('bc-settings-head-left');
	const h2 = headLeft.createDiv({ text: t('set_backup'), cls: 'bc-display' });
	h2.classList.add('bc-u-page-title');
	headLeft.createDiv({ text: t('set_backup_sub'), cls: 'bc-settings-sub' });

	const badge = head.createSpan({ cls: 'bc-set-pill bc-set-pill-green' });
	badge.setText(`● ${t('set_backup_lossless_badge')} v${settings.schemaVersion}`);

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

	// ── Card 1: Archive Snapshot Summary ────────────────────────────────────
	const snapCard = sec.createDiv('bc-set-card');
	const snapHead = snapCard.createDiv('bc-set-card-head');
	const snapGrp = snapHead.createDiv('bc-set-card-title-group');
	snapGrp.createDiv({ text: t('set_backup_snapshot'), cls: 'bc-set-card-title' });
	snapGrp.createDiv({ text: t('set_backup_snapshot_desc'), cls: 'bc-set-card-desc' });

	const snapBody = snapCard.createDiv('bc-set-card-body');
	const snapGrid = snapBody.createDiv('bc-snap-grid');
	const snapItems = [
		{ k: t('set_tab_spaces'), v: formatLocaleNumber(totalSpaces), s: t('bak_snap_spaces_sub') },
		{ k: t('add_widget').replace(/^\+\s*/, ''), v: formatLocaleNumber(totalWidgets), s: t('bak_snap_widgets_sub') },
		{ k: t('set_backup_snap_views'), v: formatLocaleNumber(totalViews), s: t('bak_snap_views_sub') },
		{ k: t('set_tab_profile'), v: settings.profile?.displayName || t('bak_snap_explorer_sub'), s: hasProfileMedia ? t('bak_snap_profile_sub') : t('bak_snap_profile_id_sub') },
		{ k: t('set_backup_snap_theme'), v: themeSummary, s: t('bak_snap_theme_sub') },
	];
	for (const it of snapItems) {
		const tile = snapGrid.createDiv('bc-snap-tile');
		tile.createSpan({ text: it.k, cls: 'bc-snap-k' });
		tile.createSpan({ text: it.v, cls: 'bc-snap-v' });
		tile.createSpan({ text: it.s, cls: 'bc-snap-s' });
	}

	// ── Row 2: File (.json) vs Clipboard Cards ──────────────────────────────
	const actionGrid = sec.createDiv('bc-field-grid-2');
	const notify = (message: string) => { new Notice(message); };

	// Left Card: Backup File (.json)
	const fileCard = actionGrid.createDiv('bc-set-card');
	const fileHead = fileCard.createDiv('bc-set-card-head');
	const fileGrp = fileHead.createDiv('bc-set-card-title-group');
	fileGrp.createDiv({ text: t('set_backup_file_title'), cls: 'bc-set-card-title' });
	fileGrp.createDiv({ text: t('set_backup_file_desc'), cls: 'bc-set-card-desc' });
	fileHead.createSpan({ text: t('set_backup_recommended'), cls: 'bc-set-pill' });

	const fileBody = fileCard.createDiv('bc-set-card-body');
	const fileDesc = fileBody.createDiv({ text: t('set_backup_file_body') });
	fileDesc.classList.add('bc-s-16');

	const fileBtns = fileBody.createDiv();
	fileBtns.classList.add('bc-s-17');

	const dlBtn = fileBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
	setButtonContent(dlBtn, 'download', t('set_backup_download'), 13);
	dlBtn.onclick = () => {
		const today = new Date().toISOString().slice(0, 10);
		downloadJsonFile(`curio-backup-${today}.json`, settings);
	};

	const ulBtn = fileBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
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

	// Right Card: Quick Clipboard Transfer
	const clipCard = actionGrid.createDiv('bc-set-card');
	const clipHead = clipCard.createDiv('bc-set-card-head');
	const clipGrp = clipHead.createDiv('bc-set-card-title-group');
	clipGrp.createDiv({ text: t('set_backup_clip_title'), cls: 'bc-set-card-title' });
	clipGrp.createDiv({ text: t('set_backup_clip_desc'), cls: 'bc-set-card-desc' });

	const clipBody = clipCard.createDiv('bc-set-card-body');
	const clipDesc = clipBody.createDiv({ text: t('set_backup_clip_body') });
	clipDesc.classList.add('bc-s-16');

	const clipBtns = clipBody.createDiv();
	clipBtns.classList.add('bc-s-17');

	const expBtn = clipBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	setButtonContent(expBtn, 'copy', t('set_export_json'), 13);
	expBtn.onclick = async () => {
		await exportSettingsToClipboard(settings, notify);
	};

	const impBtn = clipBtns.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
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
	const safetyLeft = safety.createDiv();
	safetyLeft.classList.add('bc-s-18');
	createIcon(safetyLeft, 'shield', 14);
	safetyLeft.createSpan({ text: t('set_backup_safety') });
	const metaRight = safety.createSpan({ text: t('bak_local_state_meta'), cls: 'bc-mono' });
	metaRight.classList.add('bc-u-faint-xxs');
}
