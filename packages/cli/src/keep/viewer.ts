/**
 * The terminal side of a kept conversation: raw bytes and the terminal's size one way, what the
 * program prints the other. However it ends, the terminal is left as it was found.
 */
import { StringDecoder } from 'node:string_decoder'

import { createSuspend, stripSuspendKeys } from '../tui/suspend.js'
import { type Channel, openKept } from './client.js'
import { ModeTracker } from './modes.js'
import { DroppedPaste, type HolderMessage, REPORTS } from './protocol.js'
import type { KeptRecord } from './records.js'

export type ViewOutcome =
	/** The program ended while it was shown. */
	| {
			readonly kind: 'ended'
			readonly code: number
			readonly signal: number
			/** It was asked to end. */
			readonly stopped: boolean
			/** It was ended for being idle, as this terminal arrived. */
			readonly retired: boolean
	  }
	/** The holder let this viewer go; the conversation carries on. */
	| { readonly kind: 'detached' }
	/** The connection broke without a word. */
	| { readonly kind: 'lost' }
	| { readonly kind: 'gone' }
	| { readonly kind: 'silent' }
	| { readonly kind: 'other-version'; readonly cliVersion: string }
	/** This viewer was told to end; the conversation carries on. */
	| { readonly kind: 'signal'; readonly signal: 'SIGHUP' | 'SIGTERM' | 'SIGINT' | 'SIGQUIT' }

export interface ViewerTerminal {
	readonly stdin: NodeJS.ReadStream
	readonly stdout: NodeJS.WriteStream
	/** Called each time the conversation is shown, from when keys reach the program. */
	readonly onReady?: () => void
}

const SIGNALS = ['SIGHUP', 'SIGTERM', 'SIGINT', 'SIGQUIT'] as const
/** Keeps the terminal's own tab title to give back at the end. */
const KEEP_TITLE = '\u001b[22;0t'
const GIVE_TITLE = '\u001b[23;0t'

/** Show the conversation a record names until it ends or this terminal leaves it. */
export function viewKept(record: KeptRecord, terminal: ViewerTerminal): Promise<ViewOutcome> {
	const { stdin, stdout } = terminal
	const modes = new ModeTracker()
	const wasRaw = stdin.isRaw === true

	return new Promise((resolve, reject) => {
		let channel: Channel | undefined
		/** The connection kept while this viewer is suspended, so the holder waits for it. */
		let aside: Channel | undefined
		// A read may end in the middle of a letter.
		const decoder = new StringDecoder('utf8')
		let taken = false
		let finished = false
		/** Set while Ctrl+Z is putting this viewer aside. */
		let leaving = false
		let pasting = false
		let dropped = new DroppedPaste()
		/** False until the holder says keys reach the program: what was typed before is dropped. */
		let ready = false

		const size = () => ({ cols: stdout.columns || 80, rows: stdout.rows || 24 })
		const write = (data: string): void => {
			modes.feed(data)
			stdout.write(data)
		}
		const take = (): void => {
			taken = true
			stdin.setRawMode(true)
			stdin.resume()
			stdout.write(KEEP_TITLE)
		}
		/** Put the terminal back; `below` is how many written rows lie under the cursor. */
		const giveBack = (below: number | null): void => {
			if (!taken) return
			taken = false
			try {
				// The alternate screen gives the cursor back by itself; the main screen is moved past
				// what was drawn under the cursor, so what follows does not overwrite it.
				const past = below === null || modes.onAlternateScreen ? '' : `\r${'\n'.repeat(below + 1)}`
				stdout.write(modes.restore() + GIVE_TITLE + past)
				stdin.setRawMode(wasRaw)
				stdin.pause()
			} catch {
				/* The terminal is gone; there is nothing left to put back. */
			}
		}

		const onExit = () => giveBack(0)
		const onResize = () => channel?.send({ t: 'size', ...size() })
		const onKeys = (chunk: Buffer | string): void => {
			if (leaving || finished) return
			const read = typeof chunk === 'string' ? chunk : decoder.write(chunk)
			const keys = stripSuspendKeys(read, pasting)
			pasting = keys.pasting
			// Until then only the terminal's replies to the program's questions go.
			let text: string
			if (ready) text = dropped.pass(keys.text)
			else {
				// A program that does not answer never gets ready: Ctrl+C is the way out of it.
				if (keys.text.includes('\x03') || keys.text.includes('\x1b[99;5u')) {
					finish({ kind: 'detached' }, 0)
					return
				}
				dropped.drop(keys.text)
				text = keys.text.match(REPORTS)?.join('') ?? ''
			}
			if (text !== '') channel?.send({ t: 'in', d: text })
			if (keys.pressed) {
				leaving = true
				channel?.send({ t: 'away' })
			}
		}
		// A terminal that is gone fails its reads and writes; neither may end the process by itself.
		const onTerminalGone = () => finish({ kind: 'signal', signal: 'SIGHUP' }, null)
		const onSignal = Object.fromEntries(
			SIGNALS.map((signal) => [signal, () => finish({ kind: 'signal', signal }, 0)]),
		)

		const detachListeners = (): void => {
			process.removeListener('exit', onExit)
			for (const signal of SIGNALS) process.removeListener(signal, onSignal[signal] as () => void)
			stdout.removeListener('resize', onResize)
			stdin.removeListener('data', onKeys)
			stdin.removeListener('end', onTerminalGone)
			stdin.removeListener('error', onTerminalGone)
			// The error listener on the output stays: a late failed write must not throw.
		}

		const finish = (outcome: ViewOutcome, below: number | null): void => {
			if (finished) return
			finished = true
			giveBack(below)
			detachListeners()
			channel?.close()
			aside?.close()
			resolve(outcome)
		}

		const suspend = createSuspend({
			leave: () => {},
			say: (line) => {
				stdout.write(`${line}\r\n`)
			},
			// The lines above the screen are still in this terminal from before.
			enter: () => {
				void connect(false).catch(fail)
			},
		})

		const fail = (error: unknown): void => {
			if (finished) return
			finished = true
			giveBack(0)
			detachListeners()
			channel?.close()
			aside?.close()
			reject(error)
		}

		const receive = (message: HolderMessage): void => {
			try {
				if (message.t === 'out') write(message.d)
				// After what already waits in this terminal has been read and dropped.
				else if (message.t === 'ready')
					setImmediate(() => {
						ready = true
						channel?.send({ t: 'seen' })
						terminal.onReady?.()
					})
				else if (message.t === 'screen') {
					// What the terminal already shows is moved into its scrollback, not written over.
					write(`\u001b[9999;1H${'\n'.repeat(size().rows)}\u001b[H`)
					write(message.d)
				} else if (message.t === 'exit')
					finish(
						{
							kind: 'ended',
							code: message.code,
							signal: message.signal,
							stopped: message.stopped === true,
							retired: message.retired === true,
						},
						null,
					)
				else if (message.t === 'bye') {
					if (!leaving) {
						finish({ kind: 'detached' }, message.below)
						return
					}
					giveBack(message.below)
					aside = channel
					channel = undefined
					suspend()
				}
			} catch (error) {
				fail(error)
			}
		}

		const connect = async (history: boolean): Promise<void> => {
			const opened = await openKept(record, { kind: 'view', ...size(), history })
			if (finished) {
				if (opened.kind === 'open') opened.channel.close()
				return
			}
			if (opened.kind !== 'open') {
				finish(opened, null)
				return
			}
			const current = opened.channel
			// Only now that this one is looking.
			aside?.close()
			aside = undefined
			channel = current
			leaving = false
			ready = false
			dropped = new DroppedPaste()
			take()
			current.listen(receive, () => {
				if (channel === current) finish({ kind: 'lost' }, 0)
			})
		}

		process.on('exit', onExit)
		for (const signal of SIGNALS) process.on(signal, onSignal[signal] as () => void)
		stdout.on('resize', onResize)
		stdout.on('error', onTerminalGone)
		stdin.on('data', onKeys)
		stdin.on('end', onTerminalGone)
		stdin.on('error', onTerminalGone)
		// Keys wait in the terminal until there is somewhere to send them.
		stdin.pause()
		connect(true).catch(fail)
	})
}
