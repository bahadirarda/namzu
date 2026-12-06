import { describe, expect, it } from 'vitest'
import * as builtins from '../../tools/builtins/index.js'
import { buildCoordinatorTools } from '../../tools/coordinator/index.js'
import type { ToolDefinition } from '../../types/tool/index.js'
import { STRICT_BUDGET, fitStrictBudget, strictSchemaCost } from '../strict-schema.js'

/**
 * A request's strict tools share one size budget on the wire. One more
 * optional field in one tool's schema answered every turn with
 * 400 "Schema is too complex". These walk every built-in tool so the next
 * such change fails here, not in a person's first message.
 */

function allBuiltInTools(): ToolDefinition[] {
	const fromBuiltins = (Object.values(builtins) as unknown[]).filter(
		(v) => typeof v === 'object' && v !== null && 'name' in v && 'inputSchema' in v,
	) as ToolDefinition[]
	const gateway = {
		dispatch: async () => {
			throw new Error('unused')
		},
		listTasks: () => [],
	}
	const coordinator = buildCoordinatorTools({
		gateway,
		workingDirectory: '/tmp/test',
		allowedAgentIds: ['worker'],
		resumeHandler: (async () => ({})) as never,
		sessionId: '37ddff8e-e13f-4e57-937f-d048fa323f5e' as never,
		turnId: '0199a3c2-7c1e-7b4a-9d2f-5e6a7b8c9d0e' as never,
	} as never)
	return [...fromBuiltins, ...coordinator]
}

function modelSchema(tool: ToolDefinition): unknown {
	return tool.modelInputSchema
}

function hasUnionKeyword(node: unknown): boolean {
	if (Array.isArray(node)) return node.some(hasUnionKeyword)
	if (typeof node !== 'object' || node === null) return false
	return Object.entries(node).some(
		([key, value]) => ['anyOf', 'oneOf', 'allOf'].includes(key) || hasUnionKeyword(value),
	)
}

describe('strict tool schemas share one budget', () => {
	const tools = allBuiltInTools().filter((t) => modelSchema(t) !== undefined)

	it('walks a real set of tools', () => {
		expect(tools.length).toBeGreaterThan(3)
	})

	it('the tools marked strict fit the wire budget together', () => {
		const strict = tools.filter((t) => t.enforceModelInput === true)
		const names = fitStrictBudget(strict.map((t) => ({ name: t.name, schema: modelSchema(t) })))
		expect(names).toEqual(strict.map((t) => t.name))
		const optional = strict.reduce((n, t) => n + strictSchemaCost(modelSchema(t)).optional, 0)
		expect(optional).toBeLessThanOrEqual(STRICT_BUDGET.optional)
		expect(strict.length).toBeLessThanOrEqual(STRICT_BUDGET.tools)
	})

	it('no model-facing schema is deeper than 6 levels or carries more than 24 optional fields', () => {
		for (const tool of tools) {
			const cost = strictSchemaCost(modelSchema(tool))
			expect(cost.depth, `${tool.name} depth`).toBeLessThanOrEqual(6)
			expect(cost.optional, `${tool.name} optional fields`).toBeLessThanOrEqual(24)
		}
	})

	it('the question tool has no union keywords and is not strict', () => {
		const ask = tools.find((t) => t.name === 'ask_user_question')
		expect(ask).toBeDefined()
		expect(hasUnionKeyword(modelSchema(ask as ToolDefinition))).toBe(false)
		expect(ask?.enforceModelInput).not.toBe(true)
	})

	it('trims a set that is too large instead of keeping all of it', () => {
		const wide = (n: number) => ({
			type: 'object',
			properties: Object.fromEntries(
				Array.from({ length: n }, (_, i) => [`f${i}`, { type: 'string' }]),
			),
			required: [],
		})
		const kept = fitStrictBudget([
			{ name: 'big', schema: wide(16) },
			{ name: 'too-much', schema: wide(16) },
			{ name: 'small', schema: wide(8) },
		])
		expect(kept).toEqual(['big', 'small'])
	})
})
