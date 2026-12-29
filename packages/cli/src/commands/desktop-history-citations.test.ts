import type { Message } from '@namzu/sdk'
import { expect, it } from 'vitest'
import { historyCitations } from './desktop-history-citations.js'

const reply = (citations: unknown): Message =>
	({ role: 'assistant', content: 'It opens at nine.', citations }) as Message

const web = (url: string, citedText = 'Opens at nine.') => ({
	citedText,
	documentIndex: 0,
	sourceKind: 'web',
	url,
	title: 'Park hours',
	location: { kind: 'web' },
})

it('hands the app the sources a saved reply carries', () => {
	expect(historyCitations(reply([web('https://example.org/park')]))).toEqual([
		web('https://example.org/park'),
	])
})

it('says nothing for a reply without sources, and for a message that is not a reply', () => {
	expect(historyCitations(reply(undefined))).toBeUndefined()
	expect(historyCitations(reply([]))).toBeUndefined()
	expect(
		historyCitations({ role: 'user', content: 'x', citations: [web('https://a.test/')] } as never),
	).toBeUndefined()
})

it('leaves out an address that is not http(s) and trims a long passage', () => {
	const out = historyCitations(
		reply([web('javascript:alert(1)'), web('https://example.org/', 'x'.repeat(1000))]),
	)
	expect(out).toHaveLength(1)
	expect(out?.[0]?.citedText.length).toBe(400)
})

it('keeps at most forty sources', () => {
	const many = Array.from({ length: 60 }, (_, i) => web(`https://example.org/${i}`))
	expect(historyCitations(reply(many))).toHaveLength(40)
})

it('keeps every source of a reply that cites a few of them again and again', () => {
	const again = Array.from({ length: 50 }, (_, i) => ({
		...web('https://example.org/first'),
		answerOffset: i,
	}))
	const out = historyCitations(reply([...again, web('https://example.org/last')]))
	expect(out?.some((citation) => citation.url === 'https://example.org/last')).toBe(true)
	// Each passage it marks is still there to be shown, its words said once.
	expect(out).toHaveLength(51)
	expect(out?.filter((citation) => citation.citedText !== '')).toHaveLength(2)
})

it('keeps a page first cited after the limit on citations was reached', () => {
	const often = Array.from({ length: 120 }, (_, i) => ({
		...web(`https://example.org/${i % 4}`),
		answerOffset: i,
	}))
	const out = historyCitations(
		reply([
			...often,
			{ ...web('https://example.org/0'), answerOffset: 500 },
			{ ...web('https://example.org/late'), answerOffset: 501 },
		]),
	)
	expect(out).toHaveLength(121)
	expect(out?.at(-1)?.url).toBe('https://example.org/late')
})
