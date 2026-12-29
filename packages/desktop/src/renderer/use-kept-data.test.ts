import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobView } from '../shared/protocol.js'
import { installMemoryPage } from './memory-page.test-support.js'
import { sameData, useKeptData } from './use-kept-data.js'

const run = (over: Partial<JobView> = {}): JobView => ({
	id: 'job',
	command: 'npm run dev',
	status: 'running',
	startedAt: 1,
	...over,
})

describe('a list that is read again and again', () => {
	let body: ReturnType<typeof installMemoryPage>
	beforeEach(() => {
		body = installMemoryPage()
	})
	afterEach(() => vi.unstubAllGlobals())

	it('draws nothing for an equal answer and once for a changed one', () => {
		let draws = 0
		let shown: JobView[] = []
		let answer: (rows: JobView[]) => void = () => {}
		function Watch() {
			const [rows, keep] = useKeptData<JobView[]>([])
			draws++
			shown = rows
			answer = keep
			return null
		}
		const root = createRoot(body as unknown as Element)
		act(() => flushSync(() => root.render(createElement(Watch))))
		const say = (rows: JobView[]) => act(() => flushSync(() => answer(rows)))
		say([])
		expect(draws).toBe(1)
		say([run()])
		expect(draws).toBe(2)
		for (let poll = 0; poll < 5; poll++) say([run()])
		expect(draws).toBe(2)
		say([run({ status: 'completed', completedAt: 9, exitCode: 0 })])
		expect(draws).toBe(3)
		expect(shown[0]?.status).toBe('completed')
		act(() => flushSync(() => root.unmount()))
	})

	it('counts every field, a nested one and one that is gone included', () => {
		const workflow = (tokens: number) =>
			run({ workflow: { agents: [{ index: 0, tokens }] } as unknown as JobView['workflow'] })
		expect(sameData([workflow(1)], [workflow(1)])).toBe(true)
		expect(sameData([workflow(1)], [workflow(2)])).toBe(false)
		expect(sameData([run({ exitCode: 0 })], [run()])).toBe(false)
		expect(sameData([run({ exitCode: undefined })], [run({ stopError: undefined })])).toBe(false)
		expect(sameData([run()], [run(), run()])).toBe(false)
		expect(sameData([], {})).toBe(false)
	})
})
