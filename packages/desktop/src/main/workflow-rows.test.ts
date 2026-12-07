import { describe, expect, it } from 'vitest'
import { isWorkflowRunId, workflowJobRow, workflowJobRows } from './workflow-rows.js'

const run = {
	runId: 'w1a2b3c4d',
	name: 'smoke-test',
	description: 'A small test',
	status: 'completed',
	startedAt: 1000,
	endedAt: 4000,
	elapsedMs: 3000,
	tokens: 10,
	agentCount: 1,
	resumable: false,
	phases: [],
	agents: [],
}

describe('a workflow run as a background task', () => {
	it('knows a run id and nothing that merely looks like one', () => {
		expect(isWorkflowRunId('w1a2b3c4d')).toBe(true)
		expect(isWorkflowRunId('job-1')).toBe(false)
		expect(isWorkflowRunId('w1a2b3c4dd')).toBe(false)
		expect(isWorkflowRunId(undefined)).toBe(false)
	})

	it('is listed like a job: running, done, failed or stopped', () => {
		expect(workflowJobRow({ ...run, status: 'running', endedAt: undefined })).toMatchObject({
			id: 'w1a2b3c4d',
			command: 'smoke-test',
			status: 'running',
			kind: 'workflow',
		})
		expect(workflowJobRow(run)).toMatchObject({ status: 'exited', exitCode: 0, completedAt: 4000 })
		expect(workflowJobRow({ ...run, status: 'failed' })).toMatchObject({
			status: 'exited',
			exitCode: 1,
		})
		expect(workflowJobRow({ ...run, status: 'stopped' })).toMatchObject({ status: 'killed' })
	})

	it('carries the run for the row that draws it', () => {
		expect(workflowJobRow(run)?.workflow?.name).toBe('smoke-test')
	})

	it('drops what it cannot draw instead of listing a broken row', () => {
		expect(workflowJobRow({ ...run, runId: 'nope' })).toBeUndefined()
		expect(workflowJobRow({ ...run, status: 'weird' })).toBeUndefined()
		expect(workflowJobRow({ ...run, startedAt: 'now' })).toBeUndefined()
		expect(workflowJobRow(null)).toBeUndefined()
		expect(workflowJobRows({ runs: [run, 3, { ...run, runId: 'x' }] })).toHaveLength(1)
		expect(workflowJobRows('nothing')).toEqual([])
		expect(workflowJobRows({})).toEqual([])
	})
})
