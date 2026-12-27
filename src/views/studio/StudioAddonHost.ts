import type {
	CurioSettings,
	DrilldownFilter,
	FilterOperator,
	SpaceConfig,
	StudioViewMode,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	curioExtensions,
	type CurioSpaceViewContext,
	type CurioSpaceViewExtension,
} from '../../core/ExtensionRegistry';
import { DashboardPane } from '../DashboardPane';

export interface StudioAddonHostCallbacks {
	getSettings: () => CurioSettings;
	getStudioRoot: () => HTMLElement | null;
	getSpaceIndex: () => SpaceIndex;
	getAddonHeaderActionsHost: () => HTMLElement | null;
	onSave: (full?: boolean) => Promise<void>;
	onNavigateTo: (spaceId: string, view: StudioViewMode) => void;
	onDrillToRecords: (
		spaceId: string,
		field: string,
		value: string | null,
		isEmptyCheck?: boolean,
		operator?: FilterOperator,
	) => void;
	onDrillRulesToRecords: (spaceId: string, filter: DrilldownFilter) => void;
	onOpenAddonView: (addonViewId: string, params?: Record<string, string>, filter?: DrilldownFilter | null) => void;
	onOpenAddonSettings: (addonId?: string) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onRefreshStudio: () => void;
	onPushAddonNavState: (params: Record<string, string>) => void;
}

/**
 * Owns active Addon Space View state, teardown lifecycles, and SpaceViewContext assembly
 * for a single CurioStudioView leaf.
 */
export class StudioAddonHost {
	activeAddonViewId: string | null = null;
	addonViewParams: Record<string, string> | undefined;
	addonDrilldownFilter: DrilldownFilter | null = null;
	private addonCleanup: (() => void) | null = null;
	private addonHeaderCleanup: (() => void) | null = null;

	constructor(private cb: StudioAddonHostCallbacks) {}

	setAddonCleanup(fn: (() => void) | null): void {
		this.addonCleanup = fn;
	}

	setAddonHeaderCleanup(fn: (() => void) | null): void {
		this.addonHeaderCleanup = fn;
	}

	cleanupHeader(): void {
		if (this.addonHeaderCleanup) {
			try { this.addonHeaderCleanup(); } catch { /* ignore addon header teardown error */ }
			this.addonHeaderCleanup = null;
		}
		this.cb.getAddonHeaderActionsHost()?.empty();
	}

	cleanupAll(): void {
		if (this.addonCleanup) {
			try { this.addonCleanup(); } catch { /* ignore addon teardown error */ }
			this.addonCleanup = null;
		}
		this.cleanupHeader();
	}

	resolveTargetSpace(addonViewId: string): SpaceConfig | null {
		const ext = curioExtensions.getSpaceViewById(addonViewId);
		if (!ext || !curioExtensions.isAddonEnabled(ext.addonId)) return null;
		const s = this.cb.getSettings();
		const spaceIndex = this.cb.getSpaceIndex();
		let targetSpace = s.spaces.find(sp => sp.id === s.activeSpaceId) ?? null;
		if (
			!targetSpace ||
			!curioExtensions.isAddonActiveForSpace(
				ext.addonId,
				targetSpace,
				spaceIndex.getBaseRecords(targetSpace),
				ext.matchesSpace,
			)
		) {
			targetSpace = s.spaces.find(sp =>
				curioExtensions.isAddonActiveForSpace(
					ext.addonId,
					sp,
					spaceIndex.getBaseRecords(sp),
					ext.matchesSpace,
				),
			) ?? targetSpace;
		}
		return targetSpace;
	}

	resolveActiveAddonView(
		activeSpace: SpaceConfig | null,
		container: HTMLElement,
	): { ext: CurioSpaceViewExtension; ctx: CurioSpaceViewContext } | null {
		const studioRoot = this.cb.getStudioRoot();
		if (!activeSpace || !studioRoot) return null;
		const ext = curioExtensions.getSpaceViewById(this.activeAddonViewId);
		if (!ext) return null;
		const spaceIndex = this.cb.getSpaceIndex();
		const recs = spaceIndex.getBaseRecords(activeSpace);
		if (!curioExtensions.isAddonActiveForSpace(ext.addonId, activeSpace, recs, ext.matchesSpace)) {
			return null;
		}
		const schema = spaceIndex.getSchema(activeSpace);
		return {
			ext,
			ctx: {
				container,
				studioRoot,
				space: activeSpace,
				records: recs,
				schema,
				ui: curioExtensions.sharedUI,
				params: this.addonViewParams,
				drilldownFilter: this.addonDrilldownFilter,
				onClearDrilldown: () => {
					this.addonDrilldownFilter = null;
				},
				onOpenInspector: (filePath: string, poolPaths?: string[]) => {
					let pool = recs;
					if (poolPaths?.length) {
						const recMap = new Map<string, VaultRecord>(recs.map(r => [r.filePath, r]));
						pool = poolPaths
							.map(p => recMap.get(p))
							.filter((r): r is VaultRecord => Boolean(r));
					}
					this.cb.onOpenInspector(activeSpace, pool.length ? pool : recs, filePath);
				},
				onNavigateView: (v: StudioViewMode) => this.cb.onNavigateTo(activeSpace.id, v),
				onOpenAddonSettings: (addonId?: string) => this.cb.onOpenAddonSettings(addonId ?? ext.addonId),
				onRefreshStudio: () => this.cb.onRefreshStudio(),
				onPushNavState: (params: Record<string, string>) => this.cb.onPushAddonNavState(params),
				renderStatsTab: (targetContainer: HTMLElement, dashboardTabId: string) => {
					const s = this.cb.getSettings();
					const pane = new DashboardPane({
						studioRoot: this.cb.getStudioRoot() ?? targetContainer,
						settings: s,
						spaceIndex,
						editMode: false,
						statsOverviewActive: false,
						onToggleEdit: () => undefined,
						onSave: (full?: boolean) => this.cb.onSave(full),
						onSwitchSpace: (spaceId) => this.cb.onNavigateTo(spaceId, 'addon'),
						onOpenSettings: () => this.cb.onOpenAddonSettings(ext.addonId),
						onDrillToRecords: (spaceId, field, value, isEmptyCheck, operator) =>
							this.cb.onDrillToRecords(spaceId, field, value, isEmptyCheck, operator),
						onDrillRulesToRecords: (spaceId, filter) => this.cb.onDrillRulesToRecords(spaceId, filter),
						onDrillToAddonView: (addonViewId, filter) => this.cb.onOpenAddonView(addonViewId, undefined, filter),
						onOpenInspector: (sp, rList, fp) => this.cb.onOpenInspector(sp, rList, fp),
					});
					return pane.renderEmbeddedTab(targetContainer, activeSpace.id, dashboardTabId);
				},
			},
		};
	}
}
