import {
	type CommandId,
	type CommandKey,
	type CommandShortcuts,
	commandKeyAllowed,
	commandPressed,
} from '../shared/commands.js'
import {
	type ComposerEnterBehavior,
	type FollowUpBehavior,
	composerBindings,
	enterBehaviorInUse,
	enterChords,
	followUpChords,
	stayChord,
} from '../shared/composer-sending.js'
import { commandAccelerator } from '../shared/shortcuts.js'
import { caretAtEdge } from './composer-history.js'
import { menuKeyStep } from './composer-menu-model.js'
import { caretInCode } from './composer-shape.js'

/** What a key press in the message box means. */
export type ComposerKey =
	| { action: 'none' }
	| { action: 'edit-queued' }
	| { action: 'recall'; direction: 'older' | 'newer' }
	| { action: 'queue' }
	/** The chord that queues a message, on a command line, which cannot wait: nothing happens. */
	| { action: 'refused' }
	| { action: 'send' }
	/** On the start screen: the message goes and the person stays there. */
	| { action: 'send-and-stay' }
	/** Into the running reply, when sending itself would queue. */
	| { action: 'steer' }
	/** The box is empty: the first waiting message is sent now, as its row's button does. */
	| { action: 'send-now' }
	/** A list above the box ("/" or "@") is open and owns this key. */
	| { action: 'menu'; step: 'up' | 'down' | 'page-up' | 'page-down' | 'pick' | 'close' }
	/** The add-files chord. */
	| { action: 'attach' }
	/** The dimmed suggested next message is taken into the box. */
	| { action: 'accept-suggestion' }

export interface ComposerKeyInput extends CommandKey {
	overrides?: CommandShortcuts
	key: string
	shiftKey: boolean
	altKey: boolean
	ctrlKey: boolean
	metaKey: boolean
	/** The browser flag, or the legacy key code 229 some input methods send instead. */
	composing: boolean
	value: string
	selectionStart: number
	selectionEnd: number
	hasDraft: boolean
	/** A waiting message can be taken back to edit. */
	editableQueued: boolean
	/** A reply is running and a message waits for it that can be sent now. */
	sendNowReady?: boolean
	editingPending: boolean
	/** Earlier messages exist to walk through. */
	hasHistory: boolean
	/** The box shows a message recalled from the history. */
	walking: boolean
	/** A reply is running and the engine takes a new message into it, so a message can be held. */
	canHold: boolean
	/** A reply is running and the box holds a command line, which runs at once and is never held. */
	commandDuring?: boolean
	/** The box is the start screen's: a message can go without its conversation being opened. */
	canStay?: boolean
	/** When Enter sends. */
	enterBehavior?: ComposerEnterBehavior
	/** What sending does during a reply. */
	followUp?: FollowUpBehavior
	/** Which list is open above the box, if any. It takes its keys before anything else. */
	menu?: 'slash' | 'mention' | null
	/** Files can be added from here, so Ctrl+U (Cmd+U on a Mac) opens the picker. */
	canAttach?: boolean
	mac?: boolean
	/**
	 * A suggested next message is showing in the empty box. The forward arrow takes it (the back
	 * arrow in right-to-left text); Tab takes it only while no reply is running, because during one
	 * Tab holds the message instead.
	 */
	suggestion?: { running: boolean; rtl: boolean }
}

/**
 * An input method that is composing text owns every key: Enter confirms the candidate, the arrows
 * pick one. The flag is not always set on the confirming key, which then reports key code 229.
 */
export function isComposing(event: {
	isComposing?: boolean
	keyCode?: number
	nativeEvent?: { isComposing?: boolean; keyCode?: number }
}): boolean {
	return (
		event.isComposing === true ||
		event.nativeEvent?.isComposing === true ||
		event.keyCode === 229 ||
		event.nativeEvent?.keyCode === 229
	)
}

/**
 * Decides one key press in the message box. The hold chord (Ctrl or Cmd with Enter, which the
 * settings can give another job) lives here, on the box, and nowhere wider: the approval card has its own Ctrl+Enter, which answers it, and
 * a key pressed in the box must never reach it.
 */
export function decideComposerKey(input: ComposerKeyInput): ComposerKey {
	if (input.composing || !commandKeyAllowed(input)) return { action: 'none' }
	if (input.menu) {
		const step = menuKeyStep(input.key, input, input.mac, input.overrides)
		if (step) return { action: 'menu', step }
	}
	if (
		input.suggestion &&
		input.value === '' &&
		!input.shiftKey &&
		!input.altKey &&
		!input.ctrlKey &&
		!input.metaKey &&
		(input.key === (input.suggestion.rtl ? 'ArrowLeft' : 'ArrowRight') ||
			(input.key === 'Tab' && !input.suggestion.running))
	)
		return { action: 'accept-suggestion' }
	const pressed = (id: CommandId) => commandPressed(id, input, Boolean(input.mac), input.overrides)
	if (input.canAttach && pressed('attach-files')) return { action: 'attach' }
	if (pressed('composer-older')) {
		// An empty box takes the newest waiting message back first; the history comes after.
		if (!input.hasDraft && input.editableQueued && !input.editingPending)
			return { action: 'edit-queued' }
		if (
			input.hasHistory &&
			caretAtEdge(input.value, input.selectionStart, input.selectionEnd, 'older')
		)
			return { action: 'recall', direction: 'older' }
		return { action: 'none' }
	}
	if (
		pressed('composer-newer') &&
		input.walking &&
		caretAtEdge(input.value, input.selectionStart, input.selectionEnd, 'newer')
	)
		return { action: 'recall', direction: 'newer' }
	const mac = Boolean(input.mac)
	const behavior = enterBehaviorInUse(input.overrides, input.enterBehavior)
	const accelerator = commandAccelerator(input) ?? ''
	const bound = (id: 'send-message' | 'queue-message') =>
		composerBindings(id, mac, input.overrides, input.enterBehavior, input.followUp).includes(
			accelerator,
		)
	const sends = bound('send-message')
	// Ctrl or Cmd with Enter on an empty box. Every other key keeps its own meaning.
	if (
		input.sendNowReady &&
		input.value === '' &&
		!input.hasDraft &&
		enterChords(mac).includes(accelerator)
	)
		return { action: 'send-now' }
	if (
		input.canStay &&
		!input.canHold &&
		!sends &&
		accelerator === stayChord(mac, input.overrides, input.enterBehavior, input.followUp)
	)
		return { action: 'send-and-stay' }
	if (input.canHold) {
		if (
			input.followUp === 'queue' &&
			!sends &&
			followUpChords(mac, input.overrides, input.enterBehavior).includes(accelerator)
		)
			return { action: 'steer' }
		if (bound('queue-message')) return { action: 'queue' }
	}
	// In a fenced block Enter is the block's own new line; the chord still sends.
	if (accelerator === 'Enter' && caretInCode(input.value, input.selectionStart))
		return { action: 'none' }
	// Enter on a message of several lines adds one more; the chord sends it.
	if (sends)
		return behavior === 'multiline' && accelerator === 'Enter' && input.value.includes('\n')
			? { action: 'none' }
			: { action: 'send' }
	// A key that queues does not run a command instead. Tab keeps leaving the box.
	if (input.commandDuring && accelerator !== 'Tab' && bound('queue-message'))
		return { action: 'refused' }
	// Modified Enter historically falls back to Send when it cannot queue.
	if (
		input.overrides?.['send-message'] === undefined &&
		input.overrides?.['queue-message'] === undefined &&
		input.key === 'Enter' &&
		!input.shiftKey &&
		(behavior === 'enter' || input.ctrlKey || input.metaKey)
	)
		return { action: 'send' }
	return { action: 'none' }
}
