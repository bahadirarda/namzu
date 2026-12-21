/** Modifier keys held for a live key or wheel input. */
export type LiveModifier = 'command' | 'control' | 'option' | 'shift'

/**
 * One key, text, click or wheel input a live voice session asked for, outside any model turn.
 * `key` uses the key names of the `key` action (`return`, `page_down`, `t`).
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
			/** One left click, without a control name, for the window a person sees at the point. */
			readonly kind: 'click'
			readonly x: number
			readonly y: number
			readonly modifiers: readonly []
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

/** `refused` means nothing was sent. `uncertain` means the input may have gone out. */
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
		code === 'accessibility_denied'
	)
}
