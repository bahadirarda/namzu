import { expect, it } from 'vitest'
import { agentStatusWords, pageErrorWords } from './pane-bodies.js'

it('says who holds an agent tab, in plain words', () => {
	expect(agentStatusWords({ control: 'agent' })).toBe('Namzu is using this tab')
	expect(agentStatusWords({ control: 'agent', working: true })).toBe(
		'Namzu is using this tab · working',
	)
	expect(agentStatusWords({ control: 'person', working: true })).toBe('You have control')
})

it('says why a tab has no page, naming the host once', () => {
	expect(pageErrorWords({ kind: 'no-server', host: 'localhost:3000' })).toEqual({
		title: 'Nothing is running at localhost:3000',
		hint: 'Start your dev server, then reload.',
	})
	expect(pageErrorWords({ kind: 'not-found', host: 'a.invalid' }).title).toBe(
		'Can’t find a.invalid',
	)
	expect(pageErrorWords({ kind: 'offline', host: 'a.test' }).title).toBe('You’re offline')
	expect(pageErrorWords({ kind: 'unreachable', host: 'a.test' })).toEqual({
		title: 'This site can’t be reached',
		host: 'a.test',
	})
	expect(pageErrorWords({ kind: 'crash', host: 'a.test' })).toEqual({
		title: 'This page crashed',
		host: 'a.test',
		hint: 'Reload to try again.',
	})
	expect(pageErrorWords({ kind: 'empty', host: 'a.test' })).toEqual({
		title: 'The server sent an empty page',
	})
})
