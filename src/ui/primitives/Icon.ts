import { setIcon } from 'obsidian';

/**
 * Renders a crisp Obsidian built-in Lucide icon inside a pixel-aligned inline span.
 * Enforces the design.md Lucide Icon Rule (zero Unicode glyph icons, zero inline UI SVGs).
 * Clamps minimum size to 13px (unless allowMicro=true for checkboxes) to avoid subpixel blur on 1x displays.
 */
export function createIcon(
	parent: HTMLElement,
	name: string,
	size = 15,
	cls = '',
	allowMicro = false,
): HTMLSpanElement {
	const px = allowMicro ? size : Math.max(13, size);
	const el = parent.createSpan({ cls: `bc-icon${cls ? ` ${cls}` : ''}` });
	el.style.width = `${px}px`;
	el.style.height = `${px}px`;
	el.setAttribute('aria-hidden', 'true');
	setIcon(el, name);
	return el;
}

/** Replaces the icon inside an existing container element using Obsidian's Lucide setIcon. */
export function setLucideIcon(el: HTMLElement, name: string, size = 15): void {
	const px = Math.max(13, size);
	el.empty();
	el.addClass('bc-icon');
	el.style.width = `${px}px`;
	el.style.height = `${px}px`;
	el.setAttribute('aria-hidden', 'true');
	setIcon(el, name);
}

/** Convenience helper for a button containing a crisp Lucide icon and optional text label. */
export function setButtonContent(
	btn: HTMLElement,
	iconName: string,
	label?: string,
	iconSize = 15,
): void {
	btn.empty();
	createIcon(btn, iconName, iconSize);
	if (label) {
		btn.createSpan({ text: label, cls: 'bc-btn-lbl' });
		if (!btn.getAttribute('aria-label')) {
			btn.setAttribute('aria-label', label);
		}
	}
}
