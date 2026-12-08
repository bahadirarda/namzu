import { join } from 'node:path'

import type { ToolCall } from '../../../types/message/index.js'

/**
 * File tools do not expand shell variables, so a path written `$NAMZU_SCRATCH/x.py`
 * would name a folder literally called `$NAMZU_SCRATCH`. The session's scratch
 * folder is told to the model under that name, so a model writes it that way.
 *
 * A path that starts with the scratch variable resolves to the scratch folder;
 * a path that starts with any other variable is refused, naming the absolute
 * folder to use. This runs before the call is prepared, so the permission and
 * path checks see the real path.
 */

const LEADING_VARIABLE = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/

export type PathVariableOutcome =
	| { readonly kind: 'unchanged' }
	| { readonly kind: 'rewritten'; readonly toolCall: ToolCall }
	| { readonly kind: 'refused'; readonly message: string }

export function expandPathVariable(
	value: string,
	scratch: string | undefined,
	workingDirectory: string,
): { readonly path: string } | { readonly refusal: string } | undefined {
	const match = LEADING_VARIABLE.exec(value)
	if (match === null) return undefined
	const name = (match[1] ?? match[2]) as string
	const rest = value.slice(match[0].length)
	if (name === 'NAMZU_SCRATCH' && scratch !== undefined && (rest === '' || /^[\\/]/.test(rest))) {
		return { path: rest === '' ? scratch : join(scratch, rest) }
	}
	const use = scratch ?? workingDirectory
	const where = scratch !== undefined ? 'the session scratch folder' : 'the working directory'
	return {
		refusal: `File tools do not expand variables, so "${value}" is not a path. Write the absolute path instead, for example ${join(use, rest.replace(/^[\\/]+/, '') || 'file')} (${where}).`,
	}
}

/** Rewrite the path argument of one call, or refuse the call. */
export function expandCallPathVariable(
	toolCall: ToolCall,
	pathArgument: string,
	scratch: string | undefined,
	workingDirectory: string,
): PathVariableOutcome {
	let parsed: unknown
	try {
		parsed = JSON.parse(toolCall.function.arguments)
	} catch {
		return { kind: 'unchanged' }
	}
	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return { kind: 'unchanged' }
	}
	const value = (parsed as Record<string, unknown>)[pathArgument]
	if (typeof value !== 'string') return { kind: 'unchanged' }
	const outcome = expandPathVariable(value, scratch, workingDirectory)
	if (outcome === undefined) return { kind: 'unchanged' }
	if ('refusal' in outcome) return { kind: 'refused', message: outcome.refusal }
	return {
		kind: 'rewritten',
		toolCall: {
			...toolCall,
			function: {
				...toolCall.function,
				arguments: JSON.stringify({ ...(parsed as object), [pathArgument]: outcome.path }),
			},
		},
	}
}
