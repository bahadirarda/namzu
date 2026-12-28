/** What the engine says about one connector's tools, kept to what the window draws. */

import type {
	ConnectorToolChoice,
	ConnectorToolView,
	ConnectorToolsView,
} from '../shared/connector-tools-protocol.js'

const MAX_TOOLS = 10_000
const MAX_NAME = 256
const EFFECTS = ['allow', 'ask', 'deny']
const GROUPS = ['read', 'write', 'other']

/** The server writes these words: no control or direction marks, one line. */
function words(value: unknown, max: number): string | undefined {
	if (typeof value !== 'string') return undefined
	const line = value
		.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, ' ')
		.trim()
		.slice(0, max)
	return line || undefined
}

export function readConnectorTools(value: unknown): ConnectorToolsView {
	const answer = (value ?? {}) as Record<string, unknown>
	if (answer.state !== 'ok' || !Array.isArray(answer.tools)) {
		const reason = words(answer.reason, 300)
		return { state: 'failed', ...(reason ? { reason } : {}) }
	}
	const tools: ConnectorToolView[] = []
	for (const item of answer.tools.slice(0, MAX_TOOLS)) {
		const row = (item ?? {}) as Record<string, unknown>
		const { name, hash } = row
		if (typeof name !== 'string' || !name || name.length > MAX_NAME) continue
		if (typeof hash !== 'string' || !/^[0-9a-f]{8,128}$/.test(hash)) continue
		if (!EFFECTS.includes(row.effect as string) || !GROUPS.includes(row.group as string)) continue
		tools.push({
			name,
			title: words(row.title, MAX_NAME) ?? words(name, MAX_NAME) ?? name,
			group: row.group as ConnectorToolView['group'],
			effect: row.effect as ConnectorToolView['effect'],
			...(row.changed === true ? { changed: true as const } : {}),
			hash,
		})
	}
	const skills = row(answer.skills)
	const problem = words(answer.problem, 400)
	return {
		state: 'ok',
		tools,
		...(typeof skills?.on === 'boolean' ? { skills: { on: skills.on } } : {}),
		...(problem ? { problem } : {}),
		...(answer.asksAlways === true ? { asksAlways: true as const } : {}),
	}
}

function row(value: unknown): Record<string, unknown> | undefined {
	return typeof value === 'object' && value !== null
		? (value as Record<string, unknown>)
		: undefined
}

/** A choice from the window, checked before it goes to the engine. */
export function connectorToolChoice(
	effect: unknown,
	tools: unknown,
): { effect: ConnectorToolView['effect']; tools: ConnectorToolChoice[] } | undefined {
	if (!EFFECTS.includes(effect as string) || !Array.isArray(tools)) return undefined
	if (tools.length === 0 || tools.length > MAX_TOOLS) return undefined
	const chosen: ConnectorToolChoice[] = []
	for (const item of tools) {
		const { name, hash } = (item ?? {}) as Record<string, unknown>
		if (typeof name !== 'string' || !name || name.length > MAX_NAME) return undefined
		if (typeof hash !== 'string' || !/^[0-9a-f]{8,128}$/.test(hash)) return undefined
		chosen.push({ name, hash })
	}
	return { effect: effect as ConnectorToolView['effect'], tools: chosen }
}
