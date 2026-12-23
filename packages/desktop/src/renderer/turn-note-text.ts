import type { SavingState, TurnRefusal } from '../shared/turn-notices.js'
import { transcriptOutcome } from './transcript-layout.js'

/**
 * What became of a reply a model declined. Nothing says another model answered until the turn has
 * ended well.
 */
export function refusalNote(
	turn: { refusal?: TurnRefusal; reason?: string; stopReason?: string; error?: string },
	live: boolean,
): string | undefined {
	const refusal = turn.refusal
	if (!refusal) return undefined
	const { model, fallbackModel: other, again } = refusal
	const declined = `${model} declined to answer.`
	if (refusal.declined) return other ? `${model} and ${other} both declined to answer.` : declined
	if (live) {
		if (other) return `${declined} Trying ${other}.`
		return again === 'withheld'
			? `${declined} Trying again without some saved context.`
			: `${declined} Asking it once more.`
	}
	const reason = turn.reason ?? turn.stopReason
	const outcome = reason === undefined && !turn.error ? 'completed' : transcriptOutcome(reason)
	if (outcome === 'completed') {
		if (other) return `${model} declined to answer, so ${other} answered instead.`
		return again === 'withheld'
			? `${model} declined to answer at first, then answered without some saved context.`
			: `${model} declined to answer at first, then answered when asked again.`
	}
	const second = other ? `The try with ${other}` : 'The second try'
	if (outcome === 'stopped') return `${declined} ${second} was stopped.`
	return other
		? `${declined} ${other} was tried and did not finish answering.`
		: `${declined} The second try did not finish.`
}

/** Said while the conversation is not reaching the disk, and after it could not keep everything. */
export function savingNote(saving: SavingState): string {
	if (saving.state === 'restored') {
		const lost = saving.dropped
		return lost
			? `Saving works again, but ${lost} ${lost === 1 ? 'part' : 'parts'} of this conversation could not be kept and will be missing when you open it again.`
			: 'Saving works again. Nothing was lost.'
	}
	const cause =
		saving.cause === 'disk_full'
			? 'The disk is full'
			: saving.cause === 'quota_exceeded'
				? 'Your disk quota is used up'
				: saving.cause === 'read_only'
					? 'The disk can’t be written to'
					: 'The disk refused a write'
	const next = saving.cause === 'read_only' ? '' : ' Free some space.'
	const lost = saving.dropping ? ' Some unsaved parts are already lost.' : ''
	return `${cause}, so this conversation is not being saved right now.${lost}${next}`
}
