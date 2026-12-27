/**
 * The terminal's waiting questions: what is kept, what is sent and when a question leaves. An
 * answer is only given up once the message carrying it will be taken, and a question waits in the
 * conversation it was asked in.
 */

import { Text } from 'ink'
import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it } from 'vitest'

import { asideAnswerMessage } from '../aside-answer.js'
import {
	AsideQuestionPanel,
	type AsideQuestions,
	NO_ASIDE,
	addAsideQuestions,
	asideAnswer,
	decideAside,
	useAsideQuestions,
} from '../aside-questions.js'

const TWO = [{ title: 'Which audience?', options: ['Board', 'Engineers'] }, { title: 'By when?' }]

describe('the questions of one call', () => {
	it('are sent together on the last one, each quoted above its answer', () => {
		let state = addAsideQuestions(NO_ASIDE, 'call-1', TWO)
		expect(addAsideQuestions(state, 'call-1', TWO)).toBe(state)
		const first = decideAside(state, 'Board')
		expect(first.send).toBeUndefined()
		state = first.state
		expect(state.at).toBe(1)
		const last = decideAside(state, 'Friday')
		expect(last.send).toBe('> Which audience?\nBoard\n\n> By when?\nFriday')
		expect(last.state.pages).toEqual([])
	})

	it('keep what was answered when another of them is skipped', () => {
		const state = decideAside(addAsideQuestions(NO_ASIDE, 'call-1', TWO), 'Board').state
		expect(decideAside(state, undefined)).toMatchObject({
			send: '> Which audience?\nBoard',
			state: { pages: [] },
		})
		const skipped = decideAside(addAsideQuestions(NO_ASIDE, 'call-1', TWO), undefined)
		expect(skipped.send).toBeUndefined()
		expect(skipped.state.pages.map((page) => page.title)).toEqual(['By when?'])
		expect(decideAside(skipped.state, undefined)).toEqual({
			state: { pages: [], at: 0, expanded: false },
		})
	})

	it('quote a question of several lines line by line, and offer no words that were not given', () => {
		expect(asideAnswerMessage([{ title: 'Keep it?\n- yes', answer: 'no' }])).toBe(
			'> Keep it?\n> - yes\nno',
		)
		const open = addAsideQuestions(NO_ASIDE, 'call-1', [{ title: 'By when?' }]).pages[0]
		expect(open && asideAnswer(open)).toBe('')
	})
})

const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
	for (const m of mounted.splice(0)) m.unmount()
})

const tick = () => new Promise((r) => setTimeout(r, 30))
async function until(met: () => boolean) {
	while (!met()) await new Promise((r) => setTimeout(r, 10))
}

function mount(accepts: () => boolean) {
	const sent: string[] = []
	let held: AsideQuestions | undefined
	const submitRef = {
		current: (value: string) => {
			sent.push(value)
		},
	}
	function Host({ conversation }: { conversation: string }) {
		held = useAsideQuestions(conversation)
		return (
			<>
				<Text>in {conversation}</Text>
				<AsideQuestionPanel
					aside={held}
					hidden={false}
					columns={80}
					accepts={accepts}
					submitRef={submitRef as never}
				/>
			</>
		)
	}
	const harness = render(<Host conversation="first" />)
	mounted.push(harness)
	const shows = (needle: string) => until(() => (harness.lastFrame() ?? '').includes(needle))
	return {
		harness,
		sent,
		shows,
		aside: () => held as AsideQuestions,
		show: (conversation: string) => harness.rerender(<Host conversation={conversation} />),
		async open() {
			await shows('in first')
			await tick()
			held?.ask([{ title: 'Which audience?', options: ['Board'] }], 'call-1')
			await shows('shift+← to answer')
			await tick()
			harness.stdin.write('\u001b[1;2D')
			await shows('ctrl+] skip')
			await tick()
		},
	}
}

describe('the waiting questions on screen', () => {
	it('keep a question and its answer while the message would be turned away', async () => {
		let taking = false
		const view = mount(() => taking)
		await view.open()
		view.harness.stdin.write('\r')
		// Handed over all the same, so that its reason is said.
		await until(() => view.sent.length === 1)
		await tick()
		expect(view.harness.lastFrame()).toContain('Which audience?')
		expect(view.aside().state.pages).toHaveLength(1)

		taking = true
		view.harness.stdin.write('\r')
		await until(() => view.sent.length === 2)
		await until(() => view.aside().state.pages.length === 0)
		expect(view.sent[1]).toBe('> Which audience?\nBoard')
	})

	it('take an answer written in the person’s own words', async () => {
		const view = mount(() => true)
		await view.open()
		view.harness.stdin.write('2')
		await view.shows('❯ 2.')
		view.harness.stdin.write('the sales team')
		await view.shows('the sales team')
		view.harness.stdin.write('\r')
		await until(() => view.sent.length === 1)
		expect(view.sent).toEqual(['> Which audience?\nthe sales team'])
	})

	it('wait in the conversation they were asked in while another is shown', async () => {
		const view = mount(() => true)
		await view.open()
		view.show('second')
		await view.shows('in second')
		await until(() => view.aside().state.pages.length === 0)
		expect(view.harness.lastFrame()).not.toContain('Which audience?')
		// Enter in the other conversation answers nothing.
		view.harness.stdin.write('\r')
		await tick()
		expect(view.sent).toEqual([])

		view.show('first')
		await view.shows('Which audience?')
		// It comes back closed: the keys are the message box's until the person opens it.
		expect(view.harness.lastFrame()).toContain('shift+← to answer')
		expect(view.sent).toEqual([])
	})

	it('are skipped with ctrl+] and send nothing', async () => {
		const view = mount(() => true)
		await view.open()
		view.harness.stdin.write('\u001d')
		await until(() => view.aside().state.pages.length === 0)
		expect(view.sent).toEqual([])
	})
})
