import type { OpenBesideTarget } from '../shared/protocol.js'

/** One pane of the changes, one terminal, and each file once: the latest asking stands. */
function sameAsk(one: OpenBesideTarget, other: OpenBesideTarget): boolean {
	if ('file' in one) return 'file' in other && other.file === one.file
	return 'changes' in one ? 'changes' in other : 'terminal' in other
}

/**
 * Keeps what a reply asked to have shown beside a conversation that is not on screen, for when it
 * is. Every window hears the asking; only one that `holds` the conversation keeps it, so that a
 * window that opens it much later does not open panes, or start a shell, out of nowhere.
 */
export function keepOpenBeside(
	waiting: Map<string, OpenBesideTarget[]>,
	sessionId: string,
	target: OpenBesideTarget,
	holds: boolean,
): void {
	if (!holds) return
	const kept = waiting.get(sessionId) ?? []
	waiting.set(sessionId, [...kept.filter((other) => !sameAsk(target, other)), target])
}
