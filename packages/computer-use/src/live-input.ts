/** Modifier keys held for a live key, click or wheel input. `fn` is the fn (Globe) key. */
export type LiveModifier = 'command' | 'control' | 'option' | 'shift' | 'fn'

/** A system shortcut a live session can name. Its key is the one in the person's keyboard settings. */
export type LiveHotkey = 'spotlight' | 'space_left' | 'space_right'
export const LIVE_HOTKEYS: readonly LiveHotkey[] = ['space_left', 'space_right', 'spotlight']

/** The mouse button of a live click. */
export type LiveButton = 'left' | 'right' | 'middle'

/**
 * One key, system shortcut, text, click, wheel input, drag, hold, pointer move or release a live voice
 * session asked for, outside any model turn.
 * `key` uses the key names of the `key` action (`return`, `page_down`, `f13`, `help`). One character
 * (`t`, `?`, `ö`) is found on the keyboard layout selected when the key goes out, with the shift or
 * option it needs there, so it types that character whatever the layout. A modifier name alone
 * (`shift`, `command`, `option`, `control`, `fn`) presses that modifier on its own, the left-hand one;
 * `right_shift`, `right_command`, `right_option` and `right_control` name the right-hand ones.
 * `x`/`y` are physical pixels of the global window list, like a live click.
 * `exclude` names processes that must never receive it, such as the app that shows the session.
 */
export type LiveInput =
	| {
			/** Goes to macOS. The app that has the keyboard can still take it, as a remote desktop does, so
			 * `refuseApp` is asked about that app, and the shortcut goes out only while it has the keyboard.
			 * `sent` for `spotlight` means that the system search has the keyboard now, also when it had it
			 * before; for another, that a display shows another desktop. Without that it is `uncertain`. */
			readonly kind: 'hotkey'
			readonly name: LiveHotkey
			readonly modifiers: readonly []
			readonly expiresAt: number
			readonly exclude: readonly number[]
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			readonly kind: 'key'
			readonly key: string
			readonly modifiers: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** The lease of what is held for it. Refused (`visual_released`) once that was let go. */
			readonly holding?: number
			/** True for an app that must not take this input, by the name the host reports for it. The input
			 * is then refused as `app_keys` for a key or text, and as `app` for any other. */
			readonly refuseApp: (app: string) => boolean
			/** True for an editor that can hold a terminal: the key goes out only once the helper sees that
			 * something else in it has the keyboard, and is refused (`visual_terminal`) otherwise. */
			readonly mayHoldTerminal?: (app: string) => boolean
			/** The rest of a text whose last part was the key or text sent before this one: refused (`owner`)
			 * unless the keyboard is still in the process and window that took that part. */
			readonly continues?: true
			/** Meant for the system search that a shortcut of this session opened: refused (`owner`) unless
			 * that search has the keyboard. */
			readonly search?: true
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
			/** As for a key. */
			readonly mayHoldTerminal?: (app: string) => boolean
			/** As for a key. */
			readonly continues?: true
			/** As for a key. */
			readonly search?: true
			/**
			 * The only window the text may go to, such as the one a live click just focused (its `sent`
			 * outcome names it). Without it the text goes to whichever window has the keyboard. With it, the
			 * text is refused (`visual_owner`) before anything is typed unless that window still has the
			 * keyboard and its app's name is `app`, compared without regard to case or Unicode composition.
			 */
			readonly window?: LiveTextWindow
	  }
	| {
			/**
			 * One click, without a control name, for whatever takes a press at the point, as macOS decides it
			 * for a real click: an ordinary window, a menu bar item, the menu bar, the Dock, an open menu, a
			 * panel or a notification. The person's pointer stays where it is. A click at the same point of the same window with the same button, within the system's double-click interval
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
			/** As for a key. */
			readonly holding?: number
			/** True for an app that must not take this input, by the name the host reports for it. */
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			readonly kind: 'scroll'
			/** As for a key. */
			readonly holding?: number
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
	| {
			/**
			 * One drag inside the window a person sees at the first point: the button goes down there, moves
			 * through each waypoint and comes up at the last point, all in one request, so no button is ever
			 * left down between requests. Every point has to lie over that same window, with nothing else
			 * covering it. The events go to that window's app only, so the person's pointer never moves. A
			 * drag that starts a drag-and-drop session of the system, such as a file picked up to go to
			 * another app, is stopped at once and its button lifted where it went down: such a drag stays a
			 * task. A run of live clicks starts again after a drag.
			 */
			readonly kind: 'drag'
			/** Physical pixels of the global window list, like a live click: where the button goes down, each waypoint, and where it comes up. 2 to 32 points. */
			readonly path: readonly { readonly x: number; readonly y: number }[]
			/** Milliseconds for each leg between consecutive points: path.length - 1 integers, each 0 to 5000, sum at most 10000. 0 means the helper's own pace for that leg. */
			readonly durations: readonly number[]
			/** Left when absent. */
			readonly button?: LiveButton
			/** Held for the whole drag, as a shift-drag or an option-drag. */
			readonly modifiers: readonly LiveModifier[]
			/** Bounds when the drag may start; the drag itself may last up to the sum of durations. */
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** True for an app that must not take this input, by the name the host reports for it. */
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			/**
			 * Puts a key or a modifier down and leaves it down, after the checks of a pressed key. It goes out
			 * as from a keyboard, or to the app alone while the session's own bar has the keyboard. The helper
			 * owns the hold and lets it go by itself: see `release`.
			 */
			readonly kind: 'hold'
			/** As for a `key`. Escape is never held. */
			readonly key: string
			/**
			 * Names the session's holds, a whole number from 1. The session keeps them by renewing it, with
			 * `liveEscapes`, more often than every three seconds. A lease that ended is never opened again.
			 */
			readonly lease: number
			/**
			 * True for the first thing held under `lease`, refused (`visual_held`) while anything is held.
			 * Without it the input adds to what `lease` holds, and is refused (`visual_released`) once
			 * anything of that was let go.
			 */
			readonly opens?: boolean
			readonly modifiers: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** True for an app that must not take this input, by the name the host reports for it. */
			readonly refuseApp: (app: string) => boolean
			/** As for a key. */
			readonly mayHoldTerminal?: (app: string) => boolean
	  }
	| {
			/** Puts a mouse button down in the window at the point, after the checks of a drag, and leaves it
			 * down. `move` drags it and `release` lets it go. */
			readonly kind: 'hold'
			readonly button: LiveButton
			readonly x: number
			readonly y: number
			readonly lease: number
			/** As for a held key. */
			readonly opens?: boolean
			readonly modifiers: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			/**
			 * Takes the session's pointer to a point, the person's own staying where it is. With `lease` the
			 * button held under it is dragged there, inside its window; what stops it partway answers as a
			 * drag does, its button lifted. Without one the window's app is told that a pointer is over the
			 * point, so that it can show what it shows on hover.
			 */
			readonly kind: 'move'
			readonly x: number
			readonly y: number
			/** How long the drag takes to get there, 0 to 5000. Absent or 0, the helper's own pace. */
			readonly ms?: number
			readonly lease?: number
			/** Without `lease`: the lease of what is held that the hover's modifiers rely on. Refused
			 * (`visual_released`) once that was let go. */
			readonly holding?: number
			readonly modifiers: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			readonly refuseApp: (app: string) => boolean
	  }
	| {
			/**
			 * Lets go of everything `lease` holds, a button first and then the keys, the last one first.
			 * Nothing is checked first, and only what that lease holds comes up, so a release that arrives
			 * late lifts nothing held since. A dragged button comes up where it went down, so that nothing
			 * is dropped; see `drop`. The helper lets go on its own when the lease runs out, when nothing
			 * used the holds for half a minute, at Escape, at the person's own key, click or wheel (the
			 * button alone when they move their pointer), when the window or keyboard they went to is gone,
			 * when a password field or a macOS prompt takes the keyboard, when the screen locks or sleeps,
			 * when the desktop or the displays change, when its client's connection ends and when it stops.
			 */
			readonly kind: 'release'
			readonly lease: number
			/**
			 * Only for a release the person or the model asked for as the end of a drag: the dragged button
			 * comes up where it is, once its app has answered for the last step. Otherwise, and where that
			 * cannot be seen, it comes up where it went down and the outcome says so in `lost`.
			 */
			readonly drop?: boolean
			readonly modifiers: readonly []
			readonly expiresAt: number
			readonly exclude: readonly number[]
	  }
	| {
			/**
			 * Only asks what a press at the point, or without one a key where the keyboard is, would reach,
			 * for the question a session asks its person first. Nothing is sent and no field's value is
			 * read. The answer is `sent` with `about`.
			 */
			readonly kind: 'describe'
			readonly x?: number
			readonly y?: number
			readonly modifiers: readonly []
			readonly expiresAt: number
			readonly exclude: readonly number[]
			readonly refuseApp: (app: string) => boolean
	  }

/** One left click of a live session's turn, for a point that is not on an ordinary window. */
export interface LiveSurfacePress {
	/** Physical pixels of the global window list, like a live click. */
	readonly x: number
	readonly y: number
	/** The visible name of the target, one line of at most 160 characters. */
	readonly label: string
	readonly expiresAt: number
	readonly exclude: readonly number[]
	/** True for an app that must not take this input, by the name the host reports for it. */
	readonly refuseApp: (app: string) => boolean
	/** Asked right before the click goes out. False keeps it from going out. */
	readonly claim?: () => boolean
}

/** What a `describe` read of the target of a press or a key. Each part is absent where it cannot be
 * told. */
export interface LiveTargetAbout {
	readonly app?: string
	/** The window's title. */
	readonly window?: string
	readonly hwnd?: number
	/** The name of the control at the point. */
	readonly control?: string
	/** What the dialog at the target says. */
	readonly dialog?: string
	/** The name of the default button of that dialog, or of the window. */
	readonly button?: string
}

/** The window a live text must go to, as the `sent` outcome of a live click names it. */
export interface LiveTextWindow {
	/** The window number, as in the `sent` outcome of a live click. */
	readonly hwnd: number
	/** The process that owns the window. */
	readonly pid: number
	/** The app's name, as the model named it. Compared without regard to case or Unicode composition. */
	readonly app: string
}

/**
 * `refused` means nothing was sent. `uncertain` means the input may have gone out. A refusal's `cause` is
 * a fixed code word, such as `key` for a key the layout or the host does not have, `visual_input` for the
 * person's own input. `visual_secure` is for a key or text only: its app holds macOS's secure keyboard input,
 * as while a password field has the keyboard, or macOS does not say which app does. So is `visual_terminal`:
 * a terminal inside an editor has the keyboard, or the editor does not say what has it. A `hotkey` that the
 * person's keyboard settings turn off is refused as `key`.
 * A drag adds `path` for a point that is not over the same visible window as the first, `drag` for a
 * path or timing outside its bounds, and `aborted` for a drag whose signal ended before its button went
 * down. A drag the helper stopped after its button went down is `uncertain`, its button lifted before the
 * answer came, with a `cause` that says what stopped it (see `LIVE_DRAG_STOPS`). An `uncertain` outcome
 * without a cause says nothing more.
 *
 * Whatever fails before the request for the input itself is written to the helper is `refused`: `aborted`
 * when the signal ended first, `read` when a read-only question it needed (the display, the window list,
 * the window in front) failed, `unavailable` when the helper could not take the request. Only a failure
 * after that request went out is `uncertain`.
 */
export type LiveInputOutcome =
	| {
			readonly status: 'sent'
			/**
			 * For a click: the window it went to and that window's process, as the helper reports them.
			 * Absent when the helper did not name both.
			 */
			readonly hwnd?: number
			readonly pid?: number
			/** A key or shortcut left the system search with the keyboard: what is typed for it says `search`. */
			readonly search?: true
			/** A key or shortcut showed another desktop, or a key may have: older pictures no longer show
			 * what is there. */
			readonly desktop?: true
			/** For a release: everything is up, and something of it was let go before, or not where asked.
			 * A fixed code word for why, such as `expired`, `pointer`, `input`, `target` or `drag_system`. */
			readonly lost?: string
			/** For `describe`: what was read of the target. */
			readonly about?: LiveTargetAbout
	  }
	| {
			readonly status: 'refused'
			readonly cause: string
			/** A fixed code word for the check that refused, where one of a click's checks names itself,
			 * such as `window_moved` or `element_protected`. Never text, a name or a value from a window. */
			readonly check?: string
	  }
	| {
			readonly status: 'uncertain'
			/** A fixed code word for what stopped a drag or a text partway, when it is known, or
			 * `unchanged` for a desktop shortcut that surely moved nothing, as past the last desktop. A
			 * text names the check as a refusal does, such as `visual_input` for the person's own input. */
			readonly cause?: string
			/** For a text that stopped partway: how many of its UTF-16 units went out. */
			readonly typed?: number
	  }

/**
 * What can stop a live drag after its button went down, as the `cause` of an `uncertain` outcome. In each
 * case the helper lifted the button before it answered, and nothing is sent again.
 * - `drag_input`: the person's own pointer, keys or Escape.
 * - `drag_stopped`: the drag's signal ended while it ran, as when the voice reply it belongs to was
 *   interrupted.
 * - `drag_cut`: the window changed, something of another app came in front of the path or the screen locked.
 * - `drag_system`: the drag began a drag-and-drop session of the system, which follows the person's real
 *   pointer, so it was stopped at once and its button lifted where it went down.
 */
export const LIVE_DRAG_STOPS: readonly string[] = [
	'drag_input',
	'drag_stopped',
	'drag_cut',
	'drag_system',
]

/** What the helper holds under one lease. */
export interface LiveHeld {
	/** How many keys and modifiers are still down. */
	readonly keys: number
	/** Whether the mouse button is still down. */
	readonly button: boolean
	/** Set once anything of the lease was let go without being asked: a fixed code word for why. Nothing
	 * more is held or sent under it. */
	readonly lost?: string
}

/**
 * The person's own keys, buttons and wheel, as a live session reads them: a count that only grows, how
 * long ago the last one was and whether one is still under way. Pointer movement is not in that count,
 * and no key is named.
 */
export interface LivePersonActivity {
	readonly actions: number
	readonly ageMs: number
	readonly acting: boolean
	/** What the lease that the reading renewed still holds. Absent where nothing was renewed. */
	readonly held?: LiveHeld
	/** The same input by kind, pointer movement included, when the helper tells them apart: `pointer`
	 * is movement alone, `keyboard` keys and modifiers, `all` what has a button or the wheel. Where the
	 * helper counts them, `wheel` is the part of `all` that is the wheel, and `press` the part that is
	 * button presses, their drags left out. */
	readonly scopes?: Readonly<
		Record<'pointer' | 'keyboard' | 'all', LivePersonCount> & {
			wheel?: LivePersonCount
			press?: LivePersonCount
		}
	>
	/** What the person's keys were seen as, when the helper says. For diagnostics. */
	readonly keys?: LivePersonKeys
	/** The keys live input sent that the helper has not told of yet. For diagnostics. */
	readonly sent?: readonly LiveKeySent[]
}

/**
 * What a helper that listens for whose a key or modifier is saw the person's as. Counts only grow, and no
 * key is named.
 */
export interface LivePersonKeys {
	/** What listens: a listen-only event tap, AppKit's global monitor, or nothing. */
	readonly listener: 'tap' | 'monitor' | 'none'
	/** Posted by another process. */
	readonly foreign: number
	/** Posted by no process, as the hardware's are. */
	readonly unmarked: number
	/** Counted by macOS and seen by nothing. */
	readonly unseen: number
	/** How long after a key the helper posted the newest of them came, where it posted one. */
	readonly sinceOwnMs?: number
}

/** One key that live input sent: what kind of key, never which. */
export interface LiveKeySent {
	readonly kind: 'deletion' | 'selection' | 'movement' | 'shortcut' | 'other'
}

/** A count of one kind of the person's input that only grows, and how long ago the last one was. */
export interface LivePersonCount {
	readonly count: number
	readonly ageMs: number
}

/**
 * Whether two app names are the same app's name: equal once both are in Unicode composed form and lower
 * case. No other name stands for an app: there are no aliases or lists of apps.
 */
export function sameAppName(a: string, b: string): boolean {
	return a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()
}

/** Whether `window` is a well-formed {@link LiveTextWindow}. */
export function liveTextWindowShape(window: unknown): window is LiveTextWindow {
	if (typeof window !== 'object' || window === null) return false
	const { hwnd, pid, app } = window as Record<string, unknown>
	return (
		typeof hwnd === 'number' &&
		Number.isSafeInteger(hwnd) &&
		hwnd > 0 &&
		hwnd <= 0xffffffff &&
		typeof pid === 'number' &&
		Number.isSafeInteger(pid) &&
		pid > 0 &&
		pid <= 0x7fffffff &&
		typeof app === 'string' &&
		app.trim() === app &&
		/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app)
	)
}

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

/** At most this many points in a live drag's path. */
export const LIVE_DRAG_MAX_POINTS = 32
/** At most this many milliseconds for one leg of a live drag. */
export const LIVE_DRAG_MAX_LEG_MS = 5_000
/** At most this many milliseconds for all the legs of a live drag together. */
export const LIVE_DRAG_MAX_TOTAL_MS = 10_000

/**
 * Whether a live drag's path and timing are within their bounds: 2 to 32 points with finite coordinates of
 * at most 131072 either way, and one whole number of milliseconds from 0 to 5000 for each leg, 10000 at most
 * in all.
 */
export function liveDragShape(path: unknown, durations: unknown): boolean {
	if (!Array.isArray(path) || !Array.isArray(durations)) return false
	if (path.length < 2 || path.length > LIVE_DRAG_MAX_POINTS || durations.length !== path.length - 1)
		return false
	const coordinate = (value: unknown) =>
		typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 131_072
	for (const point of path as unknown[]) {
		if (typeof point !== 'object' || point === null) return false
		const { x, y } = point as { readonly x?: unknown; readonly y?: unknown }
		if (!coordinate(x) || !coordinate(y)) return false
	}
	let total = 0
	for (const ms of durations as unknown[]) {
		if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0 || ms > LIVE_DRAG_MAX_LEG_MS)
			return false
		total += ms
	}
	return total <= LIVE_DRAG_MAX_TOTAL_MS
}
