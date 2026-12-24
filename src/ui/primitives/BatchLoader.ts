import { t } from '../../i18n';

export interface BatchLoaderParams {
	parent: HTMLElement;
	total: number;
	batchSize: number;
	rootMargin?: string;
	onRenderBatch: (startIndex: number, endIndex: number) => void;
	registerObserver: (obs: IntersectionObserver) => void;
}

/**
 * Reusable progressive batch loader using `IntersectionObserver` + clickable fallback sentinel.
 * Keeps initial render under ~15ms even for 3,000+ records across Cards, Table, Shelf, and Grouped views.
 * Always re-anchors the sentinel at the bottom of `parent` after each batch so callers that append
 * directly into `parent` never strand the sentinel mid-list.
 */
export function attachBatchLoader(params: BatchLoaderParams): void {
	const {
		parent,
		total,
		batchSize,
		rootMargin = '560px',
		onRenderBatch,
		registerObserver,
	} = params;

	let rendered = 0;

	const renderNext = () => {
		const end = Math.min(total, rendered + batchSize);
		if (end > rendered) {
			onRenderBatch(rendered, end);
			rendered = end;
		}
	};

	renderNext();

	if (rendered >= total) return;

	const sentinel = parent.createEl('button', {
		type: 'button',
		cls: 'bc-load-sentinel',
		text: t('load_more_remaining', { shown: rendered, total }),
	});

	const win = parent.ownerDocument.defaultView ?? window;
	const IO = win.IntersectionObserver ?? IntersectionObserver;
	const scrollRoot = parent.closest<HTMLElement>('.bc-workspace, .modal-content');

	let isLoading = false;
	const loadMore = () => {
		if (isLoading || rendered >= total || !sentinel.isConnected) return;
		isLoading = true;
		try {
			renderNext();
			if (rendered >= total) {
				obs.disconnect();
				sentinel.remove();
			} else {
				// Keep sentinel anchored at the very bottom even when onRenderBatch appends to `parent`
				if (sentinel.parentElement === parent && parent.lastElementChild !== sentinel) {
					parent.appendChild(sentinel);
				}
				sentinel.setText(t('load_more_remaining', { shown: rendered, total }));
				// Re-arm observer on next frame so short/collapsed batches continue chaining if still in view
				win.requestAnimationFrame(() => {
					if (!sentinel.isConnected || rendered >= total) return;
					obs.unobserve(sentinel);
					obs.observe(sentinel);
				});
			}
		} finally {
			isLoading = false;
		}
	};

	sentinel.onclick = loadMore;

	const obs = new IO((entries) => {
		if (entries.some(e => e.isIntersecting)) loadMore();
	}, { root: scrollRoot, rootMargin });
	obs.observe(sentinel);
	registerObserver(obs);
}
