import { describe, expect, it } from 'vitest'

import { withCitedAddresses, withoutListedSources } from './reply-sources.js'

const A = 'https://news.example.com/a'
const B = 'https://www.example.org/haber/ikinci-sayfa/'
const listed = [A, B]
const added = `\n\nSources:\n- ${A}\n- ${B}`

describe('the block of addresses added under a reply', () => {
	it.each([
		['under a paragraph', 'Bitti.'],
		['under a bullet list of the reply', 'Bugünün haberleri:\n\n- Dolar yatay.\n- Borsa yükseldi.'],
		['under a numbered list', '1. Dolar yatay.\n2. Borsa yükseldi.'],
		['under a list of links the reply wrote', `İşte bağlantılar:\n\n- [Başlık](${A})`],
	])('is left out: %s', (_name, said) => {
		expect(withoutListedSources(said + added, listed)).toBe(said)
	})

	it('matches an address however it was spelled', () => {
		const text = 'Done.\n\nSources:\n- https://Example.org'
		expect(withoutListedSources(text, ['https://example.org/'])).toBe('Done.')
	})
})

describe('a list the reply wrote itself', () => {
	it.each([
		['titled links', `Hazır.\n\nİşte istediğin bağlantılar:\n\n- [Başlık 1](${A})\n- [2](${B})`],
		['steps to follow', `Open these in order.\n\n1. [Create it](${A})\n2. [Verify it](${B})`],
		['bare addresses under another heading', `Done.\n\nKaynaklar:\n- ${A}\n- ${B}`],
		['bare addresses with no heading', `Done.\n\n- ${A}\n- ${B}`],
		['titled links under the same heading', `Done.\n\nSources:\n- [One](${A})`],
		['a numbered list under the same heading', `Done.\n\nSources:\n1. ${A}`],
		['words beside an address', `Done.\n\nSources:\n- ${A} (the price)`],
		['one page that is not listed', `Done.${added}\n- https://elsewhere.example.net/x`],
		['the block in the middle', `Done.${added}\n\nAsk me for more.`],
		['a heading with no empty line above', `Done.\nSources:\n- ${A}`],
		['a reply that is only the block', added],
	])('stays as written: %s', (_name, text) => {
		expect(withoutListedSources(text, listed)).toBe(text)
	})

	it('stays as written when the caller lists nothing', () => {
		expect(withoutListedSources(`Done.${added}`, [])).toBe(`Done.${added}`)
	})
})

describe('the cited addresses a text does not say', () => {
	it('follow it in the block that is taken off again', () => {
		const sent = withCitedAddresses(`See ${A}.`, [A, B, B, 'file:///etc/hosts'])
		expect(sent).toBe(`See ${A}.\n\nSources:\n- ${B}`)
		expect(withoutListedSources(sent, listed)).toBe(`See ${A}.`)
	})

	it('are not added where the text says them all', () => {
		expect(withCitedAddresses(`Done.${added}`, listed)).toBe(`Done.${added}`)
	})
})
