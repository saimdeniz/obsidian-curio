import type { CurioSettings, SpaceConfig, VaultRecord } from '../../types';
import { DEFAULT_PROFILE } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { extractDate } from '../../core/DateUtils';
import { renderPageHeroBand } from '../../ui/PageHeroBand';
import { openRecordPickerModal } from '../../ui/RecordPickerModal';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createIcon,
} from '../../ui/primitives';
import { t } from '../../i18n';

export interface AwardsPaneCallbacks {
	studioRoot: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onSubNavChanged?: () => void;
}

const DEFAULT_CATEGORIES = ['Overall Winner'];
const CAT_ICONS = ['trophy', 'award', 'star', 'sparkles', 'crown', 'flame', 'heart', 'bookmark'];

/**
 * Backloggd-Inspired Universal Awards Tab (Images 12, 13, 14):
 * - View 1: Clean 2-Column Years Directory (ONLY years with picks + current year ONGOING + Add Year).
 *   Big Main Winner cover on left, 5 mini category winner covers with Lucide icons on right.
 * - View 2: Dramatic `Best of YYYY` Stage with blurred Winner backdrop, centered Avatar + title,
 *   large Main Winner spotlight, 5-column Category Winners row, Edit Mode toggle, and bottom year links.
 * - View 3: Shared 6-Column Visual Poster Picker Modal (`openRecordPickerModal`) constrained by eligibility date.
 */
export class AwardsPane {
	private activeYear: string | null = null;
	private editPicks = false;
	private lastSpaceId = '';

	constructor(private cb: AwardsPaneCallbacks) {}

	public updateCallbacks(partial: Partial<AwardsPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public getActiveYear(): string | null {
		return this.activeYear;
	}

	public setActiveYear(year: string | null): void {
		this.activeYear = year;
		this.editPicks = false;
	}

	public render(container: HTMLElement): void {
		const { settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId);
		if (!space) return;

		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			this.activeYear = null;
			this.editPicks = false;
		}

		const records = spaceIndex.getBaseRecords(space);
		const schema = spaceIndex.getSchema(space);
		const dateProps = schema.filter(p => p.type === 'date');
		const dateField = space.features.awardsDateField || space.roles.primaryDate || dateProps[0]?.key || '';
		const coverKey = space.roles.coverImage;
		const recByPath = new Map<string, VaultRecord>(records.map(r => [r.filePath, r]));
		const curYrStr = String(new Date().getUTCFullYear());

		if (!space.awardsByYear) space.awardsByYear = {};
		const categories = space.features.awardsCategories?.length
			? space.features.awardsCategories
			: [...DEFAULT_CATEGORIES];
		const mainCat = categories[0];
		const subCats = categories.slice(1);

		// Group records by eligibility year
		const recordsByYear = new Map<string, VaultRecord[]>();
		const allDiscoveredYears = new Set<string>([curYrStr]);
		for (const r of records) {
			const d = dateField ? extractDate(FormulaEngine.getRecordValue(r, dateField, space.formulas)) : null;
			if (!d) continue;
			const yr = String(d.getUTCFullYear());
			allDiscoveredYears.add(yr);
			let arr = recordsByYear.get(yr);
			if (!arr) { arr = []; recordsByYear.set(yr, arr); }
			arr.push(r);
		}
		for (const yr of Object.keys(space.awardsByYear)) allDiscoveredYears.add(yr);

		// Years Directory shows ONLY years that have at least 1 pick + current year (zero 20 empty black cards!)
		const populatedYears = Object.keys(space.awardsByYear)
			.filter(y => Object.values(space.awardsByYear![y] ?? {}).some(arr => arr.some(p => recByPath.has(p))));
		const dirYearsSet = new Set<string>([curYrStr, ...populatedYears]);
		const dirYears = [...dirYearsSet].sort((a, b) => Number(b) - Number(a));
		const allAddableYears = [...allDiscoveredYears].sort((a, b) => Number(b) - Number(a));

		const wrap = container.createDiv('bc-arch-page');

		if (this.activeYear) {
			this.renderStage(
				wrap,
				container,
				space,
				this.activeYear,
				mainCat,
				subCats,
				categories,
				dirYears,
				records,
				recordsByYear.get(this.activeYear) ?? [],
				recByPath,
				dateField,
				coverKey,
			);
			return;
		}

		// ── View 1: Backloggd-Style 2-Column Years Directory (Image 12) ──
		renderPageHeroBand({
			parent: wrap,
			title: t('nav_awards'),
			subtitle: dateField ? `${t('aw_date_field')}: ${dateField}` : t('set_enable_awards_desc'),
			accentColor: 'var(--bc-hue-2)',
			renderRight: (r) => {
				if (dateProps.length) {
					createEditorialDropdown({
						parent: r,
						align: 'right',
						mono: true,
						value: dateField,
						options: dateProps.map(p => ({ value: p.key, label: p.key })),
						onChange: async (next) => {
							space.features.awardsDateField = next;
							await this.cb.onSave(false);
							container.empty();
							this.render(container);
						},
					});
				}
				const addYrBtn = r.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
				createIcon(addYrBtn, 'plus', 12);
				addYrBtn.createSpan({ text: t('aw_add_year') });
				addYrBtn.onclick = (e) => {
					e.stopPropagation();
					if (closePopoverForHost(addYrBtn, 'aw-add-yr')) return;
					const pop = createAnchoredPopover({ host: addYrBtn, key: 'aw-add-yr', align: 'right', width: '180px' });
					const list = pop.el.createDiv('bc-dropdown-list bc-scroll bc-aw-pick-list');
					for (const yr of allAddableYears) {
						const item = list.createEl('button', { type: 'button', cls: 'bc-dropdown-item bc-mono', text: yr });
						item.onclick = () => {
							pop.close();
							this.activeYear = yr;
							this.editPicks = true;
							this.cb.onSubNavChanged?.();
							container.empty();
							this.render(container);
						};
					}
				};
			},
		});

		const dirGrid = wrap.createDiv('bc-aw-dir-grid-2');
		for (const yr of dirYears) {
			const yrMap = space.awardsByYear[yr] ?? {};
			const mainPath = yrMap[mainCat]?.[0];
			const mainRec = mainPath ? recByPath.get(mainPath) : null;
			const mainImg = mainRec && coverKey ? spaceIndex.resolveImageSrc(FormulaEngine.getRecordValue(mainRec, coverKey, space.formulas)) : null;

			const card = dirGrid.createEl('article', { cls: 'bc-aw-yr-showcase' });
			card.onclick = () => {
				this.activeYear = yr;
				this.editPicks = false;
				this.cb.onSubNavChanged?.();
				container.empty();
				this.render(container);
			};

			// Left: Big Main Winner Cover
			const mainCover = card.createDiv('bc-aw-yr-main');
			if (mainImg) {
				mainCover.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: mainRec?.title ?? yr, src: mainImg } });
			} else {
				const ph = mainCover.createDiv('bc-aw-yr-main-ph');
				createIcon(ph, 'trophy', 22);
				ph.createSpan({ text: mainRec?.title ?? t('aw_pick_winner'), cls: 'bc-mono' });
			}

			// Right: Year Header + 5 Mini Category Covers with Lucide Icons
			const right = card.createDiv('bc-aw-yr-right');
			const top = right.createDiv('bc-aw-yr-top');
			if (yr === curYrStr) {
				top.createSpan({ text: t('aw_ongoing'), cls: 'bc-aw-ongoing bc-mono' });
			}
			top.createSpan({ text: yr, cls: 'bc-aw-yr-big bc-display' });

			const strip = right.createDiv('bc-aw-mini-cats');
			subCats.slice(0, 5).forEach((cat, idx) => {
				const slot = strip.createDiv('bc-aw-mini-slot');
				const p = yrMap[cat]?.[0];
				const rec = p ? recByPath.get(p) : null;
				const imgSrc = rec && coverKey ? spaceIndex.resolveImageSrc(FormulaEngine.getRecordValue(rec, coverKey, space.formulas)) : null;
				const poster = slot.createDiv('bc-aw-mini-poster');
				if (imgSrc) {
					poster.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: rec?.title ?? cat, src: imgSrc } });
				} else if (rec) {
					poster.createSpan({ text: rec.title.slice(0, 2).toUpperCase(), cls: 'bc-mono bc-aw-mini-ph' });
				}
				const ico = slot.createSpan({ cls: 'bc-aw-mini-ico', attr: { title: cat } });
				createIcon(ico, CAT_ICONS[(idx + 1) % CAT_ICONS.length], 12);
			});
		}
	}

	private renderStage(
		wrap: HTMLElement,
		container: HTMLElement,
		space: SpaceConfig,
		yr: string,
		mainCat: string,
		subCats: string[],
		allCats: string[],
		dirYears: string[],
		allRecords: VaultRecord[],
		eligibleRecords: VaultRecord[],
		recByPath: Map<string, VaultRecord>,
		dateField: string,
		coverKey: string | undefined,
	): void {
		const { settings, spaceIndex, studioRoot } = this.cb;
		const redraw = () => { container.empty(); this.render(container); };

		const yearAwards = space.awardsByYear![yr] ?? {};
		space.awardsByYear![yr] = yearAwards;

		const openPickFor = (catName: string) => {
			const curPath = yearAwards[catName]?.[0];
			openRecordPickerModal({
				studioRoot,
				space,
				spaceIndex,
				title: t('aw_your_pick_for', { cat: catName }),
				subtitle: dateField
					? t('aw_eligible_count', { n: eligibleRecords.length, field: dateField, year: yr })
					: t('notes_count', { count: allRecords.length }),
				records: eligibleRecords,
				fallbackAllRecords: allRecords,
				fallbackToggleLabel: t('aw_show_all_years_chk'),
				currentPath: curPath,
				onSelect: async (rec) => {
					yearAwards[catName] = [rec.filePath];
					await this.cb.onSave(false);
					redraw();
				},
				onRemove: async () => {
					delete yearAwards[catName];
					await this.cb.onSave(false);
					redraw();
				},
			});
		};

		const mainRec = yearAwards[mainCat]?.[0] ? recByPath.get(yearAwards[mainCat][0]) : null;
		const mainSrc = mainRec && coverKey ? spaceIndex.resolveImageSrc(FormulaEngine.getRecordValue(mainRec, coverKey, space.formulas)) : null;

		const stage = wrap.createDiv('bc-aw-stage-shell');

		// ── Dramatic Full-Bleed Hero Stage with Blurred Winner Backdrop ──
		const hero = stage.createDiv('bc-aw-hero-stage bc-fullbleed-band');
		if (mainSrc) {
			const bg = hero.createEl('img', { cls: 'bc-aw-hero-bg', attr: { loading: 'lazy', decoding: 'async', alt: '', src: mainSrc } });
			bg.setAttribute('aria-hidden', 'true');
		}
		hero.createDiv('bc-aw-hero-scrim');

		const heroContent = hero.createDiv('bc-aw-hero-inner');

		// Top controls inside Stage
		const topBar = heroContent.createDiv('bc-aw-stage-bar');
		const backBtn = topBar.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
		createIcon(backBtn, 'arrow-left', 13);
		backBtn.createSpan({ text: t('aw_all_years') });
		backBtn.onclick = () => {
			this.activeYear = null;
			this.editPicks = false;
			this.cb.onSubNavChanged?.();
			redraw();
		};

		const topR = topBar.createDiv('bc-aw-stage-bar-r');
		const addCatBtn = topR.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
		createIcon(addCatBtn, 'plus', 12);
		addCatBtn.createSpan({ text: t('aw_add_cat') });
		addCatBtn.onclick = (e) => {
			e.stopPropagation();
			if (closePopoverForHost(addCatBtn, 'aw-add-cat-st')) return;
			const pop = createAnchoredPopover({ host: addCatBtn, key: 'aw-add-cat-st', align: 'right', width: '240px' });
			const sec = pop.el.createDiv('bc-pop-section');
			const inp = sec.createEl('input', { type: 'text', cls: 'bc-input bc-w-full', placeholder: t('aw_cat_name_ph') });
			const ok = sec.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono bc-w-full', text: t('save') });
			const commit = async () => {
				const name = inp.value.trim();
				if (!name) return;
				const next = [...allCats];
				if (!next.includes(name)) next.push(name);
				space.features.awardsCategories = next;
				pop.close();
				await this.cb.onSave(false);
				redraw();
			};
			ok.onclick = () => void commit();
			inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') void commit(); });
			inp.focus();
		};

		const editBtn = topR.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-mono bc-tb-signal-btn',
		});
		editBtn.dataset.signal = String(this.editPicks);
		editBtn.dataset.active = String(this.editPicks);
		createIcon(editBtn, 'pencil', 12);
		editBtn.createSpan({ text: t('notes_edit_btn') });
		editBtn.onclick = () => { this.editPicks = !this.editPicks; redraw(); };

		// Centered User Avatar + Gold "Best of YYYY"
		const profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}) };
		const avatarSrc = profile.avatarPath ? spaceIndex.resolveImageSrc(profile.avatarPath) : null;
		const userRow = heroContent.createDiv('bc-aw-user-row');
		const av = userRow.createDiv('bc-aw-user-av');
		if (avatarSrc) av.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: '', src: avatarSrc } });
		else av.setText(profile.displayName.slice(0, 1).toUpperCase());
		userRow.createSpan({ text: `${profile.displayName}'s` });

		heroContent.createDiv({ text: t('aw_best_of', { year: yr }), cls: 'bc-display bc-aw-gold-title' });
		heroContent.createDiv({ text: mainCat, cls: 'bc-aw-main-cat-lbl' });

		// Large Centered Main Winner Poster
		const mainPosterBtn = heroContent.createEl('button', { type: 'button', cls: 'bc-aw-main-poster' });
		if (mainSrc) {
			mainPosterBtn.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: mainRec?.title ?? '', src: mainSrc } });
		} else {
			const ph = mainPosterBtn.createDiv('bc-aw-main-empty');
			createIcon(ph, 'plus', 24);
			ph.createSpan({ text: t('aw_pick_winner'), cls: 'bc-mono' });
		}
		if (this.editPicks || !mainRec) {
			mainPosterBtn.createSpan({ text: mainRec ? t('aw_edit_entry') : t('aw_pick_winner'), cls: 'bc-aw-edit-pill bc-mono' });
		}
		const pickedPool = allCats
			.map(c => yearAwards[c]?.[0])
			.filter((p): p is string => Boolean(p))
			.map(p => recByPath.get(p))
			.filter((r): r is VaultRecord => Boolean(r));

		mainPosterBtn.onclick = () => {
			if (this.editPicks || !mainRec) openPickFor(mainCat);
			else this.cb.onOpenInspector(space, pickedPool.length ? pickedPool : [mainRec], mainRec.filePath);
		};
		if (mainRec) {
			heroContent.createDiv({ text: mainRec.title, cls: 'bc-aw-main-name' });
		}

		// ── Full-Bleed Category Winners Band Below Hero ──
		const catsBand = stage.createEl('section', { cls: 'bc-aw-cats-band bc-fullbleed-band' });
		const catsRow = catsBand.createDiv('bc-aw-cats-stage');

		for (const cat of subCats) {
			const col = catsRow.createDiv('bc-aw-cat-col');
			const cHead = col.createDiv('bc-aw-cat-col-head');
			cHead.createDiv({ text: cat, cls: 'bc-aw-cat-col-title' });
			if (this.editPicks && allCats.length > 1) {
				const del = cHead.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-aw-cat-del', attr: { 'aria-label': t('remove_widget') } });
				createIcon(del, 'x', 11);
				del.onclick = async () => {
					space.features.awardsCategories = allCats.filter(c => c !== cat);
					await this.cb.onSave(false);
					redraw();
				};
			}

			const p = yearAwards[cat]?.[0];
			const rec = p ? recByPath.get(p) : null;
			const src = rec && coverKey ? spaceIndex.resolveImageSrc(FormulaEngine.getRecordValue(rec, coverKey, space.formulas)) : null;

			const posterBtn = col.createEl('button', { type: 'button', cls: 'bc-aw-cat-poster' });
			if (src) {
				posterBtn.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: rec?.title ?? cat, src } });
			} else {
				const ph = posterBtn.createDiv('bc-aw-cat-empty-box');
				createIcon(ph, 'plus', 18);
			}
			if (this.editPicks || !rec) {
				posterBtn.createSpan({ text: rec ? t('aw_edit_entry') : t('aw_pick_winner'), cls: 'bc-aw-edit-pill bc-mono' });
			}
			posterBtn.onclick = () => {
				if (this.editPicks || !rec) openPickFor(cat);
				else this.cb.onOpenInspector(space, pickedPool, rec.filePath);
			};

			col.createDiv({ text: rec?.title ?? '—', cls: 'bc-aw-cat-col-sub' });
		}

		// ── Bottom Year Switcher Strip (Image 13) ──
		if (dirYears.length > 1) {
			const foot = stage.createDiv('bc-aw-stage-foot bc-mono');
			for (const y of dirYears) {
				const yBtn = foot.createEl('button', { type: 'button', cls: 'bc-aw-foot-yr', text: y });
				yBtn.dataset.active = String(y === yr);
				yBtn.onclick = () => {
					this.activeYear = y;
					this.cb.onSubNavChanged?.();
					redraw();
				};
			}
		}
	}
}
