import { expect, it } from 'vitest'
import {
	arriveWithBox,
	boxMoveQueue,
	boxToTakeAlong,
	draftCandidate,
	emptyProjectConversation,
	landWithSendHeld,
	reusableProjectDraft,
	startFolderTry,
} from './project-draft-reuse.js'

const base = {
	candidate: 'draft-1',
	projectId: 'app',
	conversations: [{ id: 'draft-1', projectId: 'app' }],
	thread: { messages: [], running: false },
}

it('reuses the draft last opened for the project, also when text was typed into it', () => {
	expect(reusableProjectDraft(base)).toBe('draft-1')
	expect(reusableProjectDraft({ ...base, thread: undefined })).toBe('draft-1')
})

it('creates a new draft when there is none, or it was used or removed', () => {
	expect(reusableProjectDraft({ ...base, candidate: undefined })).toBeUndefined()
	expect(
		reusableProjectDraft({
			...base,
			thread: { messages: [{}], running: false },
		}),
	).toBeUndefined()
	expect(reusableProjectDraft({ ...base, thread: { messages: [], running: true } })).toBeUndefined()
	expect(reusableProjectDraft({ ...base, conversations: [] })).toBeUndefined()
	// A conversation main knows holds a reply is never taken for a draft, whether or not its thread is loaded.
	expect(
		reusableProjectDraft({
			...base,
			thread: undefined,
			conversations: [{ id: 'draft-1', projectId: 'app', replied: true }],
		}),
	).toBeUndefined()
	expect(
		reusableProjectDraft({
			...base,
			conversations: [{ id: 'draft-1', projectId: 'other' }],
		}),
	).toBeUndefined()
})

it('finds the newest untouched conversation of the project after a restart', () => {
	const rows = [
		{ id: 'a', projectId: 'app', title: 'New conversation', updatedAt: '2026-10-01T00:00:00Z' },
		{ id: 'b', projectId: 'app', title: 'New conversation', updatedAt: '2026-10-02T00:00:00Z' },
		{ id: 'c', projectId: 'app', title: 'Fix the build', updatedAt: '2026-10-03T00:00:00Z' },
		{ id: 'd', projectId: 'docs', title: 'New conversation', updatedAt: '2026-10-04T00:00:00Z' },
		{
			id: 'e',
			projectId: 'app',
			palId: 'pal',
			title: 'New conversation',
			updatedAt: '2026-10-05T00:00:00Z',
		},
	]
	expect(emptyProjectConversation(rows, 'app')).toBe('b')
	expect(emptyProjectConversation(rows, 'none')).toBeUndefined()
})

it('takes no conversation another pane or window has for its own draft', () => {
	const rows = ['a', 'b'].map((id, at) => ({
		id,
		projectId: 'app',
		title: 'New conversation',
		updatedAt: `2026-10-0${at + 1}T00:00:00Z`,
	}))
	expect(draftCandidate(undefined, rows, 'app', new Set())).toBe('b')
	expect(draftCandidate(undefined, rows, 'app', new Set(['b']))).toBe('a')
	expect(draftCandidate('b', rows, 'app', new Set(['b']))).toBe('a')
	expect(draftCandidate('a', rows, 'app', new Set(['b']))).toBe('a')
	expect(draftCandidate('b', rows, 'app', new Set(['a', 'b']))).toBeUndefined()
})

function deferred<T>() {
	let resolve!: (value: T) => void
	let reject!: (reason: unknown) => void
	const promise = new Promise<T>((done, fail) => {
		resolve = done
		reject = fail
	})
	return { promise, resolve, reject }
}

it('holds sending from before the draft is asked for until the draft is in front', async () => {
	const draft = deferred<string>()
	const events: string[] = []
	let held = false
	const landing = landWithSendHeld({
		hold: (value) => {
			held = value
			events.push(`hold:${value}`)
		},
		current: () => true,
		make: () => draft.promise,
		arrive: (id) => events.push(`arrive:${id}`),
	})
	// The gap: the draft is pending and a send attempted now would be refused by the held box.
	expect(held).toBe(true)
	draft.resolve('draft-1')
	await landing
	expect(events).toEqual(['hold:true', 'arrive:draft-1', 'hold:false'])
	expect(held).toBe(false)
})

it('lets go of the hold when making the draft fails', async () => {
	const draft = deferred<string>()
	const events: string[] = []
	const landing = landWithSendHeld({
		hold: (value) => events.push(`hold:${value}`),
		current: () => true,
		make: () => draft.promise,
		arrive: (id) => events.push(`arrive:${id}`),
	})
	draft.reject(new Error('no session'))
	await expect(landing).rejects.toThrow('no session')
	expect(events).toEqual(['hold:true', 'hold:false'])
})

it('leaves the hold to a newer navigation that took over', async () => {
	const draft = deferred<string>()
	const events: string[] = []
	const landing = landWithSendHeld({
		hold: (value) => events.push(`hold:${value}`),
		current: () => false,
		make: () => draft.promise,
		arrive: (id) => events.push(`arrive:${id}`),
	})
	draft.resolve('draft-1')
	await landing
	expect(events).toEqual(['hold:true'])
})

it.each([true, false])(
	'hands on what was typed while the project connected, when what arrives is its chat: %s',
	(isChat) => {
		const events: string[] = []
		arriveWithBox({
			target: 'first',
			from: 'project-box',
			box: 'first',
			carry: (from, to) => events.push(`carry:${from}:${to}`),
			opened: () => {
				if (isChat) events.push('opened')
				return isChat
			},
			show: () => events.push('shown'),
		})
		// Owed before the conversation is shown: the box that takes it over is the one in front next.
		expect(events).toEqual(['carry:project-box:first', isChat ? 'opened' : 'shown'])
	},
)

it('keeps the box with an open form through a refused try, until the person goes elsewhere', () => {
	const navigation = { current: 4 }
	const box = { owner: 'no-project', generation: 4 }
	expect(startFolderTry(box, navigation)).toEqual({ source: 'no-project', generation: 5 })
	expect(startFolderTry(box, navigation)).toEqual({ source: 'no-project', generation: 6 })
	navigation.current += 1
	expect(startFolderTry(box, navigation)).toEqual({ source: undefined, generation: 8 })
	expect(startFolderTry(box, navigation)).toEqual({ source: undefined, generation: 9 })
	expect(startFolderTry(undefined, navigation)).toEqual({ source: undefined, generation: 10 })
})

it('leaves a box alone whose message is on its way when the chat opens', () => {
	expect(boxToTakeAlong('project-box', new Set())).toBe('project-box')
	expect(boxToTakeAlong('project-box', new Set(['other']))).toBe('project-box')
	expect(boxToTakeAlong('project-box', new Set(['project-box']))).toBeUndefined()
	expect(boxToTakeAlong(undefined, new Set())).toBeUndefined()
})

it('starts the second box move only when the first has finished', async () => {
	const moves = boxMoveQueue()
	const events: string[] = []
	let finish = () => {}
	const first = moves(
		() =>
			new Promise<void>((resolve) => {
				events.push('first')
				finish = resolve
			}),
	)
	const second = moves(async () => {
		events.push('second')
	})
	// The first of a quiet queue has started by now; the second waits for it.
	expect(events).toEqual(['first'])
	finish()
	await Promise.all([first, second])
	expect(events).toEqual(['first', 'second'])
})

it('goes on to the next box move after one that was refused', async () => {
	const moves = boxMoveQueue()
	const refused = moves(() => Promise.reject(new Error('refused')))
	const next = moves(async () => {})
	await expect(refused).rejects.toThrow('refused')
	await expect(next).resolves.toBeUndefined()
})

it('says a move is on its way until the last one has settled', async () => {
	const moves = boxMoveQueue()
	expect(moves.busy()).toBe(false)
	let finish = () => {}
	const first = moves(
		() =>
			new Promise<void>((resolve) => {
				finish = resolve
			}),
	)
	expect(moves.busy()).toBe(true)
	const second = moves(() => Promise.reject(new Error('no room')))
	finish()
	await first
	await expect(second).rejects.toThrow('no room')
	await Promise.resolve()
	expect(moves.busy()).toBe(false)
})
