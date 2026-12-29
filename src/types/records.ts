// ─── Property, Record, Filter, Sort & Group Types ─────────────────────────────

export type PropertyKind = 'note' | 'file' | 'formula' | 'addon';

export type PropertyType = 'text' | 'number' | 'date' | 'list' | 'boolean';

export interface PropertyDescriptor {
	key: string;
	kind: PropertyKind;
	type: PropertyType;
	coverage: number;         // 0.0 – 1.0
	nonEmptyCount?: number;   // Number of notes where this property is populated
	distinctCount?: number;   // Number of unique values across notes (for cardinality filtering)
	sampleValues: string[];   // Up to 8 unique preview values
	formulaExpr?: string;     // Populated when kind === 'formula'
}

export interface VaultRecord {
	filePath: string;
	basename: string;
	title: string;
	fields: Record<string, unknown>;      // Note frontmatter fields
	fileFields: Record<string, unknown>;  // Built-in file.* metadata
	addonFields?: Record<string, unknown>; // Virtual read-only fields supplied by Curio addons (never written to YAML)
	prorationFactor?: number;             // 0..1 when prorating across a date range
}

export type FilterOperator =
	| 'is'
	| 'is_not'
	| 'contains'
	| 'contains_any'
	| 'contains_all'
	| 'not_contains'
	| 'not_contains_any'
	| 'not_contains_all'
	| 'gt'
	| 'gte'
	| 'lt'
	| 'lte'
	| 'empty'
	| 'not_empty'
	| 'weekday';

export interface FilterRule {
	id: string;
	property: string;
	operator: FilterOperator;
	value: string;
	values?: string[];
}

export interface DrilldownFilter {
	rules: FilterRule[];
	/** Optional exact filePath allowlist for read-only audit drilldowns (e.g. Duplicate Titles, Unresolved Covers). */
	filePaths?: string[];
	/** Optional temporary sort override applied during drilldown without mutating the saved view's sort config. */
	sorts?: SortRule[];
	label?: string;
}

export interface FilterGroup {
	logic: 'and' | 'or';
	rules: FilterRule[];
	groups?: FilterGroup[];
}

export interface SortRule {
	id: string;
	property: string;
	direction: 'asc' | 'desc';
}

export interface GroupByConfig {
	property: string;
	direction: 'asc' | 'desc';
	/** Explode list/array values so a record appears under every individual list element. */
	splitList?: boolean;
	/** Optional secondary nested sub-group property (2-level collapsible grouping). */
	subProperty?: string;
	/** Sort direction for the secondary sub-group (defaults to 'asc'). */
	subDirection?: 'asc' | 'desc';
}

export type TableSummaryType = 'none' | 'count' | 'sum' | 'avg' | 'min' | 'max' | 'filled' | 'empty';
