import type {
	DrilldownFilter,
	FilterGroup,
	FilterOperator,
	PosterDisplayConfig,
	ProfileShelfConfig,
	ProfileShelfSort,
	ProfileShelfSource,
	PropertyDescriptor,
	SpaceConfig,
	StudioViewMode,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { FormulaEngine } from '../../core/FormulaEngine';
import { QueryEngine } from '../../core/QueryEngine';
import { getSpaceFavorites } from '../../core/FavoritesUtils';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { extractDate, formatDateUTC } from '../../core/DateUtils';
import { appendStarRating, extractRecordRating } from '../../core/RatingUtils';
import { uid } from '../../core/utils';
import { createEditorialDropdown, createIcon } from '../../ui/primitives';
import { t } from '../../i18n';
import { buildDiaryEventStream, parseDiaryRecords } from '../diary/DiaryIndex';

export interface ProfileShelvesContext {
	parent: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	spaceIndex: SpaceIndex;
	posterStyle: PosterDisplayConfig;
	editMode: boolean;
	onSaveAndRerender: () => Promise<void>;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenList?: (listId?: string) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
}

const SHELF_INITIAL_CAP = 6;
const SHELF_MAX_ITEMS = 24;
export const MAX_PROFILE_SHELVES = 6;
const HUE_CYCLE: readonly (1 | 2 | 3 | 4 | 5)[] = [2, 5, 1, 3, 4];

/** Ensures `space.profileShelves` exists (migrating legacy showInProgress / showFavorites flags). */
export function ensureProfileShelves(space: SpaceConfig): ProfileShelfConfig[] {
	if (Array.isArray(space.profileShelves)) return space.profileShelves;
	const seeded: ProfileShelfConfig[] = [];
	if (space.profileShowInProgress !== false) {
		seeded.push({ id: 'shelf-in-progress', source: 'diary_in_progress', accentHue: 2 });
	}
	if (space.profileShowFavorites !== false) {
		seeded.push({ id: 'shelf-favorites', source: 'favorites', accentHue: 5 });
	}
	space.profileShelves = seeded;
	return seeded;
}

/** Creates a sensible default new shelf configuration for "+ Shelf". */
export function createNewProfileShelf(space: SpaceConfig, schema: PropertyDescriptor[]): ProfileShelfConfig {
	const existing = ensureProfileShelves(space);
	const nextHue = HUE_CYCLE[existing.length % HUE_CYCLE.length] ?? 1;
	const coverKey = space.roles.coverImage;
	const catProp = schema.find(
		p => (p.kind === 'note' || p.kind === 'formula') && p.key !== coverKey && (p.type === 'text' || p.type === 'list'),
	);
	if (catProp) {
		return {
			id: uid('pshelf'),
			source: 'property',
			property: catProp.key,
			value: '',
			sort: 'default',
			accentHue: nextHue,
		};
	}
	return {
		id: uid('pshelf'),
		source: 'recent_logged',
		sort: 'date_desc',
		accentHue: nextHue,
	};
}

function collectPropertyValues(
	records: VaultRecord[],
	propKey: string,
	formulas: Record<string, string>,
): { value: string; count: number }[] {
	const counts = new Map<string, number>();
	for (const r of records) {
		const raw = FormulaEngine.getRecordValue(r, propKey, formulas);
		if (raw === null || raw === undefined) continue;
		const items = Array.isArray(raw) ? raw : [raw];
		for (const item of items) {
			if (item === null || item === undefined) continue;
			const str = (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')
				? String(item).trim()
				: '';
			if (!str) continue;
			counts.set(str, (counts.get(str) ?? 0) + 1);
		}
	}
	return Array.from(counts.entries())
		.map(([value, count]) => ({ value, count }))
		.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function getRecordSortDateMs(rec: VaultRecord, space: SpaceConfig): number {
	const keys = [
		space.features.diaryEndDate,
		space.features.diaryStartDate,
		space.roles.primaryDate,
	].filter((k): k is string => Boolean(k));
	for (const k of keys) {
		const d = extractDate(FormulaEngine.getRecordValue(rec, k, space.formulas));
		if (d) return d.getTime();
	}
	const mtime = rec.fileFields['file.mtime'];
	return typeof mtime === 'number' ? mtime : 0;
}

function sortShelfRecords(records: VaultRecord[], sort: ProfileShelfSort | undefined, space: SpaceConfig): VaultRecord[] {
	if (!sort || sort === 'default') return records;
	const copy = [...records];
	if (sort === 'title_asc') {
		copy.sort((a, b) => a.title.localeCompare(b.title));
	} else if (sort === 'rating_desc') {
		copy.sort((a, b) => {
			const ra = extractRecordRating(a, space)?.stars ?? -1;
			const rb = extractRecordRating(b, space)?.stars ?? -1;
			return rb - ra || a.title.localeCompare(b.title);
		});
	} else if (sort === 'date_desc') {
		copy.sort((a, b) => getRecordSortDateMs(b, space) - getRecordSortDateMs(a, space));
	}
	return copy;
}

function getDefaultShelfTitle(shelf: ProfileShelfConfig, space: SpaceConfig): string {
	switch (shelf.source) {
		case 'diary_in_progress':
			return t('home_active_count');
		case 'favorites':
			return t('prof_favorites');
		case 'recent_logged':
			return t('prof_shelf_src_recent');
		case 'list': {
			const lst = (space.lists ?? []).find(l => l.id === shelf.listId);
			return lst?.name || t('prof_shelf_src_list');
		}
		case 'property': {
			if (shelf.value?.trim()) return shelf.value.trim();
			if (shelf.property?.trim()) return shelf.property.trim();
			return t('prof_shelf_src_property');
		}
	}
}

interface ResolvedShelfData {
	records: VaultRecord[];
	dateMap: Map<string, Date>;
}

/**
 * Renders all user-customizable Profile Poster Shelves (100% zero-hardcoded):
 * Supports Diary In Progress, Favorites, Property Match (any frontmatter/formula + value),
 * Saved Lists, and Recently Logged — with custom titles, sort order, reorder, and add/remove in Edit Mode.
 */
export function renderProfileShelvesSection(ctx: ProfileShelvesContext): void {
	const {
		parent, space, records, schema, spaceIndex, posterStyle, editMode,
		onSaveAndRerender, onNavigateView, onOpenList, onOpenInspector, onDrillToRecords, onDrillRulesToRecords,
	} = ctx;

	const shelves = ensureProfileShelves(space);
	if (shelves.length === 0 && !editMode) return;

	// Lazy-computed shared helpers across shelves (zero wasted work when unused)
	let diaryCache: ReturnType<typeof buildDiaryEventStream> | null = null;
	const getDiary = () => {
		if (!diaryCache) {
			const { parsed } = parseDiaryRecords(
				space, records, schema, space.features.diaryStartDate, space.features.diaryEndDate,
			);
			diaryCache = buildDiaryEventStream(parsed, 'both', 'date-desc');
		}
		return diaryCache;
	};

	let recByPath: Map<string, VaultRecord> | null = null;
	const getRecMap = () => {
		if (!recByPath) {
			recByPath = new Map(records.map(r => [r.filePath, r]));
		}
		return recByPath;
	};

	const resolveShelf = (shelf: ProfileShelfConfig): ResolvedShelfData => {
		const dateMap = new Map<string, Date>();
		let matched: VaultRecord[] = [];

		if (shelf.source === 'diary_in_progress') {
			const { inProgress } = getDiary();
			matched = inProgress.map(p => {
				if (p.start) dateMap.set(p.rec.filePath, p.start);
				return p.rec;
			});
		} else if (shelf.source === 'recent_logged') {
			const { events } = getDiary();
			const seen = new Set<string>();
			for (const ev of events) {
				if (seen.has(ev.rec.filePath)) continue;
				seen.add(ev.rec.filePath);
				dateMap.set(ev.rec.filePath, ev.anchorDate);
				matched.push(ev.rec);
			}
		} else if (shelf.source === 'favorites') {
			matched = getSpaceFavorites(space, records);
		} else if (shelf.source === 'list') {
			const lst = (space.lists ?? []).find(l => l.id === shelf.listId);
			if (lst) {
				if (lst.kind === 'dynamic') {
					const fg: FilterGroup = lst.filters ?? { logic: 'and', rules: [] };
					matched = records.filter(r => QueryEngine.matchesGroup(r, fg, space.formulas));
				} else {
					const byPath = getRecMap();
					for (const fp of lst.itemPaths ?? []) {
						const r = byPath.get(fp);
						if (r) matched.push(r);
					}
				}
			}
		} else if (shelf.source === 'property' && shelf.property?.trim()) {
			const prop = shelf.property.trim();
			const val = shelf.value?.trim() ?? '';
			const fg: FilterGroup = {
				logic: 'and',
				rules: [{
					id: 'pshelf-rule',
					property: prop,
					operator: val ? 'contains' : 'not_empty',
					value: val,
				}],
			};
			matched = records.filter(r => QueryEngine.matchesGroup(r, fg, space.formulas));
		}

		return {
			records: sortShelfRecords(matched, shelf.sort, space),
			dateMap,
		};
	};

	const coverKey = space.roles.coverImage;
	const candidateProps = schema.filter(p => (p.kind === 'note' || p.kind === 'formula') && p.key !== coverKey);
	const spaceLists = space.lists ?? [];

	shelves.forEach((shelf, idx) => {
		const { records: shelfRecs, dateMap } = resolveShelf(shelf);

		// In View Mode, hide empty non-favorite shelves cleanly; in Edit Mode, always show so user can configure
		if (!editMode && shelfRecs.length === 0 && shelf.source !== 'favorites') return;

		const autoTitle = getDefaultShelfTitle(shelf, space);
		const displayTitle = shelf.title?.trim() || autoTitle;
		const hue = shelf.accentHue ?? HUE_CYCLE[idx % HUE_CYCLE.length] ?? 2;

		const sec = parent.createDiv(`bc-home-block bc-prof-mod ${editMode ? 'is-editing' : ''}`);
		const head = sec.createDiv('bc-wt-sec-head');
		const titleWrap = head.createDiv('bc-prof-sec-title-wrap');
		titleWrap.createSpan(`bc-wt-sec-bar is-hue-${hue}`);
		titleWrap.createSpan({ text: displayTitle, cls: 'bc-prof-sec-title' });
		if (shelfRecs.length > 0) {
			titleWrap.createSpan({ text: String(shelfRecs.length), cls: 'bc-mono bc-wt-sec-meta' });
		}

		const tools = head.createDiv('bc-lst-sh-r');
		let railEl: HTMLElement | null = null;

		if (shelfRecs.length > 0) {
			const prevBtn = tools.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon',
				attr: { 'aria-label': 'Scroll left' },
			});
			createIcon(prevBtn, 'chevron-left', 13);
			prevBtn.onclick = () => railEl?.scrollBy({ left: -460, behavior: 'smooth' });

			const nextBtn = tools.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon',
				attr: { 'aria-label': 'Scroll right' },
			});
			createIcon(nextBtn, 'chevron-right', 13);
			nextBtn.onclick = () => railEl?.scrollBy({ left: 460, behavior: 'smooth' });

			// Contextual "Show all" / "History →" drilldown
			if ((shelf.source === 'diary_in_progress' || shelf.source === 'recent_logged') && space.features.diaryEnabled) {
				const histBtn = tools.createEl('button', {
					type: 'button',
					text: `${t('nav_diary')} →`,
					cls: 'bc-btn bc-btn-ghost bc-mono',
				});
				histBtn.onclick = () => onNavigateView('diary');
			} else if (shelf.source === 'favorites' && shelfRecs.length > SHELF_INITIAL_CAP) {
				const showAllBtn = tools.createEl('button', {
					type: 'button',
					text: t('diary_show_all', { count: shelfRecs.length }),
					cls: 'bc-btn bc-btn-ghost bc-mono',
				});
				showAllBtn.onclick = () => {
					if (onDrillRulesToRecords) {
						onDrillRulesToRecords(space.id, {
							rules: [{ id: 'prof-fav', property: 'file.favorite', operator: 'is', value: 'true' }],
							label: displayTitle,
						});
					} else {
						onDrillToRecords(space.id, 'file.favorite', 'true', false, 'is');
					}
				};
			} else if (shelf.source === 'property' && shelf.property?.trim() && shelfRecs.length > SHELF_INITIAL_CAP) {
				const prop = shelf.property.trim();
				const val = shelf.value?.trim() ?? '';
				const showAllBtn = tools.createEl('button', {
					type: 'button',
					text: t('diary_show_all', { count: shelfRecs.length }),
					cls: 'bc-btn bc-btn-ghost bc-mono',
				});
				showAllBtn.onclick = () => {
					if (onDrillRulesToRecords) {
						onDrillRulesToRecords(space.id, {
							rules: [{ id: `pshelf-${shelf.id}`, property: prop, operator: val ? 'contains' : 'not_empty', value: val }],
							label: displayTitle,
						});
					} else {
						onDrillToRecords(space.id, prop, val || null, !val, val ? 'contains' : 'not_empty');
					}
				};
			} else if (shelf.source === 'list' && space.features.listsEnabled !== false) {
				const listsBtn = tools.createEl('button', {
					type: 'button',
					text: `${t('nav_lists')} →`,
					cls: 'bc-btn bc-btn-ghost bc-mono',
				});
				listsBtn.onclick = () => {
					if (onOpenList) onOpenList(shelf.listId);
					else onNavigateView('lists');
				};
			}
		}

		if (editMode) {
			if (shelves.length > 1) {
				const upBtn = tools.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-btn-icon',
					attr: { 'aria-label': 'Move up', title: 'Move up' },
				});
				upBtn.disabled = idx === 0;
				createIcon(upBtn, 'chevron-up', 13);
				upBtn.onclick = () => {
					if (idx <= 0) return;
					const next = [...shelves];
					const prev = next[idx - 1];
					const cur = next[idx];
					if (!prev || !cur) return;
					next[idx - 1] = cur;
					next[idx] = prev;
					space.profileShelves = next;
					void onSaveAndRerender();
				};

				const dnBtn = tools.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-btn-icon',
					attr: { 'aria-label': 'Move down', title: 'Move down' },
				});
				dnBtn.disabled = idx === shelves.length - 1;
				createIcon(dnBtn, 'chevron-down', 13);
				dnBtn.onclick = () => {
					if (idx >= shelves.length - 1) return;
					const next = [...shelves];
					const nxt = next[idx + 1];
					const cur = next[idx];
					if (!nxt || !cur) return;
					next[idx + 1] = cur;
					next[idx] = nxt;
					space.profileShelves = next;
					void onSaveAndRerender();
				};
			}

			const rmBtn = tools.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-prof-shelf-rm',
				attr: { 'aria-label': t('remove_btn'), title: t('remove_btn') },
			});
			createIcon(rmBtn, 'x', 13);
			rmBtn.onclick = () => {
				space.profileShelves = shelves.filter(s => s.id !== shelf.id);
				void onSaveAndRerender();
			};
		}

		// ── Inline Editorial Shelf Config Bar (Edit Mode only — matches Breakdown cards) ──
		if (editMode) {
			const cfgRow = sec.createDiv('bc-prof-inline-cfg bc-prof-shelf-cfg');

			// 1. Custom Title input
			const titleIn = cfgRow.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono bc-prof-cfg-in',
				placeholder: autoTitle,
				value: shelf.title ?? '',
				attr: { title: t('prof_custom_lbl_ph') },
			});
			titleIn.addEventListener('change', () => {
				shelf.title = titleIn.value.trim() || undefined;
				void onSaveAndRerender();
			});

			// 2. Data Source dropdown
			const sourceOpts: { value: ProfileShelfSource; label: string }[] = [
				{ value: 'diary_in_progress', label: t('prof_shelf_src_in_progress') },
				{ value: 'favorites', label: t('prof_shelf_src_favorites') },
				{ value: 'property', label: t('prof_shelf_src_property') },
				{ value: 'list', label: t('prof_shelf_src_list') },
				{ value: 'recent_logged', label: t('prof_shelf_src_recent') },
			];
			createEditorialDropdown({
				parent: cfgRow,
				mono: true,
				value: shelf.source,
				options: sourceOpts,
				onChange: (nextSrc) => {
					shelf.source = nextSrc;
					if (shelf.source === 'property' && !shelf.property && candidateProps[0]) {
						shelf.property = candidateProps[0].key;
						shelf.value = '';
					}
					if (shelf.source === 'list' && !shelf.listId && spaceLists[0]) {
						shelf.listId = spaceLists[0].id;
					}
					void onSaveAndRerender();
				},
			});

			// 3a. Property + Value pickers when source === 'property'
			if (shelf.source === 'property') {
				createEditorialDropdown({
					parent: cfgRow,
					mono: true,
					searchable: candidateProps.length > 8,
					placeholder: t('prof_shelf_pick_prop'),
					value: shelf.property ?? '',
					options: candidateProps.map(p => ({ value: p.key, label: p.key, meta: p.type })),
					onChange: (nextProp) => {
						shelf.property = nextProp;
						shelf.value = '';
						void onSaveAndRerender();
					},
				});

				if (shelf.property?.trim()) {
					const vals = collectPropertyValues(records, shelf.property.trim(), space.formulas);
					const valOpts = [
						{ value: '', label: t('prof_shelf_any_val') },
						...vals.map(v => ({ value: v.value, label: v.value, meta: String(v.count) })),
					];
					if (shelf.value && !vals.some(v => v.value === shelf.value)) {
						valOpts.push({ value: shelf.value, label: shelf.value, meta: '0' });
					}
					createEditorialDropdown({
						parent: cfgRow,
						mono: true,
						searchable: valOpts.length > 8,
						value: shelf.value ?? '',
						options: valOpts,
						onChange: (nextVal) => {
							shelf.value = nextVal;
							void onSaveAndRerender();
						},
					});
				}
			}

			// 3b. List picker when source === 'list'
			if (shelf.source === 'list') {
				createEditorialDropdown({
					parent: cfgRow,
					mono: true,
					searchable: spaceLists.length > 8,
					placeholder: t('prof_shelf_pick_list'),
					value: shelf.listId ?? '',
					options: spaceLists.map(l => ({ value: l.id, label: l.name, meta: l.kind })),
					onChange: (nextListId) => {
						shelf.listId = nextListId;
						void onSaveAndRerender();
					},
				});
			}

			// 4. Sort dropdown
			createEditorialDropdown({
				parent: cfgRow,
				mono: true,
				value: shelf.sort ?? 'default',
				options: [
					{ value: 'default', label: t('prof_shelf_sort_default') },
					{ value: 'date_desc', label: t('prof_shelf_sort_newest') },
					{ value: 'rating_desc', label: t('prof_shelf_sort_rating') },
					{ value: 'title_asc', label: t('prof_shelf_sort_title') },
				],
				onChange: (nextSort) => {
					shelf.sort = nextSort;
					void onSaveAndRerender();
				},
			});
		}

		// ── Horizontal Poster Rail ──
		if (shelfRecs.length > 0) {
			const rail = sec.createDiv('bc-lst-sh-rail bc-scroll');
			railEl = rail;

			for (const r of shelfRecs.slice(0, SHELF_MAX_ITEMS)) {
				const isFavShelf = shelf.source === 'favorites';
				const cardWrap = rail.createDiv(`bc-lst-sh-card${isFavShelf ? ' bc-fav-card-wrap' : ''}`);
				cardWrap.onclick = () => onOpenInspector(space, shelfRecs, r.filePath);

				const media = cardWrap.createDiv('bc-lst-sh-media bc-card-media');
				const src = resolveRecordCoverSrc(space, r, spaceIndex);
				if (src) {
					const img = media.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: r.title, src } });
					img.setCssStyles({ objectFit: posterStyle.imageFit });
				} else {
					media.createDiv({ text: r.title.slice(0, 2).toUpperCase(), cls: 'bc-rat-ph bc-display' });
				}
				renderCoverStudioOverlays(media, r, space, spaceIndex);

				const dStamp = dateMap.get(r.filePath);
				const recRating = extractRecordRating(r, space);
				if (dStamp && (shelf.source === 'diary_in_progress' || shelf.source === 'recent_logged')) {
					const bar = cardWrap.createDiv('bc-lst-sh-bar bc-mono');
					bar.createSpan({ text: formatDateUTC(dStamp).slice(5), cls: 'bc-lst-sh-meta' });
					if (recRating) {
						bar.createSpan({ text: String(recRating.raw), cls: 'bc-lst-sh-score' });
					}
				} else if (recRating) {
					const bar = cardWrap.createDiv('bc-lst-sh-bar bc-mono');
					const stWrap = bar.createSpan('bc-rat-stars');
					appendStarRating(stWrap, recRating.raw, recRating.scale, 10);
					bar.createSpan({ text: String(recRating.raw), cls: 'bc-lst-sh-score' });
				}
				cardWrap.createDiv({ text: r.title, cls: 'bc-lst-sh-name', attr: { title: r.title } });

				if (editMode && isFavShelf && (space.pinnedFavorites ?? []).includes(r.filePath)) {
					const unpin = cardWrap.createEl('button', {
						type: 'button',
						cls: 'bc-fav-unpin-btn',
						attr: { 'aria-label': t('fav_remove') },
					});
					createIcon(unpin, 'heart', 12);
					unpin.onclick = (e) => {
						e.stopPropagation();
						space.pinnedFavorites = (space.pinnedFavorites ?? []).filter(fp => fp !== r.filePath);
						spaceIndex.invalidate(space.id);
						void onSaveAndRerender();
					};
				}
			}
		} else {
			sec.createDiv({
				text: shelf.source === 'favorites' ? t('fav_empty_heart') : t('prof_shelf_empty_cfg'),
				cls: 'bc-fav-empty bc-mono',
			});
		}
	});
}
