import { describe, expect, it, vi } from 'vitest'

import type { QuestionAnswer, UserQuestion } from '../../tui/agent.js'
import { openThroughQuestion } from './elicitation.js'

const URL_ASKED = 'https://forms.example/sign'
const request = { serverName: 'drive', message: 'Sign the form first.', url: URL_ASKED }
const signal = new AbortController().signal

function card(choices: string[], opens = true) {
	const questions: UserQuestion[] = []
	const open = vi.fn(() => opens)
	const ask = async (question: UserQuestion): Promise<QuestionAnswer> => {
		questions.push(question)
		return { kind: 'answer', selectedOptionIds: [choices.shift() ?? 'no'] }
	}
	return { questions, open, handle: openThroughQuestion(() => ask, open) }
}

describe('a server’s request to open a page', () => {
	it('shows who asks, why and where to, and opens only on a yes', async () => {
		const no = card(['no'])

		await expect(no.handle(request, { signal })).resolves.toEqual({ action: 'decline' })

		for (const part of ['drive', 'Sign the form first.', URL_ASKED])
			expect(no.questions[0]?.question).toContain(part)
		expect(no.open).not.toHaveBeenCalled()

		const yes = card(['yes'])
		await expect(yes.handle(request, { signal })).resolves.toEqual({ action: 'accept' })
		expect(yes.open).toHaveBeenCalledWith(URL_ASKED)
		expect(yes.questions).toHaveLength(1)
	})

	it('waits until the person has finished when the refused call is to be made again', async () => {
		const gaveUp = card(['yes', 'no'])
		await expect(gaveUp.handle({ ...request, retry: true }, { signal })).resolves.toEqual({
			action: 'decline',
		})

		const finished = card(['yes', 'yes'])
		await expect(finished.handle({ ...request, retry: true }, { signal })).resolves.toEqual({
			action: 'accept',
		})
		expect(finished.questions).toHaveLength(2)
	})

	it('hands over the whole address where no page can be opened', async () => {
		const long = `https://forms.example/sign?token=${'t'.repeat(2_000)}`
		const here = card(['yes', 'yes'], false)

		await here.handle({ ...request, url: long }, { signal })

		expect(here.questions[0]?.question).not.toContain(long)
		expect(here.questions[1]?.question).toContain(long)
	})

	it('declines where nobody can be asked', async () => {
		const open = vi.fn()

		await expect(openThroughQuestion(() => undefined, open)(request, { signal })).resolves.toEqual({
			action: 'decline',
		})
		expect(open).not.toHaveBeenCalled()
	})
})
