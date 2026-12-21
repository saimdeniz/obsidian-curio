import type { VaultRecord } from '../types';
import {
	extractHyphenCandidates,
	MAX_EXPR_LENGTH,
	SafeMathCompiler,
	type CompiledExpr,
} from './formula/FormulaCompiler';
import {
	evalCompiledExpr,
	evalFormulaResult,
	hasRawField,
	type FormulaEvalOptions,
} from './formula/FormulaEvaluator';

export type { CompiledExpr } from './formula/FormulaCompiler';
export type { FormulaEvalOptions } from './formula/FormulaEvaluator';

const MAX_COMPILED_CACHE = 256;
const MAX_ERROR_CACHE = 64;
const MAX_RECORD_FORMULA_CACHE = 64;

const LOOKUP_EXPR_RE = /\blookup\s*\(/;
const TODAY_EXPR_RE = /\btoday\s*\(/;

function getTodayDateKey(): string {
	const now = new Date();
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, '0');
	const d = String(now.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

export class FormulaEngine {
	private static compiledCache = new Map<string, CompiledExpr>();
	private static hyphenCandidatesCache = new Map<string, readonly string[]>();
	private static compileErrorCache = new Map<string, string>();
	private static recordFormulaCache = new WeakMap<VaultRecord, Map<string, unknown>>();
	private static defaultLookupResolver:
		| ((linkValue: unknown, targetProp: string, sourcePath: string) => unknown)
		| null = null;

	/** Registers a vault-level read-only wikilink lookup resolver used when callers omit explicit options. */
	static setDefaultLookupResolver(
		resolver: ((linkValue: unknown, targetProp: string, sourcePath: string) => unknown) | null,
	): void {
		this.defaultLookupResolver = resolver;
	}

	private static resolveEvalOptions(
		source: VaultRecord | Record<string, unknown>,
		isRecord: boolean,
		options?: FormulaEvalOptions,
	): FormulaEvalOptions | undefined {
		if (options?.resolveLookup) return options;
		if (isRecord && this.defaultLookupResolver) {
			const resolver = this.defaultLookupResolver;
			const sourcePath = (source as VaultRecord).filePath;
			return {
				resolveLookup: (linkValue, targetProp) => resolver(linkValue, targetProp, sourcePath),
			};
		}
		return options;
	}

	private static cacheCompiled(key: string, ast: CompiledExpr): void {
		if (this.compiledCache.size >= MAX_COMPILED_CACHE && !this.compiledCache.has(key)) {
			const oldest = this.compiledCache.keys().next().value;
			if (oldest !== undefined) {
				this.compiledCache.delete(oldest);
				this.hyphenCandidatesCache.delete(oldest);
			}
		}
		this.compiledCache.set(key, ast);
	}

	private static cacheError(key: string, message: string): void {
		if (this.compileErrorCache.size >= MAX_ERROR_CACHE && !this.compileErrorCache.has(key)) {
			const oldest = this.compileErrorCache.keys().next().value;
			if (oldest !== undefined) this.compileErrorCache.delete(oldest);
		}
		this.compileErrorCache.set(key, message);
	}

	private static getCompiled(
		trimmed: string,
		fields?: Record<string, unknown>,
		fileFields?: Record<string, unknown>,
	): CompiledExpr {
		const cachedErr = this.compileErrorCache.get(trimmed);
		if (cachedErr !== undefined) {
			throw new Error(cachedErr);
		}

		let baseAst = this.compiledCache.get(trimmed);
		let candidates = this.hyphenCandidatesCache.size > 0
			? this.hyphenCandidatesCache.get(trimmed)
			: undefined;

		if (!baseAst) {
			try {
				const compiler = new SafeMathCompiler(trimmed);
				baseAst = compiler.compile();
				this.cacheCompiled(trimmed, baseAst);
				if (trimmed.includes('-')) {
					const found = extractHyphenCandidates(trimmed, compiler.getTokens());
					if (found.length > 0) {
						this.hyphenCandidatesCache.set(trimmed, found);
						candidates = found;
					}
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				if (!trimmed.includes('-')) {
					this.cacheError(trimmed, msg);
				}
				throw err;
			}
		}

		if (!candidates || !fields) {
			return baseAst;
		}

		// Resolve any tight hyphenated keys present on this record (O(1) lookup per candidate)
		let matched: string[] | null = null;
		for (let i = 0; i < candidates.length; i++) {
			const key = candidates[i];
			if (hasRawField(fields, fileFields, key)) {
				if (!matched) matched = [key];
				else matched.push(key);
			}
		}
		if (!matched) return baseAst;

		const variantKey = `${trimmed}\0${matched.join('\0')}`;
		let variantAst = this.compiledCache.get(variantKey);
		if (!variantAst) {
			variantAst = new SafeMathCompiler(trimmed, matched).compile();
			this.cacheCompiled(variantKey, variantAst);
		}
		return variantAst;
	}

	/**
	 * Resolves a property key on a record across all 3 Bases tiers:
	 * - `file.*` -> record.fileFields
	 * - `formula.<name>` -> evaluates space formulas[name] (WeakMap-memoized per VaultRecord)
	 * - otherwise -> record.fields[key]
	 */
	static getRecordValue(
		record: VaultRecord,
		key: string,
		formulas?: Record<string, string>,
		options?: FormulaEvalOptions,
	): unknown {
		if (!key) return undefined;
		if (key.startsWith('file.')) {
			return record.fileFields[key];
		}
		if (record.addonFields && Object.prototype.hasOwnProperty.call(record.addonFields, key)) {
			return record.addonFields[key];
		}
		if (key.startsWith('formula.')) {
			const fName = key.slice('formula.'.length);
			const expr = formulas?.[fName];
			if (!expr) return undefined;

			// Skip memoization for custom resolvers or cross-note lookup() calls
			if (options?.resolveLookup || LOOKUP_EXPR_RE.test(expr)) {
				try {
					return this.evaluateValue(expr, record, false, options);
				} catch {
					return undefined;
				}
			}

			// Include YYYY-MM-DD in the cache key for time-sensitive today() expressions
			const cacheKey = TODAY_EXPR_RE.test(expr)
				? `${expr}\0${getTodayDateKey()}`
				: expr;

			let recCache = this.recordFormulaCache.get(record);
			if (recCache && recCache.has(cacheKey)) {
				return recCache.get(cacheKey);
			}

			let value: unknown;
			try {
				value = this.evaluateValue(expr, record, false, options);
			} catch {
				value = undefined;
			}

			if (!recCache) {
				recCache = new Map<string, unknown>();
				this.recordFormulaCache.set(record, recCache);
			} else if (recCache.size >= MAX_RECORD_FORMULA_CACHE) {
				const oldest = recCache.keys().next().value;
				if (oldest !== undefined) recCache.delete(oldest);
			}
			recCache.set(cacheKey, value);
			return value;
		}
		return record.fields[key];
	}

	/** Evaluates an expression safely against a VaultRecord or plain field map, preserving string/null lookup results. */
	static evaluateValue(
		expression: string,
		source: VaultRecord | Record<string, unknown>,
		prorationScale = false,
		options?: FormulaEvalOptions,
	): unknown {
		if (!expression) return 0;
		const trimmed = expression.trim();
		if (!trimmed) return 0;
		if (trimmed.length > MAX_EXPR_LENGTH) {
			throw new Error(`Formula expression exceeds maximum length (${MAX_EXPR_LENGTH})`);
		}

		const isRecord =
			'filePath' in source
			&& typeof (source as VaultRecord).filePath === 'string'
			&& 'fields' in source
			&& typeof (source as VaultRecord).fields === 'object'
			&& (source as VaultRecord).fields !== null;
		const fields = isRecord ? (source as VaultRecord).fields : (source as Record<string, unknown>);
		const fileFields = isRecord ? (source as VaultRecord).fileFields : undefined;
		const proration = isRecord ? ((source as VaultRecord).prorationFactor ?? 1) : 1;
		const scale = prorationScale && proration < 1 ? proration : 1;
		const evalOpts = this.resolveEvalOptions(source, isRecord, options);

		const ast = this.getCompiled(trimmed, fields, fileFields);
		return evalFormulaResult(ast, fields, fileFields, scale, evalOpts);
	}

	/** Evaluates an expression safely against a VaultRecord or plain field map. */
	static evaluateSafe(
		expression: string,
		source: VaultRecord | Record<string, unknown>,
		prorationScale = false,
		options?: FormulaEvalOptions,
	): number {
		if (!expression) return 0;
		const trimmed = expression.trim();
		if (!trimmed) return 0;
		if (trimmed.length > MAX_EXPR_LENGTH) {
			throw new Error(`Formula expression exceeds maximum length (${MAX_EXPR_LENGTH})`);
		}

		const isRecord =
			'filePath' in source
			&& typeof (source as VaultRecord).filePath === 'string'
			&& 'fields' in source
			&& typeof (source as VaultRecord).fields === 'object'
			&& (source as VaultRecord).fields !== null;
		const fields = isRecord ? (source as VaultRecord).fields : (source as Record<string, unknown>);
		const fileFields = isRecord ? (source as VaultRecord).fileFields : undefined;
		const proration = isRecord ? ((source as VaultRecord).prorationFactor ?? 1) : 1;
		const scale = prorationScale && proration < 1 ? proration : 1;
		const evalOpts = this.resolveEvalOptions(source, isRecord, options);

		const ast = this.getCompiled(trimmed, fields, fileFields);
		const result = evalCompiledExpr(ast, fields, fileFields, scale, evalOpts);
		return isFinite(result) ? Math.round(result * 100) / 100 : 0;
	}

	/** Validates syntax of a formula expression without evaluating real note data. */
	static validateSyntax(expression: string): { valid: boolean; error?: string } {
		if (!expression || !expression.trim()) {
			return { valid: false, error: 'Empty expression' };
		}
		const trimmed = expression.trim();
		if (trimmed.length > MAX_EXPR_LENGTH) {
			return { valid: false, error: `Expression exceeds maximum length (${MAX_EXPR_LENGTH})` };
		}
		try {
			this.getCompiled(trimmed);
			return { valid: true };
		} catch (err) {
			return { valid: false, error: err instanceof Error ? err.message : String(err) };
		}
	}
}

/**
 * Evaluates a Curio formula expression against a property map or `VaultRecord`.
 * Keeps 2-arg callers backward-compatible while supporting optional `FormulaEvalOptions`
 * (e.g. `resolveLookup` for strict read-only `lookup(linkValue, targetProp)`).
 */
export function evaluateFormula(
	expression: string,
	props: VaultRecord | Record<string, unknown>,
	options?: FormulaEvalOptions,
): unknown {
	return FormulaEngine.evaluateValue(expression, props, false, options);
}
