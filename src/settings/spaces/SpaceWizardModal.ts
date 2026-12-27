import type { App } from 'obsidian';
import type {
	CurioSettings,
	IndexMetricConfig,
	PropertyDescriptor,
	SpaceConfig,
	SpaceSourceMode,
	VaultRecord,
	WidgetConfig,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { extractDate, toFiniteNumber } from '../../core/DateUtils';
import {
	attachEditorialSuggester,
	createEditorialDropdown,
	createEditorialSegmented,
	createIcon,
	setButtonContent,
} from '../../ui/primitives';
import { createEditorialModal } from '../../ui/primitives/ModalShell';
import { t } from '../../i18n';
import { createEmptySpace, uid } from '../SettingsRenderer';
import { getVaultFolders, getVaultPropertyKeys, getVaultPropertyValues, getVaultTags } from '../VaultSuggester';
import { buildTypedPropertyOptions } from './SpacePropertyOptions';

const WIZARD_DRAFT_ID = '__bc_wizard_draft__';
const LIVE_COUNT_DEBOUNCE_MS = 180;
const IMAGE_PATH_EXT_RE = /\.(png|jpe?g|webp|gif|avif|svg)(\?[^#\s]*)?(#\S*)?$/i;

export interface DetectedWizardRoles {
	primaryDate: string;
	coverImage: string;
	diaryStartDate: string;
	diaryEndDate: string;
	diaryRatingField: string;
	diaryRatingScale: number;
}

export interface SpaceWizardModalParams {
	studioRoot: HTMLElement;
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSelectSpace: (id: string | null) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/** Deep-clones a SpaceConfig with fresh unique IDs and localized "(Copy)" name. */
export function cloneSpaceConfig(source: SpaceConfig): SpaceConfig {
	const copy = JSON.parse(JSON.stringify(source)) as SpaceConfig;
	copy.id = uid('sp');
	copy.name = `${source.name} (${t('base_copy_suffix')})`;

	const viewIdMap = new Map<string, string>();
	copy.baseViews = (copy.baseViews ?? []).map((v) => {
		const nextId = uid('view');
		viewIdMap.set(v.id, nextId);
		return { ...v, id: nextId };
	});
	if (copy.activeBaseViewId && viewIdMap.has(copy.activeBaseViewId)) {
		copy.activeBaseViewId = viewIdMap.get(copy.activeBaseViewId);
	}

	const tabIdMap = new Map<string, string>();
	if (copy.dashboardTabs) {
		copy.dashboardTabs = copy.dashboardTabs.map((tab) => {
			const nextId = uid('tab');
			tabIdMap.set(tab.id, nextId);
			return {
				...tab,
				id: nextId,
				widgets: (tab.widgets ?? []).map(w => ({ ...w, id: uid('w') })),
				indexStrip: (tab.indexStrip ?? []).map(m => ({ ...m, id: uid('ix') })),
			};
		});
		if (copy.activeDashboardTabId && tabIdMap.has(copy.activeDashboardTabId)) {
			copy.activeDashboardTabId = tabIdMap.get(copy.activeDashboardTabId);
		}
	}

	copy.widgets = (copy.widgets ?? []).map(w => ({ ...w, id: uid('w') }));
	copy.indexStrip = (copy.indexStrip ?? []).map(m => ({ ...m, id: uid('ix') }));
	if (copy.homeBlocks) {
		copy.homeBlocks = copy.homeBlocks.map(b => ({
			...b,
			id: uid('hb'),
			viewId: b.viewId && viewIdMap.has(b.viewId) ? viewIdMap.get(b.viewId) : b.viewId,
		}));
	}
	if (copy.homeWidgets) {
		copy.homeWidgets = copy.homeWidgets.map(w => ({ ...w, id: uid('w') }));
	}
	if (copy.profileWidgets) {
		copy.profileWidgets = copy.profileWidgets.map(w => ({ ...w, id: uid('w') }));
	}
	return copy;
}

/**
 * Statistically infers Space roles from matched notes' live schema & values
 * (zero hardcoded property names — purely temporal ordering, image value shape, and bounded numeric scales).
 */
export function inferWizardRoles(
	records: VaultRecord[],
	schema: PropertyDescriptor[],
	spaceIndex: SpaceIndex,
): DetectedWizardRoles {
	const noteProps = schema.filter(p => p.kind === 'note');
	const dateProps = noteProps.filter(p => p.type === 'date');
	const textProps = noteProps.filter(p => p.type === 'text');
	const numProps = noteProps.filter(p => p.type === 'number');

	const sample = records.slice(0, 120);

	// 1. Dates: infer primaryDate / diaryStartDate / diaryEndDate via pairwise chronological ordering
	let primaryDate = '';
	let diaryStartDate = '';
	let diaryEndDate = '';

	if (dateProps.length === 0) {
		primaryDate = 'file.mtime';
		diaryEndDate = 'file.mtime';
	} else if (dateProps.length === 1) {
		primaryDate = dateProps[0].key;
		diaryEndDate = dateProps[0].key;
	} else if (dateProps.length >= 2) {
		const topDates = dateProps.slice(0, 6);
		let bestPair: { start: string; end: string; score: number } | null = null;
		for (let i = 0; i < topDates.length; i++) {
			for (let j = 0; j < topDates.length; j++) {
				if (i === j) continue;
				const a = topDates[i];
				const b = topDates[j];
				let co = 0;
				let le = 0;
				let lt = 0;
				let onlyA = 0;
				for (const r of sample) {
					const da = extractDate(r.fields[a.key]);
					const db = extractDate(r.fields[b.key]);
					if (da && db) {
						co++;
						if (da.getTime() <= db.getTime()) le++;
						if (da.getTime() < db.getTime()) lt++;
					} else if (da && !db) {
						onlyA++;
					}
				}
				if (co >= 2 && le / co >= 0.75 && lt >= 1) {
					const score = co + onlyA * 0.5 + (a.coverage + b.coverage) * 10;
					if (!bestPair || score > bestPair.score) {
						bestPair = { start: a.key, end: b.key, score };
					}
				}
			}
		}
		if (bestPair) {
			diaryStartDate = bestPair.start;
			diaryEndDate = bestPair.end;
			primaryDate = bestPair.end;
		} else {
			primaryDate = dateProps[0].key;
			diaryEndDate = dateProps[0].key;
		}
	}

	// 2. Cover image: detect text property whose values resolve to image paths/URLs
	let coverImage = '';
	let bestCoverScore = 0;
	const imgSample = records.slice(0, 50);
	for (const p of textProps) {
		let nonEmpty = 0;
		let imgHits = 0;
		for (const r of imgSample) {
			const raw = r.fields[p.key];
			if (typeof raw !== 'string') continue;
			const s = raw.trim();
			if (!s) continue;
			nonEmpty++;
			if (/^data:image\/(png|jpe?g|webp|gif|avif);/i.test(s)) {
				imgHits++;
				continue;
			}
			const wikiMatch = s.match(/^\[\[(.*?)(?:\]\]|\|)/);
			const target = wikiMatch ? wikiMatch[1].trim() : s;
			if (IMAGE_PATH_EXT_RE.test(target)) {
				if (/^https?:\/\//i.test(target) || spaceIndex.resolveImageSrc(s) !== null) {
					imgHits++;
				}
			}
		}
		if (imgHits >= 1 && nonEmpty > 0 && imgHits / nonEmpty >= 0.5) {
			const score = imgHits * 10 + p.coverage * 5;
			if (score > bestCoverScore) {
				bestCoverScore = score;
				coverImage = p.key;
			}
		}
	}

	if (!coverImage && imgSample.length > 0) {
		let embeddedHits = 0;
		for (const r of imgSample) {
			const rawCover = r.fileFields?.['file.cover'];
			if (typeof rawCover === 'string' && rawCover.trim().length > 0) {
				embeddedHits++;
			}
		}
		if (
			(imgSample.length <= 5 && embeddedHits >= 1) ||
			(imgSample.length > 5 && embeddedHits / imgSample.length >= 0.15)
		) {
			coverImage = 'file.cover';
		}
	}

	// 3. Rating field: bounded non-negative numeric scale (0..5, 0..10, 0..100) with regular score increments
	let diaryRatingField = '';
	let diaryRatingScale = 10;
	let bestRatingScore = 0;
	for (const p of numProps) {
		if (p.coverage < 0.05) continue;
		const nums: number[] = [];
		for (const r of sample) {
			const n = toFiniteNumber(r.fields[p.key]);
			if (n !== null) nums.push(n);
		}
		if (!nums.length) continue;
		const min = Math.min(...nums);
		const max = Math.max(...nums);
		const distinct = new Set(nums).size;
		if (min < 0 || max > 100) continue;
		if (nums.length >= 4 && distinct < 2) continue;
		if (distinct <= 2 && min === 0 && max === 1) continue;

		let scale: number;
		let tierBonus: number;
		if (max <= 5) {
			scale = 5;
			tierBonus = 30;
		} else if (max <= 10) {
			scale = 10;
			tierBonus = 28;
		} else {
			scale = 100;
			tierBonus = 10;
		}

		let halfStepCount = 0;
		for (const n of nums) {
			if (Math.abs(n * 2 - Math.round(n * 2)) < 0.05) halfStepCount++;
		}
		const regularity = halfStepCount / nums.length;
		const score = tierBonus + regularity * 15 + p.coverage * 20;
		if (score > bestRatingScore) {
			bestRatingScore = score;
			diaryRatingField = p.key;
			diaryRatingScale = scale;
		}
	}

	return {
		primaryDate,
		coverImage,
		diaryStartDate,
		diaryEndDate,
		diaryRatingField,
		diaryRatingScale,
	};
}

/**
 * Configures a 0-YAML plain Markdown Space with sensible writing/knowledge modules
 * and a starter dashboard powered by built-in `file.*` virtual metrics.
 */
export function applyPlainNotesStarter(sp: SpaceConfig, roles: DetectedWizardRoles): void {
	sp.features.ratingsEnabled = false;
	sp.features.awardsEnabled = false;
	sp.features.notesEnabled = true;
	sp.features.notesSourceMode = 'body';
	sp.features.diaryEnabled = true;
	sp.features.diaryEndDate = roles.diaryEndDate || 'file.mtime';

	const starterStrip: IndexMetricConfig[] = [
		{ id: uid('ix'), label: 'Total Notes', field: 'file.name', aggregation: 'count' },
		{ id: uid('ix'), label: 'Total Words', field: 'file.words', aggregation: 'sum' },
		{ id: uid('ix'), label: 'Backlinks', field: 'file.backlinks', aggregation: 'sum' },
		{ id: uid('ix'), label: 'Open Tasks', field: 'file.tasksOpen', aggregation: 'sum' },
	];

	const starterWidgets: WidgetConfig[] = [
		{
			id: uid('w'),
			type: 'heatmap',
			title: 'Activity Heatmap',
			field: 'file.mtime',
			span: 12,
		},
		{
			id: uid('w'),
			type: 'activity',
			title: 'Monthly Notes',
			field: 'file.mtime',
			resolution: 'monthly',
			activityStyle: 'bar',
			span: 6,
		},
		{
			id: uid('w'),
			type: 'distribution',
			title: 'Top Tags',
			field: 'file.tags',
			chartStyle: 'bar-horizontal',
			topN: 8,
			span: 6,
		},
		{
			id: uid('w'),
			type: 'ranking',
			title: 'Longest Notes',
			field: 'file.words',
			chartStyle: 'bar-horizontal',
			topN: 8,
			unit: 'w',
			span: 6,
		},
		{
			id: uid('w'),
			type: 'ranking',
			title: 'Most Linked Notes',
			field: 'file.backlinks',
			chartStyle: 'bar-horizontal',
			topN: 8,
			span: 6,
		},
	];

	sp.indexStrip = starterStrip;
	sp.widgets = starterWidgets;
	if (sp.dashboardTabs?.[0]) {
		sp.dashboardTabs[0].indexStrip = starterStrip.map(m => ({ ...m }));
		sp.dashboardTabs[0].widgets = starterWidgets.map(w => ({ ...w }));
	}
}

/** 2-Step Guided Space Wizard Modal (Step 1: Name + Source + Live Count -> Step 2: Confirm Auto-Detected Roles). */
export function openSpaceWizardModal(params: SpaceWizardModalParams): void {
	const { studioRoot, app, settings, spaceIndex, onSelectSpace, rerender, onSave } = params;

	let countTimer: number | null = null;
	const clearCountTimer = () => {
		if (countTimer !== null) {
			window.clearTimeout(countTimer);
			countTimer = null;
		}
	};

	// Session-scoped cache for vault property values keyed by trimmed property key
	const propValuesCache = new Map<string, string[]>();
	const getCachedPropValues = (key: string): string[] => {
		const trimmed = key.trim();
		if (!trimmed) return [];
		let cached = propValuesCache.get(trimmed);
		if (!cached) {
			cached = getVaultPropertyValues(app, trimmed);
			propValuesCache.set(trimmed, cached);
		}
		return cached;
	};

	let step: 1 | 2 = 1;
	let step1Chip: HTMLSpanElement | null = null;
	let step2Chip: HTMLSpanElement | null = null;

	const modal = createEditorialModal({
		studioRoot,
		maxWidth: '520px',
		ariaLabel: t('set_wizard_title'),
		headerExtra: (head) => {
			const headLeft = head.createDiv();
			headLeft.classList.add('bc-s-43');
			headLeft.createDiv({ text: t('set_wizard_title'), cls: 'bc-display' }).classList.add('bc-s-44');

			const stepsBar = headLeft.createDiv();
			stepsBar.classList.add('bc-u-inline-row');
			step1Chip = stepsBar.createSpan({ text: t('set_wizard_step1'), cls: 'bc-span-chip' });
			step1Chip.dataset.active = 'true';
			step2Chip = stepsBar.createSpan({ text: t('set_wizard_step2'), cls: 'bc-span-chip' });
			step2Chip.dataset.active = 'false';
		},
		onClose: () => {
			spaceIndex.invalidate(WIZARD_DRAFT_ID);
		},
	});
	const { box, close } = modal;

	const body = box.createDiv();
	body.classList.add('bc-s-42');
	const defaultSpaceName = () => t('set_space_default_name', { n: settings.spaces.length + 1 });
	let draftName = defaultSpaceName();
	let draftMode: SpaceSourceMode = 'folder';
	let draftValue = '';
	let draftPropKey = '';
	let draftPropVal = '';
	let roles: DetectedWizardRoles = {
		primaryDate: '',
		coverImage: '',
		diaryStartDate: '',
		diaryEndDate: '',
		diaryRatingField: '',
		diaryRatingScale: 10,
	};
	let inferredSourceSig = '';

	const buildDraftSpace = (): SpaceConfig => {
		const sp = createEmptySpace(draftName.trim() || defaultSpaceName());
		sp.id = WIZARD_DRAFT_ID;
		sp.source = {
			mode: draftMode,
			value: draftValue.trim(),
			...(draftMode === 'property'
				? { propertyKey: draftPropKey.trim(), propertyValue: draftPropVal.trim() }
				: {}),
		};
		return sp;
	};

	const getSourceSig = () => `${draftMode}|${draftValue.trim()}|${draftPropKey.trim()}|${draftPropVal.trim()}`;

	const evaluateDraft = (): { records: VaultRecord[]; schema: PropertyDescriptor[] } => {
		const draft = buildDraftSpace();
		spaceIndex.invalidate(WIZARD_DRAFT_ID);
		const records = spaceIndex.getBaseRecords(draft);
		const schema = spaceIndex.getSchema(draft);
		return { records, schema };
	};

	const mkLbl = (parent: HTMLElement, text: string) => {
		const el = parent.createDiv({ text, cls: 'bc-mono' });
		el.classList.add('bc-s-46');
		return el;
	};

	const renderModal = () => {
		clearCountTimer();
		if (step1Chip) step1Chip.dataset.active = String(step === 1);
		if (step2Chip) step2Chip.dataset.active = String(step === 2);
		body.empty();

		if (step === 1) {
			// Name
			const nameWrap = body.createDiv();
			mkLbl(nameWrap, t('set_space_name'));
			const nameInput = nameWrap.createEl('input', {
				type: 'text',
				cls: 'bc-input',
				placeholder: t('set_space_name_ph'),
				value: draftName,
			});
			nameInput.classList.add('bc-w-full');
			nameInput.addEventListener('input', () => { draftName = nameInput.value; });

			// Source mode
			const srcWrap = body.createDiv();
			mkLbl(srcWrap, t('set_source'));
			const srcRow = srcWrap.createDiv();
			srcRow.classList.add('bc-s-47');

			createEditorialSegmented<SpaceSourceMode>({
				parent: srcRow,
				value: draftMode,
				options: [
					{ value: 'folder', label: t('set_source_folder') },
					{ value: 'tag', label: t('set_source_tag') },
					{ value: 'property', label: t('set_source_property') },
				],
				onChange: (mode) => {
					draftMode = mode;
					renderModal();
				},
			});

			const previewRow = body.createDiv('bc-settings-banner');
			previewRow.classList.add('bc-s-48');
			const previewLeft = previewRow.createDiv();
			previewLeft.classList.add('bc-s-49');
			createIcon(previewLeft, 'layers', 14);
			const matchText = previewLeft.createSpan({ cls: 'bc-mono' });
			matchText.classList.add('bc-u-accent');

			const computeLiveCount = () => {
				if (!matchText.isConnected) return;
				const draft = buildDraftSpace();
				const count = spaceIndex.countMatchedFiles(draft);
				matchText.setText(t('set_wizard_matched', { count }));
			};

			const updateLiveCount = (immediate = false) => {
				clearCountTimer();
				if (immediate) {
					computeLiveCount();
					return;
				}
				countTimer = window.setTimeout(() => {
					countTimer = null;
					computeLiveCount();
				}, LIVE_COUNT_DEBOUNCE_MS);
			};

			if (draftMode === 'property') {
				const propGrid = srcRow.createDiv('bc-field-grid-2');
				const pkIn = propGrid.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mono',
					placeholder: t('set_source_prop_key_ph'),
					value: draftPropKey,
				});
				pkIn.classList.add('bc-w-full');
				pkIn.addEventListener('input', () => {
					draftPropKey = pkIn.value;
					updateLiveCount();
				});
				attachEditorialSuggester({
					input: pkIn,
					cacheCandidates: true,
					getCandidates: () => getVaultPropertyKeys(app),
					onSelect: (v) => {
						pkIn.value = v;
						draftPropKey = v;
						updateLiveCount(true);
					},
				});

				const pvIn = propGrid.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mono',
					placeholder: t('set_source_prop_val_ph'),
					value: draftPropVal,
				});
				pvIn.classList.add('bc-w-full');
				pvIn.addEventListener('input', () => {
					draftPropVal = pvIn.value;
					updateLiveCount();
				});
				attachEditorialSuggester({
					input: pvIn,
					getCandidates: () => getCachedPropValues(draftPropKey),
					onSelect: (v) => {
						pvIn.value = v;
						draftPropVal = v;
						updateLiveCount(true);
					},
				});
			} else {
				const valIn = srcRow.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mono',
					placeholder: draftMode === 'folder' ? t('set_source_folder_ph') : t('set_source_tag_ph'),
					value: draftValue,
				});
				valIn.classList.add('bc-w-full');
				valIn.addEventListener('input', () => {
					draftValue = valIn.value;
					updateLiveCount();
				});
				attachEditorialSuggester({
					input: valIn,
					cacheCandidates: true,
					getCandidates: () => draftMode === 'folder' ? getVaultFolders(app) : getVaultTags(app),
					onSelect: (v) => {
						valIn.value = v;
						draftValue = v;
						updateLiveCount(true);
					},
				});
			}

			updateLiveCount(true);

			const foot = body.createDiv();
			foot.classList.add('bc-s-51');
			const cancelBtn = foot.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn' });
			cancelBtn.onclick = close;
			const nextBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent' });
			setButtonContent(nextBtn, 'arrow-right', t('inspector_next'), 13);
			nextBtn.onclick = () => {
				step = 2;
				renderModal();
			};
		} else {
			// Step 2: Auto-Detected Roles Confirmation
			const { records, schema } = evaluateDraft();
			const sig = getSourceSig();
			if (inferredSourceSig !== sig) {
				roles = inferWizardRoles(records, schema, spaceIndex);
				inferredSourceSig = sig;
			}

			const noteProps = schema.filter(p => p.kind === 'note');
			const dateOpts = buildTypedPropertyOptions(schema, 'date', { includeFileProps: true });
			const textProps = noteProps.filter(p => p.type === 'text');
			const numOpts = buildTypedPropertyOptions(noteProps, 'number');

			const summaryBar = body.createDiv('bc-settings-banner');
			summaryBar.classList.add('bc-s-48');
			summaryBar.createSpan({ text: draftName.trim() || defaultSpaceName() }).classList.add('bc-s-52');
			const cntSpan = summaryBar.createSpan({
				text: t('set_live_count', { notes: records.length, props: noteProps.length }),
				cls: 'bc-mono',
			});
			cntSpan.classList.add('bc-u-accent');

			const grid1 = body.createDiv('bc-field-grid-2');

			const colPrimary = grid1.createDiv();
			mkLbl(colPrimary, t('set_role_primary_date'));
			createEditorialDropdown({
				parent: colPrimary,
				fullWidth: true,
				mono: true,
				searchable: dateOpts.length > 6,
				value: roles.primaryDate,
				options: [{ value: '', label: t('none') }, ...dateOpts],
				onChange: (v) => { roles.primaryDate = v; },
			});

			const colCover = grid1.createDiv();
			mkLbl(colCover, t('set_role_cover'));
			const hasFileCover = schema.some(p => p.key === 'file.cover') || roles.coverImage === 'file.cover';
			createEditorialDropdown({
				parent: colCover,
				fullWidth: true,
				mono: true,
				searchable: textProps.length + (hasFileCover ? 1 : 0) > 6,
				value: roles.coverImage,
				options: [
					{ value: '', label: t('none') },
					...textProps.map(p => ({ value: p.key, label: p.key, meta: `${Math.round(p.coverage * 100)}%` })),
					...(hasFileCover ? [{ value: 'file.cover', label: 'file.cover', meta: 'file' }] : []),
				],
				onChange: (v) => { roles.coverImage = v; },
			});

			const grid2 = body.createDiv('bc-field-grid-2');

			const colStart = grid2.createDiv();
			mkLbl(colStart, t('set_diary_start_date'));
			createEditorialDropdown({
				parent: colStart,
				fullWidth: true,
				mono: true,
				searchable: dateOpts.length > 6,
				value: roles.diaryStartDate,
				options: [{ value: '', label: t('none') }, ...dateOpts],
				onChange: (v) => { roles.diaryStartDate = v; },
			});

			const colEnd = grid2.createDiv();
			mkLbl(colEnd, t('set_diary_end_date'));
			createEditorialDropdown({
				parent: colEnd,
				fullWidth: true,
				mono: true,
				searchable: dateOpts.length > 6,
				value: roles.diaryEndDate,
				options: [{ value: '', label: t('none') }, ...dateOpts],
				onChange: (v) => { roles.diaryEndDate = v; },
			});

			const colRating = body.createDiv();
			mkLbl(colRating, t('set_diary_rating_field'));
			createEditorialDropdown({
				parent: colRating,
				fullWidth: true,
				mono: true,
				searchable: numOpts.length > 6,
				value: roles.diaryRatingField,
				options: [{ value: '', label: t('none') }, ...numOpts],
				onChange: (v) => { roles.diaryRatingField = v; },
			});

			const foot = body.createDiv();
			foot.classList.add('bc-s-53');
			const backBtn = foot.createEl('button', { type: 'button', cls: 'bc-btn' });
			setButtonContent(backBtn, 'arrow-left', t('inspector_prev'), 13);
			backBtn.onclick = () => {
				step = 1;
				renderModal();
			};

			const footRight = foot.createDiv();
			footRight.classList.add('bc-s-54');
			const cancelBtn = footRight.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn' });
			cancelBtn.onclick = close;

			const createBtn = footRight.createEl('button', {
				type: 'button',
				text: t('set_wizard_create'),
				cls: 'bc-btn bc-btn-accent',
			});
			let creating = false;
			createBtn.onclick = async () => {
				if (creating) return;
				creating = true;
				createBtn.disabled = true;
				try {
					const sp = createEmptySpace(draftName.trim() || defaultSpaceName());
					sp.source = {
						mode: draftMode,
						value: draftValue.trim(),
						...(draftMode === 'property'
							? { propertyKey: draftPropKey.trim(), propertyValue: draftPropVal.trim() }
							: {}),
					};
					if (roles.primaryDate) sp.roles.primaryDate = roles.primaryDate;
					if (roles.coverImage) {
						sp.roles.coverImage = roles.coverImage;
						if (sp.baseViews[0]) sp.baseViews[0].imageProperty = roles.coverImage;
					}
					if (roles.diaryStartDate) sp.features.diaryStartDate = roles.diaryStartDate;
					if (roles.diaryEndDate) sp.features.diaryEndDate = roles.diaryEndDate;
					if (roles.diaryStartDate || roles.diaryEndDate) {
						sp.features.diaryEnabled = true;
					}
					if (roles.diaryRatingField) {
						sp.features.diaryRatingField = roles.diaryRatingField;
						sp.features.diaryRatingScale = roles.diaryRatingScale || 10;
					}
					const isPlainNotesSpace = records.length > 0 && noteProps.length === 0;
					if (isPlainNotesSpace) {
						applyPlainNotesStarter(sp, roles);
					}
					settings.spaces.push(sp);
					onSelectSpace(sp.id);
					settings.activeSpaceId = sp.id;
					spaceIndex.invalidate();
					await onSave(true);
					close();
					rerender();
				} finally {
					creating = false;
					createBtn.disabled = false;
				}
			};
		}
	};

	renderModal();
	let focusRaf: number | null = window.requestAnimationFrame(() => {
		focusRaf = null;
		const firstInput = box.querySelector<HTMLInputElement>('input.bc-input');
		if (firstInput?.isConnected) {
			firstInput.focus();
			firstInput.select();
		}
	});
	modal.onDispose(() => {
		clearCountTimer();
		if (focusRaf !== null) {
			window.cancelAnimationFrame(focusRaf);
			focusRaf = null;
		}
	});
}
