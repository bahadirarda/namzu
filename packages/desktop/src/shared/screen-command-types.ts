/** The one command type whose body the host reads, as an intent. */
export const SCREEN_TEXT_COMMAND = 'computer.text'
export const SCREEN_INSPECT_COMMAND = 'computer.inspect'

/** Accepted for their framing only, where native commands do not run. Their body never reaches a tool. */
export const INERT_SCREEN_COMMANDS: ReadonlySet<string> = new Set([
	'computer.click',
	'computer.move',
	'computer.task.activate',
	'computer.press',
])

/** the live service's keyboard, wheel and timing commands. Each one is run and answered on its own. */
export const NATIVE_SCREEN_COMMANDS: ReadonlySet<string> = new Set([
	'computer.press',
	'computer.hold',
	'computer.release',
	'computer.scroll',
	'computer.hotkey',
	'computer.sleep',
	'computer.wait',
	/** Turns the live service's drawn pointer. Answered, so a begun one does not end the session. */
	'computer.angle',
	/** Holds a button where the pointer is. The moves after it are its path, and release sends the
	 * whole drag at once: no button is ever left down between commands. */
	'computer.drag',
	/** Ends the session once the commands before it are answered, as the stop button would. */
	'computer.hangup',
])

/** A command type the host can drop: opaque, never an intent. Lifecycle, safety and interruption
 * names in a command envelope are not commands, and stay protocol errors. */
export function droppableScreenCommand(type: string): boolean {
	return (
		type.length <= 128 &&
		/^computer\.[a-z][a-zA-Z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*$/u.test(type) &&
		!/\.(?:safety|confirm|cancel|review|permission|approval|session|command|input|nack|interrupt|error|hangup|stop|finish)/iu.test(
			type,
		)
	)
}

/** A command the host never runs in any form. The model is told so, as every command gets a result,
 * and can take another way instead of telling the speaker the action is impossible. */
export function unsupportedScreenCommand(type: unknown): boolean {
	return (
		typeof type === 'string' &&
		type !== SCREEN_TEXT_COMMAND &&
		type !== SCREEN_INSPECT_COMMAND &&
		!INERT_SCREEN_COMMANDS.has(type) &&
		!NATIVE_SCREEN_COMMANDS.has(type) &&
		droppableScreenCommand(type)
	)
}
