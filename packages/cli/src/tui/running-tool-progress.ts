/** What a running call's row becomes when the tool reports. */

import type { ActiveTool } from './LiveActivity.js'
import type { AgentEvent } from './agent.js'
import { colourLine, plainOf } from './sgr-colour.js'
import { SHELL_LIVE_LINES } from './shell-cell.js'

export function withProgress<T extends ActiveTool>(
	tool: T,
	event: Extract<AgentEvent, { kind: 'tool-progress' }>,
): T {
	// The process is over: the row stops moving and keeps what it showed. It comes again when
	// the report before it was still waiting, so what that one said is taken too.
	const ended = event.ended ? { ...event.ended, at: tool.ended?.at ?? Date.now() } : tool.ended
	if (event.ended && (event.outputLines ?? 0) === (tool.outputLines ?? 0))
		return { ...tool, ...(ended ? { ended } : {}) }
	const { fraction: _fraction, ...withoutFraction } = tool
	return {
		...(withoutFraction as T),
		...(ended ? { ended } : {}),
		// The one-line status is plain; the tail keeps the colour the command printed.
		progress: plainOf(colourLine(event.message)),
		...(tool.command !== undefined
			? { tail: [...(tool.tail ?? []), colourLine(event.message)].slice(-SHELL_LIVE_LINES) }
			: {}),
		...(event.fraction !== undefined ? { fraction: event.fraction } : {}),
		...(event.outputLines !== undefined ? { outputLines: event.outputLines } : {}),
	}
}
