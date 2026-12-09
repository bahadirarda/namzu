import { describe, expect, it } from 'vitest'
import { type NewScreenState, newScreenOpen } from './new-screen.js'

const draft = { title: 'New conversation', replied: false }
const base: NewScreenState = {
	railSection: null,
	palsPage: false,
	newProjectOpen: false,
	settingsOpen: false,
	computerPage: false,
	project: { isChat: false },
	sessionId: 'draft-1',
	conversation: draft,
	thread: { messages: [], running: false },
	openedFromProject: false,
}
const open = (change: Partial<NewScreenState>) => newScreenOpen({ ...base, ...change })

describe('newScreenOpen', () => {
	it('is the empty draft in front, with or without text typed in it', () => {
		expect(open({})).toBe(true)
	})
	it('is the first screen when nothing is open yet', () => {
		expect(open({ sessionId: '', conversation: undefined, project: undefined })).toBe(true)
		expect(open({ sessionId: '', conversation: undefined, project: { isChat: true } })).toBe(true)
	})
	it('leaves a project row that is current to that row', () => {
		expect(open({ sessionId: '', conversation: undefined, project: { isChat: false } })).toBe(false)
	})
	it('is not a conversation that has words, a reply or a title', () => {
		expect(open({ thread: { messages: [{}], running: false } })).toBe(false)
		expect(open({ thread: { messages: [], running: true } })).toBe(false)
		expect(open({ conversation: { ...draft, replied: true } })).toBe(false)
		expect(open({ conversation: { title: 'Fix the build' } })).toBe(false)
		expect(open({ conversation: undefined })).toBe(false)
	})
	it('gives way to every other screen in the main area', () => {
		expect(open({ railSection: 'scheduled' })).toBe(false)
		expect(open({ railSection: 'customize' })).toBe(false)
		expect(open({ palsPage: true })).toBe(false)
		expect(open({ newProjectOpen: true })).toBe(false)
		expect(open({ settingsOpen: true })).toBe(false)
		expect(open({ computerPage: true })).toBe(false)
		expect(open({ project: { palId: 'pal-1' } })).toBe(false)
		expect(open({ conversation: { ...draft, palId: 'pal-1' } })).toBe(false)
	})
	it('is cleared by opening a project from its row', () => {
		expect(open({ openedFromProject: true })).toBe(false)
	})
})
