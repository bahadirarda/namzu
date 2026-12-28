/**
 * A command whose process is over, its result not yet recorded: the row keeps what it showed,
 * stops moving and says how it went, and the line above no longer counts it as work.
 */

import type { SessionEvent, SessionId, TurnId } from '@namzu/sdk'
import { render } from 'ink-testing-library'
import { afterEach, expect, it, vi } from 'vitest'

import { SubagentActivityMonitor } from '../../integrations/subagents/activity.js'
import { type ActiveTool, LiveActivity } from '../LiveActivity.js'
import { withProgress } from '../running-tool-progress.js'

afterEach(() => {
	vi.useRealTimers()
})

const shell = (extra: Partial<ActiveTool> = {}): ActiveTool => ({
	id: 'sh',
	label: 'Bash(make build)',
	command: 'make build',
	toolName: 'bash',
	startedAt: Date.now(),
	canBackground: true,
	...extra,
})

const report = (more: Record<string, unknown>) =>
	({ kind: 'tool-progress', toolUseId: 'sh', message: 'built', ...more }) as never

it('keeps what the row showed, and the first moment it ended', () => {
	vi.useFakeTimers()
	vi.setSystemTime(1_000)
	const running = withProgress(shell(), report({ outputLines: 2 }))
	vi.setSystemTime(5_000)
	const ended = withProgress(running, report({ outputLines: 2, ended: { failed: false } }))
	expect(ended.tail).toEqual(running.tail)
	expect(ended.ended).toEqual({ failed: false, at: 5_000 })
	vi.setSystemTime(9_000)
	expect(withProgress(ended, report({ outputLines: 2, ended: { failed: false } })).ended?.at).toBe(
		5_000,
	)
})

it('takes what was printed last when that report had not arrived yet', () => {
	const running = withProgress(shell(), report({ outputLines: 2 }))
	const ended = withProgress(
		running,
		report({ message: 'done', outputLines: 3, ended: { failed: true } }),
	)
	expect(ended.tail?.at(-1)).toBe('done')
	expect(ended.outputLines).toBe(3)
	expect(ended.ended?.failed).toBe(true)
})

const frame = (tools: ActiveTool[], compact = false) => {
	const view = render(
		<LiveActivity activeTools={tools} working animate={false} compact={compact} />,
	)
	try {
		return view.lastFrame() ?? ''
	} finally {
		view.unmount()
	}
}

it('stops the clock and the offer to move it away, and no longer says a command runs', () => {
	vi.useFakeTimers()
	vi.setSystemTime(61_000)
	const started = Date.now() - 60_000
	const running = frame([shell({ startedAt: started })])
	expect(running).toContain('Running a command')
	const over = frame([shell({ startedAt: started, ended: { failed: false, at: started + 5_000 } })])
	expect(over).not.toContain('Running a command')
	expect(over).toContain('5s')
	expect(over).not.toContain('1m')
	expect(running).toContain('ctrl+b')
	expect(over).not.toContain('ctrl+b')
})

it('counts only what still runs in the short view, and marks an ended one', () => {
	const done = shell({ ended: { failed: false, at: Date.now() } })
	const other = shell({ id: 'other', label: 'Bash(make test)' })
	const both = frame([done, other], true)
	expect(both).toContain('1 tool')
	expect(both).not.toContain('2 tools')
	// The line shows the one still running; an ended one only when it is all there is.
	expect(both).toContain('make test')
	const alone = frame([done], true)
	expect(alone).toContain('● Bash(make build)')
	expect(alone).not.toContain('1 tool')
})

it('ends the row of a delegated agent’s command at once, as it went', () => {
	const monitor = new SubagentActivityMonitor()
	const tracker = monitor.begin({ agentId: 'researcher', description: 'Look', prompt: 'p' })
	const at = {
		sessionId: '4721e070-5ba2-425a-bf5a-8cc927907e9a' as SessionId,
		turnId: '01999999-5ba2-7a25-bf5a-8cc927907e9a' as TurnId,
	}
	const event = (more: Record<string, unknown>) => ({ ...at, ...more }) as unknown as SessionEvent
	for (const [id, failed] of [
		['one', false],
		['two', true],
	] as const) {
		tracker.onEvent(
			event({ type: 'tool_executing', toolUseId: id, toolName: 'bash', input: { command: id } }),
		)
		tracker.onEvent(
			event({
				type: 'tool_progress',
				toolUseId: id,
				toolName: 'bash',
				message: '',
				ended: { failed },
			}),
		)
	}
	const rows = monitor.getSnapshot()[0]?.transcript.filter((row) => row.kind === 'tool')
	expect(rows?.map((row) => row.status)).toEqual(['completed', 'failed'])
})
