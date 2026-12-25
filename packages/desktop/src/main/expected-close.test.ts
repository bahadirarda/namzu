import { expect, it } from 'vitest'
import { ExpectedHostAnswer, answerExpected } from '../shared/expected-host-answer.js'
import { ExpectedRuntimeCloseError, isQuitRefusal, refusalAnswer } from './expected-close.js'

it('names the two refusals a request gets when the app is quitting, and nothing else', () => {
	expect(isQuitRefusal(new ExpectedRuntimeCloseError())).toBe(true)
	expect(isQuitRefusal(new Error('Namzu is closing.'))).toBe(true)
	expect(isQuitRefusal(new Error('That terminal is not open.'))).toBe(false)
	expect(isQuitRefusal('Namzu is closing.')).toBe(false)
})

it('answers a request refused by the quit as a refusal, never as an empty result', async () => {
	const answered = await answerExpected(
		Promise.reject(refusalAnswer(true, new ExpectedRuntimeCloseError())),
	)
	expect(answered).toMatchObject({ message: 'Namzu is closing.' })
	expect(refusalAnswer(true, new Error('Namzu is closing.'))).toBeInstanceOf(ExpectedHostAnswer)
})

it('answers a request cut off by a close the app made itself in the same words, as a refusal', async () => {
	const answered = await answerExpected(
		Promise.reject(refusalAnswer(false, new ExpectedRuntimeCloseError())),
	)
	expect(answered).toMatchObject({ message: 'The Namzu connection was closed.' })
})

it('leaves every other failure as it was', () => {
	const fault = new Error('disk full')
	expect(refusalAnswer(true, fault)).toBe(fault)
	expect(refusalAnswer(false, fault)).toBe(fault)
	const closing = new Error('Namzu is closing.')
	expect(refusalAnswer(false, closing)).toBe(closing)
})
