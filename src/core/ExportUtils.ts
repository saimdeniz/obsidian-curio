function triggerBlobDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = activeDocument.body.createEl('a', {
		attr: { href: url, download: filename },
	});
	a.classList.add('bc-hidden');
	a.click();
	a.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Triggers a formatted JSON file download via Blob. */
export function downloadJsonFile(filename: string, data: unknown): void {
	const safeFilename = /\.json$/i.test(filename) ? filename : `${filename}.json`;
	const json = JSON.stringify(data, null, 2);
	const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
	triggerBlobDownload(blob, safeFilename);
}

/** Opens a hidden file picker for `.json` files and resolves with the selected file's text, or `null` if cancelled. */
export function pickJsonFileText(): Promise<string | null> {
	return new Promise<string | null>((resolve) => {
		const input = activeDocument.body.createEl('input', {
			type: 'file',
			attr: { accept: '.json,application/json' },
		});
		input.classList.add('bc-hidden');

		const hostWin = (typeof activeDocument !== 'undefined' ? activeDocument.defaultView : null) ?? window;
		let settled = false;
		let focusTimer: number | null = null;

		const cleanup = () => {
			if (focusTimer !== null) {
				hostWin.clearTimeout(focusTimer);
				focusTimer = null;
			}
			hostWin.removeEventListener('focus', onWindowFocus);
			input.remove();
		};

		const finish = (text: string | null) => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(text);
		};

		const onWindowFocus = () => {
			// Fallback for environments that do not dispatch `cancel` on `<input type="file">`
			if (focusTimer !== null) window.clearTimeout(focusTimer);
			focusTimer = window.setTimeout(() => {
				if (!settled && (!input.files || input.files.length === 0)) {
					finish(null);
				}
			}, 400);
		};

		input.addEventListener('change', () => {
			const file = input.files?.[0];
			if (!file) {
				finish(null);
				return;
			}
			if (typeof file.text === 'function') {
				file.text().then(
					text => finish(text),
					() => finish(null),
				);
			} else {
				const reader = new FileReader();
				reader.onload = () => finish(typeof reader.result === 'string' ? reader.result : null);
				reader.onerror = () => finish(null);
				reader.readAsText(file);
			}
		});

		input.addEventListener('cancel', () => finish(null));
		hostWin.addEventListener('focus', onWindowFocus);

		input.click();
	});
}
