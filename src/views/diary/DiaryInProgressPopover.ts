import type { SpaceConfig } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createEditorialSegmented,
} from '../../ui/primitives';
import { t } from '../../i18n';

export interface DiaryInProgressPopoverParams {
	anchor: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	startKey?: string;
	endKey?: string;
	onInvalidateCache: () => void;
	onSave?: (fullRefresh?: boolean) => Promise<void>;
	onRebuildAll: () => void;
	onHideSection: () => Promise<void>;
}

/**
 * Anchored configuration popover for the History/Diary "In Progress" detection rule
 * (`date_span` start-without-end vs custom `property = value` match, plus Hide toggle).
 */
export function openDiaryInProgressConfigPopover(params: DiaryInProgressPopoverParams): void {
	const {
		anchor,
		space,
		spaceIndex,
		startKey,
		endKey,
		onInvalidateCache,
		onSave,
		onRebuildAll,
		onHideSection,
	} = params;

	const popKey = `diary-inprog-${space.id}`;
	if (closePopoverForHost(anchor, popKey)) return;
	const pop = createAnchoredPopover({ host: anchor, key: popKey, align: 'right', width: '272px' });
	const schema = spaceIndex.getSchema(space).filter(p => p.kind === 'note');

	const drawCfg = () => {
		pop.el.empty();
		const sec = pop.el.createDiv('bc-pop-section bc-bases-pop-compact');
		sec.createDiv({ text: t('diary_inprog_rule_cfg'), cls: 'bc-pop-title' });

		const curMode = space.features.diaryInProgressMode ?? 'date_span';
		createEditorialSegmented<'date_span' | 'property'>({
			parent: sec,
			fullWidth: true,
			value: curMode,
			options: [
				{ value: 'date_span', label: t('diary_inprog_mode_dates') },
				{ value: 'property', label: t('diary_inprog_mode_prop') },
			],
			onChange: async (nextMode) => {
				space.features.diaryInProgressMode = nextMode;
				onInvalidateCache();
				await onSave?.(false);
				drawCfg();
				onRebuildAll();
			},
		});

		if (curMode === 'property') {
			createEditorialDropdown({
				parent: sec,
				fullWidth: true,
				mono: true,
				searchable: schema.length > 6,
				value: space.features.diaryInProgressField ?? '',
				options: [{ value: '', label: t('none') }, ...schema.map(p => ({ value: p.key, label: p.key, meta: p.type }))],
				onChange: async (prop) => {
					space.features.diaryInProgressField = prop || undefined;
					onInvalidateCache();
					await onSave?.(false);
					drawCfg();
					onRebuildAll();
				},
			});

			const valIn = sec.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono bc-w-full',
				placeholder: t('diary_inprog_val_ph'),
			});
			valIn.value = space.features.diaryInProgressValue ?? '';
			valIn.addEventListener('change', () => {
				space.features.diaryInProgressValue = valIn.value.trim() || undefined;
				onInvalidateCache();
				void (onSave ? onSave(false) : Promise.resolve()).then(() => onRebuildAll());
			});
		} else {
			sec.createDiv({
				text: startKey ? `${startKey} → ${endKey || '…'}` : t('diary_unconfigured'),
				cls: 'bc-mono bc-diary-inprog-hint',
			});
		}

		const hideBtn = sec.createEl('button', {
			type: 'button',
			text: t('diary_inprog_hide'),
			cls: 'bc-btn bc-btn-ghost bc-mono bc-w-full',
		});
		hideBtn.onclick = async () => {
			space.features.diaryShowInProgress = false;
			pop.close();
			await onHideSection();
		};
	};
	drawCfg();
}
