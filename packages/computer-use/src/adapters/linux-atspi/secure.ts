/**
 * The Linux side of the password-field rule: what AT-SPI calls a password field (its role), read
 * from the window that has the keyboard and from what a press would land on.
 */
import type { Point } from '@namzu/sdk'
import {
	type FieldMark,
	type SecureAnswer,
	type SecureCheck,
	keyboardAnswer,
} from '../../secure-fields.js'
import type { AtspiRunner } from './surface.js'

/** One window as a `fields` request answers for it. */
export interface AtspiFieldWindow {
	readonly active: boolean
	readonly bounds: readonly number[] | null
	/**
	 * One entry for each control that has the keyboard: whether it is in a password field. Null for
	 * one that holds other controls which were not all read.
	 */
	readonly focused: readonly (boolean | null)[]
	/** Where each password field on show is; null where the application does not say. */
	readonly passwords: readonly (readonly number[] | null)[]
	/** False where part of the window was not read. */
	readonly complete: boolean
	/**
	 * For a press, where the window was not all read: whether what it says is at the point is in a
	 * password field; null where it does not say.
	 */
	readonly under?: boolean | null
}

const inside = (rect: readonly number[], point: Point): boolean => {
	const [x = 0, y = 0, width = 0, height = 0] = rect
	return point.x >= x && point.y >= y && point.x < x + width && point.y < y + height
}

/** `screenWidth`: the width of the desktop, where the display server says it. */
export function atspiSecureCheck(
	run: AtspiRunner,
	screenWidth?: () => Promise<number | undefined>,
): SecureCheck {
	const windowsOf = async (
		request: Record<string, unknown>,
	): Promise<readonly AtspiFieldWindow[] | undefined> => {
		const reply = await run({ op: 'fields', ...request })
		return reply.ok === true && Array.isArray(reply.windows)
			? (reply.windows as AtspiFieldWindow[])
			: undefined
	}

	/**
	 * Whether a window is where it says. Under Wayland, and for some toolkits under X11, a window
	 * says it starts at the corner wherever it is; one that fills the desktop's width is there.
	 */
	const placed = async (window: AtspiFieldWindow): Promise<boolean> => {
		const [x, y, width = 0, height = 0] = window.bounds ?? []
		if (width <= 0 || height <= 0) return false
		if (x !== 0 || y !== 0) return true
		const whole = await screenWidth?.()
		return whole !== undefined && width >= whole
	}

	return {
		async keyboard(): Promise<SecureAnswer> {
			const windows = await windowsOf({})
			if (!windows) return 'unread'
			const fields: FieldMark[] = windows.flatMap((window) => [
				...window.focused
					.filter((secure) => secure !== null)
					.map((secure) => ({ focused: true, secure, showing: true })),
				...window.passwords.map(() => ({ focused: false, secure: true, showing: true })),
			])
			return keyboardAnswer(
				fields,
				windows.every((window) => window.complete),
			)
		},

		async at(point: Point): Promise<SecureAnswer> {
			const windows = await windowsOf({ x: point.x, y: point.y })
			if (!windows) return 'unread'
			const known: AtspiFieldWindow[] = []
			const noneActive = !windows.some((window) => window.active)
			for (const window of windows) {
				if (await placed(window)) {
					if (inside(window.bounds as readonly number[], point)) known.push(window)
				} else if (
					window.passwords.length > 0 ||
					// Not all read, so it may show one that is not listed.
					(!window.complete && (window.active || noneActive))
				) {
					// Its field could be anywhere, under the pointer too.
					return 'unread'
				}
			}
			// The window in front covers the others, where the point is in it.
			const front = known.filter((window) => window.active)
			const under = front.length > 0 ? front : known
			if (
				under.some(
					(window) =>
						window.under === true ||
						window.passwords.some((field) => field === null || inside(field, point)),
				)
			)
				return 'password'
			// A window that was not all read has to say itself what is at the point.
			return under.some((window) => !window.complete && window.under !== false) ? 'unread' : 'other'
		},
	}
}
