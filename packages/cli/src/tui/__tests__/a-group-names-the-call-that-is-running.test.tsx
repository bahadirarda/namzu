/**
 * Calls asked for together end in any order. The line of the group says what is
 * still running, folded and opened, not what started last.
 */

import { render } from 'ink-testing-library'
import { useRef, useState } from 'react'
import { describe, expect, it } from 'vitest'

import { TranscriptScreen } from '../TranscriptScreen.js'
import { visibleHint } from '../read-search-group.js'
import { messageScrollRows } from '../transcript-scroll.js'
import type { TranscriptMessage } from '../types.js'
import { type ReadSearchGroupControls, useReadSearchGroup } from '../useReadSearchGroup.js'

interface Probe {
	group: ReadSearchGroupControls
	messages: readonly TranscriptMessage[]
}

function Harness({ probe }: { probe: { current: Probe | null } }) {
	const [messages, setMessages] = useState<readonly TranscriptMessage[]>([])
	const counter = useRef(0)
	const group = useReadSearchGroup(setMessages, () => `m${++counter.current}`)
	probe.current = { group, messages }
	return (
		<TranscriptScreen
			messages={messages}
			pending={null}
			rows={60}
			columns={100}
			dialogWaiting={false}
			onClose={() => {}}
		/>
	)
}

function mounted() {
	const probe: { current: Probe | null } = { current: null }
	const view = render(<Harness probe={probe} />)
	const act = async (step: (group: ReadSearchGroupControls) => void) => {
		if (probe.current) step(probe.current.group)
		for (let turn = 0; turn < 8; turn++) await new Promise<void>((r) => setImmediate(r))
	}
	const row = () => probe.current?.messages[0] as TranscriptMessage
	const rowsOf = (message: TranscriptMessage) =>
		messageScrollRows(message, false, 90).rows.map((r) => r.text)
	return { view, act, row, rowsOf }
}

const SEARCH = { kind: 'search', hint: '$ grep -rl word big' } as const
const LISTING = { kind: 'list', hint: '$ ls small' } as const

describe('a group whose calls overlap', () => {
	it('names the search again once the listing that started after it has ended', async () => {
		const { view, act, row, rowsOf } = mounted()
		await act((group) => group.start('1', SEARCH))
		await act((group) => group.start('2', LISTING))
		expect(visibleHint(row().group!)).toBe('$ ls small')

		await act((group) => group.finish('2', ['Bash(ls small)', 'one.ts']))
		expect(visibleHint(row().group!)).toBe('$ grep -rl word big')
		expect(rowsOf(row()).at(-1)).toContain('$ grep -rl word big')

		// Nothing runs any more: the row keeps the line it has.
		await act((group) => group.finish('1', ['Bash(grep -rl word big)', 'two.ts']))
		expect(visibleHint(row().group!)).toBe('$ grep -rl word big')
		view.unmount()
	})

	it('shows the running call under the ended ones when it is opened, and only while it runs', async () => {
		const { view, act, row, rowsOf } = mounted()
		await act((group) => group.start('1', SEARCH))
		await act((group) => group.start('2', LISTING))
		await act((group) => group.finish('2', ['Bash(ls small)', 'one.ts']))
		const opened = rowsOf({ ...row(), detailExpanded: true })
		expect(opened.some((text) => text.includes('one.ts'))).toBe(true)
		expect(opened.at(-1)).toContain('$ grep -rl word big')
		expect(view.lastFrame()).toContain('$ grep -rl word big')

		await act((group) => group.finish('1', ['Bash(grep -rl word big)', 'two.ts']))
		const after = rowsOf({ ...row(), detailExpanded: true })
		expect(after.some((text) => text.includes('$ grep'))).toBe(false)
		expect(after.at(-1)).toContain('two.ts')
		view.unmount()
	})

	it('names what is left when the newest call is taken back out', async () => {
		const { view, act, row } = mounted()
		await act((group) => group.start('1', SEARCH))
		await act((group) => group.start('2', LISTING))
		await act((group) => group.retract('2'))
		expect(visibleHint(row().group!)).toBe('$ grep -rl word big')
		view.unmount()
	})
})
