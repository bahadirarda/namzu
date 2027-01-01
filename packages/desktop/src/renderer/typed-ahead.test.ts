import { describe, expect, it } from 'vitest'
import { formatReferenceDraft, readReferenceDraft } from './line-reference.js'
import { goesByItself } from './send-and-stay.js'
import { TypedAhead, type TypedAheadPorts, type Way } from './typed-ahead.js'

/** One pane's boxes, as plain values. */
function pane(stored: Record<string, string> = {}) {
	const drafts: Record<string, string | undefined> = { old: 'kept here' }
	const commands = new Set<string>()
	const sent: string[][] = []
	const moved: string[][] = []
	const unsent: [string, boolean][] = []
	const held = new Set<string>(['old', 'chat'])
	const files: Record<string, string> = {}
	const edits: unknown[][] = []
	const pasted: unknown[][] = []
	const comments: string[][] = []
	const state = { front: 'old' }
	const ports: TypedAheadPorts = {
		front: () => state.front,
		read: (owner) => drafts[owner],
		load: async (owner) => {
			drafts[owner] = stored[owner] ?? ''
		},
		write: (owner, words) => {
			drafts[owner] = words
		},
		forget: (key) => {
			delete drafts[key]
		},
		command: (owner) => commands.has(owner),
		markCommand: (owner, on) => {
			if (on) commands.add(owner)
			else commands.delete(owner)
		},
		files: (owner) => files[owner] ?? '',
		moveCommand: (...move) => moved.push(move),
		movePasted: (from, to, box) => pasted.push([drafts[from], to, drafts[to], box]),
		moveComments: (from, to) => comments.push([from, to]),
		edited: (...edit) => edits.push(edit),
		writable: (owner) => held.has(owner),
		changed: () => {},
		// The box's own answer, asked as the pane asks it once the box is ready.
		wait: (press) => {
			const words = drafts[press.owner] ?? ''
			const box = { owner: press.owner, words, files: files[press.owner] ?? '' }
			if (goesByItself(press, { ...box, marked: commands.has(press.owner) }))
				sent.push([press.owner, press.words, press.delivery])
			else unsent.push([press.owner, false])
		},
		notSent: (owner, left) => unsent.push([owner, left]),
	}
	const ahead = new TypedAhead(() => ports)
	let ways = 0
	const go = (way: Way) => {
		ahead.go(++ways, way)
		return ways
	}
	const press = (project: string) => go({ project })
	/** What the person types in the box in front. */
	const type = (words: string) => {
		const key = ahead.shownIn(state.front) ?? state.front
		drafts[key] = (drafts[key] ?? '') + words
	}
	return {
		ahead,
		drafts,
		commands,
		sent,
		moved,
		unsent,
		held,
		state,
		type,
		go,
		press,
		files,
		edits,
		pasted,
	}
}

describe('what is typed ahead of a box', () => {
	it('goes to the chat in one piece and leaves the box it was typed in as it was', () => {
		const p = pane()
		const press = p.press('project')
		p.type('one ')
		expect(p.drafts.old).toBe('kept here')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.type('two')
		p.ahead.arrive('chat')
		expect(p.drafts.chat).toBe('one two')
		expect(p.drafts.old).toBe('kept here')
		expect(p.ahead.shownIn('old')).toBeUndefined()
	})

	it('goes after what the chat held, with nothing put between', () => {
		const p = pane()
		const press = p.press('project')
		p.type(' and more')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = 'half'
		p.ahead.arrive('chat')
		expect(p.drafts.chat).toBe('half and more')
	})

	it('goes on to a newer press from the same box', () => {
		const p = pane()
		const first = p.press('project')
		p.type('a')
		const second = p.press('project')
		p.type('b')
		p.ahead.heading(first, 'other')
		p.ahead.arrive('other')
		p.ahead.settle(first)
		p.ahead.heading(second, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.drafts.chat).toBe('ab')
		expect(p.drafts.old).toBe('kept here')
	})

	it('sends nothing of a message given for one project when another is pressed', () => {
		const p = pane()
		p.press('project')
		p.type('delete the build')
		p.ahead.enter('current')
		const press = p.press('second')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([['chat', false]])
		expect(p.drafts.chat).toBe('delete the build')
	})

	it('keeps the Enter when the same project is pressed again', () => {
		const p = pane()
		p.press('project')
		p.type('send me')
		p.ahead.enter('current')
		const press = p.press('project')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([['chat', 'send me', 'current']])
	})

	it('goes back to the box it was typed in when the person goes elsewhere', () => {
		const p = pane()
		p.ahead.heading(p.press('project'), 'chat')
		p.type(' and more')
		p.go({ to: 'third' })
		expect(p.drafts.old).toBe('kept here and more')
		expect(p.drafts.chat).toBeUndefined()
	})

	it('goes to a conversation pressed before its project is there, with its Enter', () => {
		const p = pane()
		p.go({ to: 'chat', ahead: 'old' })
		p.type('for the chat')
		expect(p.ahead.enter('current')).toBe(true)
		const opened = p.go({ to: 'chat' })
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		p.ahead.settle(opened)
		expect(p.sent).toEqual([['chat', 'for the chat', 'current']])
		expect(p.drafts.old).toBe('kept here')
	})

	it('is what is typed in the box of the conversation a start brings back, once that one shows', () => {
		const p = pane()
		p.state.front = 'project:one'
		p.go({ to: 'chat', ahead: 'old' })
		expect(p.ahead.shownIn('project:one')).toBeUndefined()
		p.state.front = 'old'
		p.type('for the chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.drafts.chat).toBe('for the chat')
		expect(p.drafts.old).toBe('kept here')
	})

	it('goes back, unsent, when that conversation turns out not to be there', () => {
		const p = pane()
		const press = p.go({ to: 'chat', ahead: 'old' })
		p.type(' and more')
		p.ahead.enter('current')
		p.ahead.settle(press)
		expect(p.drafts.old).toBe('kept here and more')
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([['old', false]])
	})

	it('goes back when another conversation is pressed after that one', () => {
		const p = pane()
		p.go({ to: 'chat', ahead: 'old' })
		p.type(' and more')
		p.go({ to: 'third', ahead: 'old' })
		expect(p.drafts.old).toBe('kept here and more')
		p.type('for the third')
		p.drafts.third = ''
		p.ahead.arrive('third')
		expect(p.drafts.third).toBe('for the third')
	})

	it('stays when the person goes to the very chat it is for', () => {
		const p = pane()
		p.ahead.heading(p.press('project'), 'chat')
		p.type('a')
		p.go({ to: 'chat' })
		expect(p.ahead.shownIn('old')).toBeDefined()
	})

	it('goes to the box in front when the one it was typed in has closed', () => {
		const p = pane()
		const press = p.press('project')
		p.type('a')
		p.held.delete('old')
		p.state.front = 'third'
		p.drafts.third = ''
		p.ahead.settle(press)
		expect(p.drafts.third).toBe('a')
	})

	it('reads a box it has not read before it adds to it', async () => {
		const p = pane({ old: 'from disk' })
		delete p.drafts.old
		const press = p.press('project')
		p.type('!')
		p.ahead.settle(press)
		await Promise.resolve()
		await Promise.resolve()
		expect(p.drafts.old).toBe('from disk!')
	})

	it('sends from the chat what Enter was pressed on', () => {
		const p = pane()
		const press = p.press('project')
		p.type('send me')
		expect(p.ahead.enter('current')).toBe(true)
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([['chat', 'send me', 'current']])
	})

	it('sends nothing of a message that was typed on after Enter', () => {
		const p = pane()
		const press = p.press('project')
		p.type('delete the build')
		p.ahead.enter('current')
		p.type(' but ask first')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([['chat', false]])
		expect(p.drafts.chat).toBe('delete the build but ask first')
	})

	it('sends what Enter was pressed on again after more was typed', () => {
		const p = pane()
		const press = p.press('project')
		p.type('one')
		p.ahead.enter('current')
		p.type(' two')
		p.ahead.enter('queue')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([['chat', 'one two', 'queue']])
	})

	it.each([
		['the chat held words that were not on screen', 'old words', 'send me'],
		['the line names a command', '', '/clear'],
	])('keeps the words unsent when %s', (_name, kept, typed) => {
		const p = pane()
		const press = p.press('project')
		p.type(typed)
		p.ahead.enter('current')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = kept
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([['chat', false]])
		expect(p.drafts.chat).toBe(kept + typed)
	})

	it('says that a message was left when Enter was pressed and the person went elsewhere', () => {
		const p = pane()
		p.press('project')
		p.type('!')
		p.ahead.enter('queue')
		p.go({})
		expect(p.unsent).toEqual([['old', true]])
		expect(p.sent).toEqual([])
	})

	it('takes back an Enter that waits for the chat, once, and keeps the words', () => {
		const p = pane()
		const press = p.press('project')
		p.type('delete the build')
		expect(p.ahead.takeBackEnter()).toBe(false)
		p.ahead.enter('current')
		p.state.front = 'third'
		expect(p.ahead.takeBackEnter()).toBe(false)
		p.state.front = 'old'
		expect(p.ahead.takeBackEnter()).toBe(true)
		expect(p.ahead.takeBackEnter()).toBe(false)
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([])
		expect(p.drafts.chat).toBe('delete the build')
	})

	it('leaves Escape to what else it does when the Enter would no longer send', () => {
		const p = pane()
		p.press('project')
		p.type('delete the build')
		p.ahead.enter('current')
		p.type(' later')
		expect(p.ahead.takeBackEnter()).toBe(false)
	})

	it('takes no Enter for a box that writes its own words', () => {
		const p = pane()
		expect(p.ahead.enter('current')).toBe(false)
		p.press('project')
		p.state.front = 'third'
		expect(p.ahead.enter('current')).toBe(false)
	})

	it('keeps a command line a command only in a box with no words of its own', () => {
		for (const [kept, command] of [
			['', true],
			['a message', false],
		] as const) {
			const p = pane()
			const press = p.press('project')
			const key = p.ahead.shownIn('old') as string
			p.commands.add(key)
			p.type('ls')
			p.ahead.heading(press, 'chat')
			p.drafts.chat = kept
			p.ahead.arrive('chat')
			expect(p.commands.has('chat')).toBe(command)
			expect(p.commands.has(key)).toBe(false)
		}
	})
})

describe('what goes with the words typed ahead', () => {
	it('names the conversation whose box holds them, and none for a home', () => {
		const p = pane()
		p.press('project')
		expect(p.ahead.restoredFrom).toBe('old')
		const home = pane()
		home.state.front = 'project:one:workspace:w:g'
		home.press('project')
		expect(home.ahead.restoredFrom).toBe('')
	})

	it('goes to the chat of the pressed project when that chat is pressed before it was known', () => {
		const p = pane()
		const press = p.press('project')
		p.type('words')
		p.ahead.enter('current')
		const adopted = p.go({ to: 'chat', chatOf: 'project' })
		p.ahead.settle(press)
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		p.ahead.settle(adopted)
		expect(p.sent).toEqual([['chat', 'words', 'current']])
		expect(p.drafts.old).toBe('kept here')
	})

	it('takes along whose command the words are', () => {
		const p = pane()
		const press = p.press('project')
		p.type('/compact')
		const key = p.ahead.shownIn('old') as string
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.moved).toEqual([[key, 'chat', '/compact', '/compact']])
	})

	it('takes the command along ahead of what the chat box only quotes', () => {
		const p = pane()
		const press = p.press('project')
		p.type('/compact')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = formatReferenceDraft('', [{ excerpt: 'a passage', quote: true } as never])
		p.ahead.arrive('chat')
		expect(p.moved.map((move) => move.slice(1))).toEqual([['chat', '/compact', p.drafts.chat]])
	})

	it('is kept under a key no other pane uses', () => {
		const first = pane()
		const second = pane()
		first.press('project')
		second.press('project')
		expect(first.ahead.shownIn('old')).not.toBe(second.ahead.shownIn('old'))
	})

	it('puts them before what the chat box had named, not inside it', () => {
		const p = pane()
		const press = p.press('project')
		p.type(' and more')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = formatReferenceDraft('half', [{ excerpt: 'a passage', quote: true } as never])
		p.ahead.arrive('chat')
		const read = readReferenceDraft(p.drafts.chat as string)
		expect(read.text).toBe('half and more')
		expect(read.references).toMatchObject([{ excerpt: 'a passage' }])
	})
})

describe('a key pressed after the words changed hands and before the box was drawn again', () => {
	const landed = () => {
		const p = pane()
		const press = p.press('project')
		p.type('l')
		const key = p.ahead.shownIn('old') as string
		p.ahead.heading(press, 'chat')
		p.drafts.chat = 'kept '
		p.ahead.arrive('chat')
		return { p, key }
	}

	it('goes with them', () => {
		const { p, key } = landed()
		expect(p.ahead.late(key, 'la')).toBe(true)
		expect(p.drafts.chat).toBe('kept la')
		expect(p.drafts.old).toBe('kept here')
	})

	it('goes there also when it is the first', () => {
		const p = pane()
		const press = p.press('project')
		const key = p.ahead.shownIn('old') as string
		p.ahead.heading(press, 'chat')
		p.drafts.chat = 'kept '
		p.ahead.arrive('chat')
		expect(p.drafts.chat).toBe('kept ')
		expect(p.ahead.late(key, 'f')).toBe(true)
		expect(p.drafts.chat).toBe('kept f')
		p.ahead.drawn()
		expect(p.ahead.late(key, 'fo')).toBe(false)
	})

	it('can finish a command the person began', () => {
		const p = pane()
		const press = p.press('project')
		p.type('/compac')
		const key = p.ahead.shownIn('old') as string
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		const typed = { kind: 'typed', start: 7 } as const
		p.ahead.late(key, '/compact', typed)
		expect(p.edits).toEqual([['chat', '/compact', typed, 0]])
	})

	it('says where what was pasted among them stands in the chat, also when it comes late', () => {
		const p = pane()
		const press = p.press('project')
		p.type('typed ahead')
		const key = p.ahead.shownIn('old') as string
		p.ahead.heading(press, 'chat')
		p.drafts.chat = 'held '
		p.ahead.arrive('chat')
		// Asked while both boxes still hold what they held.
		expect(p.pasted).toEqual([['typed ahead', 'chat', 'held ', 'held typed ahead']])
		p.ahead.late(key, 'typed ahead and on')
		expect(p.edits).toEqual([['chat', 'held typed ahead and on', undefined, 5]])
	})

	it('sends nothing of the box they were typed in, when it is Enter', () => {
		const { p } = landed()
		expect(p.ahead.enter('current')).toBe(true)
		expect(p.unsent).toEqual([['chat', false]])
		p.ahead.drawn()
		expect(p.ahead.enter('current')).toBe(false)
	})
})

describe('Enter ahead of a box that must not send by itself', () => {
	/** Words typed after a press, Enter, and the chat's box arriving empty. */
	const entered = (words: string, between?: (p: ReturnType<typeof pane>) => void) => {
		const p = pane()
		const press = p.press('project')
		p.type(words)
		between?.(p)
		p.ahead.enter('current')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		return p
	}

	it('sends nothing once files were put in while the words waited', () => {
		const p = pane()
		const press = p.press('project')
		p.type('look at this file')
		p.ahead.enter('current')
		p.ahead.dropped()
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([['chat', false]])
	})

	it.each([
		['the box they were typed in showed a file', 'old'],
		['the chat holds a file that was not on screen', 'chat'],
	])('sends nothing when %s', (_name, owner) => {
		const p = entered('look at this', (p) => {
			p.files[owner] = 'one'
		})
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([['chat', false]])
		expect(p.drafts.chat).toBe('look at this')
	})

	it('keeps a "!" line, and one the box holds as a command, in the chat box', () => {
		expect(entered('!ls').sent).toEqual([])
		const p = entered('ls', (p) => p.commands.add(p.ahead.shownIn('old') as string))
		expect(p.sent).toEqual([])
		expect(p.drafts.chat).toBe('ls')
		expect(p.unsent).toEqual([['chat', false]])
	})

	it('sends a message that only starts with a path', () => {
		expect(entered('/usr/bin is full').sent).toEqual([['chat', '/usr/bin is full', 'current']])
	})
})
