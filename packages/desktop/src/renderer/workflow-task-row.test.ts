/** An agent of a workflow with no network: its row among the background tasks says it waits. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { JobView, WorkflowAgentView } from '../shared/protocol.js'
import { WorkflowTaskRow } from './workflow-task-row.js'

const job = (agent: WorkflowAgentView): JobView => ({
	id: 'w00000001',
	kind: 'workflow',
	command: 'survey',
	status: 'running',
	startedAt: 1,
	workflow: {
		runId: 'w00000001',
		name: 'survey',
		description: 'One reader',
		status: 'running',
		startedAt: 1,
		elapsedMs: 1_000,
		tokens: 0,
		agentCount: 1,
		resumable: false,
		phases: [],
		agents: [agent],
	},
})

const drawn = (agent: WorkflowAgentView) =>
	renderToStaticMarkup(
		createElement(WorkflowTaskRow, {
			job: job(agent),
			now: 2_000,
			open: true,
			onOpenChange: () => {},
			actions: { stop: async () => {} },
		}),
	)

const reader: WorkflowAgentView = { index: 1, label: 'reader', status: 'running', tokens: 0 }

it('says an agent with no network waits, still running and not failed', () => {
	const html = drawn({ ...reader, waiting: 'connection' })
	expect(html).toContain('Waiting for the network')
	expect(html).toContain('data-status="running"')
	expect(html).not.toContain('data-kind="failed"')
	expect(drawn(reader)).not.toContain('Waiting for the network')
})

it('says nothing of a wait once the agent has ended', () => {
	expect(drawn({ ...reader, status: 'done', waiting: 'connection' })).not.toContain(
		'Waiting for the network',
	)
})
