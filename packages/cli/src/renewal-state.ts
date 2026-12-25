/**
 * Sign-in renewals whose request was sent and whose new token is not saved yet.
 *
 * Asking for a new token usually makes the old one dead, so a process that ends in between signs the
 * person out. The ways out of the process (`exit-process.ts`, `termination.ts`) ask here and wait.
 *
 * Split from the renewal code for the reason `termination-state.ts` is split: the exit path of every
 * command asks, and must not load a provider to do it.
 */

const unsaved = new Set<Promise<unknown>>()

/**
 * Answers the store refused after every try, by the sign-in and the refresh token they were got with.
 * The next renewal saves one without spending that token again; the way out tries once more.
 */
export const unsavedAnswers = new Map<string, () => unknown>()

/** Count `work` as unsaved until it settles. */
export function trackRenewal<T>(work: Promise<T>): Promise<T> {
	unsaved.add(work)
	const done = () => {
		unsaved.delete(work)
	}
	work.then(done, done)
	return work
}

/** How long a way out waits before it says why. Most renewals are saved by then. */
const NOTICE_AFTER_MS = 1_000

/** The way out says its lines here: no Logger is left, and stdout stays the command's own. */
function say(line: string): void {
	process.stderr.write(`${line}\n`)
}

/** Wait until no renewal is unsaved. Each has its own fixed limit, so this ends. Never throws. */
export async function renewalsSaved(): Promise<void> {
	if (unsaved.size > 0) await settled()
	for (const [id, write] of unsavedAnswers) {
		try {
			write()
		} catch (error) {
			// A sign-in that was removed meanwhile has nothing left to save.
			if ((error as Error | null)?.name !== 'CredentialWithdrawnError') {
				say('Namzu could not save your renewed sign-in. You may have to sign in again.')
			}
		}
		unsavedAnswers.delete(id)
	}
}

async function settled(): Promise<void> {
	const notice = setTimeout(() => {
		say('Saving your renewed sign-in before leaving...')
	}, NOTICE_AFTER_MS)
	try {
		while (unsaved.size > 0) await Promise.allSettled([...unsaved])
	} finally {
		clearTimeout(notice)
	}
}
