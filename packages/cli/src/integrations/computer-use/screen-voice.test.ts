import { describe, expect, it } from 'vitest'
import { liveIdentity } from '../../context/identity.js'
import {
	LIVE_CONTEXT_BYTES,
	type ScreenResume,
	liveScreenContext,
	liveVoiceInstructions,
	readScreenMemory,
	readScreenResume,
	screenResumeBrief,
	screenResumeInstructions,
} from './screen-voice.js'

const resume: ScreenResume = {
	request: 'Write the report',
	task: 'Open Notes.',
	title: 'Report',
	done: ['first done', 'second done'],
	unsure: ['first unsure', 'second unsure'],
	unfinished: true,
}
const bytes = (text: string) => Buffer.byteLength(text, 'utf8')

describe('who a live session is', () => {
	it('says its name when asked, under the name of the brand', () => {
		expect(liveIdentity()).toBe(
			'You are Namzu. When asked who or what you are, say you are Namzu and do not claim to be any other product. If asked which model works underneath, say truthfully which one if you know it, and say that you do not know if you do not.',
		)
		expect(liveIdentity('Acme Helper')).toMatch(/^You are Acme Helper\..*say you are Acme Helper/)
	})
})

describe('what a live session is told of work under way', () => {
	it('is not ended by a question or a gap', () => {
		const rules = liveVoiceInstructions(false, true)
		expect(rules).toContain('It does not end the request under way')
		expect(rules).toContain('a request already under way stays under way')
		expect(rules).not.toContain('answer only that question')
	})

	it('goes on silently with unfinished tasks, checking what already happened', () => {
		expect(screenResumeBrief).toBe(
			'Go on silently with the unfinished tasks from the new picture. Earlier actions may already have taken effect: check their effects before repeating one, and use only positions from the current picture.',
		)
	})

	it('says that the person stopped the work, or that none shows', () => {
		const still = { ...resume, unfinished: false }
		expect(screenResumeInstructions(still)).toContain('The record shows no work under way.')
		expect(screenResumeInstructions({ ...still, stopped: true })).toContain(
			'The person stopped the work that was under way',
		)
		expect(readScreenResume({ ...still, stopped: true })?.stopped).toBe(true)
		expect(readScreenResume(still)).not.toHaveProperty('stopped')
	})
})

describe("a live session's context", () => {
	const head = [liveIdentity(), 'The rules.', 'Their standing instructions.']

	it('is left whole where it fits', () => {
		const made = liveScreenContext({ head, recalled: 'Earlier.', resume })
		expect(made).toEqual({ context: made.context, bytes: bytes(made.context) })
		expect(made.context).toContain('Earlier.')
	})

	it('leaves out earlier sessions first, then the oldest lines, counted in bytes', () => {
		// Each character is two bytes: by characters this would fit.
		const filler = 'ü'.repeat(17_000)
		const recalled = 'ş'.repeat(3_000)
		const long = { ...resume, done: [filler, 'second done'] }
		const made = liveScreenContext({ head, recalled, resume: long })
		expect(made.trimmed).toBe(true)
		expect(made.bytes).toBe(bytes(made.context))
		expect(made.bytes).toBeLessThanOrEqual(LIVE_CONTEXT_BYTES)
		for (const gone of ['şşş', 'üüü']) expect(made.context).not.toContain(gone)
		for (const kept of ['second done', 'first unsure', 'Open Notes.'])
			expect(made.context).toContain(kept)
		expect(made).not.toHaveProperty('over')
	})

	it('never cuts who it is, the rules or standing instructions', () => {
		const typed = 'ğ'.repeat(4_000)
		const made = liveScreenContext({
			head: [...head, 'ı'.repeat(20_000)],
			recalled: 'Earlier.',
			resume: { ...resume, request: typed },
		})
		expect(made.over).toBe(true)
		expect(made.context).toContain('Their standing instructions.')
		for (const cut of ['Earlier.', 'first done', 'second unsure', 'Open Notes.', 'Report"'])
			expect(made.context).not.toContain(cut)
	})
})

describe('a typed message longer than the context holds', () => {
	const head = [liveIdentity(), 'r'.repeat(26_000)]

	it('leaves out older messages first, then keeps its start and end', () => {
		const request = `Rename the files ${'語'.repeat(3_900)} but never the budget.`
		const made = liveScreenContext({
			head,
			resume: { ...resume, before: ['Earlier message.'], request },
		})
		expect(made.bytes).toBeLessThanOrEqual(LIVE_CONTEXT_BYTES)
		expect(made).toMatchObject({ trimmed: true })
		expect(made).not.toHaveProperty('over')
		expect(made.context).not.toContain('Earlier message.')
		expect(made.context).toContain('Rename the files')
		expect(made.context).toContain('[...]')
		expect(made.context).toContain('but never the budget.')
	})

	it('tells what was typed before the newest message, and takes no stopped work up again', () => {
		const read = readScreenResume({
			request: 'nice, you are fast',
			before: ['Rename the files.'],
			done: [],
			unsure: [],
			unfinished: true,
			stopped: true,
		})
		expect(read).toMatchObject({ before: ['Rename the files.'], unfinished: false })
		expect(screenResumeInstructions(read as ScreenResume)).toContain(
			'Typed before that, oldest first: ["Rename the files."]',
		)
	})
})

describe('the memory an app offers', () => {
	const offer = {
		history: {
			id: '11111111-1111-4111-8111-111111111111',
			number: 1,
			resume: true,
			retention_days: 30,
			remaining_items: 0,
		},
		state_snapshot: {
			version: 1,
			revision: 2,
			next_task_id: 3,
			tasks: [{ id: 1, anything: 'kept as it came' }],
			files: [],
			items: [],
			deferred_tasks: [],
			deferred_files: [],
		},
	}

	it('is taken with its records as they came, and only the fields that are known', () => {
		expect(
			readScreenMemory({
				owner: 'me',
				offer: { ...offer, extra: 1 },
				fresh: { ...offer, history: { ...offer.history, extra: 2 } },
			}),
		).toEqual({ owner: 'me', offer, fresh: offer })
	})

	it.each([
		undefined,
		{},
		{ offer },
		{ offer, fresh: { ...offer, history: { ...offer.history, id: 'short' } } },
		{ offer: { ...offer, state_snapshot: { ...offer.state_snapshot, tasks: 3 } }, fresh: offer },
	])('is nothing where it is not one (%#)', (value) => {
		expect(readScreenMemory(value)).toBeUndefined()
	})
})
