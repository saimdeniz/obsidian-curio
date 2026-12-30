import type { TFile } from 'obsidian';
import type { InspectorViewMode, SpaceConfig, SpaceListConfig, SpaceQuickAction, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { resolveInspectorBackdrop, resolveRecordCoverSrc } from '../../core/CoverResolver';
import { isRecordFavorite, isYamlFavorite } from '../../core/FavoritesUtils';
import { FormulaEngine } from '../../core/FormulaEngine';
import { toFiniteNumber } from '../../core/DateUtils';
import { safeStr, uid } from '../../core/utils';
import { appendStarRating, exactFiveStars, getSpaceRatingConfig } from '../../core/RatingUtils';
import { renderCoverStudioOverlays, renderInspectorCoverProgress } from '../CoverStudioRenderer';
import { closePopoverForHost, createAnchoredPopover, createIcon } from '../primitives';
import { renderInspectorLinksBar } from '../InspectorLinksBar';
import { t } from '../../i18n';

export interface InspectorHeaderParams {
	drawer: HTMLElement;
	rec: VaultRecord;
	space: SpaceConfig;
	viewMode: InspectorViewMode;
	onChangeViewMode: (mode: InspectorViewMode) => void;
	onOpenNote: () => void;
	/** Serendipity: shown only when provided. */
	onPickAnother?: () => void;
	onClose: () => void;
}

/** Renders the minimalist fixed top header bar of SideInspector (zero horizontal shift across Studio <-> YAML). */
export function renderInspectorHeader(params: InspectorHeaderParams): void {
	const {
		drawer,
		rec,
		space,
		viewMode,
		onChangeViewMode,
		onOpenNote,
		onPickAnother,
		onClose,
	} = params;

	const head = drawer.createDiv('bc-inspector-head');
	const crumb = head.createSpan({
		text: `${t('inspector_label').toUpperCase()} · ${safeStr(rec.fileFields['file.folder']) || space.name}`,
		cls: 'bc-mono',
	});
	crumb.classList.add('bc-s-104');

	const headBtns = head.createDiv('bc-insp-head-btns');

	// Dual-Mode Switcher (Studio View <-> YAML Properties) — fixed position, 0px shift!
	const modeSeg = headBtns.createDiv('bc-insp-mode-seg bc-mono');
	const mkModeBtn = (mode: InspectorViewMode, label: string) => {
		const b = modeSeg.createEl('button', {
			type: 'button',
			text: label,
			cls: 'bc-insp-mode-btn',
		});
		b.dataset.active = String(viewMode === mode);
		b.onclick = (e) => {
			e.stopPropagation();
			if (viewMode !== mode) onChangeViewMode(mode);
		};
	};
	mkModeBtn('studio', t('insp_mode_studio'));
	mkModeBtn('yaml', t('insp_mode_yaml'));

	if (onPickAnother) {
		const pickBtn = headBtns.createEl('button', {
			type: 'button',
			cls: 'bc-insp-ico-btn',
			attr: { 'aria-label': t('insp_pick_another') },
		});
		createIcon(pickBtn, 'shuffle', 15);
		pickBtn.onclick = (e) => {
			e.stopPropagation();
			onPickAnother();
		};
	}

	const openBtn = headBtns.createEl('button', {
		type: 'button',
		cls: 'bc-insp-ico-btn is-accent',
		attr: { 'aria-label': t('inspector_open') },
	});
	createIcon(openBtn, 'external-link', 15);
	openBtn.onclick = () => onOpenNote();

	const closeBtn = headBtns.createEl('button', {
		type: 'button',
		cls: 'bc-insp-ico-btn',
		attr: { 'aria-label': 'Close (Esc)' },
	});
	createIcon(closeBtn, 'x', 15);
	closeBtn.onclick = onClose;
}

export interface InspectorHeroParams {
	body: HTMLElement;
	rec: VaultRecord;
	file?: TFile | null;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	writeProp: (key: string, nextValue: unknown, rerenderSelf?: boolean) => Promise<void>;
	onToggleFavorite: () => void;
	onLinksChanged: () => void;
	onListsChanged?: () => void;
	/** View History button anchored cleanly in the top-right corner of the Hero card. */
	onOpenHistory?: () => void;
	/** Zero-hardcoded Space-configured note-level Obsidian command shortcuts. */
	quickActions?: { action: SpaceQuickAction; label: string }[];
	onRunQuickAction?: (action: SpaceQuickAction) => void;
}

/** Renders Layer 1: Atmospheric Mini-Hero (cover with corner favorite badge, title, top-right List + History actions, path, 5★ rating) + Pinned Quick-Link Strip. */
export function renderInspectorHero(params: InspectorHeroParams): HTMLElement {
	const {
		body, rec, file, space, spaceIndex, writeProp, onToggleFavorite,
		onLinksChanged, onListsChanged, onOpenHistory, quickActions, onRunQuickAction,
	} = params;

	const isFav = () => isRecordFavorite(space, rec);
	const wireFavButton = (btn: HTMLButtonElement) => {
		const syncFavState = (active: boolean) => {
			btn.dataset.active = String(active);
			btn.classList.toggle('is-fav', active);
			const yamlFav = isYamlFavorite(space, rec.fields);
			const pinned = (space.pinnedFavorites ?? []).includes(rec.filePath);
			btn.setAttribute(
				'aria-label',
				yamlFav && !pinned ? t('fav_from_yaml', { prop: space.features.favoriteProperty ?? '' }) : (active ? t('fav_remove') : t('fav_add')),
			);
		};
		syncFavState(isFav());
		btn.onclick = (e) => {
			e.stopPropagation();
			const favProp = space.features.favoriteProperty?.trim();
			const favValRaw = space.features.favoriteValue?.trim();
			const nextFav = !isFav();
			if (favProp) {
				// Two-way YAML sync: respect configured favoriteValue (boolean / scalar / list)
				let writeVal: unknown = nextFav;
				const curRaw = rec.fields[favProp];
				if (favValRaw) {
					const low = favValRaw.toLowerCase();
					if (low === 'true' || low === 'false') {
						const targetBool = low === 'true';
						writeVal = nextFav ? targetBool : !targetBool;
					} else if (Array.isArray(curRaw)) {
						const filtered: unknown[] = (curRaw as unknown[]).filter(v => {
							const s = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
							return s.trim().toLowerCase() !== low;
						});
						writeVal = nextFav ? [...filtered, favValRaw] : filtered;
					} else {
						const num = Number(favValRaw);
						const scalar = Number.isFinite(num) && favValRaw !== '' ? num : favValRaw;
						writeVal = nextFav ? scalar : '';
					}
				}
				rec.fields[favProp] = writeVal;
				space.pinnedFavorites = (space.pinnedFavorites ?? []).filter(fp => fp !== rec.filePath);
				rec.fileFields['file.favorite'] = nextFav;
				if (file) spaceIndex.invalidateFile(file);
				else spaceIndex.invalidate(space.id);
				syncFavState(nextFav);
				void writeProp(favProp, writeVal, false).then(() => onToggleFavorite());
				return;
			}
			const cur = [...(space.pinnedFavorites ?? [])];
			const idx = cur.indexOf(rec.filePath);
			if (idx >= 0) cur.splice(idx, 1);
			else cur.push(rec.filePath);
			space.pinnedFavorites = cur;
			rec.fileFields['file.favorite'] = isRecordFavorite(space, rec);
			spaceIndex.invalidate(space.id);
			syncFavState(isFav());
			onToggleFavorite();
		};
	};

	const hero = body.createDiv('bc-insp-hero');
	const coverSrc = resolveRecordCoverSrc(space, rec, spaceIndex);
	const backdrop = resolveInspectorBackdrop(space, rec, spaceIndex, coverSrc);
	const glow = hero.createDiv('bc-insp-hero-glow');
	const favPropKey = space.features.favoriteProperty?.trim().toLowerCase();
	const hasFavCoverBadge = Boolean(
		favPropKey && space.coverStudio?.slots?.some(s => s.property?.trim().toLowerCase() === favPropKey),
	);
	if (backdrop.src) {
		const safeBgUrl = backdrop.src.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
		glow.style.backgroundImage = `url("${safeBgUrl}")`;
		glow.setCssProps({ '--bc-insp-blur': `${backdrop.blurPx}px` });
		if (backdrop.isCustomBanner || backdrop.blurPct <= 45) {
			hero.classList.add('has-crisp-backdrop');
			hero.createDiv('bc-insp-hero-scrim');
		}
	}
	if (coverSrc) {
		const coverWrap = hero.createDiv('bc-insp-cover-wrap bc-card-media');
		coverWrap.createEl('img', {
			cls: 'bc-inspector-cover',
			attr: { loading: 'lazy', decoding: 'async', alt: rec.title, src: coverSrc },
		});
		renderCoverStudioOverlays(coverWrap, rec, space, spaceIndex);
	}

	const heroMeta = hero.createDiv('bc-insp-hero-info');

	// Top utility bar inside heroMeta: single-line truncated path on left + compact action icons on right
	const showListsBtn = space.features.listsEnabled !== false;
	const showHeroFavBtn = !hasFavCoverBadge;
	const hasQuickActions = Boolean(quickActions && quickActions.length > 0 && onRunQuickAction);
	const topMetaBar = heroMeta.createDiv('bc-insp-hero-topbar');
	const pathEl = topMetaBar.createDiv({
		text: rec.filePath,
		cls: 'bc-mono bc-insp-hero-path',
		attr: { 'aria-label': rec.filePath },
	});
	void pathEl;

	if (showListsBtn || showHeroFavBtn || onOpenHistory || hasQuickActions) {
		const heroActions = topMetaBar.createDiv('bc-insp-hero-actions');

		if (showHeroFavBtn) {
			const favBtn = heroActions.createEl('button', {
				type: 'button',
				cls: 'bc-insp-ico-btn bc-insp-hero-fav-btn',
			});
			createIcon(favBtn, 'heart', 14);
			wireFavButton(favBtn);
		}

		if (hasQuickActions && quickActions && onRunQuickAction) {
			const inlineMax = quickActions.length > 4 ? 3 : quickActions.length;
			const inlineList = quickActions.slice(0, inlineMax);
			const overflowList = quickActions.slice(inlineMax);

			for (const item of inlineList) {
				const qaBtn = heroActions.createEl('button', {
					type: 'button',
					cls: 'bc-insp-ico-btn',
					attr: { 'aria-label': item.label },
				});
				createIcon(qaBtn, item.action.icon || 'zap', 14);
				qaBtn.onclick = (e) => {
					e.stopPropagation();
					onRunQuickAction(item.action);
				};
			}

			if (overflowList.length > 0) {
				const moreBtn = heroActions.createEl('button', {
					type: 'button',
					cls: 'bc-insp-ico-btn',
					attr: { 'aria-label': t('qa_more_actions') },
				});
				createIcon(moreBtn, 'more-horizontal', 14);
				moreBtn.onclick = (e) => {
					e.stopPropagation();
					const popKey = `insp-qa-more-${rec.filePath}`;
					if (closePopoverForHost(moreBtn, popKey)) return;
					const { el: pop, close } = createAnchoredPopover({
						host: moreBtn,
						key: popKey,
						align: 'right',
						width: '236px',
						maxHeight: 320,
					});
					pop.addClass('bc-profile-flyout');
					for (const item of overflowList) {
						const row = pop.createEl('button', { type: 'button', cls: 'bc-flyout-item' });
						const l = row.createSpan('bc-flyout-item-l');
						createIcon(l, item.action.icon || 'zap', 14);
						l.createSpan({ text: item.label });
						row.onclick = () => {
							close();
							onRunQuickAction(item.action);
						};
					}
				};
			}
		}

		if (showListsBtn) {
			const staticLists = () => (space.lists ?? []).filter(l => l.kind === 'static');
			const countMemberships = () => staticLists().filter(l => (l.itemPaths ?? []).includes(rec.filePath)).length;

			const listBtn = heroActions.createEl('button', {
				type: 'button',
				cls: 'bc-insp-ico-btn bc-insp-hero-list-btn',
				attr: { 'aria-label': t('insp_add_to_list') },
			});
			createIcon(listBtn, 'list-plus', 14);
			const syncListBtn = () => {
				const cnt = countMemberships();
				listBtn.dataset.active = String(cnt > 0);
				listBtn.classList.toggle('is-accent', cnt > 0);
				listBtn.setAttribute('aria-label', cnt > 0 ? `${t('insp_add_to_list')} (${cnt})` : t('insp_add_to_list'));
			};
			syncListBtn();

			listBtn.onclick = (e) => {
				e.stopPropagation();
				const popKey = `insp-add-list-${rec.filePath}`;
				if (closePopoverForHost(listBtn, popKey)) return;
				const { el: pop } = createAnchoredPopover({
					host: listBtn,
					key: popKey,
					align: 'right',
					width: '276px',
				});
				pop.addClass('bc-insp-list-pop');
				let listFilter = '';

				const drawPop = () => {
					pop.empty();
					const lists = staticLists();
					const activeCnt = countMemberships();

					const head = pop.createDiv('bc-insp-list-head');
					const headL = head.createDiv('bc-insp-list-head-l');
					createIcon(headL, 'list-checks', 13);
					headL.createSpan({ text: t('insp_add_to_list'), cls: 'bc-insp-list-title bc-mono' });
					if (activeCnt > 0) {
						head.createSpan({ text: `${activeCnt}`, cls: 'bc-insp-list-sel-pill bc-mono' });
					}

					if (lists.length > 5) {
						const filterIn = pop.createEl('input', {
							type: 'text',
							cls: 'bc-input bc-insp-list-filter',
							placeholder: t('base_search'),
							value: listFilter,
						});
						filterIn.addEventListener('input', () => {
							listFilter = filterIn.value;
							renderRows();
						});
					}

					const rowsHost = pop.createDiv('bc-insp-list-scroll bc-scroll');
					const renderRows = () => {
						rowsHost.empty();
						const q = listFilter.trim().toLowerCase();
						const shown = q ? lists.filter(l => l.name.toLowerCase().includes(q)) : lists;
						if (!shown.length) {
							rowsHost.createDiv({ text: t('insp_lists_empty'), cls: 'bc-insp-list-empty bc-mono' });
							return;
						}
						for (const lst of shown) {
							const inList = (lst.itemPaths ?? []).includes(rec.filePath);
							const row = rowsHost.createEl('button', { type: 'button', cls: 'bc-insp-list-row' });
							row.dataset.active = String(inList);

							const box = row.createSpan('bc-insp-list-chk');
							if (inList) createIcon(box, 'check', 11);

							row.createSpan({ text: lst.name, cls: 'bc-insp-list-name' });
							row.createSpan({ text: String(lst.itemPaths?.length ?? 0), cls: 'bc-insp-list-cnt bc-mono' });

							row.onclick = () => {
								const paths = [...(lst.itemPaths ?? [])];
								const idx = paths.indexOf(rec.filePath);
								if (idx >= 0) paths.splice(idx, 1);
								else paths.push(rec.filePath);
								lst.itemPaths = paths;
								syncListBtn();
								drawPop();
								onListsChanged?.();
							};
						}
					};
					renderRows();

					const createRow = pop.createDiv('bc-insp-list-create');
					const newIn = createRow.createEl('input', {
						type: 'text',
						cls: 'bc-input bc-insp-list-new-in',
						placeholder: t('insp_new_list_ph'),
					});
					const addOk = createRow.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-accent bc-insp-list-new-btn',
						attr: { 'aria-label': t('insp_add_to_list') },
					});
					createIcon(addOk, 'plus', 13);

					const commitNew = () => {
						const name = newIn.value.trim();
						if (!name) return;
						if (!space.lists) space.lists = [];
						const nl: SpaceListConfig = {
							id: uid('list'),
							name,
							kind: 'static',
							itemPaths: [rec.filePath],
							createdAt: Date.now(),
						};
						space.lists.unshift(nl);
						syncListBtn();
						drawPop();
						onListsChanged?.();
					};
					addOk.onclick = commitNew;
					newIn.addEventListener('keydown', (ke) => {
						if (ke.key === 'Enter') { ke.preventDefault(); commitNew(); }
					});
				};
				drawPop();
			};
		}

		if (onOpenHistory) {
			const histBtn = heroActions.createEl('button', {
				type: 'button',
				cls: 'bc-insp-ico-btn',
				attr: { 'aria-label': t('insp_view_history') },
			});
			createIcon(histBtn, 'history', 14);
			histBtn.onclick = (e) => {
				e.stopPropagation();
				onOpenHistory();
			};
		}
	}

	const titleRow = heroMeta.createDiv('bc-insp-title-row');
	const h2 = titleRow.createDiv({
		text: rec.title,
		cls: 'bc-display bc-insp-hero-title',
		attr: { 'aria-label': rec.title },
	});
	void h2;

	// Fallback Favorite Heart next to title when note has no cover image and topMetaBar did not already render one
	if (!coverSrc && !showHeroFavBtn) {
		const favBtn = titleRow.createEl('button', {
			type: 'button',
			cls: 'bc-insp-ico-btn bc-fav-heart-btn',
		});
		favBtn.classList.add('bc-s-107');
		createIcon(favBtn, 'heart', 14);
		wireFavButton(favBtn);
	}

	// Interactive Click-to-Rate 5★ Control (kept cleanly inside Hero)
	const { field: ratingField, scale: ratingScale } = getSpaceRatingConfig(space);
	if (ratingField) {
		renderHeroRatingControl({
			parent: heroMeta,
			rec,
			space,
			ratingField,
			ratingScale,
			writeProp,
		});
	}

	renderInspectorCoverProgress(heroMeta, rec, space);

	// Slim full-width Quick-Link Rail directly below Hero (scales cleanly up to 6 pinned links without distorting cover layout)
	renderInspectorLinksBar({
		parent: body,
		space,
		record: rec,
		onChanged: onLinksChanged,
		inline: true,
	});

	return hero;
}

export interface HeroRatingControlParams {
	parent: HTMLElement;
	rec: VaultRecord;
	space: SpaceConfig;
	ratingField: string;
	ratingScale: number;
	writeProp: (key: string, nextValue: unknown, rerenderSelf?: boolean) => Promise<void>;
}

/** Interactive Click-to-Rate 5★ Control reusing RatingUtils star SVG rendering. */
export function renderHeroRatingControl(params: HeroRatingControlParams): void {
	const { parent, rec, space, ratingField, ratingScale, writeProp } = params;
	const isWritable = !ratingField.startsWith('formula.') && !ratingField.startsWith('file.');
	const rawVal = FormulaEngine.getRecordValue(rec, ratingField, space.formulas);
	const rawNum = toFiniteNumber(rawVal);
	const currentStars = exactFiveStars(rawVal, ratingScale) ?? 0;

	const bar = parent.createDiv('bc-insp-stars');

	const starsWrap = bar.createDiv();
	starsWrap.classList.add('bc-s-108');

	const starBtns: HTMLButtonElement[] = [];
	let lastPaintedStars = -1;

	const getStarValue = (btn: HTMLButtonElement, starIndex: number, e: MouseEvent): number => {
		const rect = btn.getBoundingClientRect();
		return (e.clientX - rect.left) < rect.width / 2 ? starIndex - 0.5 : starIndex;
	};
	const starsToScaled = (stars: number): number =>
		Math.round(((stars / 5) * ratingScale) * 10) / 10;
	const fmtScore = (n: number): string =>
		Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
	const formatPreview = (stars: number, scaled: number): string =>
		ratingScale === 5
			? `${fmtScore(scaled)} / 5`
			: `${fmtScore(scaled)} / ${ratingScale} (${fmtScore(stars)}★)`;

	const paintStars = (displayStars: number) => {
		if (displayStars === lastPaintedStars) return;
		lastPaintedStars = displayStars;

		// Reuse shared proportional star SVG cluster generator from RatingUtils
		const scratch = createSpan();
		const cluster = appendStarRating(scratch, displayStars, 5, 15);
		const svgs = Array.from(cluster.children) as SVGSVGElement[];

		for (let i = 1; i <= 5; i++) {
			const btn = starBtns[i - 1];
			const svg = svgs[i - 1];
			if (!btn || !svg) continue;
			btn.empty();
			btn.classList.remove('bc-text-hue-1');

			const fillFrac = Math.max(0, Math.min(1, displayStars - (i - 1)));
			if (fillFrac >= 0.96) {
				btn.dataset.filled = 'true';
			} else if (fillFrac >= 0.08) {
				btn.dataset.filled = 'half';
				btn.classList.add('bc-text-hue-1');
			} else {
				svg.removeAttribute('class');
				svg.setAttribute('opacity', '0.45');
				btn.dataset.filled = 'false';
			}
			btn.appendChild(svg);
		}
	};

	let editingNumeric = false;
	const scoreHost = bar.createSpan('bc-insp-star-val-host');
	const scoreLbl = scoreHost.createEl(isWritable ? 'button' : 'span', {
		type: isWritable ? 'button' : undefined,
		cls: isWritable ? 'bc-mono bc-insp-star-val is-editable' : 'bc-mono bc-insp-star-val',
		attr: isWritable ? { 'aria-label': t('insp_rate_exact_tip', { max: ratingScale }) } : undefined,
	});
	const restoreScoreLabel = () => {
		if (editingNumeric) return;
		scoreLbl.classList.remove('bc-text-accent', 'bc-text-faint');
		if (rawNum !== null) {
			scoreLbl.setText(`${fmtScore(rawNum)} / ${ratingScale}`);
		} else {
			scoreLbl.setText(t('insp_click_rate'));
			scoreLbl.classList.add('bc-text-faint');
		}
	};

	if (isWritable) {
		scoreLbl.onclick = (e) => {
			e.stopPropagation();
			if (editingNumeric) return;
			editingNumeric = true;
			scoreLbl.classList.add('bc-hidden');

			const editWrap = scoreHost.createSpan('bc-insp-star-num-edit');
			const inp = editWrap.createEl('input', {
				type: 'number',
				cls: 'bc-input bc-mono bc-insp-star-num-in',
				value: rawNum !== null ? fmtScore(rawNum) : '',
				placeholder: '0',
			});
			inp.min = '0';
			inp.max = String(ratingScale);
			inp.step = 'any';
			editWrap.createSpan({ text: `/ ${ratingScale}`, cls: 'bc-mono bc-insp-star-num-max' });

			let finished = false;
			const closeEdit = (commit: boolean) => {
				if (finished) return;
				finished = true;
				const rawTxt = inp.value.trim();
				editWrap.remove();
				editingNumeric = false;
				scoreLbl.classList.remove('bc-hidden');

				if (!commit) {
					paintStars(currentStars);
					restoreScoreLabel();
					return;
				}
				if (!rawTxt) {
					if (rawNum !== null) void writeProp(ratingField, '');
					else restoreScoreLabel();
					return;
				}
				const parsed = Number(rawTxt);
				if (!Number.isFinite(parsed) || parsed < 0) {
					paintStars(currentStars);
					restoreScoreLabel();
					return;
				}
				const clamped = Math.min(ratingScale, Math.round(parsed * 100) / 100);
				if (clamped !== rawNum) {
					void writeProp(ratingField, clamped);
				} else {
					restoreScoreLabel();
				}
			};

			inp.addEventListener('input', () => {
				const parsed = Number(inp.value.trim());
				if (Number.isFinite(parsed) && parsed >= 0) {
					paintStars(exactFiveStars(Math.min(ratingScale, parsed), ratingScale) ?? 0);
				}
			});
			inp.addEventListener('keydown', (ev) => {
				if (ev.key === 'Enter') {
					ev.preventDefault();
					ev.stopPropagation();
					closeEdit(true);
				} else if (ev.key === 'Escape') {
					ev.preventDefault();
					ev.stopPropagation();
					closeEdit(false);
				}
			});
			inp.addEventListener('blur', () => closeEdit(true));

			const win = inp.ownerDocument.defaultView ?? window;
			win.requestAnimationFrame(() => {
				if (!inp.isConnected) return;
				inp.focus();
				inp.select();
			});
		};
	}

	for (let star = 1; star <= 5; star++) {
		const fullScaled = starsToScaled(star);
		const btn = starsWrap.createEl('button', {
			type: 'button',
			cls: 'bc-insp-star-btn',
			attr: {
				'aria-label': formatPreview(star, fullScaled),
			},
		});
		if (!isWritable) {
			btn.classList.add('bc-u-cursor-default');
		} else {
			const previewAt = (e: MouseEvent) => {
				if (editingNumeric) return;
				const hoveredStars = getStarValue(btn, star, e);
				const hoveredScaled = starsToScaled(hoveredStars);
				const previewText = formatPreview(hoveredStars, hoveredScaled);
				paintStars(hoveredStars);
				btn.setAttribute('aria-label', previewText);
				scoreLbl.setText(previewText);
				scoreLbl.classList.remove('bc-text-faint');
				scoreLbl.classList.add('bc-text-accent');
			};
			btn.addEventListener('mouseenter', previewAt);
			btn.addEventListener('mousemove', previewAt);
			btn.addEventListener('click', (e) => {
				e.stopPropagation();
				const clickedStars = e.detail === 0 ? star : getStarValue(btn, star, e);
				const scaledScore = starsToScaled(clickedStars);
				void writeProp(ratingField, scaledScore);
			});
		}
		starBtns.push(btn);
	}

	paintStars(currentStars);
	restoreScoreLabel();

	if (isWritable) {
		starsWrap.addEventListener('mouseleave', () => {
			paintStars(currentStars);
			restoreScoreLabel();
		});
		bar.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			if (rawNum !== null) {
				void writeProp(ratingField, '');
			}
		});
	}

	if (isWritable && rawNum !== null) {
		const clearBtn = bar.createEl('button', {
			type: 'button',
			cls: 'bc-insp-star-clear',
			attr: { 'aria-label': t('dp_clear') },
		});
		createIcon(clearBtn, 'x', 11);
		clearBtn.onclick = (e) => {
			e.stopPropagation();
			void writeProp(ratingField, '');
		};
	}
}
