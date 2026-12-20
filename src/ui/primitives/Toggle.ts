import { createIcon } from './Icon';

export function createEditorialToggle(params: {
	parent: HTMLElement;
	checked: boolean;
	ariaLabel?: string;
	onChange: (checked: boolean) => void | Promise<void>;
}): HTMLButtonElement {
	const { parent, checked, ariaLabel, onChange } = params;
	let state = checked;
	const btn = parent.createEl('button', {
		type: 'button',
		cls: 'bc-toggle',
		attr: {
			role: 'switch',
			'aria-checked': String(state),
			...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
		},
	});
	btn.dataset.on = String(state);
	btn.createSpan('bc-toggle-knob');
	btn.addEventListener('click', () => {
		state = btn.dataset.on !== 'true';
		btn.dataset.on = String(state);
		btn.setAttribute('aria-checked', String(state));
		void onChange(state);
	});
	return btn;
}

export function createEditorialCheckbox(params: {
	parent: HTMLElement;
	checked: boolean;
}): HTMLSpanElement {
	const box = params.parent.createSpan({ cls: 'bc-check' });
	box.dataset.on = String(params.checked);
	if (params.checked) createIcon(box, 'check', 11, '', true);
	return box;
}
