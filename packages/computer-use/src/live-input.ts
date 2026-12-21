/** Modifier keys held for a live key, click or wheel input. `fn` is the fn (Globe) key. */
export type LiveModifier = 'command' | 'control' | 'option' | 'shift' | 'fn'

/** The mouse button of a live click. */
export type LiveButton = 'left' | 'right' | 'middle'

/**
 * One key, text, click or wheel input a live voice session asked for, outside any model turn.
 * `key` uses the key names of the `key` action (`return`, `page_down`, `f13`, `help`). One character
 * (`t`, `?`, `ö`) is found on the keyboard layout selected when the key goes out, with the shift or
 * option it needs there, so it types that character whatever the layout. A modifier name alone
 * (`shift`, `command`, `option`, `control`, `fn`) presses that modifier on its own.
 * `x`/`y` are physical pixels of the global window list, like a live click.
 * `exclude` names processes that must never receive it, such as the app that shows the session.
 */
export type LiveInput =
	| {
			readonly kind: 'key'
			readonly key: string
			readonly modifiers: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** True for an app that must not take this input, by the name the host reports for it. */
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			/** Typed as Unicode, so every keyboard layout and language types the same. No control characters. */
			readonly kind: 'text'
			readonly text: string
			readonly modifiers: readonly []
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** True for an app that must not take this input, by the name the host reports for it. */
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			/**
			 * One click, without a control name, for the window a person sees at the point. A click at the
			 * same point of the same window with the same button, within the system's double-click interval
			 * after the last one, counts on from it: a double click, a triple click and so on. A key, text or
			 * scroll that reaches the helper, any other helper command that can act, a click the helper
			 * refuses, a window change or the person's own input starts the count again. An input refused
			 * before it reaches the helper sends nothing, so the count goes on across it.
			 */
			readonly kind: 'click'
			readonly x: number
			readonly y: number
			/** Left when absent. */
			readonly button?: LiveButton
			/** Held for the click, as a shift-click or a command-click. */
			readonly modifiers: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** True for an app that must not take this input, by the name the host reports for it. */
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			readonly kind: 'scroll'
			readonly x: number
			readonly y: number
			readonly dy: number
			readonly dx: number
			readonly modifiers: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** True for an app that must not take this input, by the name the host reports for it. */
			readonly refuseApp: (app: string) => boolean
	  }

/**
 * `refused` means nothing was sent. `uncertain` means the input may have gone out. A refusal's `cause` is
 * a fixed code word, such as `key` for a key the layout or the host does not have, `visual_input` for the
 * person's own input and `visual_secure` for a secure field, such as a password, that has the keyboard.
 */
export type LiveInputOutcome =
	| { readonly status: 'sent' }
	| { readonly status: 'refused'; readonly cause: string }
	| { readonly status: 'uncertain' }

/** Helper answers that come only before anything was posted. */
export function refusedBeforeSending(code: string): boolean {
	return (
		code.startsWith('visual_') ||
		code === 'bad_request' ||
		code === 'unknown_command' ||
		code === 'accessibility_denied' ||
		code === 'key_unavailable'
	)
}
