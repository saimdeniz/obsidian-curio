import type { App } from 'obsidian';
import type { SpaceConfig, SpaceQuickAction } from '../../types';
import {
	listObsidianCommands,
	resolveCommandName,
} from '../../core/QuickActions';
import { uid } from '../../core/utils';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createIcon,
	setButtonContent,
} from '../../ui/primitives';
import { renderLucideIconPicker } from './CoverIconPicker';
import { t } from '../../i18n';

export interface SpaceQuickActionsSubTabParams {
	cardBody: HTMLElement;
	app: App;
	activeSpace: SpaceConfig;
	mkSubLabel: (parent: HTMLElement, text: string) => void;
	rerender: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}

const MAX_ACTIONS_PER_SLOT = 8;

function isCurioQuickSearchCommand(commandId: string): boolean {
	return commandId === 'curio:quick-search' || commandId === 'obsidian-curio:quick-search';
}

function isCurioCommand(commandId: string): boolean {
	return commandId.startsWith('curio:') || commandId.startsWith('obsidian-curio:');
}

function ensureSlotList(space: SpaceConfig, slot: 'topBar' | 'inspector'): SpaceQuickAction[] {
	if (!space.quickActions) space.quickActions = {};
	let arr = space.quickActions[slot];
	if (!Array.isArray(arr)) {
		arr = [];
		space.quickActions[slot] = arr;
	}
	return arr;
}

function splitCommandLabel(fullName: string): { source: string; title: string } {
	const idx = fullName.indexOf(':');
	if (idx <= 0) return { source: '', title: fullName.trim() };
	return {
		source: fullName.slice(0, idx).trim(),
		title: fullName.slice(idx + 1).trim(),
	};
}

/**
 * Space Settings Sub-Tab: Clean, single-row Quick Actions Studio.
 * Bind any registered Obsidian Command Palette command per Space to:
 * 1) Top Bar `+` button (1 action = instant click; 2+ = quick popover menu)
 * 2) Side Inspector cover header icons (note-level actions next to Add to List & History)
 */
export function renderSpaceQuickActionsSubTab(params: SpaceQuickActionsSubTabParams): void {
	const { cardBody, app, activeSpace, rerender, onSave } = params;

	const openCommandPicker = (
		anchor: HTMLElement,
		slot: 'topBar' | 'inspector',
		defaultIcon: string,
	) => {
		const allCommands = listObsidianCommands(app).sort((a, b) => {
			const rank = (id: string): number => (
				isCurioQuickSearchCommand(id) ? 0 : isCurioCommand(id) ? 1 : 2
			);
			const diff = rank(a.id) - rank(b.id);
			return diff !== 0 ? diff : a.name.localeCompare(b.name);
		});
		const popKey = `qa-add-cmd-${slot}`;
		if (closePopoverForHost(anchor, popKey)) return;
		const { el: pop, close } = createAnchoredPopover({
			host: anchor,
			key: popKey,
			align: 'right',
			width: '320px',
			maxHeight: 360,
		});
		pop.addClass('bc-qa-cmd-pop');

		const searchWrap = pop.createDiv('bc-qa-cmd-search');
		const searchIn = searchWrap.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-w-full',
			placeholder: t('qa_pick_cmd_ph'),
		});
		const listEl = pop.createDiv('bc-qa-cmd-results bc-scroll');

		const paint = () => {
			listEl.empty();
			const q = searchIn.value.trim().toLowerCase();
			const filtered = q
				? allCommands.filter(c => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
				: allCommands;
			const shown = filtered.slice(0, 60);
			if (!shown.length) {
				listEl.createDiv({ text: t('qa_no_matches'), cls: 'bc-qa-cmd-empty bc-mono' });
				return;
			}
			for (const cmd of shown) {
				const { source, title } = splitCommandLabel(cmd.name);
				const item = listEl.createEl('button', {
					type: 'button',
					cls: 'bc-qa-cmd-opt',
					attr: { title: cmd.id },
				});
				item.createSpan({ text: title || cmd.name, cls: 'bc-qa-cmd-opt-title' });
				const metaWrap = item.createSpan('bc-qa-cmd-opt-meta');
				if (cmd.isConditional) {
					metaWrap.createSpan({ text: 'NOTE', cls: 'bc-qa-cmd-opt-tag bc-mono' });
				}
				if (source) {
					metaWrap.createSpan({ text: source, cls: 'bc-qa-cmd-opt-src bc-mono' });
				}
				item.onclick = async () => {
					const list = ensureSlotList(activeSpace, slot);
					list.push({
						id: uid('qa'),
						commandId: cmd.id,
						label: title || undefined,
						icon: isCurioQuickSearchCommand(cmd.id) ? 'search' : defaultIcon,
						openNoteFirst: slot === 'inspector' && cmd.requiresEditor ? true : undefined,
					});
					close();
					await onSave(true);
					rerender();
				};
			}
		};

		searchIn.addEventListener('input', paint);
		paint();
		window.requestAnimationFrame(() => { if (searchIn.isConnected) searchIn.focus(); });
	};

	const renderSlotSection = (opts: {
		slot: 'topBar' | 'inspector';
		title: string;
		desc: string;
		defaultIcon: string;
		showGroupToggle: boolean;
		showOpenNoteToggle: boolean;
	}) => {
		const { slot, title, desc, defaultIcon, showGroupToggle, showOpenNoteToggle } = opts;
		const list = ensureSlotList(activeSpace, slot);

		const sec = cardBody.createDiv('bc-qa-section');

		// Clean header bar with inline "+ Add command" button (no redundant bottom dropdown)
		const head = sec.createDiv('bc-qa-sec-head');
		const headLeft = head.createDiv('bc-qa-sec-head-l');
		const titleLine = headLeft.createDiv('bc-qa-sec-title-line');
		titleLine.createSpan({ text: title, cls: 'bc-qa-sec-title' });
		titleLine.createSpan({ text: `${list.length}/${MAX_ACTIONS_PER_SLOT}`, cls: 'bc-qa-sec-cnt bc-mono' });
		headLeft.createDiv({ text: desc, cls: 'bc-set-row-desc' });

		if (list.length < MAX_ACTIONS_PER_SLOT) {
			const addBtn = head.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-accent bc-qa-add-btn',
			});
			setButtonContent(addBtn, 'plus', t('qa_add_cmd'), 13);
			addBtn.onclick = (e) => {
				e.stopPropagation();
				openCommandPicker(addBtn, slot, defaultIcon);
			};
		}

		// Unified flat table-card (1 crisp horizontal row per action — zero nested boxes!)
		const table = sec.createDiv('bc-qa-table');
		if (!list.length) {
			table.createDiv({ text: t('qa_empty'), cls: 'bc-qa-empty bc-mono' });
			return;
		}

		list.forEach((action, idx) => {
			const row = table.createDiv('bc-qa-line');

			// 1. Icon Picker trigger (full searchable Lucide icon library + custom icon IDs)
			const iconBtn = row.createEl('button', {
				type: 'button',
				cls: 'bc-qa-line-icon',
				attr: { 'aria-label': 'Choose icon', title: `lucide: ${action.icon || defaultIcon}` },
			});
			createIcon(iconBtn, action.icon || defaultIcon, 14);
			iconBtn.onclick = (e) => {
				e.stopPropagation();
				const popKey = `qa-icon-${action.id}`;
				if (closePopoverForHost(iconBtn, popKey)) return;
				const { el: pop, close } = createAnchoredPopover({
					host: iconBtn,
					key: popKey,
					align: 'left',
					width: '276px',
					maxHeight: 310,
				});
				pop.addClass('bc-qa-icon-pop');
				renderLucideIconPicker({
					parent: pop,
					value: action.icon || defaultIcon,
					allowNone: false,
					onSelect: (icName) => {
						action.icon = icName || defaultIcon;
						close();
						void onSave(true).then(() => rerender());
					},
				});
				const inp = pop.querySelector<HTMLInputElement>('input');
				if (inp) window.requestAnimationFrame(() => { if (inp.isConnected) inp.focus(); });
			};

			// 2. Inline editable label (clean ghost input, no chunky box unless hovered/focused)
			const liveCmdName = resolveCommandName(app, action.commandId);
			const { source, title: cmdTitle } = splitCommandLabel(liveCmdName);
			const lblIn = row.createEl('input', {
				type: 'text',
				cls: 'bc-qa-line-input',
				placeholder: cmdTitle || liveCmdName,
				value: action.label ?? '',
				attr: { title: `${liveCmdName} (${action.commandId})` },
			});
			lblIn.addEventListener('change', () => {
				action.label = lblIn.value.trim() || undefined;
				void onSave(true);
			});

			// 3. Subtle source badge (plugin name only; full command ID on hover tooltip)
			if (source) {
				row.createSpan({
					text: source,
					cls: 'bc-qa-line-src bc-mono',
					attr: { title: `${liveCmdName} · ${action.commandId}` },
				});
			}

			// 4. Compact right-side controls (Group in menu / Open note first pill + Up/Down + Delete)
			const ctrls = row.createDiv('bc-qa-line-ctrls');
			if (showGroupToggle) {
				const grpBtn = ctrls.createEl('button', {
					type: 'button',
					cls: 'bc-qa-pill-toggle',
					attr: {
						'aria-label': t('qa_group_in_menu'),
						title: t('qa_group_in_menu_tip'),
					},
				});
				grpBtn.dataset.active = String(Boolean(action.groupInMenu));
				createIcon(grpBtn, 'layers', 11);
				grpBtn.createSpan({ text: t('qa_group_in_menu') });
				grpBtn.onclick = async () => {
					action.groupInMenu = !action.groupInMenu || undefined;
					await onSave(true);
					rerender();
				};
			}
			if (showOpenNoteToggle) {
				const openBtn = ctrls.createEl('button', {
					type: 'button',
					cls: 'bc-qa-pill-toggle',
					attr: {
						'aria-label': t('qa_open_note_first'),
						title: t('qa_open_note_first_tip'),
					},
				});
				openBtn.dataset.active = String(Boolean(action.openNoteFirst));
				createIcon(openBtn, 'external-link', 11);
				openBtn.createSpan({ text: t('qa_open_note_first') });
				openBtn.onclick = async () => {
					action.openNoteFirst = !action.openNoteFirst || undefined;
					await onSave(false);
					rerender();
				};
			}

			if (list.length > 1) {
				const upBtn = ctrls.createEl('button', {
					type: 'button',
					cls: 'bc-qa-mini-act',
					attr: { 'aria-label': 'Move up' },
				});
				upBtn.disabled = idx === 0;
				createIcon(upBtn, 'chevron-up', 13);
				upBtn.onclick = async () => {
					if (idx === 0) return;
					const [moved] = list.splice(idx, 1);
					list.splice(idx - 1, 0, moved);
					await onSave(true);
					rerender();
				};

				const dnBtn = ctrls.createEl('button', {
					type: 'button',
					cls: 'bc-qa-mini-act',
					attr: { 'aria-label': 'Move down' },
				});
				dnBtn.disabled = idx === list.length - 1;
				createIcon(dnBtn, 'chevron-down', 13);
				dnBtn.onclick = async () => {
					if (idx >= list.length - 1) return;
					const [moved] = list.splice(idx, 1);
					list.splice(idx + 1, 0, moved);
					await onSave(true);
					rerender();
				};
			}

			const delBtn = ctrls.createEl('button', {
				type: 'button',
				cls: 'bc-qa-mini-act is-danger',
				attr: { 'aria-label': 'Remove' },
			});
			createIcon(delBtn, 'x', 13);
			delBtn.onclick = async () => {
				list.splice(idx, 1);
				await onSave(true);
				rerender();
			};
		});
	};

	renderSlotSection({
		slot: 'topBar',
		title: t('qa_topbar_title'),
		desc: t('qa_topbar_desc'),
		defaultIcon: 'plus',
		showGroupToggle: true,
		showOpenNoteToggle: false,
	});

	renderSlotSection({
		slot: 'inspector',
		title: t('qa_insp_title'),
		desc: t('qa_insp_desc'),
		defaultIcon: 'refresh-cw',
		showGroupToggle: false,
		showOpenNoteToggle: true,
	});
}
