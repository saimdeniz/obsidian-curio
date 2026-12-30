import type { App } from 'obsidian';
import type {
	CurioSettings,
	ShelfPropAnchor,
	ShelfPropConfig,
	ShelfPropStand,
	SpaceConfig,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import {
	clampPropBrightness,
	clampPropHeight,
	normalizeShelfPropStand,
} from '../../core/ShelfLayout';
import { getVaultImages } from '../../settings/VaultSuggester';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialSegmented,
	createIcon,
	openVaultMediaUpload,
	setButtonContent,
} from '../../ui/primitives';
import { t } from '../../i18n';

export interface ShelfDecorateContext {
	decorateMode: boolean;
	selectedPropId: string | null;
	/** Monotonic counter incremented when props are added/moved/styled for instant virtual row refresh. */
	rev: number;
	onSelectProp: (propId: string | null) => void;
	onMoveProp: (propId: string, anchor: ShelfPropAnchor) => void;
}

let activeDragPropId: string | null = null;

function setShelfDraggingClass(fromEl: HTMLElement, dragging: boolean): void {
	const host = fromEl.closest<HTMLElement>('.bc-records-results')
		?? fromEl.closest<HTMLElement>('.bc-shelf-stage');
	if (!host) return;
	host.classList.toggle('is-shelf-dragging', dragging);
	if (!dragging) {
		const overs = host.querySelectorAll<HTMLElement>('.is-drop-over');
		for (let i = 0; i < overs.length; i++) overs[i].classList.remove('is-drop-over');
	}
}

/**
 * Lightweight 60fps shelf figure renderer:
 * - Single `<img>` node (zero duplicate blurred copies, zero `mask-image`, zero `backdrop-filter`)
 * - Grounded radial floor contact shadow + single GPU cast shadow + crisp 3D collector base
 * - Smooth GPU lift on hover and native HTML5 Drag & Drop in Decorate mode
 */
export function renderShelfFigureElement(params: {
	parent: HTMLElement;
	prop: ShelfPropConfig;
	spaceIndex: SpaceIndex;
	isOnStack?: boolean;
	decorate?: ShelfDecorateContext;
}): HTMLElement | null {
	const { parent, prop, spaceIndex, isOnStack = false, decorate } = params;
	const src = spaceIndex.resolveImageSrc(prop.imagePath);
	if (!src) return null;

	const stand = normalizeShelfPropStand(prop.stand);
	const height = clampPropHeight(prop.height);
	const brightness = clampPropBrightness(prop.brightness);
	const isSelected = Boolean(decorate?.decorateMode && decorate.selectedPropId === prop.id);

	const wrap = parent.createDiv({
		cls: `bc-shelf-fig${isOnStack ? ' is-on-stack' : ''}${isSelected ? ' is-selected' : ''}`,
		attr: {
			'aria-label': prop.label,
		},
	});
	wrap.dataset.stand = stand;
	wrap.setCssProps({
		'--bc-fig-h': `${height}px`,
		'--bc-fig-flip': prop.flipX ? '-1' : '1',
		'--bc-fig-bright': String(brightness / 100),
	});

	// Grounded floor contact shadow (cheap CSS radial gradient — 0ms GPU)
	wrap.createDiv('bc-shelf-fig-contact');

	// Calm single-image stage
	const stage = wrap.createDiv('bc-shelf-fig-stage');
	const img = stage.createEl('img', {
		cls: 'bc-shelf-fig-img',
		attr: { alt: prop.label, loading: 'lazy', decoding: 'async', src },
	});
	img.draggable = false;

	// Crisp 3D beveled collector base (no backdrop-filter)
	if (stand !== 'none') {
		stage.createDiv('bc-shelf-fig-base');
	}

	if (decorate?.decorateMode) {
		wrap.draggable = true;
		wrap.addEventListener('click', (e) => {
			e.stopPropagation();
			decorate.onSelectProp(isSelected ? null : prop.id);
		});
		wrap.addEventListener('dragstart', (e) => {
			activeDragPropId = prop.id;
			if (e.dataTransfer) {
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/plain', prop.id);
			}
			const win = wrap.ownerDocument.defaultView ?? window;
			win.requestAnimationFrame(() => setShelfDraggingClass(wrap, true));
		});
		wrap.addEventListener('dragend', () => {
			activeDragPropId = null;
			setShelfDraggingClass(wrap, false);
		});
	}

	return wrap;
}

/** Wires any shelf drop target (inline gap, top-of-stack slot, or shelf-end zone). */
export function wireShelfDropZone(
	el: HTMLElement,
	anchor: ShelfPropAnchor,
	decorate?: ShelfDecorateContext,
): void {
	if (!decorate?.decorateMode) return;

	el.addEventListener('dragover', (e) => {
		if (!activeDragPropId) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		el.classList.add('is-drop-over');
	});
	el.addEventListener('dragleave', () => {
		el.classList.remove('is-drop-over');
	});
	el.addEventListener('drop', (e) => {
		e.preventDefault();
		e.stopPropagation();
		const propId = activeDragPropId || e.dataTransfer?.getData('text/plain') || '';
		activeDragPropId = null;
		el.classList.remove('is-drop-over');
		setShelfDraggingClass(el, false);
		if (!propId) return;
		decorate.onMoveProp(propId, anchor);
	});
}

export interface ShelfDecoratePanelParams {
	parent: HTMLElement;
	app: App;
	settings: CurioSettings;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	selectedPropId: string | null;
	onAddFigure: (imagePath: string, label: string) => void;
	onUpdateProp: (propId: string, mutator: (prop: ShelfPropConfig) => void, rerenderShelf: boolean) => void;
	onRemoveProp: (propId: string) => void;
	onExitDecorate: () => void;
}

function deriveFigureLabel(imagePath: string): string {
	const seg = imagePath.split('/').pop() ?? imagePath;
	return seg.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 36) || t('shelf_decor_default_name');
}

/**
 * Renders the compact "Decorate Shelf" control bar + inline Figure Editor strip
 * directly above the shelf results when Decorate mode is toggled on.
 */
export function renderShelfDecoratePanel(params: ShelfDecoratePanelParams): void {
	const {
		parent,
		app,
		settings,
		space,
		spaceIndex,
		selectedPropId,
		onAddFigure,
		onUpdateProp,
		onRemoveProp,
		onExitDecorate,
	} = params;

	const wrap = parent.createDiv('bc-shelf-decor-panel');

	// ── Row 1: Hint + Upload Figure + From Vault + Done ─────────────────────
	const bar = wrap.createDiv('bc-shelf-decor-bar');
	const left = bar.createDiv('bc-shelf-decor-left');
	const ico = left.createSpan('bc-shelf-decor-ico');
	createIcon(ico, 'sparkles', 14);
	left.createSpan({ text: t('shelf_decor_hint'), cls: 'bc-shelf-decor-hint' });

	const actions = bar.createDiv('bc-shelf-decor-actions');

	const uploadBtn = actions.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-accent bc-shelf-decor-btn',
	});
	setButtonContent(uploadBtn, 'upload', t('shelf_decor_upload'), 13);
	uploadBtn.onclick = () => {
		openVaultMediaUpload({
			app,
			mediaFolder: settings.profile?.mediaFolder,
			prefix: 'shelf-fig',
			onUploaded: (vaultPath) => {
				onAddFigure(vaultPath, deriveFigureLabel(vaultPath));
			},
		});
	};

	const vaultBtn = actions.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-shelf-decor-btn',
	});
	setButtonContent(vaultBtn, 'image', t('shelf_decor_from_vault'), 13);
	vaultBtn.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(vaultBtn, 'shelf-fig-vault')) return;
		const pop = createAnchoredPopover({
			host: vaultBtn,
			key: 'shelf-fig-vault',
			align: 'right',
			width: '300px',
			maxHeight: 340,
		});
		const sec = pop.el.createDiv('bc-pop-section bc-shelf-fig-picker');
		const searchIn = sec.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono bc-w-full',
			placeholder: t('shelf_decor_vault_ph'),
		});
		const listEl = sec.createDiv('bc-shelf-fig-picker-list bc-scroll');
		const allImgs = getVaultImages(app, settings.profile?.mediaFolder);

		const paint = () => {
			listEl.empty();
			const q = searchIn.value.trim().toLowerCase();
			const matched = (q ? allImgs.filter(p => p.toLowerCase().includes(q)) : allImgs).slice(0, 48);
			if (!matched.length) {
				listEl.createDiv({ text: t('empty_records'), cls: 'bc-mono bc-u-faint-xs bc-shelf-fig-empty' });
				return;
			}
			for (const imgPath of matched) {
				const row = listEl.createEl('button', { type: 'button', cls: 'bc-shelf-fig-opt' });
				const resolved = spaceIndex.resolveImageSrc(imgPath);
				if (resolved) {
					row.createEl('img', {
						cls: 'bc-shelf-fig-opt-thumb',
						attr: { src: resolved, alt: '', loading: 'lazy', decoding: 'async' },
					});
				}
				row.createSpan({ text: imgPath, cls: 'bc-shelf-fig-opt-path bc-mono', attr: { 'aria-label': imgPath } });
				row.onclick = () => {
					pop.close();
					onAddFigure(imgPath, deriveFigureLabel(imgPath));
				};
			}
		};
		searchIn.addEventListener('input', paint);
		paint();
		searchIn.focus();
	};

	const doneBtn = actions.createEl('button', {
		type: 'button',
		text: t('done'),
		cls: 'bc-btn bc-btn-ghost bc-shelf-decor-btn',
	});
	doneBtn.onclick = onExitDecorate;

	// ── Row 2: Selected Figure Inspector Strip ──────────────────────────────
	const props = space.coverStudio?.shelf?.props ?? [];
	const selected = selectedPropId ? props.find(p => p.id === selectedPropId) : undefined;
	if (!selected) return;

	const editor = wrap.createDiv('bc-shelf-prop-editor');
	const edLeft = editor.createDiv('bc-shelf-pe-left');

	edLeft.createSpan({ text: selected.label, cls: 'bc-shelf-pe-name' });
	const anchorLbl = selected.anchor.kind === 'on_stack'
		? t('shelf_decor_anchor_stack')
		: selected.anchor.kind === 'after_record'
			? t('shelf_decor_anchor_inline')
			: t('shelf_decor_anchor_end');
	edLeft.createSpan({ text: anchorLbl, cls: 'bc-shelf-pe-pill bc-mono' });

	const standGrp = edLeft.createDiv('bc-shelf-pe-ctrl');
	standGrp.createSpan({ text: t('shelf_decor_stand'), cls: 'bc-shelf-pe-lbl bc-mono' });
	createEditorialSegmented<ShelfPropStand>({
		parent: standGrp,
		value: normalizeShelfPropStand(selected.stand),
		options: [
			{ value: 'none', label: t('shelf_stand_none') },
			{ value: 'acrylic', label: t('shelf_stand_acrylic') },
			{ value: 'plinth', label: t('shelf_stand_plinth') },
			{ value: 'brass', label: t('shelf_stand_brass') },
		],
		onChange: (nextStand) => {
			onUpdateProp(selected.id, (p) => {
				p.stand = nextStand === 'none' ? undefined : nextStand;
			}, true);
		},
	});

	const sizeWrap = edLeft.createDiv('bc-shelf-pe-ctrl');
	sizeWrap.createSpan({ text: t('shelf_decor_size'), cls: 'bc-shelf-pe-lbl bc-mono' });
	const curH = clampPropHeight(selected.height);
	const sizeIn = sizeWrap.createEl('input', {
		type: 'range',
		cls: 'bc-shelf-pe-range',
		value: String(curH),
		attr: { min: '72', max: '188', step: '2', 'aria-label': t('shelf_decor_size') },
	});
	const sizeVal = sizeWrap.createSpan({ text: `${curH}px`, cls: 'bc-mono bc-u-faint-xs' });
	sizeIn.addEventListener('input', () => {
		const nextH = clampPropHeight(Number(sizeIn.value));
		sizeVal.setText(`${nextH}px`);
		onUpdateProp(selected.id, (p) => { p.height = nextH; }, false);
	});
	sizeIn.addEventListener('change', () => {
		const nextH = clampPropHeight(Number(sizeIn.value));
		onUpdateProp(selected.id, (p) => { p.height = nextH; }, true);
	});

	const lightWrap = edLeft.createDiv('bc-shelf-pe-ctrl');
	lightWrap.createSpan({ text: t('shelf_decor_light'), cls: 'bc-shelf-pe-lbl bc-mono' });
	const curB = clampPropBrightness(selected.brightness);
	const lightIn = lightWrap.createEl('input', {
		type: 'range',
		cls: 'bc-shelf-pe-range',
		value: String(curB),
		attr: { min: '72', max: '108', step: '1', 'aria-label': t('shelf_decor_light') },
	});
	lightIn.addEventListener('input', () => {
		const nextB = clampPropBrightness(Number(lightIn.value));
		onUpdateProp(selected.id, (p) => { p.brightness = nextB; }, false);
	});
	lightIn.addEventListener('change', () => {
		const nextB = clampPropBrightness(Number(lightIn.value));
		onUpdateProp(selected.id, (p) => { p.brightness = nextB; }, true);
	});

	const edRight = editor.createDiv('bc-shelf-pe-right');
	const flipBtn = edRight.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-shelf-decor-btn',
	});
	setButtonContent(flipBtn, 'flip-horizontal', t('shelf_decor_flip'), 13);
	flipBtn.onclick = () => {
		onUpdateProp(selected.id, (p) => { p.flipX = p.flipX ? undefined : true; }, true);
	};

	const delBtn = edRight.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-danger bc-shelf-decor-btn',
	});
	setButtonContent(delBtn, 'trash-2', t('remove_btn'), 13);
	delBtn.onclick = () => onRemoveProp(selected.id);
}
