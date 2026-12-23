import { TFile, type App } from 'obsidian';
import type { CurioSettings, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import type { CurioActiveSelection } from '../../core/ExtensionRegistry';
import type { RecordsPane } from '../RecordsPane';
import type { CalendarPane } from '../CalendarPane';
import type { NotesPane } from '../NotesPane';
import type { RatingsPane } from '../archive/RatingsPane';
import type { ListsPane } from '../archive/ListsPane';
import type { CollectionPane } from '../archive/CollectionPane';
import { t } from '../../i18n';

export interface StudioSelectionPanes {
	recordsPane?: RecordsPane;
	calendarPane?: CalendarPane;
	collectionPane?: CollectionPane;
	ratingsPane?: RatingsPane;
	listsPane?: ListsPane;
	notesPane?: NotesPane;
}

/**
 * Resolves the currently visible / filtered TFiles for the active Curio Studio leaf,
 * consumed by addons and Quick Actions via `api.getActiveSelection()`.
 */
export function computeStudioActiveSelection(
	app: App,
	settings: CurioSettings,
	spaceIndex: SpaceIndex,
	panes: StudioSelectionPanes,
): CurioActiveSelection | null {
	const space: SpaceConfig | undefined =
		settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];
	if (!space) return null;

	const toFiles = (recs: VaultRecord[]): TFile[] => {
		const seen = new Set<string>();
		const out: TFile[] = [];
		for (const r of recs) {
			if (seen.has(r.filePath)) continue;
			seen.add(r.filePath);
			const af = app.vault.getAbstractFileByPath(r.filePath);
			if (af instanceof TFile) out.push(af);
		}
		return out;
	};

	const view = settings.activeView;
	if (view === 'records') {
		const sel = panes.recordsPane?.getActiveSelection(space);
		if (sel) {
			return {
				label: sel.label,
				source: 'library',
				spaceId: space.id,
				spaceName: space.name,
				files: toFiles(sel.records),
			};
		}
	} else if (view === 'calendar') {
		const sel = panes.calendarPane?.getActiveSelection(space);
		if (sel) {
			return {
				label: sel.label,
				source: sel.source,
				spaceId: space.id,
				spaceName: space.name,
				files: toFiles(sel.records),
			};
		}
	} else if (view === 'collection') {
		const sel = panes.collectionPane?.getActiveSelection(space);
		if (sel) {
			return {
				label: sel.label,
				source: sel.source,
				spaceId: space.id,
				spaceName: space.name,
				files: toFiles(sel.records),
			};
		}
	} else if (view === 'ratings') {
		const sel = panes.ratingsPane?.getActiveSelection(space);
		if (sel) {
			return {
				label: sel.label,
				source: sel.source,
				spaceId: space.id,
				spaceName: space.name,
				files: toFiles(sel.records),
			};
		}
	} else if (view === 'lists') {
		const sel = panes.listsPane?.getActiveSelection(space);
		if (sel) {
			return {
				label: sel.label,
				source: sel.source,
				spaceId: space.id,
				spaceName: space.name,
				files: toFiles(sel.records),
			};
		}
	} else if (view === 'notes') {
		const sel = panes.notesPane?.getActiveSelection(space);
		if (sel) {
			return {
				label: sel.label,
				source: sel.source,
				spaceId: space.id,
				spaceName: space.name,
				files: toFiles(sel.records),
			};
		}
	}

	const allRecords = spaceIndex.getBaseRecords(space);
	return {
		label: `${space.name} · ${t('rec_view_all')}`,
		source: 'space',
		spaceId: space.id,
		spaceName: space.name,
		files: toFiles(allRecords),
	};
}
