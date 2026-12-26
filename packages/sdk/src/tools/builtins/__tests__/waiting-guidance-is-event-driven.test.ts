import { describe, expect, it } from 'vitest'

import { BashTool } from '../bash.js'
import { JobTool } from '../job.js'
import { MonitorTool } from '../monitor.js'
import { longSleepRefusal } from '../sleep-guard.js'
import { WaitForJobTool } from '../wait-for-job.js'

const text = (tool: { description: string }): string => tool.description

describe('what the model is told about waiting', () => {
	it('bash says a background command exits with a notice, and a person step is not capped', () => {
		const schema = JSON.stringify(
			(
				BashTool.inputSchema as unknown as {
					shape: { run_in_background: { description?: string } }
				}
			).shape.run_in_background.description,
		)
		expect(schema).toContain('You are told when it exits; do not poll')
		expect(schema).toContain('end your turn')
		expect(schema).toContain('no `timeout` wrapper')
		// The polling and waiting advice is in the description, in these words.
		expect(BashTool.description).toContain(
			'run_in_background keeps the command running across turns and wakes you when it exits; do not poll its output file',
		)
		expect(BashTool.description).toContain(
			'Do not wait with a long foreground sleep; to wait for a condition',
		)
		expect(BashTool.description).not.toContain('is blocked')
		expect(BashTool.description).toContain('use monitor with an until-loop')
		// The parameter no longer sends the model to a reader of a running job.
		expect(schema).not.toContain('wait_for_job')
		expect(schema).not.toContain('`job`')
	})

	it('the sleep refusal names monitor for a condition, and keeps end your turn', () => {
		const refusal = longSleepRefusal('standalone sleep 30')
		expect(refusal).toContain('until-loop')
		expect(refusal).toContain('give the loop to monitor')
		expect(refusal).toContain('end your turn, you are told when it exits')
	})

	it('wait_for_job says it is for a host that cannot be woken, and points to ending the turn', () => {
		expect(text(WaitForJobTool)).toContain('a host that cannot be woken later')
		expect(text(WaitForJobTool)).toContain('end your turn: you are told when a job exits')
		expect(text(WaitForJobTool)).toContain('monitor')
	})

	it('wait_for_job is for a result needed inside the step, never for a person', () => {
		expect(text(WaitForJobTool)).toContain('inside this step')
		expect(text(WaitForJobTool)).toContain(
			'Never use it, or a short timeout_ms, for something that waits for a person',
		)
	})

	it('job does not suggest waiting or polling', () => {
		expect(text(JobTool)).toContain('do not poll')
	})

	it('monitor says events wake the session, are not the reply, and long watches start again', () => {
		expect(text(MonitorTool)).toContain('an event is not their reply')
		expect(text(MonitorTool)).toContain('starts again on that notice')
	})
})
