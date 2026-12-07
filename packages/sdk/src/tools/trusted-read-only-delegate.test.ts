import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { toolset } from '../toolsets/toolset.js'
import { defineTool } from './defineTool.js'
import {
	readOnlyCallRefusal,
	readOnlyCallsOnly,
	readOnlyDelegateToolset,
} from './trusted-read-only.js'

const tool = (name: string, readOnly: boolean | ((input: { command?: string }) => boolean)) =>
	defineTool({
		name,
		description: name,
		inputSchema: z.object({ command: z.string().optional() }),
		category: 'shell',
		permissions: [],
		readOnly,
		destructive: false,
		concurrencySafe: false,
		execute: async () => ({ success: true, output: 'ran' }),
	})

const reads = (input: { command?: string }) => input?.command === 'ls'
const ctx = {} as never

describe('readOnlyCallsOnly', () => {
	it('runs a call the tool calls read-only and refuses any other with a plain error', async () => {
		const wrapped = readOnlyCallsOnly(tool('bash', reads))
		expect(await wrapped.execute({ command: 'ls' }, ctx)).toMatchObject({ success: true })
		expect(await wrapped.refuseBeforeReview?.({ command: 'ls' }, ctx)).toBeUndefined()
		const refused = await wrapped.execute({ command: 'rm x' }, ctx)
		expect(refused).toMatchObject({ success: false, error: readOnlyCallRefusal('bash') })
		expect((await wrapped.refuseBeforeReview?.({ command: 'rm x' }, ctx))?.error).toContain(
			'general-purpose',
		)
	})
})

describe('readOnlyDelegateToolset', () => {
	it('keeps the shell behind the check, keeps read tools as they are and drops writers', () => {
		const ts = toolset('host', [tool('bash', reads), tool('read', true), tool('write', false)])
		const names = readOnlyDelegateToolset(ts)
			.tools()
			.map((t) => t.name)
		expect(names).toEqual(['bash', 'read'])
	})

	it('never keeps a shell that an MCP server supplies under its own name', () => {
		const ts = toolset({ kind: 'mcp_server', id: 'srv', name: 'srv' }, [tool('bash', reads)])
		expect(readOnlyDelegateToolset(ts).tools()).toHaveLength(0)
	})
})
