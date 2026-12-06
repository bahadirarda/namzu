import type { McpToolResult } from './client.js'

/** What the driver itself says about an action it ran: `effect`, `escalation` and the evidence kinds. */
export interface DriverSignal {
	readonly effect?: 'confirmed' | 'partial' | 'unverifiable' | 'suspected_noop' | 'refused'
	/** Where the driver says to go next when this route did not do it. */
	readonly escalation?: 'pixel' | 'foreground' | 'page' | 'session'
	readonly evidence: readonly ('value_readback' | 'window_change')[]
}

const EFFECTS = new Set(['confirmed', 'partial', 'unverifiable', 'suspected_noop', 'refused'])
const TARGETS: Readonly<Record<string, NonNullable<DriverSignal['escalation']>>> = {
	pixel: 'pixel',
	px: 'pixel',
	foreground: 'foreground',
	page: 'page',
	session: 'session',
}

/**
 * Reads a driver result's own verdict. Two escalation shapes exist: a finished
 * action carries `{ target, reason }`, a refusal carries `{ recommended, reason }`
 * with `recommended` spelled `px | page | foreground`. Anything unreadable is left out.
 */
export function driverSignal(facts: Record<string, unknown> | undefined): DriverSignal {
	const data = facts ?? {}
	const effect =
		typeof data.effect === 'string' && EFFECTS.has(data.effect)
			? (data.effect as DriverSignal['effect'])
			: undefined
	const raw = data.escalation
	let escalation: DriverSignal['escalation']
	if (typeof raw === 'object' && raw !== null) {
		const record = raw as Record<string, unknown>
		const named = typeof record.target === 'string' ? record.target : record.recommended
		if (typeof named === 'string') escalation = TARGETS[named]
	}
	const evidence: DriverSignal['evidence'][number][] = []
	if (Array.isArray(data.evidence))
		for (const item of data.evidence) {
			const kind = (item as { kind?: unknown } | null)?.kind
			if (kind === 'value_readback' || kind === 'window_change') evidence.push(kind)
		}
	return {
		...(effect !== undefined ? { effect } : {}),
		...(escalation !== undefined ? { escalation } : {}),
		evidence,
	}
}

export function driverSignalOf(result: McpToolResult): DriverSignal {
	return driverSignal(result.structuredContent)
}

/** One plain sentence for what the driver recommends next, or undefined when it recommends nothing. */
export function escalationAdvice(signal: DriverSignal | undefined): string | undefined {
	switch (signal?.escalation) {
		case 'foreground':
			return 'The driver recommends sending it again with delivery_mode:"foreground", which uses the screen.'
		case 'pixel':
			return 'The driver recommends acting on the pixels: take a window screenshot and click the control.'
		case 'page':
			return 'The driver recommends using the browser tool for page content.'
		default:
			return undefined
	}
}
