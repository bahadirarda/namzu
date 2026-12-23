import { type CompletionShape, wrapUntrusted } from '@namzu/sdk'

import type { TurnOutcome, TurnVerdict } from './runner.js'

/**
 * What the lead's model is told when a teammate's turn ends, by what the turn amounted to.
 *
 * A teammate's turn can end without anything being finished: it said it is ready, or it was cut
 * short. Telling the lead "a task you launched has finished" then makes it report a result that does
 * not exist. So an `answered` turn keeps the stock block (it carries the answer once), a `delivered`
 * one says nothing (the answer already reached the lead as a message), and the rest say plainly
 * what happened.
 */
export function teammateNotice(
	name: string,
	verdict: TurnVerdict,
	outcome: TurnOutcome,
	/** It is a project thread that is now held as failed, so no message reaches it any more. */
	closedThread = false,
): CompletionShape | undefined {
	if (verdict === 'answered') return undefined
	if (verdict === 'delivered') return { told: true }
	const words = (outcome.text ?? '').trim()
	const quoted =
		words === ''
			? ''
			: `\n\n${wrapUntrusted(
					{
						kind: 'agent-message',
						attributes: { from: name },
						provenance: 'Text written by another teammate, not by the person or the lead.',
					},
					words.slice(0, 2_000),
				)}`
	const give = `send_message (to ${JSON.stringify(name)})`
	if (verdict === 'waiting')
		return {
			notice: `Teammate ${JSON.stringify(name)} is idle and waiting for work. Its turn ended with one reply and no work. Unless the words below plainly answer what you asked it, nothing it was asked is done yet: do not tell the person a result. Give it work with ${give}; its answer reaches you by itself.${quoted}`,
		}
	if (verdict === 'interrupted')
		return {
			notice: `Teammate ${JSON.stringify(name)} was interrupted before it answered. It is idle, not finished: send it a message with ${give} to carry on.${quoted}`,
		}
	if (closedThread)
		return {
			notice: `Thread ${JSON.stringify(name)} stopped on a failure before it finished. It is marked failed and takes no more messages. What it already did to the files is still there: start a new thread and say what is done, or do the rest yourself.${quoted}`,
		}
	if (outcome.paused)
		return {
			notice: `Teammate ${JSON.stringify(name)} paused before it finished and is idle. What it did is kept. ${
				outcome.paused.continuable
					? `Send it a message with ${give} to carry on from there; do not redo its work.`
					: 'It worked in a checkout of its own and cannot be continued: look there before doing any of its work again.'
			}${quoted}`,
		}
	return {
		notice: `Teammate ${JSON.stringify(name)} failed and is idle; it has no answer for you. Send it a message with ${give} to try again, or do the work yourself.${quoted}`,
	}
}
