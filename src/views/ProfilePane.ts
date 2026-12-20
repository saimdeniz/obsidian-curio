import type { App } from 'obsidian';
import { safeStr } from '../core/utils';
import type {
	BeaconSettings,
	DrilldownFilter,
	FilterOperator,
	ProfileBentoItem,
	ProfileBentoPreset,
	PropertyDescriptor,
	SpaceConfig,
	StudioViewMode,
	VaultRecord,
	WidgetConfig,
} from '../types';
import { DEFAULT_PROFILE } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { Aggregator } from '../core/Aggregator';
import { getSpaceFavorites } from '../core/FavoritesUtils';
import { renderCoverStudioOverlays } from '../core/CoverStudio';
import { FormulaEngine } from '../core/FormulaEngine';
import { extractDate, formatDateUTC } from '../core/DateUtils';
import { resolvePropertyFormat } from '../core/NumberFormat';
import { distribution } from '../core/aggregation/CategoryAggregator';
import { appendStarRating, extractRecordRating, getSpaceRatingConfig } from '../core/RatingUtils';
import { renderWidgetGridSection } from '../widgets/WidgetGridSection';
import { openIndexMetricModal, type SmartCardOption } from '../widgets/IndexStrip';
import { openWidgetBuilderModal } from '../ui/WidgetBuilderModal';
import { attachListDragReorder, createEditorialToggle, createIcon } from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';
import { resolveSpacePosterStyle } from './calendar/CalendarHelpers';
import { getCategoryCandidateFields, pickSmartCategoryField } from './home/HomeHelpers';
import { renderProfileAllTimeHero, renderProfileShowcaseModules } from './profile/ProfileShowcaseSections';

export interface ProfilePaneCallbacks {
	app: App;
	studioRoot: HTMLElement;
	settings: BeaconSettings;
	spaceIndex: SpaceIndex;
	editMode: boolean;
	onToggleEdit: (edit: boolean) => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onNavigateView: (view: StudioViewMode) => void;
	onOpenProfileSettings: () => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
	onDrillRulesToRecords?: (spaceId: string, filter: DrilldownFilter) => void;
}

const MAX_BENTO_CARDS = 6;
const FAV_INITIAL_CAP = 6;

function defaultProfileBento(): ProfileBentoItem[] {
	return [
		{ id: 'bento-about', preset: 'about' },
		{ id: 'bento-progress', preset: 'progress' },
		{ id: 'bento-last', preset: 'last_logged' },
		{ id: 'bento-topcat', preset: 'top_category' },
	];
}

function ensureProfileBento(space: SpaceConfig): ProfileBentoItem[] {
	if (!space.profileBentoItems || space.profileBentoItems.length === 0) {
		space.profileBentoItems = defaultProfileBento();
	}
	return space.profileBentoItems;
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
 * Personal Archive Profile Overview:
 * - Mounted below the shared animated PersistentArchiveBanner (440px expanded!)
 * - Profile-native sections: Summary Bento Cards + Zero-YAML ♥ Hearted Favorites
 * - Analytics widgets: Powered 100% by the SAME 12-column Stats Widget Engine (`WidgetGridSection` + `WidgetBuilderModal`)!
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

		const startKey = space.features.diaryStartDate;
		const endKey = space.features.diaryEndDate;
		const primaryDateKey = endKey ?? space.roles.primaryDate;
		const { field: ratingKey, scale: ratingScale } = getSpaceRatingConfig(space);

		const catCandidates = getCategoryCandidateFields(schema, space.roles.coverImage);

		const now = new Date();
		const curYear = now.getUTCFullYear();
		const curMonth = now.getUTCMonth() + 1;

		// ── 0. Full-Bleed Atmospheric All-Time Hero & Latest Highlights Ribbon ──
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

			const bentoTgl = eRight.createDiv('bc-edit-inline-toggle');
			bentoTgl.createSpan({ text: t('edit_block_bento'), cls: 'bc-mono' });
			createEditorialToggle({
				parent: bentoTgl,
				checked: space.profileShowBento === true,
				onChange: async (on) => { space.profileShowBento = on; await saveAndRerender(); },
			});

			const favTgl = eRight.createDiv('bc-edit-inline-toggle');
			favTgl.createSpan({ text: t('prof_favorites'), cls: 'bc-mono' });
			createEditorialToggle({
				parent: favTgl,
				checked: space.profileShowFavorites !== false,
				onChange: async (on) => { space.profileShowFavorites = on; await saveAndRerender(); },
			});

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

		// ── 1. Optional Summary Bento Cards (Opt-in via Edit Mode so default Profile stays clean & unified) ──
		if (space.profileShowBento === true) {
			let completedCount = 0;
			let activeCount = 0;
			let lastLogged: { rec: VaultRecord; date: Date } | null = null;
			for (const r of records) {
				const ds = startKey ? extractDate(FormulaEngine.getRecordValue(r, startKey, space.formulas)) : null;
				const de = endKey ? extractDate(FormulaEngine.getRecordValue(r, endKey, space.formulas)) : null;
				if (ds && !de) activeCount++;
				if (de) completedCount++;
				const dp = primaryDateKey ? extractDate(FormulaEngine.getRecordValue(r, primaryDateKey, space.formulas)) : null;
				if (dp && (!lastLogged || dp.getTime() > lastLogged.date.getTime())) {
					lastLogged = { rec: r, date: dp };
				}
			}

			const bentoItems = space.profileBentoItems?.length ? space.profileBentoItems : defaultProfileBento();
			const sec = wrap.createDiv(`bc-home-block ${editMode ? 'is-editing' : ''}`);
			const defaultCatField = space.profileCategoryField && catCandidates.includes(space.profileCategoryField)
				? space.profileCategoryField
				: catCandidates[0];

			const pickUnusedCategoryField = (excludeId?: string): string | undefined => {
				const used = new Set(
					bentoItems
						.filter(b => b.id !== excludeId && b.preset === 'top_category')
						.map(b => b.field ?? defaultCatField)
						.filter((f): f is string => Boolean(f)),
				);
				return catCandidates.find(c => !used.has(c)) ?? defaultCatField;
			};

			const resolveCatPreview = (prop: string): { value: string; sub: string } => {
				const agg = prop ? distribution(records, prop, { topN: 1, formulas: space.formulas }) : null;
				const top = agg?.entries[0];
				if (!top) return { value: '—', sub: prop || space.name };
				return { value: top.label, sub: `${Math.round(top.percent)}% · ${prop}` };
			};

			const buildProfileSmartPresets = (editItem?: ProfileBentoItem): SmartCardOption<ProfileBentoPreset>[] => {
				const usedSingletons = new Set(
					bentoItems
						.filter(b => b.id !== editItem?.id && b.preset && b.preset !== 'top_category')
						.map(b => b.preset!),
				);
				const initialCat = (editItem?.field && catCandidates.includes(editItem.field))
					? editItem.field
					: (pickUnusedCategoryField(editItem?.id) ?? defaultCatField ?? '');
				const catPreview = resolveCatPreview(initialCat);
				return [
					{
						id: 'about',
						icon: 'user',
						label: t('prof_about'),
						previewValue: profile.bio?.trim() || t('prof_bio_empty'),
						alreadyAdded: usedSingletons.has('about'),
						textEditor: {
							label: t('set_profile_bio'),
							value: profile.bio ?? '',
							placeholder: t('set_profile_bio_ph'),
						},
					},
					{
						id: 'progress',
						icon: 'check-circle-2',
						label: t('prof_completion'),
						previewValue: endKey
							? `${formatLocaleNumber(completedCount)} / ${formatLocaleNumber(records.length)}`
							: formatLocaleNumber(records.length),
						previewSub: activeCount > 0 ? `${activeCount} ${t('home_active_count')}` : space.name,
						alreadyAdded: usedSingletons.has('progress'),
					},
					{
						id: 'last_logged',
						icon: 'history',
						label: t('prof_last_logged'),
						previewValue: lastLogged ? lastLogged.rec.title : '—',
						previewSub: lastLogged ? formatDateUTC(lastLogged.date) : space.name,
						alreadyAdded: usedSingletons.has('last_logged'),
					},
					{
						id: 'top_category',
						icon: 'tag',
						label: t('prof_top_category'),
						previewValue: catPreview.value,
						previewSub: catPreview.sub,
						alreadyAdded: false,
						propertyPicker: catCandidates.length > 0
							? {
								label: t('card_category_prop'),
								value: initialCat || catCandidates[0],
								options: catCandidates.slice(0, 18),
								resolvePreview: resolveCatPreview,
							}
							: undefined,
					},
				];
			};

			if (editMode) {
				const h = sec.createDiv('bc-home-sec-head');
				h.createEl('h2', { text: t('edit_block_bento'), cls: 'bc-display bc-home-sec-title' });
				const r = h.createDiv('bc-home-sec-actions');
				if (space.profileBentoItems) {
					const rst = r.createEl('button', { type: 'button', text: t('hdr_reset'), cls: 'bc-btn bc-btn-ghost bc-mono' });
					rst.onclick = async () => {
						space.profileBentoItems = undefined;
						await saveAndRerender();
					};
				}
			}

			const canAddMore = editMode && bentoItems.length < MAX_BENTO_CARDS;
			const visibleBento = bentoItems.slice(0, MAX_BENTO_CARDS);
			const totalCols = Math.max(1, visibleBento.length + (canAddMore ? 1 : 0));
			const bento = sec.createDiv('bc-bento-4');
			bento.style.setProperty('--bc-bento-cols', String(totalCols));

			let draggedBentoId: string | null = null;

			visibleBento.forEach((item, idx) => {
				const hue = (idx % 6) + 1;
				const card = bento.createDiv(`bc-bento-card bc-bento-hue-${hue} bc-glass-hue-${hue}`);

				if (editMode) {
					attachListDragReorder({
						el: card,
						container: bento,
						id: item.id,
						getDraggedId: () => draggedBentoId,
						setDraggedId: (next) => { draggedBentoId = next; },
						onReorder: async (fromId, toId) => {
							const list = ensureProfileBento(space);
							const fromIdx = list.findIndex(x => x.id === fromId);
							const toIdx = list.findIndex(x => x.id === toId);
							if (fromIdx < 0 || toIdx < 0) return;
							const [moved] = list.splice(fromIdx, 1);
							list.splice(toIdx, 0, moved);
							await saveAndRerender();
						},
					});
				}

				const renderCardTop = (labelText: string, iconName: string) => {
					const top = card.createDiv('bc-bento-top');
					const lblWrap = top.createDiv();
					lblWrap.classList.add('bc-s-207');
					if (editMode) createIcon(lblWrap, 'grip-vertical', 11, 'bc-drag-grip');
					lblWrap.createSpan({ text: labelText, cls: 'bc-bento-lbl bc-mono bc-ellipsis', attr: { title: labelText } });

					if (editMode) {
						const acts = top.createDiv('bc-hero-glass-actions');
						const eBtn = acts.createEl('button', {
							type: 'button',
							cls: 'bc-span-chip',
							attr: { 'aria-label': t('ix_edit_btn') },
						});
						createIcon(eBtn, 'pencil', 11);
						eBtn.classList.add('bc-s-208');
						eBtn.onclick = (e) => {
							e.stopPropagation();
							openIndexMetricModal<ProfileBentoPreset>({
								studioRoot,
								space,
								records,
								schema,
								initial: item.metric,
								smartCards: {
									mode: 'edit',
									initialPreset: item.metric ? undefined : (item.preset ?? 'top_category'),
									presets: buildProfileSmartPresets(item),
									onSelectPreset: async (nextPreset, extra) => {
										const list = ensureProfileBento(space);
										const i = list.findIndex(x => x.id === item.id);
										let bioEdited = false;
										if (nextPreset === 'about' && extra?.text !== undefined) {
											settings.profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}), bio: extra.text.trim() };
											bioEdited = true;
										}
										if (i >= 0) {
											if (nextPreset === 'top_category') {
												const chosenField = extra?.field || pickUnusedCategoryField(item.id);
												list[i] = { id: item.id, preset: 'top_category', field: chosenField };
												if (chosenField) space.profileCategoryField = chosenField;
											} else {
												list[i] = { id: item.id, preset: nextPreset };
											}
										}
										await saveAndRerender(bioEdited);
									},
								},
								onSaveMetric: async (updated) => {
									const list = ensureProfileBento(space);
									const i = list.findIndex(x => x.id === item.id);
									if (i >= 0) list[i] = { id: item.id, metric: updated };
									await saveAndRerender();
								},
							});
						};

						if (visibleBento.length > 1) {
							const dBtn = acts.createEl('button', {
								type: 'button',
								cls: 'bc-span-chip bc-btn-danger',
								attr: { 'aria-label': t('remove_widget') },
							});
							createIcon(dBtn, 'x', 11);
							dBtn.classList.add('bc-s-208');
							dBtn.onclick = async (e) => {
								e.stopPropagation();
								const list = ensureProfileBento(space);
								space.profileBentoItems = list.filter(x => x.id !== item.id);
								await saveAndRerender();
							};
						}
					} else {
						const ico = top.createSpan('bc-bento-ico');
						createIcon(ico, iconName, 13);
					}
				};

				if (item.metric) {
					const ix = item.metric;
					const fmt = resolvePropertyFormat(space, ix.field, undefined, ix.unit);
					const res = Aggregator.computeMetric(
						records,
						ix.field,
						ix.aggregation,
						ix.formulaExpr,
						space.formulas,
						ix.unit,
						fmt,
					);
					const lbl = ix.aggregation === 'formula' ? `${ix.label} · ƒ` : ix.label;
					const iconName = ix.aggregation === 'formula' ? 'sigma' : ix.aggregation === 'percent_true' ? 'percent' : 'gauge';
					renderCardTop(lbl, iconName);
					card.createDiv({ text: res.display, cls: 'bc-display bc-bento-big bc-ellipsis', attr: { title: res.display } });
					let subText = ix.field || space.name;
					if (ix.aggregation === 'percent_true' && ix.field) {
						let trueCnt = 0;
						for (const r of records) {
							const v = FormulaEngine.getRecordValue(r, ix.field, space.formulas);
							if (v === true || safeStr(v).toLowerCase() === 'true') trueCnt++;
						}
						subText = `${ix.field} · ${formatLocaleNumber(trueCnt)} / ${formatLocaleNumber(records.length)}`;
					} else if (ix.aggregation === 'formula' && ix.formulaExpr) {
						subText = ix.formulaExpr;
					}
					card.createDiv({ text: subText, cls: 'bc-mono bc-bento-sub bc-ellipsis', attr: { title: subText } });
					if (!editMode) {
						const isPercentTrue = ix.aggregation === 'percent_true' && Boolean(ix.field);
						const isFieldFiltered = Boolean(ix.field && ix.field !== 'file.name' && ix.aggregation !== 'formula');
						if (isPercentTrue || isFieldFiltered) {
							card.classList.add('bc-s-97');
							card.onclick = () => this.cb.onDrillToRecords(
								space.id,
								ix.field,
								isPercentTrue ? 'true' : '',
								false,
								isPercentTrue ? 'is' : 'not_empty',
							);
						} else {
							card.classList.add('bc-s-97');
							card.onclick = () => this.cb.onNavigateView('records');
						}
					}
				} else if (item.preset === 'about') {
					renderCardTop(t('prof_about'), 'user');
					const bioTxt = card.createDiv({
						text: profile.bio?.trim() || t('prof_bio_empty'),
						cls: 'bc-bento-bio',
					});
					if (!profile.bio?.trim()) bioTxt.classList.add('bc-text-faint');
				} else if (item.preset === 'progress') {
					renderCardTop(t('prof_completion'), 'check-circle-2');
					const pVal = card.createDiv('bc-display bc-bento-big');
					if (endKey) {
						pVal.createSpan({ text: formatLocaleNumber(completedCount) });
						const denom = pVal.createSpan({ text: ` / ${formatLocaleNumber(records.length)}`, cls: 'bc-bento-denom' });
						denom.classList.add('bc-s-168');
					} else {
						pVal.setText(formatLocaleNumber(records.length));
					}
					card.createDiv({
						text: activeCount > 0 ? `${activeCount} ${t('home_active_count')}` : space.name,
						cls: 'bc-mono bc-bento-sub',
					});
				} else if (item.preset === 'last_logged') {
					renderCardTop(t('prof_last_logged'), 'history');
					if (lastLogged) {
						const ll = lastLogged;
						const row = card.createDiv('bc-bento-last');
						row.onclick = () => this.cb.onOpenInspector(space, [ll.rec], ll.rec.filePath);
						const coverSrc = space.roles.coverImage ? spaceIndex.resolveImageSrc(ll.rec.fields[space.roles.coverImage]) : null;
						if (coverSrc) {
							row.createEl('img', { cls: 'bc-bento-thumb', attr: { src: coverSrc, loading: 'lazy', decoding: 'async' } });
						}
						const info = row.createDiv('bc-bento-last-info');
						info.createDiv({ text: ll.rec.title, cls: 'bc-bento-last-title' });
						if (ratingKey) {
							const recRating = extractRecordRating(ll.rec, space);
							appendStarRating(info, recRating?.raw ?? null, ratingScale, 11);
						} else {
							info.createDiv({ text: formatDateUTC(ll.date), cls: 'bc-mono bc-bento-sub' });
						}
					} else {
						card.createDiv({ text: '—', cls: 'bc-display bc-bento-big' });
					}
				} else {
					renderCardTop(t('prof_top_category'), 'tag');
					const cardCatField = item.field && catCandidates.includes(item.field) ? item.field : defaultCatField;
					const cardCatAgg = cardCatField ? distribution(records, cardCatField, { topN: 1, formulas: space.formulas }) : null;
					const cardTopItem = cardCatAgg?.entries[0];
					if (cardTopItem && cardCatField) {
						card.createDiv({ text: cardTopItem.label, cls: 'bc-display bc-bento-big bc-ellipsis' });
						card.createDiv({ text: `${Math.round(cardTopItem.percent)}% · ${cardCatField}`, cls: 'bc-mono bc-bento-sub' });
						if (!editMode) {
							card.classList.add('bc-s-97');
							card.onclick = () => this.cb.onDrillToRecords(space.id, cardCatField, cardTopItem.label, false, 'contains');
						}
					} else {
						card.createDiv({ text: '—', cls: 'bc-display bc-bento-big' });
					}
				}
			});

			if (canAddMore) {
				const addCard = bento.createEl('button', {
					type: 'button',
					cls: 'bc-bento-add bc-mono',
					attr: { title: t('card_add') },
				});
				createIcon(addCard, 'plus', 14);
				addCard.createSpan({ text: t('card_add').replace(/^\+\s*/, '') });
				addCard.onclick = () => {
					openIndexMetricModal<ProfileBentoPreset>({
						studioRoot,
						space,
						records,
						schema,
						smartCards: {
							mode: 'add',
							presets: buildProfileSmartPresets(),
							onSelectPreset: async (preset, extra) => {
								const list = ensureProfileBento(space);
								let bioEdited = false;
								if (preset === 'about' && extra?.text !== undefined) {
									settings.profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}), bio: extra.text.trim() };
									bioEdited = true;
								}
								if (list.length < MAX_BENTO_CARDS) {
									const id = `bento-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
									list.push(
										preset === 'top_category'
											? { id, preset: 'top_category', field: extra?.field || pickUnusedCategoryField() }
											: { id, preset },
									);
								}
								await saveAndRerender(bioEdited);
							},
						},
						onSaveMetric: async (cfg) => {
							const list = ensureProfileBento(space);
							if (list.length < MAX_BENTO_CARDS) {
								list.push({ id: cfg.id, metric: cfg });
							}
							await saveAndRerender();
						},
					});
				};
			}
		}

		// ── 2. Favorites — Clean WeTrakr Portrait Poster Strip with ← → Scroll & Show All ──
		if (space.profileShowFavorites !== false) {
			const favRecords = getSpaceFavorites(space, records);

			const sec = wrap.createDiv(`bc-home-block bc-prof-mod ${editMode ? 'is-editing' : ''}`);
			const favHead = sec.createDiv('bc-wt-sec-head');
			const favTitleWrap = favHead.createDiv('bc-prof-sec-title-wrap');
			const favBar = favTitleWrap.createSpan('bc-wt-sec-bar');
			favBar.style.setProperty('--bc-sec-c', 'var(--bc-hue-5)');
			favTitleWrap.createSpan({ text: t('prof_favorites'), cls: 'bc-prof-sec-title' });
			if (favRecords.length > 0) {
				favTitleWrap.createSpan({ text: String(favRecords.length), cls: 'bc-mono bc-wt-sec-meta' });
			}

			if (favRecords.length > 0) {
				const favTools = favHead.createDiv('bc-lst-sh-r');
				const prevBtn = favTools.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Scroll left' } });
				createIcon(prevBtn, 'chevron-left', 13);
				const nextBtn = favTools.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Scroll right' } });
				createIcon(nextBtn, 'chevron-right', 13);

				if (favRecords.length > FAV_INITIAL_CAP) {
					const showAllBtn = favTools.createEl('button', {
						type: 'button',
						text: t('diary_show_all', { count: favRecords.length }),
						cls: 'bc-btn bc-btn-ghost bc-mono',
					});
					showAllBtn.onclick = () => {
						if (this.cb.onDrillRulesToRecords) {
							this.cb.onDrillRulesToRecords(space.id, {
								rules: [{ id: 'prof-fav', property: 'file.favorite', operator: 'is', value: 'true' }],
								label: t('prof_favorites'),
							});
						} else {
							this.cb.onDrillToRecords(space.id, 'file.favorite', 'true', false, 'is');
						}
					};
				}

				const rail = sec.createDiv('bc-lst-sh-rail bc-scroll');
				prevBtn.onclick = () => rail.scrollBy({ left: -460, behavior: 'smooth' });
				nextBtn.onclick = () => rail.scrollBy({ left: 460, behavior: 'smooth' });

				for (const r of favRecords.slice(0, 24)) {
					const cardWrap = rail.createDiv('bc-lst-sh-card bc-fav-card-wrap');
					cardWrap.onclick = () => this.cb.onOpenInspector(space, favRecords, r.filePath);

					const media = cardWrap.createDiv('bc-lst-sh-media bc-card-media');
					const src = space.roles.coverImage ? spaceIndex.resolveImageSrc(r.fields[space.roles.coverImage]) : null;
					if (src) {
						const img = media.createEl('img', { attr: { src, loading: 'lazy', decoding: 'async', alt: r.title } });
						img.style.objectFit = posterStyle.imageFit;
					} else {
						media.createDiv({ text: r.title.slice(0, 2).toUpperCase(), cls: 'bc-rat-ph bc-display' });
					}
					renderCoverStudioOverlays(media, r, space, spaceIndex);

					const recRating = extractRecordRating(r, space);
					if (recRating) {
						const bar = cardWrap.createDiv('bc-lst-sh-bar bc-mono');
						const stWrap = bar.createSpan('bc-rat-stars');
						appendStarRating(stWrap, recRating.raw, recRating.scale, 10);
						bar.createSpan({ text: String(recRating.raw), cls: 'bc-lst-sh-score' });
					}
					cardWrap.createDiv({ text: r.title, cls: 'bc-lst-sh-name', attr: { title: r.title } });

					if (editMode && (space.pinnedFavorites ?? []).includes(r.filePath)) {
						const unpin = cardWrap.createEl('button', {
							type: 'button',
							cls: 'bc-fav-unpin-btn',
							attr: { 'aria-label': t('fav_remove') },
						});
						createIcon(unpin, 'heart', 12);
						unpin.onclick = async (e) => {
							e.stopPropagation();
							space.pinnedFavorites = (space.pinnedFavorites ?? []).filter(fp => fp !== r.filePath);
							spaceIndex.invalidate(space.id);
							await saveAndRerender();
						};
					}
				}
			} else {
				sec.createDiv({ text: t('fav_empty_heart'), cls: 'bc-fav-empty bc-mono' });
			}
		}

		// ── 2b. Zero-Hardcoded WeTrakr Showcase Modules (#1 Spotlight, 3-Col Breakdowns, Habits + Ratings) ──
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

		// ── 3. Shared 12-Column Stats Widget Grid (Full WidgetBuilderModal!) ──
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
