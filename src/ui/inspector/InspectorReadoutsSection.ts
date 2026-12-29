import type { PropertyDescriptor, SpaceConfig, VaultRecord } from '../../types';
import { toFiniteNumber } from '../../core/DateUtils';
import { FormulaEngine } from '../../core/FormulaEngine';
import { formatScaledNumber, resolvePropertyFormat } from '../../core/NumberFormat';
import { safeStr } from '../../core/utils';
import { closePopoverForHost, createAnchoredPopover, createIcon } from '../primitives';
import { t } from '../../i18n';

export const MAX_PINNED_READOUTS = 4;

const ACCENT_STRIPE_VARS = [
	'var(--bc-accent)',
	'var(--bc-hue-1)',
	'var(--bc-hue-2)',
	'var(--bc-hue-3)',
];

export interface InspectorReadoutsParams {
	body: HTMLElement;
	rec: VaultRecord;
	space: SpaceConfig;
	schema: PropertyDescriptor[];
	persistSpace: () => void;
	renderDrawer: () => void;
}

interface ReadoutCandidate {
	key: string;
	label: string;
	badge: string;
	priority: number;
}

function formatReadoutValue(
	rec: VaultRecord,
	space: SpaceConfig,
	key: string,
): { display: string; rawSub: string | null } {
	const raw = FormulaEngine.getRecordValue(rec, key, space.formulas);
	if (raw === null || raw === undefined || raw === '') {
		return { display: '—', rawSub: null };
	}

	const num = toFiniteNumber(raw);
	const fmt = resolvePropertyFormat(space, key);
	if (num !== null) {
		if (fmt && (fmt.mode !== 'raw' || Boolean(fmt.unit))) {
			const formatted = formatScaledNumber(num, fmt);
			const rawStr = Number.isInteger(num) ? String(num) : num.toFixed(1);
			const rawSub = fmt.mode === 'duration_min'
				? `${rawStr}m`
				: fmt.mode === 'duration_sec'
				? `${rawStr}s`
				: formatted !== rawStr
				? rawStr
				: null;
			return { display: formatted, rawSub };
		}
		return { display: Number.isInteger(num) ? String(num) : num.toFixed(1), rawSub: null };
	}

	if (Array.isArray(raw)) {
		const joined = raw.map(v => String(v ?? '').trim()).filter(Boolean).join(', ');
		return { display: joined || '—', rawSub: null };
	}
	if (typeof raw === 'boolean') {
		return { display: raw ? '✓' : '—', rawSub: null };
	}
	return { display: safeStr(raw), rawSub: null };
}

function collectReadoutCandidates(space: SpaceConfig, schema: PropertyDescriptor[], rec: VaultRecord): ReadoutCandidate[] {
	const out: ReadoutCandidate[] = [];
	const seen = new Set<string>();

	// 1. Properties with Space-level propertyFormats (highest priority — e.g. minutes -> hours)
	for (const [key, fmt] of Object.entries(space.propertyFormats ?? {})) {
		if (!key || seen.has(key)) continue;
		if (fmt.mode === 'raw' && !fmt.unit) continue;
		seen.add(key);
		const badge = fmt.mode === 'duration_min'
			? `min→${fmt.display ?? 'h'}`
			: fmt.mode === 'duration_sec'
			? `sec→${fmt.display ?? 'h'}`
			: fmt.unit || 'fmt';
		out.push({ key, label: key, badge, priority: 0 });
	}

	// 2. Space formulas
	for (const fName of Object.keys(space.formulas ?? {})) {
		const key = `formula.${fName}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ key, label: fName, badge: 'ƒ', priority: 1 });
	}

	// 3. Remaining schema note properties (numbers first, then text/date)
	for (const p of schema) {
		if (p.kind !== 'note' || seen.has(p.key)) continue;
		if (p.key === space.roles.coverImage) continue;
		seen.add(p.key);
		out.push({
			key: p.key,
			label: p.key,
			badge: p.type,
			priority: p.type === 'number' ? 2 : 3,
		});
	}

	// 4. Any keys on the current record not yet in schema
	for (const key of Object.keys(rec.fields)) {
		if (seen.has(key) || key === space.roles.coverImage) continue;
		seen.add(key);
		out.push({ key, label: key, badge: typeof rec.fields[key] === 'number' ? 'number' : 'text', priority: 3 });
	}

	return out.sort((a, b) => a.priority - b.priority || a.label.localeCompare(b.label));
}

/**
 * Renders the read-only Pinned Formatted Readouts strip directly below Pinned Links.
 * Displays Space `propertyFormats` (e.g. `minutes -> 42.5h`) and `formulas` at a glance
 * without touching raw YAML frontmatter.
 */
export function renderInspectorReadoutsSection(params: InspectorReadoutsParams): void {
	const { body, rec, space, schema, persistSpace, renderDrawer } = params;
	const pinned = (space.inspectorPinnedReadouts ?? []).filter(Boolean).slice(0, MAX_PINNED_READOUTS);
	const candidates = collectReadoutCandidates(space, schema, rec);
	const hasFormattedOrFormula = candidates.some(c => c.priority <= 1);

	// Keep the inspector ultra-clean if nothing is pinned and the Space has no formatted/numeric fields
	if (pinned.length === 0 && !hasFormattedOrFormula && candidates.length === 0) return;

	const sec = body.createDiv('bc-insp-readouts-sec');
	const head = sec.createDiv('bc-insp-sec-head');
	head.classList.toggle('bc-mb-6', pinned.length > 0);

	const titleEl = head.createSpan({ text: t('insp_pinned_readouts'), cls: 'bc-mono' });
	titleEl.classList.add('bc-s-117');

	const pinBtn = head.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono bc-insp-readout-pin-btn',
		attr: { 'aria-label': t('insp_pin_readouts_title') },
	});
	createIcon(pinBtn, 'pin', 11);
	pinBtn.createSpan({ text: t('insp_pin_readouts_btn') });

	pinBtn.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(pinBtn, 'insp-readouts')) return;
		const { el: pop, close } = createAnchoredPopover({
			host: pinBtn,
			key: 'insp-readouts',
			align: 'right',
			width: '264px',
		});
		pop.addClass('bc-insp-readout-pop');

		const popHead = pop.createDiv('bc-hdr-pop-head');
		popHead.createDiv({ text: t('insp_pin_readouts_title'), cls: 'bc-hdr-pop-title' });
		popHead.createDiv({ text: `${pinned.length} / ${MAX_PINNED_READOUTS}`, cls: 'bc-mono bc-hdr-pop-sub' });

		const searchInp = pop.createEl('input', {
			type: 'text',
			cls: 'bc-input',
			placeholder: t('prop_search_ph'),
		});
		searchInp.classList.add('bc-s-118');

		const list = pop.createDiv('bc-insp-readout-pop-list bc-scroll');
		let current = [...(space.inspectorPinnedReadouts ?? []).filter(Boolean)];

		const redrawList = () => {
			list.empty();
			const q = searchInp.value.trim().toLowerCase();
			const filtered = q
				? candidates.filter(c => c.key.toLowerCase().includes(q) || c.label.toLowerCase().includes(q))
				: candidates;

			if (!filtered.length) {
				list.createDiv({ text: t('insp_pin_readouts_empty'), cls: 'bc-mono bc-prop-picker-empty' });
				return;
			}

			for (const c of filtered) {
				const active = current.includes(c.key);
				const atLimit = !active && current.length >= MAX_PINNED_READOUTS;
				const row = list.createEl('button', {
					type: 'button',
					cls: 'bc-insp-readout-pop-row',
				});
				row.dataset.active = String(active);
				row.disabled = atLimit;

				const left = row.createSpan('bc-insp-readout-pop-l');
				createIcon(left, active ? 'check' : 'pin', 12);
				left.createSpan({ text: c.label });
				row.createSpan({ text: c.badge, cls: 'bc-mono bc-insp-readout-pop-badge' });

				row.onclick = () => {
					if (active) {
						current = current.filter(k => k !== c.key);
					} else if (current.length < MAX_PINNED_READOUTS) {
						current = [...current, c.key];
					}
					space.inspectorPinnedReadouts = current;
					persistSpace();
					close();
					renderDrawer();
				};
			}
		};

		searchInp.addEventListener('input', redrawList);
		redrawList();
		window.requestAnimationFrame(() => { if (searchInp.isConnected) searchInp.focus({ preventScroll: true }); });
	};

	if (pinned.length === 0) return;

	const grid = sec.createDiv('bc-insp-readouts-grid');
	grid.dataset.count = String(pinned.length);

	pinned.forEach((key, idx) => {
		const { display, rawSub } = formatReadoutValue(rec, space, key);
		const label = key.startsWith('formula.') ? key.slice('formula.'.length) : key;
		const tile = grid.createDiv('bc-insp-readout-tile');
		tile.style.setProperty('--bc-readout-stripe', ACCENT_STRIPE_VARS[idx % ACCENT_STRIPE_VARS.length]);
		tile.setAttribute('aria-label', rawSub ? `${label}: ${display} (${rawSub})` : `${label}: ${display}`);

		tile.createDiv({ text: label, cls: 'bc-insp-readout-lbl bc-mono' });
		tile.createDiv({ text: display, cls: 'bc-insp-readout-val bc-mono' });
		if (rawSub) {
			tile.createDiv({ text: rawSub, cls: 'bc-insp-readout-sub bc-mono' });
		}
	});
}
