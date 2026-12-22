import type { App } from 'obsidian';
import type {
	CurioSettings,
	DrilldownFilter,
	FilterOperator,
	PropertyDescriptor,
	SpaceConfig,
	StudioViewMode,
	VaultRecord,
	WidgetConfig,
} from '../types';
import { DEFAULT_PROFILE } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { renderWidgetGridSection } from '../widgets/WidgetGridSection';
import { openWidgetBuilderModal } from '../ui/WidgetBuilderModal';
import { createIcon } from '../ui/primitives';
import { t } from '../i18n';
import { resolveSpacePosterStyle } from './calendar/CalendarHelpers';
import { pickSmartCategoryField } from './home/HomeHelpers';
import { renderProfileAllTimeHero, renderProfileShowcaseModules } from './profile/ProfileShowcaseSections';
import {
	createNewProfileShelf,
	ensureProfileShelves,
	MAX_PROFILE_SHELVES,
	renderProfileShelvesSection,
} from './profile/ProfileShelvesSection';

export interface ProfilePaneCallbacks {
	app: App;
	studioRoot: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	editMode: boolean;
	onToggleEdit: (edit: boolean) => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenList?: (listId?: string) => void;
	onOpenProfileSettings: () => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
}

function wUid(): string {
	return `pw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function ensureProfileWidgets(space: SpaceConfig, schema: PropertyDescriptor[]): WidgetConfig[] {
	if (space.profileWidgets) return space.profileWidgets;

	const smartCat = space.profileCategoryField ?? pickSmartCategoryField(schema, space.roles.coverImage);
	const ratingField = space.features.diaryRatingField
		?? schema.find(p => p.kind === 'note' && p.type === 'number' && /personalRating|rating|score|star/i.test(p.key))?.key;

	const seeded: WidgetConfig[] = [];
	if (ratingField) {
		seeded.push({
			id: wUid(),
			type: 'score_dist',
			title: `${t('wtype_score_dist')} · ${ratingField}`,
			field: ratingField,
			span: smartCat ? 6 : 12,
			chartStyle: 'bar-vertical',
			showSummary: true,
		});
	}
	if (smartCat) {
		seeded.push({
			id: wUid(),
			type: 'distribution',
			title: `${t('wtype_distribution')} · ${smartCat}`,
			field: smartCat,
			span: ratingField ? 6 : 12,
			chartStyle: 'donut',
			topN: 6,
		});
	}
	space.profileWidgets = seeded;
	return seeded;
}

/**
 * Personal Archive Profile Overview (WeTrakr Visual Flow):
 * 1. Full-Bleed Atmospheric Hero + Time-Range Switcher + 2-Col Latest Highlights Ribbon
 * 2. Customizable Poster Shelves (In Progress, Favorites, Property Match, Saved Lists, Recently Logged)
 * 3. WeTrakr Showcase Modules (#1 Spotlight, 3-Col Breakdowns, Habits & Ratings)
 * 4. Shared 12-Column Stats Widget Grid (Full WidgetBuilderModal)
 */
export class ProfilePane {
	constructor(private cb: ProfilePaneCallbacks) {}

	render(container: HTMLElement): void {
		const { studioRoot, settings, spaceIndex, editMode } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];
		if (!space) return;

		const records = spaceIndex.getBaseRecords(space);
		const schema = spaceIndex.getSchema(space);
		const profileWidgets = ensureProfileWidgets(space, schema);
		const shelves = ensureProfileShelves(space);
		const posterStyle = resolveSpacePosterStyle(space);
		const profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}) };
		const wrap = container.createDiv('bc-profile-stream');

		const saveAndRerender = async (fullRefresh = false) => {
			await this.cb.onSave(fullRefresh);
			if (container.isConnected) {
				container.empty();
				this.render(container);
			}
		};

		const now = new Date();
		const curYear = now.getUTCFullYear();
		const curMonth = now.getUTCMonth() + 1;

		// ── 0. Full-Bleed Atmospheric Hero + Time-Range Switcher & Latest Highlights Ribbon ──
		renderProfileAllTimeHero({
			parent: wrap,
			space,
			records,
			schema,
			spaceIndex,
			bio: profile.bio,
			editMode,
			onSaveAndRerender: () => saveAndRerender(),
			onOpenInspector: this.cb.onOpenInspector,
			onDrillToRecords: this.cb.onDrillToRecords,
		});

		// ── Edit Mode Toolbar ──────────────────────────────────────────────
		if (editMode) {
			const eBar = wrap.createDiv('bc-edit-mode-bar');
			const eLeft = eBar.createDiv('bc-edit-mode-left');
			createIcon(eLeft, 'sliders-horizontal', 14);
			eLeft.createSpan({ text: t('edit_mode_banner'), cls: 'bc-mono' });

			const eRight = eBar.createDiv('bc-edit-mode-right');

			if (shelves.length < MAX_PROFILE_SHELVES) {
				const addShelfBtn = eRight.createEl('button', {
					type: 'button',
					text: t('prof_add_shelf'),
					cls: 'bc-btn',
				});
				addShelfBtn.onclick = () => {
					space.profileShelves = [...shelves, createNewProfileShelf(space, schema)];
					void saveAndRerender();
				};
			}

			const addWidgetBtn = eRight.createEl('button', {
				type: 'button',
				text: t('add_widget'),
				cls: 'bc-btn bc-btn-accent',
			});
			addWidgetBtn.onclick = () => {
				openWidgetBuilderModal({
					studioRoot,
					space,
					records,
					schema,
					year: curYear,
					month: curMonth,
					timeScope: 'library',
					onSave: async (newWidget) => {
						space.profileWidgets = [...(space.profileWidgets ?? []), newWidget];
						await saveAndRerender();
					},
				});
			};

			const doneBtn = eRight.createEl('button', { type: 'button', text: t('edit_done'), cls: 'bc-btn' });
			doneBtn.onclick = () => this.cb.onToggleEdit(false);
		}

		// ── 1. Zero-Hardcoded Customizable Poster Shelves ──
		renderProfileShelvesSection({
			parent: wrap,
			space,
			records,
			schema,
			spaceIndex,
			posterStyle,
			editMode,
			onSaveAndRerender: () => saveAndRerender(),
			onNavigateView: this.cb.onNavigateView,
			onOpenList: this.cb.onOpenList,
			onOpenInspector: this.cb.onOpenInspector,
			onDrillToRecords: this.cb.onDrillToRecords,
			onDrillRulesToRecords: this.cb.onDrillRulesToRecords,
		});

		// ── 2. Zero-Hardcoded WeTrakr Showcase Modules (#1 Spotlight, 3-Col Breakdowns, Habits + Ratings) ──
		renderProfileShowcaseModules({
			parent: wrap,
			space,
			records,
			schema,
			spaceIndex,
			editMode,
			onSaveAndRerender: () => saveAndRerender(),
			onOpenInspector: this.cb.onOpenInspector,
			onDrillToRecords: this.cb.onDrillToRecords,
		});

		// ── 3. Shared 12-Column Stats Widget Grid (Full WidgetBuilderModal) ──
		if (profileWidgets.length > 0) {
			const wHost = wrap.createDiv('bc-home-block');
			renderWidgetGridSection({
				container: wHost,
				studioRoot,
				space,
				widgets: profileWidgets,
				records,
				schema,
				editMode,
				year: curYear,
				month: curMonth,
				timeScope: 'library',
				onWidgetsChanged: async (nextWidgets) => {
					space.profileWidgets = nextWidgets;
					await saveAndRerender();
				},
				onDrillToRecords: this.cb.onDrillToRecords,
				onDrillRulesToRecords: this.cb.onDrillRulesToRecords,
				onOpenInspector: this.cb.onOpenInspector,
			});
		}
	}
}
