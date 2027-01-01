import { describe, expect, it, vi } from 'vitest'
import { paneAtHome } from './history-place.js'
import {
	type HeldPress,
	boxUnchanged,
	chatTaken,
	failureDropsPress,
	filesToMove,
	goesByItself,
	pressAfterRead,
	pressGoneOver,
	pressOnceMade,
	readStillOut,
	readsAsCommand,
	sendHeld,
	settingsForNextTask,
	tabHomeHolds,
	waitsForModel,
} from './send-and-stay.js'

describe('the pane of a person who sends and stays', () => {
	const atHome = (front: string, activeTabId: string) =>
		paneAtHome({ launch: false, held: tabHomeHolds(front, 'made'), activeTabId, sessionId: '' })

	it('keeps its home when the conversation made is the first tab it has', () => {
		// The window's layout puts it in front of an empty pane, before or after this is asked.
		expect(atHome('', 'made')).toBe(true)
		expect(atHome('made', 'made')).toBe(true)
	})

	it('keeps its home over the tab that was in front', () => {
		expect(atHome('earlier', 'earlier')).toBe(true)
	})
})

describe('the settings left for the next task', () => {
	const chosen = { provider: 'p', model: 'm' }

	it('drops Full access, by either of its names, and keeps the rest', () => {
		for (const permissionMode of ['bypass', 'auto'] as const)
			expect(
				settingsForNextTask({ choice: chosen, options: { permissionMode, effort: 'high' } }),
			).toEqual({ choice: chosen, options: { effort: 'high' } })
	})

	it('has nothing to change for any other mode', () => {
		expect(settingsForNextTask({})).toBeUndefined()
		expect(settingsForNextTask({ options: { permissionMode: 'prompt' } })).toBeUndefined()
		expect(settingsForNextTask({ options: { permissionMode: 'plan' } })).toBeUndefined()
	})
})

describe('a chat folder another message took', () => {
	const rows = [{ id: 'one', projectId: 'chat', title: 'New conversation' }]
	const empty = { words: () => false, sending: new Set<string>(), outgoing: [] }

	it('is one with a message on its way, which nothing shows yet', () => {
		expect(chatTaken('chat', rows, empty)).toBe(false)
		expect(chatTaken('chat', rows, { ...empty, outgoing: [{ owner: 'one' }] })).toBe(true)
		expect(chatTaken('chat', rows, { ...empty, sending: new Set(['one']) })).toBe(true)
	})

	it('is one with a name or words in it, and only its own', () => {
		expect(chatTaken('chat', rows, { ...empty, words: () => true })).toBe(true)
		expect(chatTaken('chat', [{ ...rows[0]!, title: 'A task' }], empty)).toBe(true)
		expect(chatTaken('other', rows, { ...empty, words: () => true })).toBe(false)
	})
})

const HOME = 'project:one'
const press: HeldPress = { owner: HOME, words: 'the second task', delivery: 'current' }

describe('a press of Enter kept until the box is free', () => {
	it.each([true, undefined])('goes out as it was pressed (stay: %s)', async (stay) => {
		const send = vi.fn(async () => undefined)
		await sendHeld({ delivery: 'queue', stay }, send)
		expect(send).toHaveBeenCalledWith('queue', undefined, false, undefined, false, stay)
	})

	it('stays with the start screen while the message before it gets its conversation', () => {
		expect(pressOnceMade(press, HOME, 'made', true)).toBe(press)
	})

	it('goes with a box that moves to the conversation made', () => {
		expect(pressOnceMade(press, HOME, 'made', false)).toEqual({ ...press, owner: 'made' })
		// One kept in another box is left where it is.
		expect(pressOnceMade(press, 'project:two', 'made', false)).toBe(press)
		expect(pressOnceMade(undefined, HOME, 'made', false)).toBeUndefined()
	})

	it('is dropped by a failure of the message before it only while the box is still that one’s', () => {
		expect(failureDropsPress(press, HOME, 'made', false)).toBe(true)
		// Sent and stayed: the freed box holds the next message.
		expect(failureDropsPress(press, HOME, 'made', true)).toBe(false)
		expect(failureDropsPress({ ...press, owner: 'made' }, HOME, 'made', true)).toBe(true)
		expect(failureDropsPress({ ...press, owner: 'other' }, HOME, 'made', false)).toBe(false)
		expect(failureDropsPress(undefined, HOME, 'made', false)).toBe(false)
	})
})

describe('the files that go with a first message', () => {
	const box = [{ id: 'unsent' }, { id: 'sent' }, { id: 'later' }]

	it('are all of them where the box goes along and nothing kept holds one', () => {
		expect(filesToMove(box, box)).toBeUndefined()
	})

	it('are not those of a message kept there as not sent', () => {
		expect(filesToMove(box, box.slice(1))).toEqual(['sent', 'later'])
	})

	it('are its own alone from a box the person stays in', () => {
		expect(filesToMove(box, box, ['sent'])).toEqual(['sent'])
		expect(filesToMove(box, box.slice(1), [])).toEqual([])
	})
})

describe('readStillOut', () => {
	const read = { restoring: false, providers: true, files: true }

	it('is over once the pane reads nothing and the box has its models and files', () => {
		expect(readStillOut(read)).toBe(false)
		expect(readStillOut({ ...read, restoring: true })).toBe(true)
	})

	it('is not over while the box lacks either, also when the pane says it reads nothing', () => {
		expect(readStillOut({ ...read, providers: false })).toBe(true)
		expect(readStillOut({ ...read, files: false })).toBe(true)
	})
})

describe('boxUnchanged', () => {
	it('tells the same words written anew apart only where Enter counted the edits', () => {
		const words = { owner: 'one', words: 'pwd' }
		expect(boxUnchanged({ ...words, edits: 3 }, { ...words, edits: 3 })).toBe(true)
		expect(boxUnchanged({ ...words, edits: 3 }, { ...words, edits: 5 })).toBe(false)
		expect(boxUnchanged(words, { ...words, edits: 5 })).toBe(true)
	})
})

describe('goesByItself', () => {
	const atEnter = { owner: 'one', words: 'send me', files: 'a,b' }
	const now = { ...atEnter, marked: false }

	it('lets a message go from the box it was pressed in, unchanged', () => {
		expect(goesByItself(atEnter, now)).toBe(true)
		expect(
			goesByItself(
				{ ...atEnter, words: '/usr/bin is full' },
				{ ...now, words: '/usr/bin is full' },
			),
		).toBe(true)
	})

	it.each([
		['the box is another one', { owner: 'two' }],
		['the words are others', { words: 'send me too' }],
		['a passage was quoted', { words: `send me${'\n'}@quoted` }],
		['a file came that was not on screen', { files: 'a,b,c' }],
		['a file is gone', { files: 'a' }],
		['the box became a command line', { marked: true }],
	])('keeps it where %s', (_name, change) => {
		expect(goesByItself(atEnter, { ...now, ...change })).toBe(false)
	})

	it.each(['!ls', '/compact', '/review the last change'])(
		'keeps "%s", which runs something',
		(words) => {
			expect(goesByItself({ ...atEnter, words }, { ...now, words })).toBe(false)
		},
	)

	it('takes files that are read or added for no change', () => {
		expect(goesByItself(atEnter, { ...now, files: undefined })).toBe(true)
		expect(goesByItself({ owner: 'one', words: 'send me' }, now)).toBe(true)
	})
})

describe('pressGoneOver', () => {
	const pressed = { owner: 'project:a', words: 'written here', files: '', edits: 3 }
	const now = { owner: 'chat', words: 'written here', edits: 0 }

	it('waits in the box that has the words now, as it was pressed', () => {
		const press = pressGoneOver(pressed, { delivery: 'queue', stay: true }, now)
		expect(press).toEqual({ ...now, delivery: 'queue', stay: true, reading: true })
		expect(press && goesByItself(press, { ...now, files: 'named-anew', marked: false })).toBe(true)
	})

	it('goes along for files alone, and not for an empty box', () => {
		const empty = { ...now, words: '' }
		const how = { delivery: 'current' } as const
		expect(pressGoneOver({ ...pressed, words: '', files: 'one' }, how, empty)).toMatchObject({
			owner: 'chat',
			words: '',
		})
		expect(pressGoneOver({ ...pressed, words: '' }, how, empty)).toBeUndefined()
	})

	it('is nothing where the box stayed, or holds other words', () => {
		const how = { delivery: 'current' } as const
		expect(pressGoneOver(pressed, how, pressed)).toBeUndefined()
		expect(pressGoneOver(pressed, how, { ...now, words: 'kept written here' })).toBeUndefined()
	})
})

describe('pressAfterRead', () => {
	const press: HeldPress = { owner: 'chat', words: 'go on', delivery: 'current', reading: true }
	const replying = { running: true, liveInputSupported: true }
	it('holds the message for after a running reply where messages wait', () => {
		expect(pressAfterRead(press, replying, 'queue').delivery).toBe('queue')
	})
	it('goes as pressed otherwise', () => {
		expect(pressAfterRead(press, replying, 'steer')).toBe(press)
		expect(pressAfterRead(press, replying, undefined)).toBe(press)
		expect(pressAfterRead(press, { ...replying, running: false }, 'queue')).toBe(press)
		// A press kept for files was made with the reply in view.
		expect(pressAfterRead({ ...press, reading: undefined }, replying, 'queue').delivery).toBe(
			'current',
		)
	})
})

it('does not keep a press on a command while a conversation is read', () => {
	for (const line of ['/compact', '/init', '/goal finish the work', '/release notes', '!echo hi'])
		expect(readsAsCommand(line), line).toBe(true)
	for (const line of ['run /compact', '/usr/bin is full', '/ then', 'hello!', ''])
		expect(readsAsCommand(line), line).toBe(false)
})

describe('a press kept while a model name is looked up', () => {
	const old = { provider: 'one', model: 'old', auto: false }
	const named = { provider: 'two', model: 'named' }

	it('waits while the name is asked, whatever is chosen', () => {
		expect(waitsForModel({ named: 'asked' }, old)).toBe(true)
		expect(waitsForModel({ named: 'asked' }, { ...named, auto: false })).toBe(true)
	})

	// The caller saves a choice after the lookup has answered, so the answer alone releases nothing.
	it('waits after the answer until the model named is the one chosen', () => {
		expect(waitsForModel({ named }, old)).toBe(true)
		expect(waitsForModel({ named }, { ...old, provider: 'two' })).toBe(true)
		expect(waitsForModel({ named }, { ...named, auto: true })).toBe(true)
		expect(waitsForModel({ named }, { ...named, auto: false })).toBe(false)
	})

	it('is no wait of a press that names no model', () => {
		expect(waitsForModel({}, old)).toBe(false)
	})
})
