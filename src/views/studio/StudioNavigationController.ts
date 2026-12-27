import type {
	CurioSettings,
	DrilldownFilter,
	FilterOperator,
	SpaceConfig,
	StudioViewMode,
} from '../../types';
import { closeAllPopovers } from '../../ui/primitives';

export interface NavSubState {
	collectionSub?: string;
	listId?: string | null;
	awardsYear?: string | null;
	dashboardTabId?: string;
	statsOverviewMode?: boolean;
	addonViewId?: string | null;
	addonViewParams?: Record<string, string>;
}

export interface NavSnapshot {
	spaceId: string;
	view: StudioViewMode;
	drillFilter: DrilldownFilter | null;
	subState?: NavSubState;
}

export type DrilldownTarget =
	| DrilldownFilter
	| { field: string; value: string | null; isEmptyCheck?: boolean; operator?: FilterOperator };

export interface StudioNavigationHost {
	getSettings: () => CurioSettings;
	getDrilldownFilter: () => DrilldownFilter | null;
	getSubState?: () => NavSubState | undefined;
	applyDrilldownTarget: (target: DrilldownTarget) => void;
	restoreDrilldownFilter: (filter: DrilldownFilter | null) => void;
	restoreSubState?: (sub?: NavSubState) => void;
	onExitEditModeIfUnsupported: (view: StudioViewMode) => void;
	onCommitNavigation: () => void;
}

/**
 * Returns true if the given Studio view supports Layout Edit Mode.
 */
export function viewSupportsEditMode(view: StudioViewMode): boolean {
	return view === 'dashboard' || view === 'profile_stats' || view === 'home' || view === 'profile';
}

/**
 * Normalizes `settings.activeSpaceId` and `settings.activeView` against currently
 * configured spaces and enabled per-space feature flags, returning the active Space.
 */
export function resolveValidStudioState(settings: CurioSettings): SpaceConfig | null {
	if (settings.spaces.length > 0) {
		if (!settings.spaces.some(s => s.id === settings.activeSpaceId)) {
			settings.activeSpaceId = settings.spaces[0].id;
		}
	} else {
		settings.activeSpaceId = '';
	}

	const activeSpace = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? null;

	// Normalize legacy duplicate Stats view ID into single unified 'dashboard'
	if (settings.activeView === 'profile_stats') {
		settings.activeView = 'dashboard';
	}

	if (settings.spaces.length === 0) {
		if (settings.activeView !== 'settings') {
			settings.activeView = 'dashboard';
		}
	} else {
		if (settings.activeView === 'diary' && (!activeSpace || !activeSpace.features.diaryEnabled)) {
			settings.activeView = 'home';
		}
		if (settings.activeView === 'notes' && (!activeSpace || !activeSpace.features.notesEnabled)) {
			settings.activeView = 'home';
		}
		if (settings.activeView === 'calendar' && activeSpace && !activeSpace.features.calendarEnabled) {
			settings.activeView = 'home';
		}
		if (settings.activeView === 'tags' && activeSpace && activeSpace.features.tagsEnabled === false) {
			settings.activeView = 'home';
		}
		if (settings.activeView === 'ratings' && activeSpace && activeSpace.features.ratingsEnabled === false) {
			settings.activeView = 'profile';
		}
		if (settings.activeView === 'awards' && activeSpace && activeSpace.features.awardsEnabled === false) {
			settings.activeView = 'profile';
		}
		if (settings.activeView === 'lists' && activeSpace && activeSpace.features.listsEnabled === false) {
			settings.activeView = 'profile';
		}
		if (settings.activeView === 'activity' && activeSpace && activeSpace.features.activityEnabled === false) {
			settings.activeView = 'profile';
		}
	}

	return activeSpace;
}

/**
 * Manages in-Studio Back/Forward history stack and drilldown routing between panes.
 */
export class StudioNavigationController {
	private history: NavSnapshot[] = [];
	private historyIdx = -1;
	private readonly maxEntries = 40;

	constructor(private host: StudioNavigationHost) {}

	canGoBack(): boolean {
		return this.historyIdx > 0;
	}

	canGoForward(): boolean {
		return this.historyIdx < this.history.length - 1;
	}

	pushSnapshot(): void {
		const s = this.host.getSettings();
		const snap: NavSnapshot = {
			spaceId: s.activeSpaceId,
			view: s.activeView,
			drillFilter: s.activeView === 'records' ? this.host.getDrilldownFilter() : null,
			subState: this.host.getSubState?.(),
		};
		const cur = this.history[this.historyIdx];
		if (
			cur &&
			cur.spaceId === snap.spaceId &&
			cur.view === snap.view &&
			JSON.stringify(cur.drillFilter) === JSON.stringify(snap.drillFilter) &&
			JSON.stringify(cur.subState ?? null) === JSON.stringify(snap.subState ?? null)
		) {
			return;
		}
		this.history = this.history.slice(0, this.historyIdx + 1);
		this.history.push(snap);
		if (this.history.length > this.maxEntries) this.history.shift();
		this.historyIdx = this.history.length - 1;
	}

	navigateTo(spaceId: string, view: StudioViewMode, drillFilter?: DrilldownTarget): void {
		closeAllPopovers();
		const normalizedView: StudioViewMode = view === 'profile_stats' ? 'dashboard' : view;
		const settings = this.host.getSettings();
		settings.activeSpaceId = spaceId;
		settings.activeView = normalizedView;
		this.host.onExitEditModeIfUnsupported(normalizedView);

		if (drillFilter) {
			this.host.applyDrilldownTarget(drillFilter);
		}

		this.pushSnapshot();
		this.host.onCommitNavigation();
	}

	drillToRecords(
		spaceId: string,
		field: string,
		value: string | null,
		isEmptyCheck = false,
		operator: FilterOperator = 'is',
	): void {
		this.navigateTo(spaceId, 'records', { field, value, isEmptyCheck, operator });
	}

	drillRulesToRecords(spaceId: string, filter: DrilldownFilter): void {
		this.navigateTo(spaceId, 'records', filter);
	}

	goBack(): boolean {
		if (this.historyIdx <= 0) return false;
		this.historyIdx--;
		this.applyEntry(this.history[this.historyIdx]);
		return true;
	}

	goForward(): boolean {
		if (this.historyIdx >= this.history.length - 1) return false;
		this.historyIdx++;
		this.applyEntry(this.history[this.historyIdx]);
		return true;
	}

	private applyEntry(snap: NavSnapshot): void {
		const settings = this.host.getSettings();
		settings.activeSpaceId = snap.spaceId;
		settings.activeView = snap.view;
		this.host.onExitEditModeIfUnsupported(snap.view);
		this.host.restoreDrilldownFilter(snap.drillFilter);
		this.host.restoreSubState?.(snap.subState);
		this.host.onCommitNavigation();
	}
}
