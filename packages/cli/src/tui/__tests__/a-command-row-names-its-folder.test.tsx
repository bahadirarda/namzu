/**
 * A command the model starts with `cd <folder> &&` is a row of what it runs, with the folder named
 * beside it. The expanded view, the call's own command and the approval keep the line as written.
 */
import { afterEach, expect, it } from 'vitest'

import type { ToolPresenter } from '@namzu/sdk'
import { Transcript } from '../Transcript.js'
import { type AgentEvent, toAgentEvent } from '../agent.js'
import { formatToolCall, toolEndRows } from '../tool-end-rows.js'
import type { TranscriptMessage } from '../types.js'
import { type Screen, renderToScreen } from './support/screen.js'

const CWD = '/work/app'
const TYPED = 'cd packages/b && npm test 2>&1 | tail -40'

const presenter: ToolPresenter = {
	presentCall: (name, input) =>
		name === 'bash'
			? { kind: 'terminal', command: (input as { command: string }).command, output: '' }
			: { kind: 'generic', label: name },
	presentResult: (name) => ({ kind: 'generic', label: name }),
}

const screens: Screen[] = []
afterEach(async () => {
	for (const screen of screens.splice(0)) await screen.unmount()
})

function started(command: string) {
	const event = toAgentEvent(
		{
			type: 'tool_executing',
			toolUseId: 'x',
			toolName: 'bash',
			input: { command },
		} as unknown as Parameters<typeof toAgentEvent>[0],
		presenter,
		undefined,
		CWD,
	)
	if (event?.kind !== 'tool-start') throw new Error('fixture')
	return event
}

function settledRow(command: string): TranscriptMessage {
	const start = started(command)
	const end = {
		kind: 'tool-end',
		toolUseId: 'x',
		toolName: 'bash',
		isError: false,
		summary: 'ok',
		output: 'ok',
		shell: { stdout: ['ok'], stderr: [], failed: false },
	} as unknown as Extract<AgentEvent, { kind: 'tool-end' }>
	const built = toolEndRows(
		end,
		{
			label: formatToolCall('bash', start.summary),
			...(start.command ? { command: start.command } : {}),
		},
		{ hasPlan: false, cwd: CWD },
	)
	const first = built.kind === 'rows' ? built.rows[0] : undefined
	if (!first) throw new Error('fixture')
	return { id: 'one', detailRef: 1, ...first } as TranscriptMessage
}

async function draw(message: TranscriptMessage) {
	const screen = await renderToScreen(
		<Transcript messages={[message]} pending={null} state="idle" settled={0} resetKey={0} />,
		{ cols: 100, rows: 30 },
	)
	screens.push(screen)
	await screen.waitForRender()
	return screen.scrollback().join('\n')
}

it('the row a call has while it runs names the folder beside the command and keeps the command whole', () => {
	const start = started(TYPED)
	expect(start.summary).toBe('npm test 2>&1 | tail -40 · in packages/b')
	expect(start.command).toBe(TYPED)
})

it('the settled row on screen reads as the command with the folder beside it', async () => {
	const text = await draw(settledRow(TYPED))
	expect(text).toContain('● Bash(npm test 2>&1 | tail -40 · in packages/b)')
	expect(text).not.toContain('cd packages/b')
})

it('opened, the row shows the line as the model wrote it', async () => {
	const row = settledRow(TYPED)
	const text = await draw({ ...row, detailExpanded: true })
	expect(text).toContain(`Bash(${TYPED})`)
})

it('a line without a move at its start is drawn as it is', async () => {
	const text = await draw(settledRow('echo hi && cd packages && ls'))
	expect(text).toContain('● Bash(echo hi && cd packages && ls)')
	expect(text).not.toContain('· in')
})
