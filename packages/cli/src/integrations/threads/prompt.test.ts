import { describe, expect, it } from 'vitest'

import { OVERVIEW_RULES, overviewPrompt, threadBrief } from './prompt.js'

const prompt = overviewPrompt({ name: 'Website' })
const rule = (id: string) => OVERVIEW_RULES.find((item) => item.id === id)?.text ?? ''

// One guard per rule of the coordinator's design: each states the rule in the words a model reads, so a
// rewrite that drops or inverts one fails here by name.
describe('the Overview prompt', () => {
	it('names the project and says the conversation coordinates', () => {
		expect(prompt).toContain('Overview of the project "Website"')
		expect(prompt).toContain('You coordinate')
	})

	it('rule 1: one thread per independent piece, and small things are done in the Overview', () => {
		expect(prompt).toContain(rule('one-thread-per-piece'))
		expect(rule('one-thread-per-piece')).toMatch(/one thread for each independent piece of work/u)
		expect(rule('one-thread-per-piece')).toMatch(/only when it is small/u)
	})

	it('rule 1 also says what waits (inputs, never a count) and that a limit is waited out', () => {
		expect(rule('one-thread-per-piece')).toMatch(/`after`/u)
		expect(rule('one-thread-per-piece')).toMatch(/nothing limits how many/u)
		expect(rule('one-thread-per-piece')).toMatch(/continue by themselves/u)
		expect(rule('no-shared-files')).toMatch(/`paths`/u)
	})

	it('rule 2: never two threads on the same files at once', () => {
		expect(prompt).toContain(rule('no-shared-files'))
		expect(rule('no-shared-files')).toMatch(/Never run two threads on the same files/u)
	})

	it('rule 3: report without being asked, and stay silent when there is nothing to say', () => {
		expect(prompt).toContain(rule('report-unasked'))
		expect(rule('report-unasked')).toMatch(/finishes, fails or needs the person/u)
		expect(rule('report-unasked')).toMatch(/Say nothing when there is nothing to say/u)
	})

	it('rule 4: ask only for a real fork', () => {
		expect(prompt).toContain(rule('ask-only-when-needed'))
		expect(rule('ask-only-when-needed')).toMatch(/real fork/u)
	})

	it('rule 5: permissions stay, nothing merged, pushed, sent, published or deleted unasked', () => {
		expect(prompt).toContain(rule('permissions-stay'))
		expect(rule('permissions-stay')).toMatch(/cannot widen them/u)
		expect(rule('permissions-stay')).toMatch(/merged, pushed, sent, published or deleted/u)
	})

	it('rule 6: an exploratory prompt changes nothing until the person says go', () => {
		expect(prompt).toContain(rule('explore-changes-nothing'))
		expect(rule('explore-changes-nothing')).toMatch(/two to four threads/u)
		expect(rule('explore-changes-nothing')).toMatch(/only when the person says go/u)
	})

	it('rule 7: its own instructions, repositories and schedules change only after asking', () => {
		expect(prompt).toContain(rule('own-setup-needs-a-yes'))
		expect(rule('own-setup-needs-a-yes')).toMatch(/only after asking/u)
	})

	it('is tool-poor: it names the five thread tools and no others, and stays short', () => {
		const names = prompt.match(/\b[a-z]+_[a-z]+\b/gu) ?? []
		expect([...new Set(names)].sort()).toEqual([
			'list_threads',
			'message_thread',
			'read_thread',
			'start_thread',
			'stop_thread',
		])
		expect(prompt.length).toBeLessThan(2_200)
		expect(OVERVIEW_RULES).toHaveLength(7)
	})

	it('names no other product', () => {
		expect(prompt).not.toMatch(/claude|codex|cowork|cursor|copilot/iu)
	})
})

describe('the brief a thread gets', () => {
	it('says which project and piece of work it is, carries the goal as background, then the brief', () => {
		const text = threadBrief(
			{ id: 'p', name: 'Website', goal: 'Launch in May' },
			'Speed up search',
			'Profile it.',
		)
		expect(text).toContain('a thread of the project "Website"')
		expect(text).toContain('"Speed up search"')
		expect(text).toContain('Launch in May')
		expect(text.endsWith('Profile it.')).toBe(true)
	})

	it('leaves the goal out when there is none', () => {
		expect(threadBrief({ id: 'p', name: 'Website' }, 'T', 'Do it.')).not.toContain('project goal')
	})
})
