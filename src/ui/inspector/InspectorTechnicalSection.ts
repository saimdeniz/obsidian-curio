import { Notice } from 'obsidian';
import type { SpaceConfig, VaultRecord } from '../../types';
import { safeStr } from '../../core/utils';
import { createIcon } from '../primitives';
import { isExternalLinkValue, normalizePinnedLinks } from '../InspectorLinksBar';
import { t } from '../../i18n';

export interface InspectorTechnicalSectionParams {
	parent: HTMLElement;
	rec: VaultRecord;
	space: SpaceConfig;
	hiddenKeys: string[];
	pinnedLinkSet: Set<string>;
	isOpen: boolean;
	onSetTechnicalExpanded: (expanded: boolean) => void;
	writeProp: (key: string, nextValue: unknown, rerenderSelf?: boolean) => Promise<void>;
	persistSpace: () => void;
	renderDrawer: () => void;
}

/**
 * Renders the clean `key : value` Technical & Links accordion inside the Properties tab
 * (click-to-edit inline values, copy button, external link open & Quick-Link Rail pin toggle).
 */
export function renderInspectorTechnicalSection(params: InspectorTechnicalSectionParams): void {
	const {
		parent,
		rec,
		space,
		hiddenKeys,
		pinnedLinkSet,
		isOpen,
		onSetTechnicalExpanded,
		writeProp,
		persistSpace,
		renderDrawer,
	} = params;

	if (hiddenKeys.length === 0) return;

	const techSec = parent.createDiv('bc-insp-tech-section is-clean');
	const techBtn = techSec.createEl('button', {
		type: 'button',
		cls: 'bc-insp-tech-toggle',
		attr: { 'aria-expanded': String(isOpen) },
	});
	techBtn.createSpan({ text: `${t('insp_technical')} (${hiddenKeys.length})` });
	const chevWrap = techBtn.createSpan();
	chevWrap.classList.add('bc-s-103');
	createIcon(chevWrap, isOpen ? 'chevron-down' : 'chevron-right', 13);

	const techBody = techSec.createDiv('bc-insp-tech-body is-clean');
	techBody.classList.toggle('bc-hidden', !isOpen);

	const populateTech = () => {
		techBody.empty();
		for (const k of hiddenKeys) {
			const raw = rec.fields[k];
			const strVal = Array.isArray(raw) ? raw.map(v => safeStr(v)).join(', ') : safeStr(raw).trim();
			const safeUrl = isExternalLinkValue(strVal);
			const isPinned = pinnedLinkSet.has(k);

			const row = techBody.createDiv('bc-insp-tech-row-clean');
			row.createSpan({ text: k, cls: 'bc-insp-tech-k bc-mono', attr: { 'aria-label': k } });

			const valBtn = row.createEl('button', {
				type: 'button',
				cls: `bc-insp-tech-v bc-mono${strVal ? '' : ' bc-text-faint'}`,
				text: strVal || '—',
				attr: { 'aria-label': strVal || k },
			});
			valBtn.onclick = () => {
				valBtn.classList.add('bc-hidden');
				const inp = row.createEl('input', { type: 'text', cls: 'bc-input bc-mono bc-insp-tech-in' });
				inp.value = strVal;
				inp.focus();
				inp.select();
				const commit = () => {
					const next = inp.value.trim();
					inp.remove();
					valBtn.classList.remove('bc-hidden');
					if (next !== strVal) void writeProp(k, next);
				};
				inp.addEventListener('blur', commit);
				inp.addEventListener('keydown', (ev) => {
					if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
					else if (ev.key === 'Escape') { inp.value = strVal; inp.blur(); }
				});
			};

			const acts = row.createDiv('bc-insp-tech-acts');
			if (safeUrl) {
				const pinBtn = acts.createEl('button', {
					type: 'button',
					cls: `bc-insp-tech-ico${isPinned ? ' is-active' : ''}`,
					attr: { 'aria-label': isPinned ? t('insp_unpin_link') : t('insp_pin_link') },
				});
				createIcon(pinBtn, 'pin', 11);
				pinBtn.onclick = (e) => {
					e.stopPropagation();
					const cur = normalizePinnedLinks(space.pinnedLinkProperties);
					const idx = cur.findIndex(x => x.property === k);
					if (idx >= 0) cur.splice(idx, 1);
					else if (cur.length < 6) cur.push({ property: k });
					space.pinnedLinkProperties = cur;
					persistSpace();
					renderDrawer();
				};
				const openUrlBtn = acts.createEl('button', {
					type: 'button',
					cls: 'bc-insp-tech-ico',
					attr: { 'aria-label': safeUrl },
				});
				createIcon(openUrlBtn, 'external-link', 11);
				openUrlBtn.onclick = (e) => {
					e.stopPropagation();
					window.open(safeUrl, '_blank', 'noopener,noreferrer');
				};
			} else if (strVal) {
				const copyBtn = acts.createEl('button', {
					type: 'button',
					cls: 'bc-insp-tech-ico',
					attr: { 'aria-label': t('insp_copy_value') },
				});
				createIcon(copyBtn, 'copy', 11);
				copyBtn.onclick = (e) => {
					e.stopPropagation();
					if (navigator.clipboard?.writeText) {
						void navigator.clipboard.writeText(strVal).then(() => {
							new Notice(t('insp_copied_notice'), 1000);
						});
					}
				};
			}
		}
	};

	if (isOpen) populateTech();

	techBtn.onclick = () => {
		const willOpen = techBody.classList.contains('bc-hidden');
		onSetTechnicalExpanded(willOpen);
		techBtn.setAttribute('aria-expanded', String(willOpen));
		techBody.classList.toggle('bc-hidden', !willOpen);
		chevWrap.empty();
		createIcon(chevWrap, willOpen ? 'chevron-down' : 'chevron-right', 13);
		if (willOpen && !techBody.childElementCount) populateTech();
	};
}
