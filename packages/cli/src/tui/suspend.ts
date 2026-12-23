/**
 * Ctrl+Z: put Namzu aside until the shell's `fg`, as any program in a terminal does.
 *
 * The terminal is in raw mode, so the key arrives as input and the kernel sends
 * no signal. It is taken off the stream before anything reads it, so it works on
 * every screen. The modes the screen switched on are switched off, the whole
 * process group is stopped, and on continuing they are switched on again and the
 * screen is drawn again. POSIX only: Windows has no job control.
 */

export const SUSPEND_LINE = 'Namzu is suspended. Run fg to bring it back.'
export const SUSPEND_REFUSED_LINE =
	'Namzu could not be suspended: there is no shell here to bring it back.'

const PASTE_START = '\u001b[200~'
const PASTE_END = '\u001b[201~'
/** The paste markers, and Ctrl+Z as a control byte or in the kitty protocol's form. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are terminal sequences
const TOKEN = /\u001b\[20[01]~|\u001a|\u001b\[122;(\d+)u/gu
/** Caps lock and num lock add to the kitty modifier without changing the key. */
const LOCKS = 64 + 128

/**
 * Take Ctrl+Z out of a chunk of input. A pasted one is text and stays;
 * `pasting` says whether the chunk before ended inside a paste.
 */
export function stripSuspendKeys(
	chunk: string,
	pasting: boolean,
): { readonly text: string; readonly pressed: boolean; readonly pasting: boolean } {
	let inPaste = pasting
	let pressed = false
	const text = chunk.replace(TOKEN, (token, modifier: string | undefined) => {
		if (token === PASTE_START) inPaste = true
		else if (token === PASTE_END) inPaste = false
		// 1 plus the modifier bits; 4 is Ctrl, and it has to be the only one.
		else if (!inPaste && (modifier === undefined || ((Number(modifier) - 1) & ~LOCKS) === 4)) {
			pressed = true
			return ''
		}
		return token
	})
	return { text, pressed, pasting: inPaste }
}

/**
 * Call `onSuspend` when Ctrl+Z is read from `stdin`, unless `bypass` says
 * another screen has the keyboard. Returns the function that undoes it.
 */
export function installSuspendKey(
	stdin: { read: (...args: never[]) => unknown },
	onSuspend: () => void,
	bypass: () => boolean = () => false,
): () => void {
	const originalRead = stdin.read
	let pasting = false
	stdin.read = function patchedRead(this: unknown, ...args: never[]): unknown {
		const chunk = originalRead.apply(this, args)
		if (typeof chunk !== 'string' || bypass()) return chunk
		const stripped = stripSuspendKeys(chunk, pasting)
		pasting = stripped.pasting
		// After the keys read with it have been handled.
		if (stripped.pressed) setImmediate(onSuspend)
		return stripped.text
	}
	return () => {
		stdin.read = originalRead
	}
}

/** How long after the stop signal a process that was never stopped is taken to be one that cannot be. */
const NOT_STOPPED_MS = 300

export interface SuspendSteps {
	/** Hand the terminal back to the shell. */
	leave(): void
	/** Take it again and draw the screen. */
	enter(): void
	/** Say a line on the handed-back terminal. */
	say(line: string): void
}

/**
 * Stop the process group and take the terminal again once it continues. A group
 * no shell watches over cannot be stopped (the system drops the signal), so a
 * process that was not continued within a moment says so and carries on.
 */
export function createSuspend(
	steps: SuspendSteps,
	signals: Pick<NodeJS.Process, 'once' | 'off' | 'kill'> = process,
): () => void {
	let away = false
	return () => {
		if (away) return
		away = true
		let timer: ReturnType<typeof setTimeout> | undefined
		const back = (): void => {
			if (!away) return
			away = false
			clearTimeout(timer)
			signals.off('SIGCONT', back)
			steps.enter()
		}
		steps.leave()
		steps.say(SUSPEND_LINE)
		signals.once('SIGCONT', back)
		signals.kill(0, 'SIGTSTP')
		// Timers do not run while stopped. A second, short one lets a pending
		// SIGCONT be delivered first after a real stop.
		timer = setTimeout(() => {
			timer = setTimeout(() => {
				if (!away) return
				steps.say(SUSPEND_REFUSED_LINE)
				back()
			}, 50)
		}, NOT_STOPPED_MS)
	}
}
