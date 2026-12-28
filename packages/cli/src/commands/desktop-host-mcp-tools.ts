/**
 * A connector's page in the app: its tools with what the person chose for each, the choice, and the
 * switch for the skills it offers.
 *
 * Names and titles are the server's own words: they are shown, and never acted on.
 */

import type { MCPToolDefinition } from '@namzu/sdk'

import type { McpServerSpec } from '../integrations/mcp/servers.js'
import {
	type ToolEffect,
	readToolChoices,
	serverIdentity,
	setSkillsChoice,
	setToolChoices,
	toolHash,
} from '../integrations/mcp/tool-choices.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { listMcpServerTools } from './mcp.js'

const MAX_TOOLS = 10_000
const MAX_NAME = 256

/** The connector a request names, checked as every connector request is. */
export type SelectConnector = (params: Record<string, unknown>) => Promise<{
	readonly name: string
	readonly spec: McpServerSpec
	readonly fromPlugin: unknown
	readonly folder: string
}>

export interface ConnectorToolRow {
	readonly name: string
	readonly title: string
	/** From the server's own annotations; `other` when it gave none. */
	readonly group: 'read' | 'write' | 'other'
	readonly effect: ToolEffect
	/** It was always allowed and is not what was allowed then, so it is asked about. */
	readonly changed?: true
	/** What an always allow is held to; sent back with the choice. */
	readonly hash: string
}

function groupOf(tool: MCPToolDefinition): ConnectorToolRow['group'] {
	const { readOnlyHint, destructiveHint } = tool.annotations ?? {}
	if (readOnlyHint === true) return 'read'
	// A title, or any other note on the tool, says nothing of what it does.
	return readOnlyHint === false || destructiveHint !== undefined ? 'write' : 'other'
}

function words(value: unknown, max: number): string | undefined {
	return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
}

/** The request without the fields this method reads, for the shared connector check. */
function connectorOf(params: Record<string, unknown>): Record<string, unknown> {
	const { name, sessionId } = params ?? {}
	return { name, ...(sessionId === undefined ? {} : { sessionId }) }
}

function invalid(): never {
	throw new Error('Invalid connector request.')
}

export function connectorToolMethods(select: SelectConnector) {
	// Which program or address each page was read for: a yes is taken for that one only.
	const shown = new Map<string, string>()
	const whatWasShown = (name: string, folder: string, spec: McpServerSpec) => {
		const at = serverIdentity(spec, folder)
		if (shown.get(`${folder}\0${name}`) !== at)
			throw new Error('This connector has changed since its page was opened. Open it again.')
		return at
	}
	return {
		'namzu/mcp/tools': async (params: Record<string, unknown>) => {
			const { name, spec, fromPlugin, folder } = await select(params)
			const found = await listMcpServerTools(name, spec, folder)
			if (!found.tools) return { state: 'failed', reason: found.reason }
			const choices = readToolChoices(resolveNamzuHome())
			const at = serverIdentity(spec, folder)
			shown.set(`${folder}\0${name}`, at)
			// Asked before every use: there is no always allow to give.
			const asksAlways = spec.requireApproval === true
			const tools = found.tools
				.filter((tool) => tool.name.length <= MAX_NAME)
				.slice(0, MAX_TOOLS)
				.map((tool): ConnectorToolRow => {
					const hash = toolHash(tool)
					const state = choices.stateOf(name, tool.name, { at, hash })
					return {
						name: tool.name,
						title:
							words((tool as { title?: unknown }).title, MAX_NAME) ??
							words(tool.annotations?.title, MAX_NAME) ??
							tool.name,
						group: groupOf(tool),
						effect:
							state === undefined || state === 'changed' || (asksAlways && state === 'allow')
								? 'ask'
								: state,
						...(state === 'changed' ? { changed: true as const } : {}),
						hash,
					}
				})
			return {
				state: 'ok',
				tools,
				...(asksAlways ? { asksAlways: true as const } : {}),
				// A plugin's server, and one asked about before use, offer no skills here.
				...(found.offersSkills && !fromPlugin && !asksAlways
					? {
							skills: {
								on: choices.skills(name, at) ?? spec.skills === true,
							},
						}
					: {}),
				...(choices.problem ? { problem: choices.problem } : {}),
			}
		},
		'namzu/mcp/tool-choice': async (params: Record<string, unknown>) => {
			const { effect, tools } = params ?? {}
			if (effect !== 'allow' && effect !== 'ask' && effect !== 'deny') invalid()
			if (!Array.isArray(tools) || tools.length === 0 || tools.length > MAX_TOOLS) invalid()
			const chosen = tools.map((entry) => {
				const { name, hash } = (entry ?? {}) as {
					name?: unknown
					hash?: unknown
				}
				if (typeof name !== 'string' || !name || name.length > MAX_NAME) invalid()
				if (typeof hash !== 'string' || !/^[0-9a-f]{8,128}$/.test(hash)) invalid()
				return { name, hash }
			})
			const { name, spec, folder } = await select(connectorOf(params))
			if (effect === 'allow' && spec.requireApproval === true) invalid()
			// A block or an ask holds by name; only a yes is bound to what was shown.
			const at =
				effect === 'allow' ? whatWasShown(name, folder, spec) : serverIdentity(spec, folder)
			setToolChoices(resolveNamzuHome(), name, at, chosen, effect)
			return { saved: true }
		},
		'namzu/mcp/skills': async (params: Record<string, unknown>) => {
			const { on } = params ?? {}
			if (typeof on !== 'boolean') invalid()
			const { name, spec, fromPlugin, folder } = await select(connectorOf(params))
			if (fromPlugin || spec.requireApproval === true) invalid()
			const at = on ? whatWasShown(name, folder, spec) : serverIdentity(spec, folder)
			setSkillsChoice(resolveNamzuHome(), name, at, on)
			return { saved: true }
		},
	}
}
