import { describe, expect, it, vi } from 'vitest'

import type { MCPContentBlock } from '../../../types/connector/index.js'
import type { ToolContext, ToolDefinition } from '../../../types/tool/index.js'
import { scriptedMcpServer } from '../__fixtures__/scripted-mcp-server.js'
import { MCPHttpStatusError } from '../errors.js'
import { type MCPToolsetOptions, mcpToolset } from '../mcp-toolset.js'

const context = { abortSignal: new AbortController().signal } as ToolContext
const URI = 'drive://files/report.pdf'

async function connected(options: MCPToolsetOptions = {}) {
	const server = scriptedMcpServer({
		serverName: 'drive',
		resources: [{ uri: URI, name: 'report' }],
	})
	await server.client.connect()
	const toolsets = await mcpToolset(server.client, options)
	const tools = toolsets.flatMap((toolset) => toolset.tools())
	const named = (name: string) => tools.find((tool) => tool.name.endsWith(name)) as ToolDefinition
	return {
		client: server.client,
		list: named('list_resources'),
		read: named('read_resource'),
	}
}

/** What `resources/read` answers: bare contents, with no `type` of their own. */
const answering = (client: Awaited<ReturnType<typeof connected>>['client'], contents: unknown[]) =>
	vi.spyOn(client, 'readResource').mockResolvedValue(contents as MCPContentBlock[])

describe('reading a server’s resource', () => {
	it('gives the model the text of a text resource', async () => {
		const { client, read } = await connected()
		answering(client, [{ uri: URI, text: 'the figures' }])

		const result = await read.execute({ uri: URI }, context)

		expect(result).toMatchObject({ success: true })
		expect(result.output).toContain('the figures')
	})

	it('keeps a binary resource as a file and says where it is', async () => {
		const keep = vi.fn(async () => '/session/files/report.pdf')
		const { client, read } = await connected({ files: { keep } })
		answering(client, [
			{ uri: URI, mimeType: 'application/pdf', blob: Buffer.from('pdf').toString('base64') },
		])

		const result = await read.execute({ uri: URI }, context)

		expect(keep).toHaveBeenCalledWith(
			{ name: 'report.pdf', mimeType: 'application/pdf', data: Buffer.from('pdf') },
			context,
		)
		expect(result.output).toContain('/session/files/report.pdf')
	})

	it.each(['list', 'read'] as const)(
		'marks a %s the server refused for lack of a sign-in',
		async (which) => {
			const tools = await connected()
			const refusal = new MCPHttpStatusError('resources', 401, 'Unauthorized', '')
			vi.spyOn(tools.client, 'listResources').mockRejectedValue(refusal)
			vi.spyOn(tools.client, 'readResource').mockRejectedValue(refusal)

			const result = await tools[which].execute({ uri: URI }, context)

			expect(result).toMatchObject({ success: false, data: { code: 'mcp_sign_in_required' } })
		},
	)

	it('does not mark another failure', async () => {
		const tools = await connected()
		vi.spyOn(tools.client, 'readResource').mockRejectedValue(
			new MCPHttpStatusError('resources', 500, 'Server Error', ''),
		)

		const result = await tools.read.execute({ uri: URI }, context)

		expect(result.success).toBe(false)
		expect(result).not.toHaveProperty('data')
	})
})
