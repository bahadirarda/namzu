import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyThread } from '../shared/projection.js'
import { type SendRecord, recordSent } from './outgoing-message.js'
import {
	createTranscriptEntryMotion,
	createTranscriptPhaseMotion,
	livePhaseLabel,
	sentMessageFrames,
	turnActivityLabel,
} from './transcript-motion.js'

class Effect {
	id = ''
	cancel = vi.fn()
	private listeners: (() => void)[] = []
	constructor(
		readonly frames: Keyframe[],
		readonly options: KeyframeAnimationOptions,
	) {}
	addEventListener(_event: string, listener: () => void) {
		this.listeners.push(listener)
	}
	finish() {
		for (const listener of this.listeners) listener()
	}
}

function fixture() {
	const effects: { node: Element; effect: Effect }[] = []
	const listeners = new Set<() => void>()
	const media = {
		matches: false,
		addEventListener: (_: string, fn: () => void) => listeners.add(fn),
		removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
	}
	let history = 'authoritative'
	/** The action row of the last reply, once one is drawn. */
	let footer: object | undefined
	let paintedHeight: number | undefined
	const style = (): Record<string, string | ((property: string) => void)> => {
		const value: Record<string, string | ((property: string) => void)> = {}
		value.removeProperty = (property) => {
			delete value[property.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())]
		}
		return value
	}
	class Node {
		style = style()
		dataset: Record<string, string> = {}
		attributes: Record<string, string> = {}
		textContent = ''
		paintOpacity = '1'
		parentElement: Node | null = null
		children: Node[] = []
		scrollHeight = 52
		ownerDocument = {
			defaultView: {
				matchMedia: () => media,
				getComputedStyle: (node: Node) => ({
					opacity: node.paintOpacity,
					paddingTop: '12px',
					paddingBottom: '20px',
					getPropertyValue: () => '',
				}),
			},
		}
		animate = vi.fn((frames: Keyframe[], options: KeyframeAnimationOptions) => {
			const effect = new Effect(frames, options)
			effects.push({ node: this as unknown as Element, effect })
			return effect
		})
		setAttribute(name: string, value: string) {
			this.attributes[name] = value
		}
		closest(selector?: string): unknown {
			if (selector === '.reply-column') return column
			return {
				dataset: { historyState: history },
				querySelectorAll: () => (footer ? [{ querySelectorAll: () => [footer] }] : []),
			}
		}
		querySelector() {
			return text
		}
		querySelectorAll(selector: string) {
			// Only rows are asked for as children; nothing here holds fading words or what follows them.
			return selector.startsWith('[data-transcript-entry') ? this.children : []
		}
		getBoundingClientRect() {
			return {
				height:
					this.style.display === 'none'
						? 0
						: (paintedHeight ?? Number.parseFloat(String(this.style.height ?? '52'))),
			}
		}
		cloneNode() {
			const clone = new Node()
			clone.textContent = this.textContent
			return clone
		}
		append(node: Node) {
			node.parentElement = this
			this.children.push(node)
		}
		remove() {
			if (this.parentElement)
				this.parentElement.children = this.parentElement.children.filter((child) => child !== this)
		}
	}
	const root = new Node()
	const text = new Node()
	root.append(text)
	/** The whole of one reply, which its rows stand in; drawn only for a test that asks. */
	let column: Node | undefined
	return {
		root: root as unknown as HTMLElement,
		text,
		reply() {
			column = new Node()
			return column
		},
		effects,
		media,
		row(key: string) {
			const row = new Node()
			row.dataset.transcriptEntryKey = key
			root.append(row)
			return row
		},
		history(value: string) {
			history = value
		},
		footer() {
			footer = {}
		},
		paint(height: number, opacity = '1') {
			paintedHeight = height
			root.paintOpacity = opacity
		},
		clearPaint() {
			paintedHeight = undefined
			root.paintOpacity = '1'
		},
		reduce() {
			media.matches = true
			for (const listener of listeners) listener()
		},
	}
}

function historyThread() {
	const thread = emptyThread()
	thread.turn = 1
	thread.messages = [
		{ role: 'user', text: 'Saved prompt' },
		{ role: 'assistant', text: 'Saved answer' },
	]
	thread.timeline = [
		{ kind: 'message', index: 0, turn: 1 },
		{ kind: 'message', index: 1, turn: 1 },
	]
	return thread
}

describe('normal transcript entry provenance', () => {
	it('baselines mounted and restored running history, then animates a new live entry only once', () => {
		const f = fixture()
		const controller = createTranscriptEntryMotion(f.root)
		const thread = historyThread()
		f.row('message-0')
		f.row('message-1')
		controller.update(emptyThread(), false)
		thread.running = true
		controller.update(thread, false)
		controller.update(thread, true)
		expect(f.effects).toEqual([])
		const added = f.row('message-2')
		thread.messages.push({ role: 'assistant', text: 'New chunk' })
		thread.timeline.push({ kind: 'message', index: 2, turn: 1 })
		controller.update(thread, true)
		expect(added.animate).toHaveBeenCalledOnce()
		expect(f.effects[0]?.effect.options.duration).toBe(120)
		expect(f.effects[0]?.effect.frames).toEqual([{ opacity: 0.65 }, { opacity: 1 }])
		thread.messages[2].text += ' continued'
		controller.update(thread, true)
		expect(added.animate).toHaveBeenCalledOnce()
		controller.dispose()
		expect(f.effects[0]?.effect.cancel).toHaveBeenCalledOnce()
	})

	it('does not animate idle history replacements or a loading-to-authoritative hydration', () => {
		const f = fixture()
		const controller = createTranscriptEntryMotion(f.root)
		controller.update(emptyThread())
		f.row('message-0')
		f.row('message-1')
		const thread = historyThread()
		controller.update(thread)
		expect(f.effects).toEqual([])
		f.history('loading')
		controller.update(emptyThread())
		f.history('authoritative')
		thread.running = true
		controller.update(thread)
		expect(f.effects).toEqual([])
	})

	it('cancels admitted effects immediately when reduced motion or restoration begins', () => {
		const f = fixture()
		const controller = createTranscriptEntryMotion(f.root)
		const thread = historyThread()
		thread.running = true
		controller.update(thread)
		f.row('message-2')
		thread.messages.push({ role: 'assistant', text: 'Fresh' })
		thread.timeline.push({ kind: 'message', index: 2, turn: 1 })
		controller.update(thread)
		f.reduce()
		expect(f.effects[0]?.effect.cancel).toHaveBeenCalledOnce()
		controller.update(thread, false)
		expect(f.effects).toHaveLength(1)
	})
})

describe('a running reply’s first words', () => {
	/** A conversation on screen whose turn has a question and nothing answered yet. */
	function asked() {
		const f = fixture()
		const column = { animate: vi.fn((_frames: Keyframe[]) => new Effect([], {})) }
		const controller = createTranscriptEntryMotion(f.root)
		const thread = historyThread()
		f.row('message-0')
		f.row('message-1')
		controller.update(emptyThread(), false)
		thread.turn = 2
		thread.running = true
		thread.messages.push({ role: 'user', text: 'And now?' })
		thread.timeline.push({ kind: 'message', index: 2, turn: 2 })
		f.row('message-2')
		controller.update(thread)
		/** The reply draws one more row in its column. */
		const reply = (text: string) => {
			const index = thread.messages.length
			const row = f.row(`message-${index}`)
			const closest = row.closest
			row.closest = ((selector?: string) =>
				selector === '.reply-column' ? column : closest.call(row)) as typeof row.closest
			thread.messages.push({ role: 'assistant', text })
			thread.timeline.push({ kind: 'message', index, turn: 2 })
			controller.update(thread)
		}
		return { f, column, controller, thread, reply }
	}

	it('take the reply up into place once in the turn', () => {
		const { column, reply } = asked()
		expect(column.animate).not.toHaveBeenCalled()
		reply('Here it comes.')
		expect(column.animate).toHaveBeenCalledOnce()
		expect(column.animate.mock.calls[0]?.[0]).toEqual([
			{ transform: 'translateY(10px)' },
			{ transform: 'none' },
		])
		reply('And more of it.')
		expect(column.animate).toHaveBeenCalledOnce()
	})

	it('stay where they are with reduced motion', () => {
		const { f, column, reply } = asked()
		f.reduce()
		reply('Here it comes.')
		expect(column.animate).not.toHaveBeenCalled()
	})

	it('are not played again for a reply that has ended', () => {
		const { column, controller, thread, reply } = asked()
		thread.running = false
		controller.update(thread)
		reply('Read back later.')
		expect(column.animate).not.toHaveBeenCalled()
	})
})

describe('phase transition interruption', () => {
	it('keeps one readable label and resumes interrupted changes without darkening the text', () => {
		const f = fixture()
		const controller = createTranscriptPhaseMotion(f.root)
		f.text.textContent = 'Working'
		controller.update('Working')
		expect(f.effects).toEqual([])
		f.text.textContent = 'Thinking'
		controller.update('Thinking')
		expect(f.effects.map(({ effect }) => effect.id)).toEqual(['namzu-transcript-phase-in'])
		expect(f.effects[0]?.effect.options.duration).toBe(120)
		expect(f.effects[0]?.effect.frames[0]).toEqual({ opacity: 0.65 })
		expect((f.root as unknown as { children: unknown[] }).children).toHaveLength(1)
		f.text.paintOpacity = '0.8'
		f.text.textContent = 'Working'
		controller.update('Working')
		expect(f.effects[1]?.effect.frames[0]).toEqual({ opacity: 0.8 })
		const count = f.effects.length
		controller.update('Working')
		expect(f.effects).toHaveLength(count)
		f.reduce()
		expect((f.root as unknown as { children: unknown[] }).children).toHaveLength(1)
	})

	it('raises the new words of a live line from below', () => {
		const f = fixture()
		const controller = createTranscriptPhaseMotion(f.root)
		f.text.textContent = 'Reading a file'
		controller.update('Reading a file', true, true)
		f.text.textContent = 'Running a command'
		controller.update('Running a command', true, true)
		expect(f.effects[0]?.effect.options.duration).toBe(150)
		expect(f.effects[0]?.effect.frames[0]).toEqual({ opacity: 0, transform: 'translateY(3px)' })
	})

	it('leaves at once when the reply action row takes its place', () => {
		for (const takesOver of [false, true]) {
			const f = fixture()
			const controller = createTranscriptPhaseMotion(f.root, true)
			controller.update('Working')
			f.text.textContent = 'Working'
			controller.update('Working')
			if (takesOver) f.footer()
			f.text.textContent = ''
			controller.update(undefined)
			expect(f.effects.map(({ effect }) => effect.id)).toEqual(
				takesOver ? [] : ['namzu-transcript-status-frame'],
			)
		}
	})

	// The working row appears at once and leaving closes only the room it took.
	it('closes its room as it leaves, shows again at once, and ignores the cancelled exit', () => {
		const f = fixture()
		const controller = createTranscriptPhaseMotion(f.root, true)
		f.text.textContent = 'Working'
		controller.update('Working')
		expect(f.effects).toEqual([])
		controller.update(undefined)
		const exit = f.effects[0]?.effect
		expect(exit?.id).toBe('namzu-transcript-status-frame')
		expect(exit?.options.duration).toBe(260)
		// What it said is gone at once; only the room closes.
		expect(f.root.style.opacity).toBe('0')
		f.paint(26, '0.5')
		f.text.textContent = 'Thinking'
		controller.update('Thinking')
		expect(exit?.cancel).toHaveBeenCalledOnce()
		expect(f.effects).toHaveLength(1)
		expect(f.root.style.opacity).toBeUndefined()
		expect(f.root.style.height).toBeUndefined()
		exit?.finish()
		expect(f.root.style.display).toBeUndefined()
		f.clearPaint()
		controller.update(undefined)
		f.effects[1]?.effect.finish()
		expect(f.root.style.display).toBe('none')
	})
})

describe('truthful turn labels', () => {
	it('keeps live phase separate from the work header and preserves settled duration and outcome', () => {
		const thread = emptyThread()
		thread.turn = 1
		thread.running = true
		// Words only for a named cause; the live line says "Working" by itself.
		expect(livePhaseLabel(thread)).toBeUndefined()
		thread.activeReasoningId = 'r'
		thread.reasoning.r = { text: '', status: 'pending', turn: 1 }
		expect(livePhaseLabel(thread)).toBe('Thinking')
		expect(turnActivityLabel(thread, 1)).toBe('Working')
		thread.permissions = [{ id: 'review', sessionId: 's', projectId: 'p', calls: [] }]
		expect(livePhaseLabel(thread)).toBe('Waiting for you')
		expect(turnActivityLabel(thread, 1)).toBe('Working')
		thread.running = false
		thread.turns[1] = {
			startedAt: 1000,
			endedAt: 66000,
			stopReason: 'end_turn',
		}
		expect(turnActivityLabel(thread, 1)).toBe('Worked for 1m 5s')
		thread.turns[1].stopReason = 'cancelled'
		expect(turnActivityLabel(thread, 1)).toBe('Stopped · 1m 5s')
		thread.turns[1].reason = 'paused'
		expect(turnActivityLabel(thread, 1)).toBe('Paused · 1m 5s')
		// Paused for the person (a sign-in): the turn waits for them, it is not just paused.
		thread.handoff = {
			turnId: 't1',
			checkpointId: 'c1',
			reason: 'Sign in to example.test',
			tool: 'browser',
		}
		expect(turnActivityLabel(thread, 1)).toBe('Waiting for you · 1m 5s')
		thread.handoff = undefined
		thread.turns[1].reason = 'structured_output_failed'
		expect(turnActivityLabel(thread, 1)).toBe('Work incomplete · 1m 5s')
		thread.turns[1].reason = undefined
		thread.turns[1].stopReason = 'end_turn'
		thread.error = 'Reported provider error'
		expect(turnActivityLabel(thread, 1)).toBe('Work incomplete · 1m 5s')
		expect(livePhaseLabel(thread)).toBeUndefined()
	})
})

it('uses a successful configured stop condition but leaves unknown restored work unclassified', () => {
	const thread = historyThread()
	expect(turnActivityLabel(thread, 1)).toBe('Work details')
	thread.turns[1] = { stopReason: 'end_turn', reason: 'stop_condition' }
	expect(turnActivityLabel(thread, 1)).toBe('Worked')
	thread.turns[1] = { stopReason: 'cancelled', reason: 'aborted' }
	expect(turnActivityLabel(thread, 1)).toBe('Stopped')
})

it('uses a recorded duration without inventing historical host clocks or an outcome', () => {
	const thread = historyThread()
	thread.turns[1] = { recordedDurationMs: 8_400 }
	expect(turnActivityLabel(thread, 1)).toBe('Work details · 8s')
	thread.turns[1].reason = 'stop_condition'
	expect(turnActivityLabel(thread, 1)).toBe('Worked for 8s')
	expect(thread.turns[1].startedAt).toBeUndefined()
	expect(thread.turns[1].endedAt).toBeUndefined()
	thread.turns[1].recordedDurationMs = Number.NaN
	expect(turnActivityLabel(thread, 1)).toBe('Worked')
	thread.turns[1].recordedDurationMs = -1
	expect(turnActivityLabel(thread, 1)).toBe('Worked')
	thread.turns[1] = { startedAt: 100, endedAt: 2100, recordedDurationMs: 8400, reason: 'aborted' }
	expect(turnActivityLabel(thread, 1)).toBe('Stopped · 2s')
})

it('does not claim a duration for work that took under a second', () => {
	const thread = historyThread()
	thread.turns[1] = { recordedDurationMs: 400, reason: 'end_turn' }
	expect(turnActivityLabel(thread, 1)).toBe('Worked')
	thread.turns[1] = { recordedDurationMs: 1_000, reason: 'end_turn' }
	expect(turnActivityLabel(thread, 1)).toBe('Worked for 1s')
})

describe('a sent message', () => {
	// A message settles in only within two seconds of its send, so the clock stands still.
	beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
	afterEach(() => vi.useRealTimers())

	/** What Enter leaves behind, and the message the transcript then draws for it. */
	function live() {
		const f = fixture()
		const record: SendRecord = new Map()
		const controller = createTranscriptEntryMotion(f.root, record)
		const thread = historyThread()
		controller.update(thread)
		thread.running = true
		controller.update(thread)
		const send = (id: string, text: string) => {
			recordSent(id, Date.now(), {}, record)
			thread.messages.push({ role: 'user', text, messageId: `live:${id}` })
			thread.timeline.push({ kind: 'message', index: thread.messages.length - 1, turn: 2 })
			thread.turn = 2
		}
		return { f, controller, thread, record, send }
	}

	it("settles in with the overshoot ease, and only the person's own sent message does", () => {
		const { f, controller, thread, send } = live()
		const sent = f.row('message-2')
		const reply = f.row('message-3')
		send('q', 'Next question')
		thread.messages.push({ role: 'assistant', text: 'Answer' })
		thread.timeline.push({ kind: 'message', index: 3, turn: 2 })
		controller.update(thread)
		const [popped, faded] = f.effects
		expect(sent.animate).toHaveBeenCalledWith(sentMessageFrames, expect.anything())
		expect(popped?.effect.options.duration).toBe(450)
		expect(popped?.effect.options.easing).toBe('cubic-bezier(0.34, 1.3, 0.64, 1)')
		expect(popped?.effect.id).toBe('namzu-transcript-sent')
		// It is solid from the first frame: it is already there, it only settles.
		expect(sentMessageFrames[0]).toMatchObject({ transform: 'scale(0.92) translateY(6px)' })
		expect(sentMessageFrames.some((frame) => 'opacity' in frame)).toBe(false)
		// The reply keeps the plain fade.
		expect(reply.animate).toHaveBeenCalledOnce()
		expect(faded?.effect.frames).toEqual([{ opacity: 0.65 }, { opacity: 1 }])
		expect(faded?.effect.options.duration).toBe(120)
		// Once: a redraw replays nothing.
		controller.update(thread)
		expect(f.effects).toHaveLength(2)
	})

	it('draws a message of the person this window did not send with no movement at all', () => {
		const { f, controller, thread } = live()
		f.row('message-2')
		thread.messages.push({ role: 'user', text: 'From elsewhere', messageId: 'live:other' })
		thread.timeline.push({ kind: 'message', index: 2, turn: 2 })
		thread.turn = 2
		controller.update(thread)
		expect(f.effects).toEqual([])
	})

	it('takes the movement up where it was on the page that takes over, and not after its time', () => {
		vi.useFakeTimers()
		const first = live()
		first.f.row('message-2')
		first.send('q', 'Hello')
		first.controller.update(first.thread)
		vi.advanceTimersByTime(100)
		const next = fixture()
		const row = next.row('message-2')
		createTranscriptEntryMotion(next.root, first.record).update(first.thread)
		expect(row.animate).toHaveBeenCalledOnce()
		expect((next.effects[0]?.effect as unknown as { currentTime: number }).currentTime).toBe(100)
		vi.advanceTimersByTime(450)
		const later = fixture()
		const late = later.row('message-2')
		createTranscriptEntryMotion(later.root, first.record).update(first.thread)
		expect(late.animate).not.toHaveBeenCalled()
	})

	it('never pops a restored history, a tab restore or a hydration', () => {
		const f = fixture()
		const controller = createTranscriptEntryMotion(f.root, new Map())
		f.row('message-0')
		f.row('message-1')
		controller.update(emptyThread())
		f.history('loading')
		controller.update(historyThread())
		f.history('authoritative')
		controller.update(historyThread())
		expect(f.effects).toEqual([])
	})

	it('does not pop under reduced motion', () => {
		const { f, controller, thread, send } = live()
		f.reduce()
		f.row('message-2')
		send('q', 'Quiet')
		controller.update(thread)
		expect(f.effects).toEqual([])
	})

	it('lets go of the animation when it finishes, on the clock and not before', () => {
		vi.useFakeTimers()
		const { f, controller, thread, send } = live()
		f.row('message-2')
		send('q', 'Hello')
		controller.update(thread)
		const effect = f.effects[0]?.effect
		setTimeout(() => effect?.finish(), 450)
		vi.advanceTimersByTime(449)
		controller.dispose()
		expect(effect?.cancel).toHaveBeenCalledOnce()

		const again = live()
		again.f.row('message-2')
		again.send('q', 'Hello')
		again.controller.update(again.thread)
		const second = again.f.effects[0]?.effect
		setTimeout(() => second?.finish(), 450)
		vi.advanceTimersByTime(450)
		again.controller.dispose()
		expect(second?.cancel).not.toHaveBeenCalled()
	})
})

describe('a reply being written', () => {
	/** A conversation on screen, then a message and what the reply draws for it, one at a time. */
	function replying(running = true) {
		const f = fixture()
		const controller = createTranscriptEntryMotion(f.root, new Map())
		const thread = historyThread()
		f.row('message-0')
		f.row('message-1')
		controller.update(thread)
		thread.turn = 2
		thread.running = running
		const column = f.reply()
		const draw = (role: 'user' | 'assistant', text: string) => {
			const index = thread.messages.push({ role, text }) - 1
			thread.timeline.push({ kind: 'message', index, turn: 2 })
			f.row(`message-${index}`)
			controller.update(thread)
		}
		const rises = () =>
			f.effects
				.filter(({ effect }) => effect.id === 'namzu-transcript-rise')
				.map(({ node }) => node)
		return { f, column, draw, rises }
	}

	it('comes up into place with the first thing it draws, once', () => {
		const { column, draw, rises } = replying()
		draw('user', 'Next')
		expect(rises()).toEqual([])
		draw('assistant', 'First words')
		draw('assistant', 'More words')
		expect(rises()).toEqual([column])
	})

	it('stands where it is in a history read back and under reduced motion', () => {
		const read = replying(false)
		read.draw('user', 'Next')
		read.draw('assistant', 'Saved words')
		expect(read.rises()).toEqual([])

		const quiet = replying()
		quiet.f.reduce()
		quiet.draw('user', 'Next')
		quiet.draw('assistant', 'First words')
		expect(quiet.rises()).toEqual([])
	})
})
