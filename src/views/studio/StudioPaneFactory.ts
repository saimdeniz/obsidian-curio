import type { App } from 'obsidian';
import type { CurioSettings, DrilldownFilter, FilterOperator, SpaceConfig, StudioViewMode, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { SettingsRenderer, type SettingsTabId } from '../../settings/SettingsRenderer';
import { RecordsPane } from '../RecordsPane';
import { CalendarPane } from '../CalendarPane';
import { DiaryPane } from '../DiaryPane';
import { NotesPane } from '../NotesPane';
import { TagsPane } from '../TagsPane';
import { RatingsPane } from '../archive/RatingsPane';
import { AwardsPane } from '../archive/AwardsPane';
import { ListsPane } from '../archive/ListsPane';
import { ActivityPane } from '../archive/ActivityPane';
import { CollectionPane } from '../archive/CollectionPane';

export interface StudioPersistentPanes {
	recordsPane?: RecordsPane;
	calendarPane?: CalendarPane;
	diaryPane?: DiaryPane;
	notesPane?: NotesPane;
	tagsPane?: TagsPane;
	ratingsPane?: RatingsPane;
	awardsPane?: AwardsPane;
	listsPane?: ListsPane;
	activityPane?: ActivityPane;
	collectionPane?: CollectionPane;
	settingsRenderer?: SettingsRenderer;
}

export interface EnsurePersistentPanesParams {
	app: App;
	root: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (full?: boolean) => Promise<void>;
	onSaveSettingsAndBump: (full?: boolean) => Promise<void>;
	onLiveThemeChange: () => void;
	onNavigateTo: (spaceId: string, view: StudioViewMode) => void;
	onOpenInspector: (
		space: SpaceConfig,
		records: VaultRecord[],
		filePath: string,
		opts?: { onPickAnother?: () => void },
	) => void;
	onDrillToRecords: (
		spaceId: string,
		field: string,
		value: string | null,
		isEmptyCheck?: boolean,
		operator?: FilterOperator,
	) => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
	onOpenSettingsTab: (tab?: SettingsTabId) => void;
	onSubNavChanged: () => void;
}

/**
 * Instantiates or refreshes callbacks for all persistent Studio panes owned by a CurioStudioView leaf.
 */
export function ensureStudioPersistentPanes(
	panes: StudioPersistentPanes,
	params: EnsurePersistentPanesParams,
): void {
	const {
		app,
		root,
		settings,
		spaceIndex,
		onSave,
		onSaveSettingsAndBump,
		onLiveThemeChange,
		onNavigateTo,
		onOpenInspector,
		onDrillToRecords,
		onDrillRulesToRecords,
		onOpenSettingsTab,
		onSubNavChanged,
	} = params;

	const openFile = (filePath: string) => { void app.workspace.openLinkText(filePath, '', true); };
	const closeSettings = () => onNavigateTo(settings.activeSpaceId, 'home');

	if (!panes.recordsPane) {
		panes.recordsPane = new RecordsPane({
			app,
			studioRoot: root,
			settings,
			spaceIndex,
			onSave,
			onOpenSettings: () => onNavigateTo(settings.activeSpaceId, 'settings'),
			onOpenInspector,
		});
	} else {
		panes.recordsPane.updateCallbacks({ studioRoot: root, settings, onOpenInspector });
	}

	if (!panes.calendarPane) {
		panes.calendarPane = new CalendarPane({
			app,
			settings,
			spaceIndex,
			onSave,
			onOpenSettings: () => onNavigateTo(settings.activeSpaceId, 'settings'),
			onOpenInspector,
			onDrillToRecords: (spaceId, field, value) => onDrillToRecords(spaceId, field, value, false),
		});
	} else {
		panes.calendarPane.updateCallbacks({
			app,
			settings,
			onOpenInspector,
			onDrillToRecords: (spaceId, field, value) => onDrillToRecords(spaceId, field, value, false),
		});
	}

	if (!panes.diaryPane) {
		panes.diaryPane = new DiaryPane({
			settings,
			spaceIndex,
			onSave,
			onOpenSettings: () => onNavigateTo(settings.activeSpaceId, 'settings'),
			onOpenFile: openFile,
			onOpenInspector,
		});
	} else {
		panes.diaryPane.updateCallbacks({ settings, onSave, onOpenFile: openFile, onOpenInspector });
	}

	if (!panes.notesPane) {
		panes.notesPane = new NotesPane({
			app,
			settings,
			spaceIndex,
			onSave,
			onOpenSettings: () => onOpenSettingsTab('spaces'),
			onOpenFile: (filePath, heading) => {
				const target = heading ? `${filePath}#${heading}` : filePath;
				void app.workspace.openLinkText(target, '', true);
			},
			onOpenInspector,
		});
	} else {
		panes.notesPane.updateCallbacks({ settings, onSave, onOpenInspector });
	}

	if (!panes.tagsPane) {
		panes.tagsPane = new TagsPane({
			settings,
			spaceIndex,
			onSave,
			onOpenSettings: () => onOpenSettingsTab('spaces'),
			onDrillToRecords,
		});
	} else {
		panes.tagsPane.updateCallbacks({ settings, onSave, onDrillToRecords });
	}

	if (!panes.ratingsPane) {
		panes.ratingsPane = new RatingsPane({
			settings,
			spaceIndex,
			onSave,
			onOpenInspector,
			onOpenSettings: () => onOpenSettingsTab('spaces'),
		});
	} else {
		panes.ratingsPane.updateCallbacks({ settings, onSave, onOpenInspector });
	}

	if (!panes.awardsPane) {
		panes.awardsPane = new AwardsPane({
			studioRoot: root,
			settings,
			spaceIndex,
			onSave,
			onOpenInspector,
			onSubNavChanged,
		});
	} else {
		panes.awardsPane.updateCallbacks({ studioRoot: root, settings, onSave, onOpenInspector, onSubNavChanged });
	}

	if (!panes.listsPane) {
		panes.listsPane = new ListsPane({
			studioRoot: root,
			settings,
			spaceIndex,
			onSave,
			onOpenInspector,
			onSubNavChanged,
		});
	} else {
		panes.listsPane.updateCallbacks({ studioRoot: root, settings, onSave, onOpenInspector, onSubNavChanged });
	}

	if (!panes.activityPane) {
		panes.activityPane = new ActivityPane({
			app,
			settings,
			spaceIndex,
			onOpenInspector,
		});
	} else {
		panes.activityPane.updateCallbacks({ app, settings, onOpenInspector });
	}

	if (!panes.collectionPane) {
		panes.collectionPane = new CollectionPane({
			app,
			settings,
			spaceIndex,
			ratingsPane: panes.ratingsPane,
			listsPane: panes.listsPane,
			notesPane: panes.notesPane,
			tagsPane: panes.tagsPane,
			onSave,
			onOpenInspector,
			onSubNavChanged,
		});
	} else {
		panes.collectionPane.updateCallbacks({
			app,
			settings,
			ratingsPane: panes.ratingsPane,
			listsPane: panes.listsPane,
			notesPane: panes.notesPane,
			tagsPane: panes.tagsPane,
			onSave,
			onOpenInspector,
			onSubNavChanged,
		});
	}

	if (!panes.settingsRenderer) {
		panes.settingsRenderer = new SettingsRenderer({
			app,
			settings,
			spaceIndex,
			isEmbeddedInStudio: true,
			onSave: onSaveSettingsAndBump,
			onLiveThemeChange,
			onCloseSettings: closeSettings,
			onDrillRulesToRecords,
		});
	} else {
		panes.settingsRenderer.updateCallbacks({
			settings,
			onSave: onSaveSettingsAndBump,
			onLiveThemeChange,
			onCloseSettings: closeSettings,
			onDrillRulesToRecords,
		});
	}
}
