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
import { createTraktRow, createTraktSectionHead } from '../SettingsRenderer';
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

/**
 * Renders the Modules sub-tab as a calm Trakt-style icon-row list for all 8 Space modules
 * (Calendar, History, Notes, Shelves, Ratings, Awards, Lists, Activity).
 * Modules with extra options (History, Notes, Awards) reveal clean indented sub-fields directly beneath.
 */
export function renderSpaceModulesSubTab(ctx: SpaceModulesSubTabContext): void {
	const { cardBody, app, activeSpace, spaceIndex, schema, noteProps, mkSubLabel, rerender, onSave } = ctx;

	createTraktSectionHead(cardBody, t('set_subtab_modules'));
	const group = cardBody.createDiv('bc-trakt-group');

	const addModuleRow = (opts: {
		anchor: string;
		icon: string;
		title: string;
		desc: string;
		enabled: boolean;
		hasOptionsWhenEnabled?: boolean;
		onToggle: (on: boolean) => Promise<void>;
	}): HTMLElement | null => {
		const { anchor, icon, title, desc, enabled, hasOptionsWhenEnabled = false, onToggle } = opts;
		const showSub = enabled && hasOptionsWhenEnabled;
		const handle = createTraktRow({
			parent: group,
			icon,
			activeIcon: enabled,
			title,
			desc,
			anchor,
			withSubpanel: showSub,
		});
		createEditorialToggle({
			parent: handle.ctrl,
			checked: enabled,
			onChange: onToggle,
		});
		return handle.subpanel;
	};

	// 1. Calendar
	addModuleRow({
		anchor: 'mod-calendar',
		icon: 'calendar',
		title: t('nav_calendar'),
		desc: t('set_cal_mod_desc'),
		enabled: activeSpace.features.calendarEnabled,
		onToggle: async (on) => { activeSpace.features.calendarEnabled = on; await onSave(true); rerender(); },
	});

	// 2. History (inline indented sub-fields when ON)
	const histSub = addModuleRow({
		anchor: 'mod-history',
		icon: 'clock',
		title: t('set_history_view'),
		desc: t('set_history_desc'),
		enabled: activeSpace.features.diaryEnabled,
		hasOptionsWhenEnabled: true,
		onToggle: async (on) => { activeSpace.features.diaryEnabled = on; await onSave(true); rerender(); },
	});

	if (histSub) {
		const diaryDatesGrid = histSub.createDiv('bc-field-grid-2');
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

		const histRow2 = histSub.createDiv('bc-field-grid-2 bc-s-37');

		// Searchable Ledger Columns Picker (up to 4)
		const metaCol = histRow2.createDiv();
		mkSubLabel(metaCol, t('set_diary_columns'));
		const candidateMeta = noteProps.filter(p =>
			p.key !== activeSpace.features.diaryStartDate &&
			p.key !== activeSpace.features.diaryEndDate &&
			p.key !== activeSpace.roles.coverImage &&
			p.key !== 'title',
		);

		const pickerBtn = metaCol.createEl('button', { type: 'button', cls: 'bc-btn bc-mono bc-s-38' });
		const updatePickerLabel = () => {
			const sel = activeSpace.features.diaryDisplayFields ?? [];
			pickerBtn.empty();
			const txt = pickerBtn.createSpan({
				text: sel.length ? sel.join(', ') : t('set_history_cols_pick'),
				cls: sel.length ? 'bc-ellipsis' : 'bc-ellipsis bc-ink-faint',
			});
			txt.setAttribute('aria-label', sel.join(', '));
			const badge = pickerBtn.createSpan({ text: `${sel.length}/4 ▾`, cls: 'bc-set-pill bc-s-41' });
			badge.dataset.count = String(sel.length);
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

		// Inline "In Progress" section toggle
		const inProgRow = histRow2.createDiv('bc-trakt-subrow');
		inProgRow.createSpan({ text: t('set_diary_show_in_progress'), cls: 'bc-trakt-subrow-lbl' });
		createEditorialToggle({
			parent: inProgRow,
			checked: activeSpace.features.diaryShowInProgress ?? true,
			onChange: async (on) => { activeSpace.features.diaryShowInProgress = on; await onSave(false); },
		});
	}

	// 3. Notes (inline indented sub-fields when ON)
	const notesSub = addModuleRow({
		anchor: 'mod-notes',
		icon: 'file-text',
		title: t('set_enable_notes'),
		desc: t('set_enable_notes_desc'),
		enabled: Boolean(activeSpace.features.notesEnabled),
		hasOptionsWhenEnabled: true,
		onToggle: async (on) => {
			activeSpace.features.notesEnabled = on;
			if (on && !activeSpace.features.notesSourceMode) {
				activeSpace.features.notesSourceMode = 'heading';
				activeSpace.features.notesHeading = activeSpace.features.notesHeading || 'Notes';
			}
			await onSave(true);
			rerender();
		},
	});

	if (notesSub) {
		const mode = activeSpace.features.notesSourceMode ?? 'heading';
		const modeRow = notesSub.createDiv('bc-trakt-subrow');
		modeRow.createSpan({ text: t('set_notes_source'), cls: 'bc-trakt-subrow-lbl' });
		createEditorialSegmented<NotesSourceMode>({
			parent: modeRow,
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
			const hGrid = notesSub.createDiv('bc-field-grid-2');
			const hCol = hGrid.createDiv();
			mkSubLabel(hCol, t('set_notes_heading_name'));
			const hInput = hCol.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono bc-w-full',
				placeholder: t('set_notes_heading_ph'),
				value: activeSpace.features.notesHeading ?? 'Notes',
			});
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

			const extraCol = hGrid.createDiv();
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
			const pRow = notesSub.createDiv('bc-trakt-subrow');
			pRow.createSpan({ text: t('set_notes_prop_name'), cls: 'bc-trakt-subrow-lbl' });
			const textProps = noteProps.filter(p => p.type === 'text' || p.type === 'list');
			createEditorialDropdown({
				parent: pRow,
				align: 'right',
				minWidth: '180px',
				mono: true,
				searchable: textProps.length > 6,
				value: activeSpace.features.notesProperty ?? '',
				options: [{ value: '', label: t('none') }, ...textProps.map(p => ({ value: p.key, label: p.key }))],
				onChange: async (v) => { activeSpace.features.notesProperty = v || undefined; await onSave(false); },
			});
		}
	}

	// 4. Shelves
	addModuleRow({
		anchor: 'mod-shelves',
		icon: 'tags',
		title: t('set_enable_tags'),
		desc: t('set_enable_tags_desc'),
		enabled: activeSpace.features.tagsEnabled !== false,
		onToggle: async (on) => { activeSpace.features.tagsEnabled = on; await onSave(true); rerender(); },
	});

	// 5. Ratings
	addModuleRow({
		anchor: 'mod-ratings',
		icon: 'star',
		title: t('nav_ratings'),
		desc: t('set_enable_ratings_desc'),
		enabled: activeSpace.features.ratingsEnabled !== false,
		onToggle: async (on) => { activeSpace.features.ratingsEnabled = on; await onSave(true); rerender(); },
	});

	// 6. Awards (inline eligibility date property when ON)
	const awardDateOpts = buildTypedPropertyOptions(schema, 'date', {
		includeFileProps: true,
		currentValue: activeSpace.features.awardsDateField ?? activeSpace.roles.primaryDate,
	});
	const awardsSub = addModuleRow({
		anchor: 'mod-awards',
		icon: 'trophy',
		title: t('nav_awards'),
		desc: t('set_enable_awards_desc'),
		enabled: activeSpace.features.awardsEnabled !== false,
		hasOptionsWhenEnabled: awardDateOpts.length > 0,
		onToggle: async (on) => { activeSpace.features.awardsEnabled = on; await onSave(true); rerender(); },
	});
	if (awardsSub && awardDateOpts.length) {
		const awRow = awardsSub.createDiv('bc-trakt-subrow');
		awRow.createSpan({ text: t('aw_date_field'), cls: 'bc-trakt-subrow-lbl' });
		createEditorialDropdown({
			parent: awRow,
			align: 'right',
			minWidth: '180px',
			mono: true,
			searchable: awardDateOpts.length > 6,
			value: activeSpace.features.awardsDateField ?? activeSpace.roles.primaryDate ?? '',
			options: [{ value: '', label: t('none') }, ...awardDateOpts],
			onChange: async (v) => { activeSpace.features.awardsDateField = v || undefined; await onSave(false); },
		});
	}

	// 7. Lists
	addModuleRow({
		anchor: 'mod-lists',
		icon: 'list-ordered',
		title: t('nav_lists'),
		desc: t('set_enable_lists_desc'),
		enabled: activeSpace.features.listsEnabled !== false,
		onToggle: async (on) => { activeSpace.features.listsEnabled = on; await onSave(true); rerender(); },
	});

	// 8. Activity
	addModuleRow({
		anchor: 'mod-activity',
		icon: 'activity',
		title: t('nav_activity'),
		desc: t('set_enable_activity_desc'),
		enabled: activeSpace.features.activityEnabled !== false,
		onToggle: async (on) => { activeSpace.features.activityEnabled = on; await onSave(true); rerender(); },
	});
}
