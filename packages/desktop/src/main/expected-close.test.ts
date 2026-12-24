import { expect, it } from 'vitest'
import { ExpectedHostAnswer, answerExpected } from '../shared/expected-host-answer.js'
import { ExpectedRuntimeCloseError, isQuitRefusal, quitRefusalAnswer } from './expected-close.js'

it('names the two refusals a request gets when the app is quitting, and nothing else', () => {
	expect(isQuitRefusal(new ExpectedRuntimeCloseError())).toBe(true)
	expect(isQuitRefusal(new Error('Namzu is closing.'))).toBe(true)
	expect(isQuitRefusal(new Error('That terminal is not open.'))).toBe(false)
	expect(isQuitRefusal('Namzu is closing.')).toBe(false)
})

it('answers a request refused by the quit as a refusal, never as an empty result', async () => {
	const answered = await answerExpected(
		Promise.reject(quitRefusalAnswer(true, new ExpectedRuntimeCloseError())),
	)
	expect(answered).toMatchObject({ message: 'Namzu is closing.' })
	expect(quitRefusalAnswer(true, new Error('Namzu is closing.'))).toBeInstanceOf(ExpectedHostAnswer)
})

it('leaves every other failure, and every failure while running, as it was', () => {
	const closed = new ExpectedRuntimeCloseError()
	const fault = new Error('disk full')
	expect(quitRefusalAnswer(false, closed)).toBe(closed)
	expect(quitRefusalAnswer(true, fault)).toBe(fault)
})
