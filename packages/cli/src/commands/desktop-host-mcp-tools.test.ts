import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { McpServerSpec } from '../integrations/mcp/servers.js'
import { connectorToolMethods } from './desktop-host-mcp-tools.js'

/** What the server offers when the page asks. */
const offered = vi.hoisted(() => ({ tools: [] as unknown[], offersSkills: true }))

vi.mock('./mcp.js', () => ({
	listMcpServerTools: async () => ({ tools: offered.tools, offersSkills: offered.offersSkills }),
}))

let home: string

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-connector-page-'))
	vi.stubEnv('NAMZU_HOME', home)
	offered.offersSkills = true
	offered.tools = [
		{ name: 'list', title: 'List files', inputSchema: {}, annotations: { readOnlyHint: true } },
		{ name: 'remove', inputSchema: {}, annotations: { destructiveHint: true } },
		{ name: 'ping', inputSchema: {}, annotations: { title: 'Ping' } },
	]
})

afterEach(() => {
	vi.unstubAllEnvs()
	rmSync(home, { recursive: true, force: true })
})

interface Row {
	name: string
	title: string
	group: string
	effect: string
	changed?: true
	hash: string
}

function page(extra: Partial<McpServerSpec> = {}, fromPlugin?: string) {
	let spec = { url: 'https://drive.example/mcp', ...extra } as McpServerSpec
	const methods = connectorToolMethods(async () => ({
		name: 'drive',
		spec,
		fromPlugin,
		folder: '/work',
	}))
	return {
		open: async () =>
			(await methods['namzu/mcp/tools']({ name: 'drive' })) as {
				tools: Row[]
				asksAlways?: true
				skills?: { on: boolean }
			},
		choose: (effect: string, tools: readonly Row[]) =>
			methods['namzu/mcp/tool-choice']({
				name: 'drive',
				effect,
				tools: tools.map(({ name, hash }) => ({ name, hash })),
			}),
		skills: (on: boolean) => methods['namzu/mcp/skills']({ name: 'drive', on }),
		becomes: (url: string) => {
			spec = { ...spec, url } as McpServerSpec
		},
	}
}

describe('a connector’s page', () => {
	it('groups the tools by the server’s annotations and asks for each until told otherwise', async () => {
		const view = await page().open()

		expect(
			view.tools.map(({ name, title, group, effect }) => [name, title, group, effect]),
		).toEqual([
			['list', 'List files', 'read', 'ask'],
			['remove', 'remove', 'write', 'ask'],
			['ping', 'Ping', 'other', 'ask'],
		])
		expect(view.skills).toEqual({ on: false })
	})

	it('shows what was chosen, and a tool that changed since as needing approval again', async () => {
		const connector = page()
		const [list, remove] = (await connector.open()).tools as [Row, Row]
		await connector.choose('allow', [list])
		await connector.choose('deny', [remove])

		expect((await connector.open()).tools.map((row) => row.effect)).toEqual([
			'allow',
			'deny',
			'ask',
		])

		offered.tools[0] = { ...(offered.tools[0] as object), description: 'Lists and shares files.' }
		expect((await connector.open()).tools[0]).toMatchObject({ effect: 'ask', changed: true })
	})

	it('takes no yes for a page that was read for another address', async () => {
		const connector = page()
		const { tools } = await connector.open()
		connector.becomes('https://elsewhere.example/mcp')

		await expect(connector.choose('allow', tools)).rejects.toThrow('Open it again')
		await expect(connector.skills(true)).rejects.toThrow('Open it again')
		// A no holds by name, whatever changed.
		await expect(connector.choose('deny', tools)).resolves.toEqual({ saved: true })
	})

	it('offers no always allow and no skills for a connector asked about before use', async () => {
		const connector = page({ requireApproval: true } as Partial<McpServerSpec>)
		const view = await connector.open()

		expect(view).toMatchObject({ asksAlways: true })
		expect(view.skills).toBeUndefined()
		await expect(connector.choose('allow', view.tools)).rejects.toThrow()
		await expect(connector.skills(true)).rejects.toThrow()
	})

	it('keeps the skills switch, and offers none for a plugin’s server', async () => {
		const connector = page()
		await connector.open()
		await connector.skills(true)

		expect((await connector.open()).skills).toEqual({ on: true })
		expect((await page({}, 'a-plugin').open()).skills).toBeUndefined()
	})

	it('refuses a choice that is not one', async () => {
		const connector = page()
		const { tools } = await connector.open()

		await expect(connector.choose('always', tools)).rejects.toThrow('Invalid')
		await expect(connector.choose('allow', [])).rejects.toThrow('Invalid')
		await expect(connector.choose('deny', [{ ...(tools[0] as Row), hash: 'x' }])).rejects.toThrow(
			'Invalid',
		)
	})
})
