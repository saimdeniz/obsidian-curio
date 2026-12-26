import { Notice, normalizePath, type App } from 'obsidian';
import { t } from '../i18n';
import { DEFAULT_MEDIA_FOLDER, sanitizeMediaFolder } from './backupUtils';

const ALLOWED_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg']);

/** Resolves the target Vault folder for locally uploaded Curio profile/banner images. */
export function resolveDefaultMediaFolder(app: App, configured?: string): string {
	if (configured !== undefined && configured.trim().length > 0) {
		const safeCustom = sanitizeMediaFolder(configured);
		return safeCustom ? normalizePath(safeCustom) : DEFAULT_MEDIA_FOLDER;
	}
	const vaultCfg = (app.vault as { getConfig?: (k: string) => unknown }).getConfig?.('attachmentFolderPath');
	if (typeof vaultCfg === 'string') {
		const withoutDotSlash = vaultCfg.trim().replace(/^\.\/+/, '');
		const safeVault = sanitizeMediaFolder(withoutDotSlash);
		if (safeVault) return normalizePath(safeVault);
	}
	return DEFAULT_MEDIA_FOLDER;
}

async function ensureFolderRecursive(app: App, folderPath: string): Promise<void> {
	const parts = normalizePath(folderPath).split('/').filter(Boolean);
	let cur = '';
	for (const part of parts) {
		cur = cur ? `${cur}/${part}` : part;
		if (!app.vault.getAbstractFileByPath(cur)) {
			try {
				await app.vault.createFolder(cur);
			} catch {
				// Ignore race if folder already exists
			}
		}
	}
}

export interface LocalImageUploadOptions {
	app: App;
	folder: string;
	prefix: string;
	onUploaded: (vaultPath: string) => void | Promise<void>;
}

/** Opens a native image picker and saves the chosen file cleanly inside the user's Obsidian Vault. */
export function openLocalImageUploader(opts: LocalImageUploadOptions): void {
	const { app, folder, prefix, onUploaded } = opts;
	const input = createEl('input', {
		type: 'file',
		attr: { accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml' },
	});

	input.addEventListener('change', () => {
		const file = input.files?.[0];
		if (!file) return;
		const rawExt = (file.name.split('.').pop() ?? 'png').toLowerCase();
		const ext = ALLOWED_EXTS.has(rawExt) ? rawExt : 'png';
		const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '') || 'media';
		const targetFolder = resolveDefaultMediaFolder(app, folder);
		const fileName = `${safePrefix}-${Date.now().toString(36)}.${ext}`;
		const targetPath = normalizePath(`${targetFolder}/${fileName}`);

		void (async () => {
			try {
				const buf = await file.arrayBuffer();
				await ensureFolderRecursive(app, targetFolder);
				await app.vault.createBinary(targetPath, buf);
				await onUploaded(targetPath);
				new Notice(t('set_media_uploaded', { path: targetPath }), 2400);
			} catch (err) {
				console.error('[Curio] Local media upload failed:', err);
				new Notice(t('set_media_upload_err'), 3000);
			}
		})();
	});

	input.click();
}
