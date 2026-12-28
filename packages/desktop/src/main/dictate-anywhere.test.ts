import type { MacDictationPlace, MacDictationTarget } from '@namzu/computer-use'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DictatePillView } from '../shared/dictate-anywhere.js'
import { VOICE_CUE_MS } from '../shared/voice-cue.js'
import {
	DICTATION_ARM_MS,
	DICTATION_BUTTON_NOTE_MS,
	DICTATION_LIMIT_MS,
	DICTATION_NOTES,
	DICTATION_NOTE_MS,
	DICTATION_TAIL_MS,
	DictateAnywhere,
	type DictateAnywhereOptions,
	type OwnDictationField,
	dictatedText,
	dictationParts,
	dictationRefusal,
} from './dictate-anywhere.js'
import { VoiceSession } from './voice-input.js'

const TEXT_EDIT: MacDictationTarget = {
	token: 3,
	accessibility: true,
	field: 'text',
	terminal: false,
	app: 'TextEdit',
	pid: 7,
	windowId: '501',
}
const SAME: MacDictationPlace = {
	accessibility: true,
	same: true,
	field: 'text',
	before: 'm.',
	actionRevision: 9,
}

function setup(
	change: {
		target?: Partial<MacDictationTarget>
		place?: Partial<MacDictationPlace>
		heard?: string[]
		options?: Partial<DictateAnywhereOptions>
		/** The pill's page says nothing of its own when a take ends. */
		silentPage?: boolean
	} = {},
) {
	const views: DictatePillView[] = []
	const copied: string[] = []
	const escapes: (() => void)[] = []
	let held = 0
	const heard = change.heard ?? ['Selam dostum']
	const sessions: {
		push: ReturnType<typeof vi.fn>
		stop: ReturnType<typeof vi.fn>
		say(text: string): void
	}[] = []
	const helper = {
		target: vi.fn(async () => ({ ...TEXT_EDIT, ...change.target })),
		place: vi.fn(async () => ({ ...SAME, ...change.place })),
		personActing: vi.fn(async () => false),
		type: vi.fn(async (request: { text: string }) => ({
			typed: request.text.length,
		})),
		done: vi.fn(async () => {}),
	}
	const options: DictateAnywhereOptions = {
		helper,
		ownPid: 100,
		own: vi.fn(async () => undefined),
		engineReady: vi.fn(async () => true),
		microphoneBusy: vi.fn(() => false),
		openSession: ({ words }) => {
			const session = {
				push: vi.fn(),
				finish: vi.fn(async () => {
					for (const text of heard) words(text)
				}),
				stop: vi.fn(async () => {}),
				say: words,
			}
			sessions.push(session)
			return session
		},
		deniedApps: vi.fn(async () => []),
		copy: vi.fn(async (text: string) => {
			copied.push(text)
		}),
		show: (view) => {
			views.push(view)
			// The page, as it closes its microphone, says that all of the take has been sent.
			const take = dictation.current
			if (view.state === 'writing' && !change.silentPage)
				queueMicrotask(() => dictation.captureEnded(take))
		},
		holdEscape: (pressed) => {
			escapes.push(pressed)
			held++
			return () => held--
		},
		openVoiceSettings: vi.fn(),
		openAccessibilitySettings: vi.fn(),
		microphone: () => undefined,
		...change.options,
	}
	const dictation = new DictateAnywhere(options)
	const settle = () => vi.advanceTimersByTimeAsync(0)
	const press = async () => {
		dictation.press()
		await settle()
	}
	/** The note that is up now, or undefined. */
	const note = () => {
		const view = views.at(-1)
		return view?.state === 'note' ? view.text : undefined
	}
	return {
		dictation,
		helper,
		options,
		views,
		copied,
		sessions,
		press,
		settle,
		note,
		escape: () => escapes.at(-1)?.(),
		escapeHeld: () => held,
	}
}

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

describe('speaking into another app', () => {
	it('takes the end of the last word, which the page sends as it closes its microphone', async () => {
		const run = setup({ silentPage: true })
		await run.press()
		await run.press()
		const rest = new Float32Array(480)
		run.dictation.audio(1, rest)
		expect(run.sessions[0]?.push).toHaveBeenCalledExactlyOnceWith(rest)
		expect(run.helper.type).not.toHaveBeenCalled()
		run.dictation.captureEnded(1)
		await run.settle()
		expect(run.helper.type).toHaveBeenCalledOnce()
		run.dictation.audio(1, rest)
		expect(run.sessions[0]?.push).toHaveBeenCalledOnce()
	})

	it('gives a press up when the helper is slow, and does not listen when it answers late', async () => {
		let answer: (target: MacDictationTarget) => void = () => {}
		const run = setup()
		run.helper.target.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answer = resolve
				}),
		)
		await run.press()
		await vi.advanceTimersByTimeAsync(DICTATION_ARM_MS - 1)
		expect(run.views).toEqual([])
		await vi.advanceTimersByTimeAsync(1)
		expect(run.note()).toBe(DICTATION_NOTES.helper)
		answer(TEXT_EDIT)
		await run.settle()
		expect(run.sessions).toEqual([])
		expect(run.dictation.active).toBe(false)
		// The next press finds it ready.
		await run.press()
		await vi.advanceTimersByTimeAsync(DICTATION_ARM_MS)
		expect(run.dictation.listening).toBe(true)
	})

	it('writes what was heard when the pill page dies, without waiting for it', async () => {
		const run = setup({ silentPage: true })
		await run.press()
		run.dictation.pageGone()
		await run.settle()
		expect(run.helper.type).toHaveBeenCalledOnce()
		expect(run.dictation.active).toBe(false)
		// Also where the take had already ended.
		await run.press()
		await run.press()
		run.dictation.pageGone()
		await run.settle()
		expect(run.helper.type).toHaveBeenCalledTimes(2)
	})

	it('writes what it has when the page cannot say that it is done', async () => {
		const run = setup({ silentPage: true })
		await run.press()
		await run.press()
		run.dictation.captureEnded(7)
		await vi.advanceTimersByTimeAsync(DICTATION_TAIL_MS - 1)
		expect(run.helper.type).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(run.helper.type).toHaveBeenCalledOnce()
	})

	it('types what was said at the caret after the second press, and leaves the clipboard alone', async () => {
		const run = setup()
		await run.press()
		expect(run.views.at(-1)).toEqual({ state: 'listening', take: 1 })
		expect(run.escapeHeld()).toBe(1)
		await run.press()
		expect(run.helper.type).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				windowId: '501',
				pid: 7,
				// The field held "m." before the caret.
				text: ' Selam dostum',
				exclude: [100],
				dictation: 3,
				actionRevision: 9,
			}),
			expect.any(AbortSignal),
		)
		expect(run.copied).toEqual([])
		expect(run.views.at(-1)).toEqual({ state: 'idle' })
		expect(run.escapeHeld()).toBe(0)
		expect(run.dictation.active).toBe(false)
	})

	it('adds no space where the caret does not need one, judged by the characters', async () => {
		for (const [before, said, typed] of [
			['', 'Merhaba', 'Merhaba'],
			['(', 'note', 'note'],
			['中', '文', '文'],
			['a ', 'b', 'b'],
			['a', 'b', ' b'],
		] as const) {
			const run = setup({ place: { before }, heard: [said] })
			await run.press()
			await run.press()
			expect(run.helper.type.mock.calls[0]?.[0]).toMatchObject({ text: typed })
		}
	})

	it('presses neither Return nor Tab: line breaks and controls become spaces', async () => {
		const run = setup({
			place: { before: '' },
			heard: ['one\ntwo\tthree\u2028four'],
		})
		await run.press()
		await run.press()
		expect(run.helper.type.mock.calls[0]?.[0]).toMatchObject({
			text: 'one two three four',
		})
	})

	it('keeps a sentence whole that the message voice would take for noise', async () => {
		const run = setup({
			place: { before: '' },
			options: {
				openSession: ({ words, failed }) => {
					const session = new VoiceSession({
						detector: {
							// Reports no speech of its own; the recognizer's words are what count here.
							async *detect(frames) {
								for await (const _ of frames);
								yield* []
							},
						},
						recognizer: {
							async *transcribe(frames) {
								for await (const _ of frames);
								yield {
									type: 'final_transcript',
									text: 'izlediğiniz için teşekkürler',
									timestampMs: 0,
								}
							},
						},
						onPhase: () => {},
						onUtterance: () => {},
						onWords: words,
						onFailure: failed,
					})
					session.start()
					return session
				},
			},
		})
		await run.press()
		run.dictation.audio(1, new Float32Array(1_600))
		await run.press()
		expect(run.helper.type.mock.calls[0]?.[0]).toMatchObject({
			text: 'izlediğiniz için teşekkürler',
		})
	})

	it('types nothing and copies nothing after Escape', async () => {
		const run = setup()
		await run.press()
		run.escape()
		await run.settle()
		expect(run.views.at(-1)).toEqual({ state: 'idle' })
		expect(run.sessions[0]?.stop).toHaveBeenCalled()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.copied).toEqual([])
		expect(run.escapeHeld()).toBe(0)
		expect(run.dictation.active).toBe(false)
	})

	it('cancels when the screen locks or the computer sleeps', async () => {
		const run = setup()
		await run.press()
		run.dictation.interrupt()
		await run.settle()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.copied).toEqual([])
		expect(run.views.at(-1)).toEqual({ state: 'idle' })
	})

	it('copies and says so where the place changed meanwhile', async () => {
		const run = setup({ place: { same: false } })
		await run.press()
		await run.press()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.copied).toEqual(['Selam dostum'])
		expect(run.note()).toBe(DICTATION_NOTES.moved)
		await vi.advanceTimersByTimeAsync(DICTATION_NOTE_MS)
		expect(run.views.at(-1)).toEqual({ state: 'idle' })
	})

	it('does not listen in a password field', async () => {
		const run = setup({ target: { field: 'password' } })
		await run.press()
		expect(run.sessions).toHaveLength(0)
		expect(run.views.some((view) => view.state === 'listening')).toBe(false)
		expect(run.note()).toBe(DICTATION_NOTES.password)
		expect(run.escapeHeld()).toBe(0)
	})

	it('does not listen in a field the system would not describe', async () => {
		const run = setup({ options: {} })
		run.helper.target.mockResolvedValueOnce({
			...TEXT_EDIT,
			field: 'unknown',
		} as never)
		await run.press()
		expect(run.sessions).toHaveLength(0)
		expect(run.views.some((view) => view.state === 'listening')).toBe(false)
		expect(run.note()).toBe(DICTATION_NOTES.unknown)
		expect(run.escapeHeld()).toBe(0)
	})

	it('lets go of what the helper watched once the words are typed or copied', async () => {
		for (const change of [{}, { place: { same: false } }] as const) {
			const run = setup(change)
			await run.press()
			expect(run.helper.done).not.toHaveBeenCalled()
			await run.press()
			expect(run.helper.done).toHaveBeenCalledOnce()
		}
		// Also where the helper refuses, and where the take is dropped as its words go out.
		const run = setup()
		run.helper.type.mockImplementationOnce(async () => {
			run.dictation.cancel()
			throw new Error('gone')
		})
		await run.press()
		await run.press()
		expect(run.helper.done).toHaveBeenCalledOnce()
	})

	it('copies instead of typing into a terminal, a terminal in an editor, or a denied or remote app', async () => {
		for (const [change, denied, note] of [
			[{ app: 'Terminal' }, [], DICTATION_NOTES.terminal],
			[{ app: 'iTerm2' }, [], DICTATION_NOTES.terminal],
			[{ app: 'IntelliJ IDEA', file: 'idea' }, [], DICTATION_NOTES.terminal],
			[{ app: 'Code', terminal: true }, [], DICTATION_NOTES.terminal],
			[{ app: 'Ekran Paylaşımı', file: 'Screen Sharing' }, [], DICTATION_NOTES.remote],
			[{ app: 'Microsoft Remote Desktop' }, [], DICTATION_NOTES.remote],
			[{ app: 'Notes' }, ['notes'], DICTATION_NOTES.denied],
		] as const) {
			const run = setup({
				target: change,
				options: { deniedApps: async () => [...denied] },
			})
			await run.press()
			await run.press()
			expect(run.helper.type, change.app).not.toHaveBeenCalled()
			expect(run.copied, change.app).toEqual(['Selam dostum'])
			expect(run.note(), change.app).toBe(note)
		}
	})

	it('types into a browser and into an editor that can tell its terminal apart', async () => {
		for (const [app, editor] of [
			['Google Chrome', false],
			['Code', true],
		] as const) {
			const run = setup({ target: { app } })
			await run.press()
			await run.press()
			const request = run.helper.type.mock.calls[0]?.[0] as {
				editor?: boolean
			}
			expect(request.editor === true, app).toBe(editor)
		}
	})

	it('copies where there is no text field, or the field is not known', async () => {
		const run = setup({ place: { field: 'none' } })
		await run.press()
		await run.press()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.note()).toBe(DICTATION_NOTES.field)
	})

	it('copies where the list of denied apps cannot be read', async () => {
		const run = setup({
			options: {
				deniedApps: async () => {
					throw new Error('unreadable')
				},
			},
		})
		await run.press()
		await run.press()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.note()).toBe(DICTATION_NOTES.untyped)
	})

	it('copies without Accessibility and offers the way to System Settings', async () => {
		const run = setup({ target: { accessibility: false, field: 'none' } })
		await run.press()
		await run.press()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.copied).toEqual(['Selam dostum'])
		expect(run.views.at(-1)).toEqual({
			state: 'note',
			text: DICTATION_NOTES.accessibility,
			settings: true,
		})
		await vi.advanceTimersByTimeAsync(DICTATION_NOTE_MS)
		expect(run.note()).toBe(DICTATION_NOTES.accessibility)
		run.dictation.openSettings()
		expect(run.options.openAccessibilitySettings).toHaveBeenCalledOnce()
		expect(run.views.at(-1)).toEqual({ state: 'idle' })
		await vi.advanceTimersByTimeAsync(DICTATION_BUTTON_NOTE_MS)
	})

	it('waits for the keys of the second press to be up before asking where to type', async () => {
		const run = setup()
		const order: string[] = []
		let acting = 2
		run.helper.personActing.mockImplementation(async () => {
			order.push('acting')
			return acting-- > 0
		})
		run.helper.place.mockImplementation(async () => {
			order.push('place')
			return SAME
		})
		await run.press()
		await run.press()
		await vi.advanceTimersByTimeAsync(200)
		expect(order).toEqual(['acting', 'acting', 'acting', 'place'])
		expect(run.helper.type).toHaveBeenCalledOnce()
	})

	it('copies all of it where typing stopped partway', async () => {
		const run = setup({ place: { before: '' } })
		run.helper.type.mockImplementation(async () => ({ typed: 4 }))
		await run.press()
		await run.press()
		expect(run.copied).toEqual(['Selam dostum'])
		expect(run.note()).toBe(DICTATION_NOTES.partway)
	})

	it('says the place changed where the helper refused before the first character', async () => {
		const run = setup()
		run.helper.type.mockImplementation(async () => {
			throw Object.assign(new Error('refused'), { code: 'visual_input' })
		})
		await run.press()
		await run.press()
		expect(run.note()).toBe(DICTATION_NOTES.moved)
		expect(run.copied).toEqual(['Selam dostum'])
	})

	it('types a long take in parts, the later ones only where the first went', async () => {
		const long = 'a '.repeat(1_500).trim()
		const run = setup({ place: { before: '' }, heard: [long] })
		await run.press()
		await run.press()
		const requests = run.helper.type.mock.calls.map((call) => call[0]) as {
			text: string
			continues?: boolean
			actionRevision?: number
		}[]
		expect(requests.map((request) => request.text).join('')).toBe(long)
		expect(requests.map((request) => request.text.length <= 2_000)).toEqual([true, true])
		expect(requests[0]).toMatchObject({ actionRevision: 9 })
		expect(requests[0]?.continues).toBeUndefined()
		expect(requests[1]).toMatchObject({ continues: true })
		expect(requests[1]?.actionRevision).toBeUndefined()
	})

	it('ends a take after two minutes and keeps what was said', async () => {
		const run = setup()
		await run.press()
		await vi.advanceTimersByTimeAsync(DICTATION_LIMIT_MS)
		expect(run.views.some((view) => view.state === 'writing')).toBe(true)
		expect(run.helper.type).toHaveBeenCalledOnce()
	})

	it('does not start while another voice of Namzu has the microphone', async () => {
		const run = setup({ options: { microphoneBusy: () => true } })
		await run.press()
		expect(run.sessions).toHaveLength(0)
		expect(run.note()).toBe(DICTATION_NOTES.busy)
	})

	it('ends and keeps its words as another voice takes the microphone', async () => {
		const run = setup()
		await run.press()
		run.dictation.yieldMicrophone()
		expect(run.dictation.listening).toBe(false)
		await run.settle()
		expect(run.helper.type).toHaveBeenCalledOnce()
	})

	it('says the model is missing and opens Settings, without downloading anything', async () => {
		const run = setup({ options: { engineReady: async () => false } })
		await run.press()
		expect(run.note()).toBe(DICTATION_NOTES.model)
		expect(run.options.openVoiceSettings).toHaveBeenCalledOnce()
		expect(run.helper.target).not.toHaveBeenCalled()
		expect(run.sessions).toHaveLength(0)
	})

	it('drops a take that is pressed again before it listens', async () => {
		let answer: (target: MacDictationTarget) => void = () => {}
		const run = setup()
		run.helper.target.mockImplementation(
			() =>
				new Promise<MacDictationTarget>((resolve) => {
					answer = resolve
				}),
		)
		await run.press()
		await run.press()
		answer(TEXT_EDIT)
		await run.settle()
		expect(run.sessions).toHaveLength(0)
		expect(run.dictation.active).toBe(false)
	})

	it('takes audio only for the take that listens', async () => {
		const run = setup()
		await run.press()
		run.dictation.audio(2, new Float32Array(1_600))
		run.dictation.audio(1, new Float32Array(1_600))
		expect(run.sessions[0]?.push).toHaveBeenCalledOnce()
		await run.press()
		run.dictation.audio(1, new Float32Array(1_600))
		expect(run.sessions[0]?.push).toHaveBeenCalledOnce()
	})

	it('says the microphone is unavailable when it was lost with nothing heard', async () => {
		const run = setup({ heard: [] })
		await run.press()
		run.dictation.captureFailed(1, 'denied')
		await run.settle()
		expect(run.note()).toBe(DICTATION_NOTES.microphone)
	})

	it('says nothing was heard where nothing was', async () => {
		const run = setup({ heard: [] })
		await run.press()
		await run.press()
		expect(run.note()).toBe(DICTATION_NOTES.silence)
		expect(run.helper.type).not.toHaveBeenCalled()
	})
})

describe('with the clean-up on', () => {
	/** A clean-up the test answers, and what it was asked. */
	function cleanup() {
		const asked: string[] = []
		let answer: (text: string) => void = () => {}
		let signal: AbortSignal | undefined
		return {
			asked,
			reply: (text: string) => answer(text),
			signal: () => signal,
			on: () => (said: string, given: AbortSignal) =>
				new Promise<string>((resolve) => {
					asked.push(said)
					signal = given
					answer = resolve
					given.addEventListener('abort', () => resolve(said))
				}),
		}
	}

	it('types the tidied text, holding Escape only while it is waited for', async () => {
		const tidy = cleanup()
		const run = setup({ options: { cleanup: tidy.on } })
		await run.press()
		await run.press()
		expect(tidy.asked).toEqual(['Selam dostum'])
		expect(run.views.at(-1)).toEqual({ state: 'writing' })
		expect(run.escapeHeld()).toBe(1)
		expect(run.helper.type).not.toHaveBeenCalled()
		tidy.reply('Selam, dostum.')
		await run.settle()
		expect(run.helper.type).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ text: ' Selam, dostum.' }),
			expect.anything(),
		)
		expect(run.escapeHeld()).toBe(0)
		expect(run.views.at(-1)).toEqual({ state: 'idle' })
	})

	it('types the words as said after Escape', async () => {
		const tidy = cleanup()
		const run = setup({ options: { cleanup: tidy.on } })
		await run.press()
		await run.press()
		run.escape()
		await run.settle()
		expect(run.helper.type).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ text: ' Selam dostum' }),
			expect.anything(),
		)
		expect(run.escapeHeld()).toBe(0)
	})

	it('types nothing where the take is dropped while it waits', async () => {
		const tidy = cleanup()
		const run = setup({ options: { cleanup: tidy.on } })
		await run.press()
		await run.press()
		run.dictation.interrupt()
		await run.settle()
		expect(tidy.signal()?.aborted).toBe(true)
		expect(run.helper.place).not.toHaveBeenCalled()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.copied).toEqual([])
		expect(run.escapeHeld()).toBe(0)
	})

	it('copies the tidied text where it cannot be typed', async () => {
		const run = setup({
			place: { same: false },
			options: { cleanup: () => async () => 'Selam, dostum.' },
		})
		await run.press()
		await run.press()
		expect(run.note()).toBe(DICTATION_NOTES.moved)
		expect(run.copied).toEqual(['Selam, dostum.'])
	})

	it('asks for nothing and holds nothing while it is off', async () => {
		const run = setup({ options: { cleanup: () => undefined } })
		await run.press()
		const held = run.escapeHeld()
		await run.press()
		expect(held).toBe(1)
		expect(run.escapeHeld()).toBe(0)
		expect(run.helper.type).toHaveBeenCalledOnce()
	})
})

describe('the sound of the computer while a take listens', () => {
	/** The controller with a helper that can quiet, and what was asked of it in order. */
	function sound(options: Partial<DictateAnywhereOptions> = {}) {
		const said: string[] = []
		let restored = () => {}
		const run = setup({
			options: {
				muteSound: () => true,
				sounds: () => true,
				endSound: () => said.push('end sound'),
				...options,
			},
		})
		const helper = Object.assign(run.helper, {
			quietSound: vi.fn(async (_signal?: AbortSignal) => {
				said.push('mute')
			}),
			restoreSound: vi.fn(
				() =>
					new Promise<void>((resolve) => {
						said.push('restore')
						restored = () => {
							said.push('restored')
							resolve()
						}
					}),
			),
		})
		const open = async () => {
			await run.press()
			run.dictation.captureOpened(run.dictation.current)
		}
		return { ...run, helper, said, open, restore: () => restored() }
	}

	it('mutes once the start sound is over, and has the sound back before the end sound', async () => {
		const run = sound()
		await run.open()
		expect(run.views.at(-1)).toMatchObject({ state: 'listening', sounds: true })
		await vi.advanceTimersByTimeAsync(VOICE_CUE_MS - 1)
		expect(run.said).toEqual([])
		await vi.advanceTimersByTimeAsync(1)
		expect(run.said).toEqual(['mute'])
		await run.press()
		expect(run.said).toEqual(['mute', 'restore'])
		run.restore()
		await run.settle()
		expect(run.said).toEqual(['mute', 'restore', 'restored', 'end sound'])
		expect(run.helper.type).toHaveBeenCalledOnce()
		expect(run.helper.restoreSound).toHaveBeenCalledOnce()
	})

	it('mutes at once with the sounds off, and plays none', async () => {
		const run = sound({ sounds: () => false })
		await run.open()
		expect(run.said).toEqual(['mute'])
		expect(run.views.at(-1)).not.toHaveProperty('sounds')
		await run.press()
		run.restore()
		await run.settle()
		expect(run.said).toEqual(['mute', 'restore', 'restored'])
	})

	it.each([
		['Escape', (run: ReturnType<typeof sound>) => run.escape()],
		['a lock of the screen', (run: ReturnType<typeof sound>) => run.dictation.interrupt()],
		['the app quitting', (run: ReturnType<typeof sound>) => run.dictation.dispose()],
		['the two minute limit', () => vi.advanceTimersByTimeAsync(DICTATION_LIMIT_MS)],
		['the page dying', (run: ReturnType<typeof sound>) => run.dictation.pageGone()],
	])('puts the sound back after %s', async (_name, end) => {
		const run = sound()
		await run.open()
		await vi.advanceTimersByTimeAsync(VOICE_CUE_MS)
		await end(run)
		expect(run.helper.restoreSound).toHaveBeenCalledOnce()
	})

	it('never mutes a take that ended during the start sound', async () => {
		const run = sound()
		await run.open()
		await run.press()
		await vi.advanceTimersByTimeAsync(VOICE_CUE_MS * 2)
		expect(run.helper.quietSound).not.toHaveBeenCalled()
		expect(run.helper.restoreSound).not.toHaveBeenCalled()
		expect(run.said).toEqual(['end sound'])
	})

	it('touches nothing with the switch off', async () => {
		const run = sound({ muteSound: () => false })
		await run.open()
		await vi.advanceTimersByTimeAsync(VOICE_CUE_MS)
		await run.press()
		expect(run.helper.quietSound).not.toHaveBeenCalled()
		expect(run.helper.restoreSound).not.toHaveBeenCalled()
	})

	it('mutes only for the take that listens, and once', async () => {
		const run = sound({ sounds: () => false })
		await run.press()
		run.dictation.captureOpened(2)
		expect(run.helper.quietSound).not.toHaveBeenCalled()
		run.dictation.captureOpened(1)
		run.dictation.captureOpened(1)
		expect(run.helper.quietSound).toHaveBeenCalledOnce()
		await run.press()
		run.dictation.captureOpened(1)
		expect(run.helper.quietSound).toHaveBeenCalledOnce()
	})

	it('says nothing where the helper cannot, and types all the same', async () => {
		const record = vi.fn()
		const run = sound({ sounds: () => false, record })
		run.helper.quietSound.mockRejectedValue(new Error('unknown_command'))
		run.helper.restoreSound.mockResolvedValue(undefined)
		await run.open()
		await run.press()
		await run.settle()
		expect(run.note()).toBeUndefined()
		expect(run.helper.type).toHaveBeenCalledOnce()
	})
})

describe('speaking into Namzu itself', () => {
	const field = (change: Partial<OwnDictationField> = {}): OwnDictationField => ({
		kind: 'text',
		place: vi.fn(async () => ({ same: true, before: 'a' })),
		insert: vi.fn(async () => {}),
		...change,
	})

	it('inserts the words into the field that had the keyboard', async () => {
		const own = field()
		const run = setup({ options: { own: async () => own } })
		await run.press()
		await run.press()
		expect(own.insert).toHaveBeenCalledExactlyOnceWith(' Selam dostum')
		expect(run.helper.target).not.toHaveBeenCalled()
		expect(run.helper.type).not.toHaveBeenCalled()
		expect(run.copied).toEqual([])
	})

	it('does not listen in a password field, and never types into the terminal panel', async () => {
		const secret = setup({
			options: { own: async () => field({ kind: 'password' }) },
		})
		await secret.press()
		expect(secret.sessions).toHaveLength(0)
		expect(secret.note()).toBe(DICTATION_NOTES.password)

		const terminal = field({ kind: 'terminal' })
		const run = setup({ options: { own: async () => terminal } })
		await run.press()
		await run.press()
		expect(terminal.insert).not.toHaveBeenCalled()
		expect(run.note()).toBe(DICTATION_NOTES.terminal)
		expect(run.copied).toEqual(['Selam dostum'])
	})

	it('copies where another field has the keyboard by then', async () => {
		const own = field({ place: async () => ({ same: false }) })
		const run = setup({ options: { own: async () => own } })
		await run.press()
		await run.press()
		expect(own.insert).not.toHaveBeenCalled()
		expect(run.note()).toBe(DICTATION_NOTES.moved)
	})
})

describe('the words and where they may go', () => {
	it('joins the pieces of a take by the characters that meet', () => {
		expect(dictatedText(['Selam', 'dostum', '.', 'Nasılsın?'])).toBe('Selam dostum. Nasılsın?')
		expect(dictatedText(['中文', '中文'])).toBe('中文中文')
		expect(dictatedText([])).toBe('')
	})

	it('cuts long text between characters', () => {
		const parts = dictationParts('🍊🍊🍊', 3)
		expect(parts).toEqual(['🍊', '🍊', '🍊'])
		expect(dictationParts('e\u0301e\u0301', 3)).toEqual(['e\u0301', 'e\u0301'])
		expect(dictationParts('abcd', 2)).toEqual(['ab', 'cd'])
	})

	it('judges an app by both of its names', () => {
		expect(dictationRefusal({ app: 'TextEdit' }, [])).toBeUndefined()
		expect(dictationRefusal({ app: 'Uçbirim', file: 'Terminal' }, [])).toBe('terminal')
		expect(dictationRefusal({ app: 'Gizli', file: 'Passwords' }, ['passwords'])).toBe('denied')
		expect(dictationRefusal({}, [])).toBe('untyped')
	})
})
