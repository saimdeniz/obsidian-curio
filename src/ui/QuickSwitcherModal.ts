import { FuzzySuggestModal, type App, type FuzzyMatch } from 'obsidian';
import type { CurioSettings, SpaceConfig, StudioViewMode, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { safeStr } from '../core/utils';
import { t } from '../i18n';

const MAX_TOTAL_QUICK_SWITCHER_RECORDS = 1500;

export interface QuickJumpTarget {
	label: string;
	spaceId: string;
	view: StudioViewMode;
	dashboardTabId?: string;
	baseViewId?: string;
	recordFilePath?: string;
	badgeText?: string;
	badgeCls?: string;
}

/**
 * Obsidian FuzzySuggestModal for instant keyboard jumping across ALL Curio Spaces,
 * Home, Profile, Dashboard sub-tabs, Saved Base Views, Records, Calendar, History, Notes, Shelves,
 * and records across every configured Space.
 */
export class CurioQuickSwitcherModal extends FuzzySuggestModal<QuickJumpTarget> {
	private recordsBySpace = new Map<string, { space: SpaceConfig; records: VaultRecord[] }>();

	constructor(
		app: App,
		private settings: CurioSettings,
		private onPick: (target: QuickJumpTarget) => void,
		private spaceIndex?: SpaceIndex,
		private onOpenRecord?: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void,
	) {
		super(app);
		this.setPlaceholder(t('qs_all_spaces_hint'));
	}

	getItems(): QuickJumpTarget[] {
		const items: QuickJumpTarget[] = [];
		this.recordsBySpace.clear();

		if (this.settings.spaces.length > 1) {
			const targetSpId = this.settings.spaces.find(s => s.id === this.settings.activeSpaceId)?.id ?? this.settings.spaces[0].id;
			items.push({
				label: `${t('nav_dashboard')} · ${t('ov_tab_label')}`,
				spaceId: targetSpId,
				view: 'dashboard',
				dashboardTabId: '__overview__',
			});
		}

		for (const sp of this.settings.spaces) {
			items.push({ label: `${sp.name} · ${t('nav_home')}`, spaceId: sp.id, view: 'home' });
			items.push({ label: `${sp.name} · ${t('nav_profile')}`, spaceId: sp.id, view: 'profile' });
			items.push({ label: `${sp.name} · ${t('nav_dashboard')}`, spaceId: sp.id, view: 'dashboard' });
			if (sp.dashboardTabs && sp.dashboardTabs.length > 1) {
				for (const tb of sp.dashboardTabs) {
					items.push({
						label: `${sp.name} · ${t('nav_dashboard')} / ${tb.name}`,
						spaceId: sp.id,
						view: 'dashboard',
						dashboardTabId: tb.id,
					});
				}
			}
			items.push({ label: `${sp.name} · ${t('nav_records')}`, spaceId: sp.id, view: 'records' });
			if (sp.baseViews && sp.baseViews.length > 0) {
				for (const bv of sp.baseViews) {
					items.push({
						label: `${sp.name} · ${bv.name}`,
						spaceId: sp.id,
						view: 'records',
						baseViewId: bv.id,
						badgeText: t('qs_base_view_badge'),
						badgeCls: 'bc-qs-view-badge',
					});
				}
			}
			if (sp.features.calendarEnabled) {
				items.push({ label: `${sp.name} · ${t('nav_calendar')}`, spaceId: sp.id, view: 'calendar' });
			}
			if (sp.features.diaryEnabled) {
				items.push({ label: `${sp.name} · ${t('nav_diary')}`, spaceId: sp.id, view: 'diary' });
			}
			if (sp.features.notesEnabled) {
				items.push({ label: `${sp.name} · ${t('nav_notes')}`, spaceId: sp.id, view: 'notes' });
			}
			if (sp.features.tagsEnabled !== false) {
				items.push({ label: `${sp.name} · ${t('nav_tags')}`, spaceId: sp.id, view: 'tags' });
			}
		}

		items.push({ label: t('nav_settings'), spaceId: this.settings.activeSpaceId, view: 'settings' });

		// Index records across ALL Spaces (active Space first) for 1-keystroke Side Inspector jump
		if (this.spaceIndex && this.settings.spaces.length > 0) {
			const orderedSpaces = [...this.settings.spaces].sort((a, b) => {
				if (a.id === this.settings.activeSpaceId) return -1;
				if (b.id === this.settings.activeSpaceId) return 1;
				return 0;
			});
			const perSpaceCap = Math.max(200, Math.floor(MAX_TOTAL_QUICK_SWITCHER_RECORDS / orderedSpaces.length));
			let totalAdded = 0;

			for (const sp of orderedSpaces) {
				if (totalAdded >= MAX_TOTAL_QUICK_SWITCHER_RECORDS) break;
				const base = this.spaceIndex.getBaseRecords(sp);
				const sorted = [...base].sort((a, b) => {
					const ma = safeStr(a.fileFields['file.mtime']);
					const mb = safeStr(b.fileFields['file.mtime']);
					return mb.localeCompare(ma) || a.title.localeCompare(b.title);
				});
				this.recordsBySpace.set(sp.id, { space: sp, records: sorted });
				const sliceLen = Math.min(perSpaceCap, MAX_TOTAL_QUICK_SWITCHER_RECORDS - totalAdded);
				for (const rec of sorted.slice(0, sliceLen)) {
					items.push({
						label: rec.title,
						spaceId: sp.id,
						view: 'records',
						recordFilePath: rec.filePath,
						badgeText: sp.name,
						badgeCls: 'bc-qs-space-badge',
					});
					totalAdded++;
				}
			}
		}

		return items;
	}

	getItemText(item: QuickJumpTarget): string {
		return item.badgeText ? `${item.label} ${item.badgeText}` : item.label;
	}

	renderSuggestion(match: FuzzyMatch<QuickJumpTarget>, el: HTMLElement): void {
		const item = match.item;
		el.classList.add('bc-s-48');
		const titleSpan = el.createSpan({ text: item.label });
		titleSpan.classList.add('bc-u-ellipsis');
		if (item.badgeText && item.badgeCls) {
			el.createSpan({ text: item.badgeText, cls: item.badgeCls });
		}
	}

	onChooseItem(item: QuickJumpTarget): void {
		if (item.recordFilePath) {
			const entry = this.recordsBySpace.get(item.spaceId);
			if (entry && this.onOpenRecord) {
				this.onOpenRecord(entry.space, entry.records, item.recordFilePath);
			} else {
				void this.app.workspace.openLinkText(item.recordFilePath, '', true);
			}
			return;
		}
		this.onPick(item);
	}
}
