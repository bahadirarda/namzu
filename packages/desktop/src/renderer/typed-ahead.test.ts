import { describe, expect, it } from 'vitest'
import { TypedAhead, type TypedAheadPorts } from './typed-ahead.js'

/** One pane's boxes, as plain values. */
function pane(stored: Record<string, string> = {}) {
	const drafts: Record<string, string | undefined> = { old: 'kept here' }
	const commands = new Set<string>()
	const sent: string[][] = []
	const unsent: [string, boolean][] = []
	const held = new Set<string>(['old', 'chat'])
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
		writable: (owner) => held.has(owner),
		changed: () => {},
		send: (owner, words, delivery) => sent.push([owner, words, delivery]),
		notSent: (owner, left) => unsent.push([owner, left]),
	}
	const ahead = new TypedAhead(() => ports)
	/** What the person types in the box in front. */
	const type = (words: string) => {
		const key = ahead.shownIn(state.front) ?? state.front
		drafts[key] = (drafts[key] ?? '') + words
	}
	return { ahead, drafts, commands, sent, unsent, held, state, type }
}

describe('what is typed ahead of a box', () => {
	it('goes to the chat in one piece and leaves the box it was typed in as it was', () => {
		const p = pane()
		const press = p.ahead.start('project')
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
		const press = p.ahead.start('project')
		p.type(' and more')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = 'half'
		p.ahead.arrive('chat')
		expect(p.drafts.chat).toBe('half and more')
	})

	it('goes on to a newer press from the same box', () => {
		const p = pane()
		const first = p.ahead.start('project')
		p.type('a')
		const second = p.ahead.start('project')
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
		p.ahead.start('project')
		p.type('delete the build')
		p.ahead.enter('current')
		const press = p.ahead.start('second')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([])
		expect(p.unsent).toEqual([['chat', false]])
		expect(p.drafts.chat).toBe('delete the build')
	})

	it('keeps the Enter when the same project is pressed again', () => {
		const p = pane()
		p.ahead.start('project')
		p.type('send me')
		p.ahead.enter('current')
		const press = p.ahead.start('project')
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([['chat', 'send me', 'current']])
	})

	it('goes back to the box it was typed in when the person goes elsewhere', () => {
		const p = pane()
		p.ahead.heading(p.ahead.start('project'), 'chat')
		p.type(' and more')
		p.ahead.leave('third')
		expect(p.drafts.old).toBe('kept here and more')
		expect(p.drafts.chat).toBeUndefined()
	})

	it('stays when the person goes to the very chat it is for', () => {
		const p = pane()
		p.ahead.heading(p.ahead.start('project'), 'chat')
		p.type('a')
		p.ahead.leave('chat')
		expect(p.ahead.shownIn('old')).toBeDefined()
	})

	it('goes to the box in front when the one it was typed in has closed', () => {
		const p = pane()
		const press = p.ahead.start('project')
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
		const press = p.ahead.start('project')
		p.type('!')
		p.ahead.settle(press)
		await Promise.resolve()
		await Promise.resolve()
		expect(p.drafts.old).toBe('from disk!')
	})

	it('sends from the chat what Enter was pressed on', () => {
		const p = pane()
		const press = p.ahead.start('project')
		p.type('send me')
		expect(p.ahead.enter('current')).toBe(true)
		p.ahead.heading(press, 'chat')
		p.drafts.chat = ''
		p.ahead.arrive('chat')
		expect(p.sent).toEqual([['chat', 'send me', 'current']])
	})

	it('sends nothing of a message that was typed on after Enter', () => {
		const p = pane()
		const press = p.ahead.start('project')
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
		const press = p.ahead.start('project')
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
		const press = p.ahead.start('project')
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
		p.ahead.start('project')
		p.type('!')
		p.ahead.enter('queue')
		p.ahead.leave()
		expect(p.unsent).toEqual([['old', true]])
		expect(p.sent).toEqual([])
	})

	it('takes back an Enter that waits for the chat, once, and keeps the words', () => {
		const p = pane()
		const press = p.ahead.start('project')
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
		p.ahead.start('project')
		p.type('delete the build')
		p.ahead.enter('current')
		p.type(' later')
		expect(p.ahead.takeBackEnter()).toBe(false)
	})

	it('takes no Enter for a box that writes its own words', () => {
		const p = pane()
		expect(p.ahead.enter('current')).toBe(false)
		p.ahead.start('project')
		p.state.front = 'third'
		expect(p.ahead.enter('current')).toBe(false)
	})

	it('keeps a command line a command only in a box with no words of its own', () => {
		for (const [kept, command] of [
			['', true],
			['a message', false],
		] as const) {
			const p = pane()
			const press = p.ahead.start('project')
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
