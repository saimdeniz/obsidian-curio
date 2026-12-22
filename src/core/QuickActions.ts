import { MarkdownView, Notice, TFile, type App, type WorkspaceLeaf } from 'obsidian';
import type { SpaceQuickAction } from '../types';
import { t } from '../i18n';

export interface ObsidianCommandSummary {
	id: string;
	name: string;
	/** True when command uses editorCallback/editorCheckCallback (strictly requires an open Markdown editor). */
	requiresEditor?: boolean;
	/** True when command uses checkCallback/editorCallback/editorCheckCallback (context-sensitive). */
	isConditional?: boolean;
}

interface RawObsidianCommand {
	id: string;
	name: string;
	callback?: () => unknown;
	checkCallback?: (checking: boolean) => boolean | void;
	editorCallback?: (...args: unknown[]) => unknown;
	editorCheckCallback?: (checking: boolean, ...args: unknown[]) => boolean | void;
}

interface InternalCommandRegistry {
	commands?: Record<string, RawObsidianCommand>;
	listCommands?: () => RawObsidianCommand[];
	executeCommandById?: (id: string) => boolean;
}

function getCommandRegistry(app: App): InternalCommandRegistry | null {
	const reg = (app as unknown as { commands?: InternalCommandRegistry }).commands;
	return reg ?? null;
}

/**
 * Lists ALL registered Obsidian commands (including context-sensitive `checkCallback` and
 * `editorCallback` note-level commands that `listCommands()` hides when no Markdown editor is focused).
 */
export function listObsidianCommands(app: App): ObsidianCommandSummary[] {
	const reg = getCommandRegistry(app);
	if (!reg) return [];
	const fromMap = reg.commands && typeof reg.commands === 'object'
		? Object.values(reg.commands)
		: [];
	const raw = fromMap.length > 0
		? fromMap
		: (typeof reg.listCommands === 'function' ? reg.listCommands() : []);
	return raw
		.filter((c): c is RawObsidianCommand => Boolean(c?.id && c?.name))
		.map(c => {
			const requiresEditor = Boolean(c.editorCallback || c.editorCheckCallback);
			const isConditional = requiresEditor || Boolean(c.checkCallback);
			return { id: c.id, name: c.name, requiresEditor, isConditional };
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** Resolves the live display name for a command ID (falls back to commandId if plugin is unloaded). */
export function resolveCommandName(app: App, commandId: string): string {
	const reg = getCommandRegistry(app);
	const found = reg?.commands?.[commandId]?.name;
	if (found) return found;
	const listed = listObsidianCommands(app).find(c => c.id === commandId);
	return listed?.name ?? commandId;
}

function findExistingLeafForFile(app: App, file: TFile): WorkspaceLeaf | null {
	const leaves = app.workspace.getLeavesOfType('markdown');
	for (const leaf of leaves) {
		const view = leaf.view;
		if (view instanceof MarkdownView && view.file?.path === file.path) {
			return leaf;
		}
	}
	return null;
}

/**
 * Executes a user-configured SpaceQuickAction via Obsidian's command registry.
 * For Side Inspector note-level commands, optionally opens/focuses the target note first when `openNoteFirst` is true.
 */
export async function executeSpaceQuickAction(
	app: App,
	action: SpaceQuickAction,
	opts?: { file?: TFile | null; onAfterRun?: () => void },
): Promise<boolean> {
	const reg = getCommandRegistry(app);
	if (!reg || typeof reg.executeCommandById !== 'function') return false;

	const exists = Boolean(reg.commands?.[action.commandId]) ||
		listObsidianCommands(app).some(c => c.id === action.commandId);
	if (!exists) {
		new Notice(t('qa_cmd_missing', { id: action.label || action.commandId }));
		return false;
	}

	if (action.openNoteFirst && opts?.file) {
		const existing = findExistingLeafForFile(app, opts.file);
		const leaf = existing ?? app.workspace.getLeaf('tab');
		if (!existing) {
			await leaf.openFile(opts.file, { active: true });
		}
		app.workspace.setActiveLeaf(leaf, { focus: true });
		await new Promise<void>(resolve => window.setTimeout(resolve, 80));
	}

	const ok = reg.executeCommandById(action.commandId);
	if (!ok && !action.openNoteFirst && opts?.file) {
		new Notice(t('qa_cmd_needs_note'));
	}
	if (opts?.onAfterRun) {
		window.setTimeout(() => opts.onAfterRun?.(), 350);
	}
	return ok;
}
