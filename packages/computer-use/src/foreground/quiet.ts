import { currentCallSignal } from '../util/call-scope.js'
import type { ForegroundLadder } from './ladder.js'

/**
 * Why a background action must not go now: the person is working in that
 * window's application (or Escape stopped the run while it waited). Undefined
 * when it may go, including where the person's input cannot be seen: the
 * ladder then answers `go`, and the caller says nothing more.
 *
 * Nothing is sent, raised or leased by this check.
 */
export async function holdForPerson(
	ladder: ForegroundLadder | undefined,
	target: { readonly hwnd: string; readonly app: string; readonly requested?: true },
	signal: AbortSignal | undefined = currentCallSignal(),
): Promise<string | undefined> {
	if (!ladder) return undefined
	const outcome = await ladder.quietFor(target, signal)
	return outcome.kind === 'go' ? undefined : outcome.text
}
