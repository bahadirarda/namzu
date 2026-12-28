import { A11yError } from '../a11y/interface.js'
import {
	type DictationHelper,
	type DictationPlace,
	type DictationTarget,
	soundInTurn,
} from '../dictation.js'
import type { NativeWinProcessOptions } from './process.js'
import type { NativeHoldKey, NativeTypeStop } from './protocol.js'
import { type NativeHelper, shareNativeProcess } from './shared.js'

/**
 * Speaking into any app on Windows, through the native helper: which field has
 * the keyboard, typing the words there, and the one key held to speak.
 *
 * The person's keyboard is counted (never read) only from the moment their
 * words are about to be typed until they are dealt with. The held key is
 * watched only while {@link watchWindowsHoldKey} is.
 */

/**
 * A helper process apart from the one screen control uses: letting go of what
 * was counted for some words must never end screen control's own watch for a
 * person at the keyboard.
 */
const own = (options: NativeWinProcessOptions): NativeHelper =>
	shareNativeProcess(options, 'dictation')

const REQUEST_MS = 3_000
/** A field of a page that was never asked about takes a moment to be described. */
const TARGET_MS = 5_000
/** How long one `hold.wait` waits at the helper before it is asked again. */
const HOLD_WAIT_MS = 20_000

/** The keys a person can hold to speak on Windows. */
export const WINDOWS_HOLD_KEYS = ['right-control', 'right-shift'] as const

export type WindowsHoldKey = (typeof WINDOWS_HOLD_KEYS)[number] & NativeHoldKey

/** What a stop before the first character is called in the words dictation already knows. */
const STOPPED_AS: Readonly<Record<NativeTypeStop, string>> = {
	window: 'visual_owner',
	control: 'visual_owner',
	input: 'visual_input',
	secure: 'visual_secure',
	terminal: 'visual_terminal',
	elevated: 'visual_event',
	blocked: 'visual_event',
}

async function able(process: NativeHelper, cap: string): Promise<void> {
	if (!(await process.ready())) throw new A11yError('unavailable', 'the native helper is off')
	if (!process.hello?.caps.includes(cap))
		throw new A11yError('unavailable', 'the native Windows helper in use cannot do this')
}

/** `notepad.exe` is judged as `notepad`, as a window list names it. */
const appName = (file: string | undefined): string | undefined => file?.replace(/\.exe$/i, '')

/** Nothing is started until the first question. */
export function createWindowsDictationHelper(options: NativeWinProcessOptions): DictationHelper {
	let held = own(options)
	/** The person's keyboard is being counted. */
	let counting = false
	/** The count as the last place was asked about, which every part of those words is held to. */
	let placed: { readonly token: number; readonly revision: number } | undefined
	/**
	 * The helper to begin something with: one that can no longer start is let go for a new one. What
	 * follows on a place (its token is the process's own) stays with the helper that named it.
	 */
	const current = (): NativeHelper => {
		if (held.isSpent) {
			void held.close()
			held = own(options)
			// What the old one counted and remembered went with it.
			counting = false
			placed = undefined
		}
		return held
	}
	const done = async (): Promise<void> => {
		if (!counting) return
		counting = false
		if (held.isUp) await held.request({ op: 'monitor.stop' }, REQUEST_MS).catch(() => undefined)
	}
	return {
		prepare: () =>
			able(current(), 'dictation').then(
				() => true,
				() => false,
			),
		async target(signal) {
			const helper = current()
			await able(helper, 'dictation')
			const reply = await helper.request({ op: 'dictation.target' }, TARGET_MS, signal)
			const app = appName(reply.processName)
			const file = appName(reply.controlProcessName)
			return {
				token: reply.token,
				// Windows asks no permission for this.
				accessibility: true,
				field: reply.field,
				terminal: reply.terminal,
				...(app ? { app } : {}),
				...(file ? { file } : {}),
				...(reply.processId !== undefined ? { pid: reply.processId } : {}),
				...(reply.windowId !== undefined ? { windowId: reply.windowId } : {}),
			} satisfies DictationTarget
		},
		async place(token, signal) {
			const helper = held
			await able(helper, 'dictation')
			// Counted from before the place is asked about.
			counting = true
			await helper.request({ op: 'monitor.start', hooks: ['input'] }, REQUEST_MS, signal)
			const reply = await helper.request({ op: 'dictation.place', token }, TARGET_MS, signal)
			placed = { token, revision: reply.revision }
			return {
				accessibility: true,
				same: reply.same,
				field: reply.field,
				...(reply.before !== undefined ? { before: reply.before } : {}),
				actionRevision: reply.revision,
			} satisfies DictationPlace
		},
		async personActing(signal) {
			const helper = held
			await able(helper, 'dictation')
			return (await helper.request({ op: 'dictation.person' }, REQUEST_MS, signal)).acting
		},
		async type(request, signal) {
			if (request.exclude.includes(request.pid))
				throw new A11yError('visual_owner', 'this program is not typed into')
			// A key the person pressed between two parts stops the next one too.
			const revision =
				request.actionRevision ??
				(placed?.token === request.dictation ? placed.revision : undefined)
			const reply = await held.request(
				{
					op: 'dictation.type',
					token: request.dictation,
					text: request.text,
					...(revision !== undefined ? { revision } : {}),
					...(request.editor ? { editor: true } : {}),
				},
				// The helper looks at the field again before every few characters.
				10_000 + 20 * request.text.length,
				signal,
			)
			if (reply.stopped && reply.typed === 0)
				throw new A11yError(STOPPED_AS[reply.stopped], `typing stopped: ${reply.stopped}`)
			return reply
		},
		done,
		...soundInTurn(
			async (signal) => {
				const helper = current()
				await able(helper, 'sound')
				// The take can be over by the time a helper has started.
				if (!signal?.aborted) await helper.request({ op: 'sound.quiet' }, REQUEST_MS, signal)
			},
			async () => {
				// A helper that is gone has put the sound back as it went.
				if (held.isUp) await held.request({ op: 'sound.restore' }, REQUEST_MS)
			},
		),
		async close() {
			await done()
			await held.close()
		},
	}
}

/** One watch at a time per helper: what stops an older one is sent before a newer one begins. */
const turns = new Map<string, Promise<unknown>>()

function inTurn(executable: string, run: () => Promise<unknown>): Promise<unknown> {
	const next = (turns.get(executable) ?? Promise.resolve()).then(run, run)
	turns.set(
		executable,
		next.catch(() => undefined),
	)
	return next
}

/**
 * Tells of one key being held, as {@link watchMacHoldKey} does on a Mac. The
 * helper reads that one key, and while it is down whether another key is down
 * too, only until the returned function is called. `down` and `up` are the key
 * itself; `other` says that another key came while it was held. `ended` says
 * that the watch is over without the returned function having been called.
 */
export function watchWindowsHoldKey(
	options: NativeWinProcessOptions & {
		readonly key: WindowsHoldKey
		down(): void
		up(): void
		other(): void
		ended(): void
	},
): () => void {
	const helper = own(options)
	const released = new AbortController()
	const started = inTurn(options.executable, async () => {
		await able(helper, 'hold')
		if (released.signal.aborted) return
		await helper.request({ op: 'hold.start', key: options.key }, REQUEST_MS)
	})
	const follow = async (): Promise<void> => {
		await started
		let after = 0
		while (!released.signal.aborted) {
			const reply = await helper.request(
				{ op: 'hold.wait', after, timeoutMs: HOLD_WAIT_MS },
				HOLD_WAIT_MS,
				released.signal,
			)
			for (const { state } of reply.events) {
				if (released.signal.aborted) return
				if (state === 'down') options.down()
				else if (state === 'up') options.up()
				else options.other()
			}
			after = reply.seq
			if (!reply.watching) return
		}
	}
	void follow()
		.catch(() => undefined)
		.then(() => {
			if (!released.signal.aborted) options.ended()
		})
	return () => {
		if (released.signal.aborted) return
		released.abort()
		void inTurn(options.executable, async () => {
			if (helper.isUp) await helper.request({ op: 'hold.stop' }, REQUEST_MS)
		})
			.catch(() => undefined)
			.then(() => helper.close())
	}
}
