/**
 * The two things a person chooses about sending from the message box: when Enter sends, and what
 * sending does while a reply runs. The keys that follow from them are worked out here, so the box,
 * its hints and the keyboard page name the same ones.
 */
import { type CommandShortcuts, bindingHint, commandBindings } from './commands.js'

/** Enter always sends, sends a message of one line only, or only adds a line. */
export type ComposerEnterBehavior = 'enter' | 'multiline' | 'always'
/** Sending while a reply runs adds to that reply, or keeps the message until it ends. */
export type FollowUpBehavior = 'steer' | 'queue'

/** A send key of the person's own is their answer, and the choice for Enter then does not apply. */
export function enterBehaviorInUse(
	overrides?: CommandShortcuts,
	chosen: ComposerEnterBehavior = 'enter',
): ComposerEnterBehavior {
	return overrides?.['send-message'] === undefined ? chosen : 'enter'
}

/** Enter with Ctrl or Cmd held, and Shift when `shift`; the platform's own first. */
export function enterChords(mac: boolean, shift = false): [string, string, string] {
	const held = shift ? 'Shift+' : ''
	const command = `${held}Super+Enter`
	const control = `Ctrl+${held}Enter`
	const [first, second] = mac ? [command, control] : [control, command]
	return [first, second, `Ctrl+${held}Super+Enter`]
}

/**
 * The keys that, once, do the other of what sending does during a reply. Where Ctrl or Cmd with
 * Enter is what sends, by the choice for Enter or a key of the person's own, Shift is held too.
 */
export function followUpChords(
	mac: boolean,
	overrides?: CommandShortcuts,
	chosen?: ComposerEnterBehavior,
): [string, string, string] {
	const own = overrides?.['send-message']
	return enterChords(
		mac,
		enterBehaviorInUse(overrides, chosen) !== 'enter' ||
			(own !== undefined && enterChords(mac).includes(own)),
	)
}

/**
 * The person's own key for Queue message, empty when they cleared it. One that the choice for Enter
 * has since made the send key, or the key that steers once while sending queues, stops counting,
 * and the default keys stand again.
 */
export function ownQueueKey(
	mac: boolean,
	overrides?: CommandShortcuts,
	chosen?: ComposerEnterBehavior,
	followUp: FollowUpBehavior = 'steer',
): string | undefined {
	const own = overrides?.['queue-message']
	const taken =
		own !== undefined &&
		((enterBehaviorInUse(overrides, chosen) !== 'enter' && enterChords(mac).includes(own)) ||
			(followUp === 'queue' && followUpChords(mac, overrides, chosen).includes(own)))
	return taken ? undefined : own
}

/**
 * The key that, on the start screen, sends the message and keeps the person there. It is the queue
 * key of their own where they have one (cleared, there is none), else Ctrl or Cmd with Enter; where
 * that chord is already what sends, Alt and Shift are held too.
 */
export function stayChord(
	mac: boolean,
	overrides?: CommandShortcuts,
	chosen?: ComposerEnterBehavior,
	followUp: FollowUpBehavior = 'steer',
): string | undefined {
	const own = ownQueueKey(mac, overrides, chosen, followUp)
	if (own !== undefined) return own || undefined
	const send = overrides?.['send-message']
	const taken =
		enterBehaviorInUse(overrides, chosen) !== 'enter' ||
		(send !== undefined && enterChords(mac).includes(send))
	if (!taken) return enterChords(mac)[0]
	return mac ? 'Alt+Shift+Super+Enter' : 'Ctrl+Alt+Shift+Enter'
}

/** A line of ours that says to press Enter, naming the sending chord where Enter may add a line. */
export function withSendKey(
	line: string,
	mac: boolean,
	overrides?: CommandShortcuts,
	chosen?: ComposerEnterBehavior,
): string {
	if (enterBehaviorInUse(overrides, chosen) === 'enter') return line
	return line.replace(/([Pp])ress Enter/u, `$1ress ${bindingHint(enterChords(mac)[0], mac)}`)
}

/** The keys of Send message and Queue message as the two choices leave them. */
export function composerBindings(
	id: 'send-message' | 'queue-message',
	mac: boolean,
	overrides?: CommandShortcuts,
	chosen?: ComposerEnterBehavior,
	followUp: FollowUpBehavior = 'steer',
): readonly string[] {
	const behavior = enterBehaviorInUse(overrides, chosen)
	const own =
		id === 'send-message' ? overrides?.[id] : ownQueueKey(mac, overrides, chosen, followUp)
	if (own !== undefined) return commandBindings(id, mac, overrides)
	if (id === 'send-message') {
		if (behavior === 'enter') return commandBindings(id, mac, overrides)
		return behavior === 'always' ? enterChords(mac) : ['Enter', ...enterChords(mac)]
	}
	// With sending itself queueing, the chord is the way into the running reply instead.
	if (followUp === 'queue') return ['Tab']
	if (behavior === 'enter') return commandBindings(id, mac)
	return ['Tab', ...enterChords(mac, true)]
}
