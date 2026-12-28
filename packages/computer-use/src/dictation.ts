/**
 * What speaking into another application asks of the platform, whichever helper
 * answers: the Mac helper ({@link createMacDictationHelper}) or the native
 * Windows one ({@link createWindowsDictationHelper}).
 */

/** The application, window and field that had the keyboard as a person began to speak. */
export interface DictationTarget {
	/** Names this place to the helper. */
	readonly token: number
	/** The system lets the helper read and type. */
	readonly accessibility: boolean
	/**
	 * `password` and `unknown` are never listened in: `unknown` is a field the
	 * system would not describe, which may be a password field.
	 */
	readonly field: 'text' | 'password' | 'none' | 'unknown'
	/** A terminal that the application's name does not tell has the keyboard. */
	readonly terminal: boolean
	/** The name the system shows for the app, and another name it goes by. */
	readonly app?: string
	readonly file?: string
	readonly pid?: number
	readonly windowId?: string
}

/** The same place, asked about once the person has finished speaking. */
export interface DictationPlace {
	readonly accessibility: boolean
	/** The same app, window and field have the keyboard. */
	readonly same: boolean
	readonly field: DictationTarget['field']
	/** The two characters before the caret, where the field says. */
	readonly before?: string
	readonly actionRevision: number
}

/** One part of the words, typed where {@link DictationTarget} was. */
export interface DictationTypeRequest {
	readonly windowId: string
	readonly pid: number
	/** Never holds a line break, a tab or another control character. */
	readonly text: string
	/** When the part is no longer wanted, in ms since 1970. */
	readonly expiresAt: number
	/** Processes that are never typed into. */
	readonly exclude: readonly number[]
	/** {@link DictationTarget.token}. */
	readonly dictation: number
	/** A terminal inside this editor can take the keyboard. */
	readonly editor?: boolean
	/** {@link DictationPlace.actionRevision}, for the first part. */
	readonly actionRevision?: number
	/** A further part of the same words. */
	readonly continues?: boolean
}

export interface DictationHelper {
	/** Builds or starts the helper where that is needed. False where it cannot be used. */
	prepare(): Promise<boolean>
	target(signal?: AbortSignal): Promise<DictationTarget>
	place(token: number, signal?: AbortSignal): Promise<DictationPlace>
	/** Whether the person presses a key or a button right now. */
	personActing(signal?: AbortSignal): Promise<boolean>
	/**
	 * Types at the caret as key events, never Return or Tab. `typed` counts
	 * UTF-16 units. Rejects with an error carrying a `code` when nothing went out.
	 */
	type(
		request: DictationTypeRequest,
		signal?: AbortSignal,
	): Promise<{ readonly typed: number; readonly stopped?: string }>
	/** The words of a take have been dealt with: what was watched for them is let go. */
	done?(): Promise<void>
	/**
	 * Quiets the computer's sound while a person speaks, until {@link restoreSound}. The helper puts it
	 * back by itself when it or the application ends, and leaves it as the person set it where they
	 * changed it meanwhile. Rejects where the helper cannot.
	 */
	quietSound?(signal?: AbortSignal): Promise<void>
	/** Puts the sound back; resolves once it is, and does nothing where nothing was quieted. */
	restoreSound?(): Promise<void>
	close(): Promise<void>
}

/**
 * The two sound calls of a helper, each run after the one before it, so that a restore never
 * overtakes the quiet it answers.
 */
export function soundInTurn(
	quiet: (signal?: AbortSignal) => Promise<void>,
	restore: () => Promise<void>,
): Required<Pick<DictationHelper, 'quietSound' | 'restoreSound'>> {
	let last: Promise<unknown> = Promise.resolve()
	const after = (run: () => Promise<void>): Promise<void> => {
		const next = last.then(run)
		last = next.catch(() => undefined)
		return next
	}
	return {
		quietSound: (signal) =>
			after(async () => {
				if (!signal?.aborted) await quiet(signal)
			}),
		restoreSound: () => after(restore),
	}
}
