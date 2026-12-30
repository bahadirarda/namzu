import { describe, expect, it } from 'vitest'

import { createLiveModelStep } from './live-model-step.js'

// The step never reads its argument, so one empty stand-in serves every case.
const input = {} as Parameters<ReturnType<typeof createLiveModelStep>>[0]

describe('the live model step', () => {
	it('keeps the turn model while nothing was picked', async () => {
		const step = createLiveModelStep({ model: () => undefined })
		expect(await step(input)).toEqual({})
	})

	it('asks for the picked model, and follows a later pick on the next request', async () => {
		let pick: string | undefined
		const step = createLiveModelStep({ model: () => pick })
		expect(await step(input)).toEqual({})
		pick = 'second'
		expect(await step(input)).toEqual({ model: 'second' })
		pick = 'third'
		expect(await step(input)).toEqual({ model: 'third' })
	})

	it('hands effort and speed on unread, so the request asks when it is put together', async () => {
		let reads = 0
		const effort = () => {
			reads += 1
			return 'high' as const
		}
		const speed = () => null
		expect(await createLiveModelStep({ effort, speed })(input)).toEqual({ effort, speed })
		expect(reads).toBe(0)
	})
})
