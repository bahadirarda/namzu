/**
 * Full access never asks about the computer.
 *
 * What is left over in that mode is what the person or a hook of theirs marked to be asked about.
 * Running it would ignore that, and asking would break the mode's promise, so it does not run and
 * no card is drawn. Calls of other tools keep their own policy.
 */

import { type MustAskCall, type ReviewMode, mustAskPerson } from '@namzu/sdk'

const COMPUTER_CALLS: ReadonlySet<string> = new Set(['computer_use', 'computer_task'])

export const FULL_ACCESS_UNASKED =
	'A rule or a hook asks the person before this, and Full access asks nothing, so it did not run. Do not repeat it. Tell the person they can turn Full access off to review it, or change the rule.'

/** The refusal for a request Full access would otherwise put to the person, or undefined. */
export function unaskedUnderFullAccess(
	mode: ReviewMode | undefined,
	calls: readonly (MustAskCall & { readonly name: string })[],
): { readonly kind: 'reject'; readonly feedback: string } | undefined {
	// The kernel's `auto` is the unattended default, which the app shows as Full access too.
	if (mode !== 'bypass' && mode !== 'auto') return undefined
	return calls.some((call) => COMPUTER_CALLS.has(call.name) && mustAskPerson(call, 'bypass'))
		? { kind: 'reject', feedback: FULL_ACCESS_UNASKED }
		: undefined
}
