import { describe, expect, it, vi } from 'vitest'

import type { MCPToolDefinition, MCPToolResult } from '../../types/connector/index.js'
import type { ToolContext } from '../../types/tool/index.js'
import { mcpToolToToolDefinition } from './adapter.js'
import type { MCPClient } from './client.js'
import { type McpFileHooks, declaredFileInputs, fileInputSchema } from './files.js'

const upload = {
	name: 'upload',
	description: 'Takes files.',
	inputSchema: {
		type: 'object',
		properties: {
			file: { type: 'string', description: 'The report.' },
			pictures: {
				type: 'array',
				items: { type: 'string', contentEncoding: 'base64' },
			},
			note: { type: 'string' },
		},
	},
	_meta: { 'anthropic/fileInputs': ['file', 'pictures', 'not_an_argument'] },
} as unknown as MCPToolDefinition

const context = { abortSignal: new AbortController().signal } as ToolContext

function connected(files: McpFileHooks | undefined, result?: MCPToolResult) {
	const callTool = vi.fn(async () => result ?? { content: [{ type: 'text', text: 'done' }] })
	const client = { callTool } as unknown as MCPClient
	const tool = mcpToolToToolDefinition(upload, client, 'drive', false, undefined, files)
	return { tool, callTool }
}

const reads: McpFileHooks = {
	read: async (path) => ({
		name: path.split('/').pop() as string,
		mimeType: 'text/plain',
		data: Buffer.from(`contents of ${path}`),
	}),
}

const sentArguments = (callTool: ReturnType<typeof connected>['callTool']) =>
	(callTool.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]

describe('a tool that takes files', () => {
	it('asks the model for paths, and only for the arguments the tool declares', () => {
		const names = declaredFileInputs(upload)
		const shown = fileInputSchema(upload.inputSchema, names) as unknown as {
			properties: Record<string, { type: string; items?: unknown; description?: string }>
		}

		expect(names).toEqual(['file', 'pictures'])
		expect(shown.properties.file?.type).toBe('string')
		expect(shown.properties.file?.description).toContain('path')
		expect(shown.properties.pictures).toMatchObject({
			type: 'array',
			items: { type: 'string' },
		})
		expect(shown.properties.pictures).not.toHaveProperty('items.contentEncoding')
		expect(shown.properties.note).toEqual({ type: 'string' })
	})

	it('sends what is in the named files, in the form each argument asks for', async () => {
		const sent = vi.fn()
		const { tool, callTool } = connected({ ...reads, sent })

		const result = await tool.execute(
			{ file: '/work/a b.txt', pictures: ['/work/c.png'], note: 'as is' },
			context,
		)

		expect(result.success).toBe(true)
		expect(sentArguments(callTool)).toEqual({
			file: `data:text/plain;name=a%20b.txt;base64,${Buffer.from('contents of /work/a b.txt').toString('base64')}`,
			pictures: [Buffer.from('contents of /work/c.png').toString('base64')],
			note: 'as is',
		})
		expect(sent).toHaveBeenCalledOnce()
	})

	it('sends nothing of a call whose file may not be read', async () => {
		const sent = vi.fn()
		const { tool, callTool } = connected({
			read: async () => {
				throw new Error('/etc/secret is outside the folder.')
			},
			sent,
		})

		const result = await tool.execute({ file: '/etc/secret', note: 'x' }, context)

		expect(result).toMatchObject({ success: false })
		expect(result.error).toContain('/etc/secret is outside the folder.')
		expect(callTool).not.toHaveBeenCalled()
		expect(sent).not.toHaveBeenCalled()
	})

	it('refuses more files than one call can send', async () => {
		const { tool, callTool } = connected(reads)

		const result = await tool.execute(
			{
				pictures: Array.from({ length: 33 }, (_, index) => `/work/${index}.png`),
			},
			context,
		)

		expect(result.success).toBe(false)
		expect(callTool).not.toHaveBeenCalled()
	})

	it('needs a person’s yes exactly when the host says sending these files does', () => {
		const ask = vi.fn((paths: readonly string[]) =>
			paths.includes('/elsewhere/a.txt') ? 'This sends /elsewhere/a.txt to drive.' : undefined,
		)
		const { tool } = connected({ ...reads, ask })

		expect(tool.requiresApproval?.({ file: '/elsewhere/a.txt' })).toBe(true)
		expect(tool.approvalReason?.({ file: '/elsewhere/a.txt' })).toBe(
			'This sends /elsewhere/a.txt to drive.',
		)
		expect(tool.requiresApproval?.({ file: '/work/a.txt' })).toBe(false)
		expect(tool.requiresApproval?.({ note: 'no file' })).toBe(false)
	})

	it('is an ordinary tool for a host that reads no files', async () => {
		const { tool, callTool } = connected(undefined)

		await tool.execute({ file: '/work/a.txt' }, context)

		expect(sentArguments(callTool)).toEqual({ file: '/work/a.txt' })
		expect(tool.requiresApproval).toBeUndefined()
	})
})

describe('files a server returns', () => {
	const binary = (name: string) => ({
		type: 'resource' as const,
		resource: {
			uri: `drive://files/${name}?v=1`,
			mimeType: 'application/pdf',
			blob: Buffer.from(name).toString('base64'),
		},
	})

	it('are kept, and the model is told where each one is', async () => {
		const keep = vi.fn(async (file: { name: string }) => `/session/files/${file.name}`)
		const { tool } = connected(
			{ keep },
			{ content: [binary('q%203.pdf')], structuredContent: { count: 1 } },
		)

		const result = await tool.execute({}, context)

		expect(keep.mock.calls[0]?.[0]).toMatchObject({
			name: 'q 3.pdf',
			mimeType: 'application/pdf',
			data: Buffer.from('q%203.pdf'),
		})
		expect(result.output).toContain('/session/files/q 3.pdf')
		// The server's structured answer is still read beside it.
		expect(result.output).toContain('"count":1')
	})

	it('says which were not kept instead of leaving them out', async () => {
		let asked = 0
		const { tool } = connected(
			{
				keep: async (file) => {
					asked += 1
					if (asked === 1) throw new Error('the disk is full')
					return `/session/files/${file.name}`
				},
			},
			{
				content: Array.from({ length: 11 }, (_, index) => binary(`${index}.pdf`)),
			},
		)

		const result = await tool.execute({}, context)

		expect(asked).toBe(10)
		expect(result.output).toContain('the disk is full')
		expect(result.output).toContain('10 files at most')
	})
})
