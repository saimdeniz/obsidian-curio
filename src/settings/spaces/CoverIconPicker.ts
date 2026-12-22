import { getIconIds } from 'obsidian';
import { createIcon } from '../../ui/primitives';
import { t } from '../../i18n';

interface CuratedLucideIcon {
	id: string;
	tags: string;
}

/** Curated cross-domain Lucide icon set (gaming, books, cinema, status, ratings, time, collections). */
const CURATED_ICONS: readonly CuratedLucideIcon[] = [
	{ id: 'heart', tags: 'favorite love like' },
	{ id: 'star', tags: 'rating top score favorite' },
	{ id: 'bookmark', tags: 'wishlist backlog save plan' },
	{ id: 'check', tags: 'done completed yes' },
	{ id: 'check-circle-2', tags: 'completed finished played' },
	{ id: 'circle-dot', tags: 'active current status' },
	{ id: 'play', tags: 'playing watching reading active' },
	{ id: 'pause', tags: 'shelved paused hold' },
	{ id: 'clock', tags: 'time duration hours waiting' },
	{ id: 'hourglass', tags: 'backlog pending long' },
	{ id: 'x-circle', tags: 'dropped cancelled' },
	{ id: 'archive', tags: 'shelved vault collection' },
	{ id: 'flame', tags: 'hot streak hype trending' },
	{ id: 'sparkles', tags: 'new special subscription wishlist' },
	{ id: 'trophy', tags: 'award goty platinum winner' },
	{ id: 'crown', tags: 'best masterpiece top' },
	{ id: 'medal', tags: 'award rank prize' },
	{ id: 'gem', tags: 'hidden gem rare' },
	{ id: 'zap', tags: 'fast short action energy' },
	{ id: 'shield', tags: 'owned drm protection' },
	{ id: 'lock', tags: 'locked private owned' },
	{ id: 'unlock', tags: 'unlocked open free' },
	{ id: 'key', tags: 'owned license key' },
	{ id: 'tag', tags: 'sale deal price label' },
	{ id: 'shopping-bag', tags: 'store bought owned' },
	{ id: 'gift', tags: 'free gift bundle' },
	{ id: 'gamepad-2', tags: 'game gaming controller steam console' },
	{ id: 'joystick', tags: 'arcade retro game' },
	{ id: 'swords', tags: 'rpg action combat fantasy' },
	{ id: 'ghost', tags: 'horror indie spooky' },
	{ id: 'skull', tags: 'hardcore souls dark' },
	{ id: 'rocket', tags: 'scifi space launch' },
	{ id: 'compass', tags: 'adventure open world explore' },
	{ id: 'map', tags: 'world sandbox quest' },
	{ id: 'puzzle', tags: 'puzzle strategy logic' },
	{ id: 'dice-5', tags: 'roguelike board random' },
	{ id: 'monitor', tags: 'pc desktop windows linux' },
	{ id: 'laptop', tags: 'portable deck handheld' },
	{ id: 'smartphone', tags: 'mobile ios android' },
	{ id: 'tv', tags: 'series show console streaming' },
	{ id: 'film', tags: 'movie cinema film' },
	{ id: 'clapperboard', tags: 'director movie production' },
	{ id: 'popcorn', tags: 'watch cinema entertainment' },
	{ id: 'book-open', tags: 'book reading novel' },
	{ id: 'book-marked', tags: 'book series manga comic' },
	{ id: 'library', tags: 'collection shelf catalog' },
	{ id: 'feather', tags: 'author writing classic' },
	{ id: 'scroll-text', tags: 'lore story script' },
	{ id: 'headphones', tags: 'audiobook music podcast ost' },
	{ id: 'music', tags: 'album soundtrack vinyl' },
	{ id: 'disc-3', tags: 'physical cd dvd bluray' },
	{ id: 'box', tags: 'physical edition collector' },
	{ id: 'cloud', tags: 'digital cloud streaming' },
	{ id: 'download', tags: 'installed digital local' },
	{ id: 'hard-drive', tags: 'installed storage pc' },
	{ id: 'globe', tags: 'online multiplayer web' },
	{ id: 'users', tags: 'coop multiplayer party' },
	{ id: 'user', tags: 'singleplayer solo' },
	{ id: 'calendar', tags: 'release date year schedule' },
	{ id: 'bell', tags: 'upcoming reminder alert' },
	{ id: 'eye', tags: 'watched seen visible' },
	{ id: 'eye-off', tags: 'unseen hidden spoiler' },
	{ id: 'thumbs-up', tags: 'recommended good like' },
	{ id: 'thumbs-down', tags: 'dislike bad' },
	{ id: 'flag', tags: 'milestone goal priority' },
	{ id: 'pin', tags: 'pinned featured' },
	{ id: 'layers', tags: 'dlc expansion bundle' },
	{ id: 'cpu', tags: 'tech hardware platform' },
	{ id: 'palette', tags: 'art design visual' },
	{ id: 'sun', tags: 'light summer day' },
	{ id: 'moon', tags: 'dark night cozy' },
	{ id: 'coffee', tags: 'cozy chill casual' },
];

export interface LucideIconPickerParams {
	parent: HTMLElement;
	value: string;
	allowNone?: boolean;
	onSelect: (iconId: string) => void;
}

/**
 * Renders a compact, searchable Lucide icon grid + custom Lucide icon name entry.
 * Uses Obsidian's native `createIcon` so every Lucide icon installed in Obsidian works seamlessly.
 */
export function renderLucideIconPicker(params: LucideIconPickerParams): void {
	const { parent, value, allowNone = true, onSelect } = params;
	const wrap = parent.createDiv('bc-cs-icon-picker');

	const topRow = wrap.createDiv('bc-cs-icon-search-row');
	const searchIn = topRow.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-cs-icon-search',
		placeholder: t('cs_icon_search_ph'),
	});

	const grid = wrap.createDiv('bc-cs-icon-grid bc-scroll');

	const paint = () => {
		grid.empty();
		const q = searchIn.value.trim().toLowerCase();

		if (allowNone && !q) {
			const noneBtn = grid.createEl('button', {
				type: 'button',
				cls: `bc-cs-icon-cell${!value ? ' is-active' : ''}`,
				attr: { title: t('none'), 'aria-label': t('none') },
			});
			createIcon(noneBtn, 'ban', 13);
			noneBtn.onclick = () => onSelect('');
		}

		const curatedMatches = q
			? CURATED_ICONS.filter(ic => ic.id.includes(q) || ic.tags.includes(q))
			: CURATED_ICONS;

		const shownIds = new Set<string>();
		for (const ic of curatedMatches) {
			shownIds.add(ic.id);
			const btn = grid.createEl('button', {
				type: 'button',
				cls: `bc-cs-icon-cell${value === ic.id ? ' is-active' : ''}`,
				attr: { title: ic.id, 'aria-label': ic.id },
			});
			createIcon(btn, ic.id, 14);
			btn.onclick = () => onSelect(ic.id);
		}

		// When searching, also scan Obsidian's full built-in Lucide icon library (`getIconIds()`)
		if (q.length >= 2) {
			let allObsidianIcons: string[];
			try {
				allObsidianIcons = getIconIds();
			} catch {
				allObsidianIcons = [];
			}
			let extraCount = 0;
			for (const rawId of allObsidianIcons) {
				const cleanId = rawId.startsWith('lucide-') ? rawId.slice(7) : rawId;
				if (shownIds.has(cleanId)) continue;
				if (!cleanId.toLowerCase().includes(q)) continue;
				shownIds.add(cleanId);
				const btn = grid.createEl('button', {
					type: 'button',
					cls: `bc-cs-icon-cell${value === cleanId ? ' is-active' : ''}`,
					attr: { title: cleanId, 'aria-label': cleanId },
				});
				createIcon(btn, cleanId, 14);
				btn.onclick = () => onSelect(cleanId);
				extraCount++;
				if (extraCount >= 48) break;
			}
		}

		// Allow picking ANY custom Lucide icon name directly when typed
		if (q && /^[a-z0-9-]+$/.test(q) && !shownIds.has(q)) {
			const customBtn = grid.createEl('button', {
				type: 'button',
				cls: `bc-cs-icon-cell is-custom${value === q ? ' is-active' : ''}`,
				attr: { title: `lucide: ${q}` },
			});
			createIcon(customBtn, q, 14);
			customBtn.createSpan({ text: q, cls: 'bc-mono' });
			customBtn.onclick = () => onSelect(q);
		}
	};

	searchIn.addEventListener('input', paint);
	paint();
}
