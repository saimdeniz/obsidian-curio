import type {
	PropertyDescriptor,
	SpaceConfig,
	ThemeMode,
	VaultRecord,
	WidgetConfig,
	WidgetType,
} from '../../types';

export type BuilderTab = 'data' | 'display';

export interface WidgetConfigTabsContext {
	formCol: HTMLElement;
	draft: WidgetConfig;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	numericProps: PropertyDescriptor[];
	themeMode: ThemeMode;
	applyFormatToSpace: boolean;
	filterExpanded: boolean;
	colorPickerExpanded: boolean;
	filterSuggestionCache: Map<string, string[]>;
	tabDrillTarget?: string;
	getCompatibleProperties: (type: WidgetType) => PropertyDescriptor[];
	makeLabel: (parent: HTMLElement, text: string) => HTMLElement;
	onTitleInput: (nextTitle: string) => void;
	onSyncCompatibleField: () => void;
	onSyncSaveState: () => void;
	onToggleFilterExpanded: (expanded: boolean) => void;
	onToggleColorPickerExpanded: (expanded: boolean) => void;
	onLiveColorPreview: (hex: string | undefined) => void;
	onToggleApplyFormatToSpace: (apply: boolean) => void;
	onRenderForm: () => void;
	onRenderPreview: () => void;
	onSchedulePreview: () => void;
}

export { getSecondaryFieldCandidates, renderWidgetDataTab } from './WidgetDataTab';
export { renderWidgetDisplayTab } from './WidgetDisplayTab';
