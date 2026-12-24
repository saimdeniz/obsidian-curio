import type { App } from 'obsidian';
import type { NotesSourceMode, PropertyDescriptor, SpaceConfig } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	attachEditorialSuggester,
	closePopoverForHost,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
	openPropertyPickerPopover,
} from '../../ui/primitives';
import { t } from '../../i18n';
import { getCommonHeadings } from '../VaultSuggester';
import { buildTypedPropertyOptions } from './SpacePropertyOptions';

export interface SpaceModulesSubTabContext {
	cardBody: HTMLElement;
	app: App;
	activeSpace: SpaceConfig;
	spaceIndex: SpaceIndex;
	schema: PropertyDescriptor[];
	noteProps: PropertyDescriptor[];
	mkSubLabel: (parent: HTMLElement, text: string) => HTMLElement;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

/** Renders the Modules sub-tab (Calendar, History, Notes, and Shelves toggles & pickers). */
export function renderSpaceModulesSubTab(ctx: SpaceModulesSubTabContext): void {
	const { cardBody, app, activeSpace, spaceIndex, schema, noteProps, mkSubLabel, rerender, onSave } = ctx;

	const mkModCard = (
		title: string,
		desc: string,
		enabled: boolean,
		onToggle: (on: boolean) => Promise<void>,
	): HTMLElement | null => {
		const card = cardBody.createDiv('bc-mod-card');
		card.dataset.enabled = String(enabled);
		const head = card.createDiv('bc-mod-head');
		const left = head.createDiv('bc-set-card-title-group');
		left.createDiv({ text: title, cls: 'bc-set-card-title' });
		left.createDiv({ text: desc, cls: 'bc-set-card-desc' });
		createEditorialToggle({
			parent: head,
			checked: enabled,
			onChange: onToggle,
		});
		return enabled ? card.createDiv('bc-mod-body') : null;
	};

	// 1. Calendar Module
	mkModCard(
		t('nav_calendar'),
		t('set_cal_mod_desc'),
		activeSpace.features.calendarEnabled,
		async (on) => { activeSpace.features.calendarEnabled = on; await onSave(true); rerender(); },
	);

	// 2. History Module (uses History labels + searchable PropertyPickerPopover for Ledger Columns)
	const histBody = mkModCard(
		t('set_history_view'),
		t('set_history_desc'),
		activeSpace.features.diaryEnabled,
		async (on) => { activeSpace.features.diaryEnabled = on; await onSave(true); rerender(); },
	);

	if (histBody) {
		const diaryDatesGrid = histBody.createDiv('bc-field-grid-2');
		const startDateOpts = buildTypedPropertyOptions(schema, 'date', {
			includeFileProps: true,
			currentValue: activeSpace.features.diaryStartDate,
		});
		const endDateOpts = buildTypedPropertyOptions(schema, 'date', {
			includeFileProps: true,
			currentValue: activeSpace.features.diaryEndDate,
		});

		const dStartCol = diaryDatesGrid.createDiv();
		mkSubLabel(dStartCol, t('set_history_start'));
		createEditorialDropdown({
			parent: dStartCol,
			fullWidth: true,
			mono: true,
			searchable: startDateOpts.length > 6,
			value: activeSpace.features.diaryStartDate ?? '',
			options: [{ value: '', label: t('none') }, ...startDateOpts],
			onChange: async (v) => { activeSpace.features.diaryStartDate = v || undefined; await onSave(false); rerender(); },
		});

		const dEndCol = diaryDatesGrid.createDiv();
		mkSubLabel(dEndCol, t('set_history_end'));
		createEditorialDropdown({
			parent: dEndCol,
			fullWidth: true,
			mono: true,
			searchable: endDateOpts.length > 6,
			value: activeSpace.features.diaryEndDate ?? '',
			options: [{ value: '', label: t('none') }, ...endDateOpts],
			onChange: async (v) => { activeSpace.features.diaryEndDate = v || undefined; await onSave(false); rerender(); },
		});

		const histRow2 = histBody.createDiv('bc-field-grid-2');
		histRow2.classList.add('bc-s-37');

		// Searchable Ledger Columns Picker (up to 4) via shared openPropertyPickerPopover
		const metaCol = histRow2.createDiv();
		mkSubLabel(metaCol, t('set_diary_columns'));
		const candidateMeta = noteProps.filter(p =>
			p.key !== activeSpace.features.diaryStartDate &&
			p.key !== activeSpace.features.diaryEndDate &&
			p.key !== activeSpace.roles.coverImage &&
			p.key !== 'title',
		);

		const pickerBtn = metaCol.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
		pickerBtn.classList.add('bc-s-38');
		const updatePickerLabel = () => {
			const sel = activeSpace.features.diaryDisplayFields ?? [];
			pickerBtn.empty();
			const txt = pickerBtn.createSpan({
				text: sel.length ? sel.join(', ') : t('set_history_cols_pick'),
				cls: sel.length ? 'bc-ellipsis' : 'bc-ellipsis bc-ink-faint',
			});
			txt.title = sel.join(', ');
			const badge = pickerBtn.createSpan({ text: `${sel.length}/4 ▾`, cls: 'bc-set-pill' });
			badge.classList.add('bc-s-41');
		};
		updatePickerLabel();

		pickerBtn.onclick = (e) => {
			e.stopPropagation();
			const popKey = `history-cols-${activeSpace.id}`;
			if (closePopoverForHost(pickerBtn, popKey)) return;
			openPropertyPickerPopover({
				host: pickerBtn,
				key: popKey,
				title: t('set_diary_columns'),
				align: 'left',
				width: '272px',
				maxSelected: 4,
				items: () => candidateMeta.map(p => ({ key: p.key, label: p.key, type: p.type })),
				getSelected: () => activeSpace.features.diaryDisplayFields ?? [],
				onToggle: async (key, checked) => {
					const cur = [...(activeSpace.features.diaryDisplayFields ?? [])];
					if (checked) {
						if (!cur.includes(key)) {
							if (cur.length >= 4) cur.shift();
							cur.push(key);
						}
					} else {
						const idx = cur.indexOf(key);
						if (idx >= 0) cur.splice(idx, 1);
					}
					activeSpace.features.diaryDisplayFields = cur;
					updatePickerLabel();
					await onSave(false);
				},
				onReset: async () => {
					activeSpace.features.diaryDisplayFields = undefined;
					updatePickerLabel();
					await onSave(false);
				},
				isResetDisabled: () => activeSpace.features.diaryDisplayFields === undefined,
			});
		};

		// Show "In Progress" section toggle
		const inProgBox = histRow2.createDiv('bc-set-row-box');
		inProgBox.classList.add('bc-s-39');
		const ipLbl = inProgBox.createSpan({ text: t('set_diary_show_in_progress') });
		ipLbl.classList.add('bc-s-40');
		createEditorialToggle({
			parent: inProgBox,
			checked: activeSpace.features.diaryShowInProgress ?? true,
			onChange: async (on) => { activeSpace.features.diaryShowInProgress = on; await onSave(false); },
		});
	}

	// 3. Notes Module
	const notesBody = mkModCard(
		t('set_enable_notes'),
		t('set_enable_notes_desc'),
		Boolean(activeSpace.features.notesEnabled),
		async (on) => {
			activeSpace.features.notesEnabled = on;
			if (on && !activeSpace.features.notesSourceMode) {
				activeSpace.features.notesSourceMode = 'heading';
				activeSpace.features.notesHeading = activeSpace.features.notesHeading || 'Notes';
			}
			await onSave(true);
			rerender();
		},
	);

	if (notesBody) {
		const mode = activeSpace.features.notesSourceMode ?? 'heading';
		const modeCol = notesBody.createDiv();
		mkSubLabel(modeCol, t('set_notes_source'));
		createEditorialSegmented<NotesSourceMode>({
			parent: modeCol,
			fullWidth: true,
			value: mode,
			options: [
				{ value: 'heading',  label: t('set_notes_src_heading') },
				{ value: 'property', label: t('set_notes_src_property') },
				{ value: 'body',     label: t('set_notes_src_body') },
			],
			onChange: async (m) => {
				activeSpace.features.notesSourceMode = m;
				await onSave(false);
				rerender();
			},
		});

		if (mode === 'heading') {
			const hCol = notesBody.createDiv();
			mkSubLabel(hCol, t('set_notes_heading_name'));
			const hInput = hCol.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono',
				placeholder: t('set_notes_heading_ph'),
				value: activeSpace.features.notesHeading ?? 'Notes',
			});
			hInput.classList.add('bc-w-full');
			const commitHeading = async (val: string) => {
				activeSpace.features.notesHeading = val.trim() || 'Notes';
				await onSave(false);
			};
			hInput.addEventListener('change', () => { void commitHeading(hInput.value); });
			attachEditorialSuggester({
				input: hInput,
				cacheCandidates: true,
				getCandidates: () => getCommonHeadings(app, spaceIndex.getBaseRecords(activeSpace).map(r => r.filePath)),
				onSelect: (v) => { hInput.value = v; void commitHeading(v); },
			});

			const extraCol = notesBody.createDiv();
			mkSubLabel(extraCol, t('set_notes_extra_headings'));
			const box = extraCol.createDiv('bc-multi-val-box bc-w-full');
			const extraIn = box.createEl('input', {
				type: 'text',
				cls: 'bc-multi-val-in bc-mono',
				placeholder: t('set_notes_extra_ph'),
			});

			const getExtraList = (): string[] =>
				(activeSpace.features.notesHeadings ?? []).map(s => s.trim()).filter(Boolean);

			const syncExtra = (next: string[]) => {
				const unique = Array.from(new Set(next.map(s => s.trim()).filter(Boolean)));
				activeSpace.features.notesHeadings = unique.length ? unique : undefined;
				renderChips();
				void onSave(false);
			};

			const addHeadingChip = (rawVal: string) => {
				const parts = rawVal.split(',').map(s => s.trim()).filter(Boolean);
				extraIn.value = '';
				if (!parts.length) return;
				const cur = getExtraList();
				const seen = new Set(cur.map(v => v.toLowerCase()));
				const merged = [...cur];
				for (const p of parts) {
					if (!seen.has(p.toLowerCase())) {
						seen.add(p.toLowerCase());
						merged.push(p);
					}
				}
				if (merged.length !== cur.length) syncExtra(merged);
			};

			const renderChips = () => {
				box.querySelectorAll('.bc-multi-val-chip').forEach(el => el.remove());
				const vals = getExtraList();
				extraIn.placeholder = vals.length === 0 ? t('set_notes_extra_ph') : t('base_multi_val_ph');
				for (const h of vals) {
					const chip = createSpan({ cls: 'bc-multi-val-chip bc-mono' });
					chip.createSpan({ text: `## ${h}`, cls: 'bc-multi-val-chip-txt' });
					const rm = chip.createEl('button', {
						type: 'button',
						cls: 'bc-multi-val-chip-rm',
						attr: { 'aria-label': `Remove ${h}` },
					});
					createIcon(rm, 'x', 11);
					rm.onclick = (ev) => {
						ev.stopPropagation();
						syncExtra(getExtraList().filter(x => x !== h));
					};
					box.insertBefore(chip, extraIn);
				}
			};

			renderChips();

			box.onclick = (ev) => {
				if (ev.target === box) extraIn.focus();
			};
			extraIn.addEventListener('keydown', (ev) => {
				if (ev.key === 'Enter' || ev.key === ',') {
					ev.preventDefault();
					if (extraIn.value.trim()) addHeadingChip(extraIn.value);
				} else if (ev.key === 'Backspace' && extraIn.value === '' && getExtraList().length > 0) {
					ev.preventDefault();
					syncExtra(getExtraList().slice(0, -1));
				}
			});
			extraIn.addEventListener('blur', () => {
				if (extraIn.value.trim()) addHeadingChip(extraIn.value);
			});
			attachEditorialSuggester({
				input: extraIn,
				anchor: box,
				getCandidates: () => {
					const primary = (activeSpace.features.notesHeading ?? 'Notes').trim().toLowerCase();
					const chosen = new Set([primary, ...getExtraList().map(v => v.toLowerCase())]);
					return getCommonHeadings(app, spaceIndex.getBaseRecords(activeSpace).map(r => r.filePath))
						.filter(h => !chosen.has(h.toLowerCase()));
				},
				onSelect: (picked) => {
					addHeadingChip(picked);
					extraIn.focus();
				},
			});
		} else if (mode === 'property') {
			const pCol = notesBody.createDiv();
			mkSubLabel(pCol, t('set_notes_prop_name'));
			const textProps = noteProps.filter(p => p.type === 'text' || p.type === 'list');
			createEditorialDropdown({
				parent: pCol,
				fullWidth: true,
				mono: true,
				searchable: textProps.length > 6,
				value: activeSpace.features.notesProperty ?? '',
				options: [{ value: '', label: t('none') }, ...textProps.map(p => ({ value: p.key, label: p.key }))],
				onChange: async (v) => { activeSpace.features.notesProperty = v || undefined; await onSave(false); },
			});
		}
	}

	// 4. Shelves Module
	mkModCard(
		t('set_enable_tags'),
		t('set_enable_tags_desc'),
		activeSpace.features.tagsEnabled !== false,
		async (on) => { activeSpace.features.tagsEnabled = on; await onSave(true); rerender(); },
	);

	// 5. Ratings & Favorites Module
	mkModCard(
		t('nav_ratings'),
		t('set_enable_ratings_desc'),
		activeSpace.features.ratingsEnabled !== false,
		async (on) => { activeSpace.features.ratingsEnabled = on; await onSave(true); rerender(); },
	);

	// 6. Awards Module
	const awardsBody = mkModCard(
		t('nav_awards'),
		t('set_enable_awards_desc'),
		activeSpace.features.awardsEnabled !== false,
		async (on) => { activeSpace.features.awardsEnabled = on; await onSave(true); rerender(); },
	);
	const awardDateOpts = buildTypedPropertyOptions(schema, 'date', {
		includeFileProps: true,
		currentValue: activeSpace.features.awardsDateField ?? activeSpace.roles.primaryDate,
	});
	if (awardsBody && awardDateOpts.length) {
		const awCol = awardsBody.createDiv();
		mkSubLabel(awCol, t('aw_date_field'));
		createEditorialDropdown({
			parent: awCol,
			fullWidth: true,
			mono: true,
			searchable: awardDateOpts.length > 6,
			value: activeSpace.features.awardsDateField ?? activeSpace.roles.primaryDate ?? '',
			options: [{ value: '', label: t('none') }, ...awardDateOpts],
			onChange: async (v) => { activeSpace.features.awardsDateField = v || undefined; await onSave(false); },
		});
	}

	// 7. Lists Module
	mkModCard(
		t('nav_lists'),
		t('set_enable_lists_desc'),
		activeSpace.features.listsEnabled !== false,
		async (on) => { activeSpace.features.listsEnabled = on; await onSave(true); rerender(); },
	);

	// 8. Activity Module
	mkModCard(
		t('nav_activity'),
		t('set_enable_activity_desc'),
		activeSpace.features.activityEnabled !== false,
		async (on) => { activeSpace.features.activityEnabled = on; await onSave(true); rerender(); },
	);
}
