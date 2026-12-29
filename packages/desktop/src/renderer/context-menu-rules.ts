import {
	type KeyboardEvent,
	type MouseEvent,
	type RefObject,
	type SyntheticEvent,
	useRef,
} from 'react'

/** What every right-click menu of the app, and the menus that stand in for one, keep to. */

export interface Point {
	clientX: number
	clientY: number
}

/** How far a button may drift between going down and coming up and still count as one spot. */
const SAME_SPOT_PX = 5

export function releasedInPlace(press: Point | undefined, release: Point): boolean {
	return (
		press !== undefined &&
		Math.hypot(release.clientX - press.clientX, release.clientY - press.clientY) <= SAME_SPOT_PX
	)
}

/** How long after a menu opens its own right button can come up without picking anything. */
const OPENING_PRESS_MS = 500

/**
 * A quick right-click during which the pointer slips comes up over an item of the menu it has just
 * opened. That release belongs to the press that opened the menu; held longer, it picks the item.
 */
export function endsTheOpeningPress(
	opened: number | undefined,
	release: { button: number; timeStamp: number },
): boolean {
	return (
		opened !== undefined && release.button === 2 && release.timeStamp - opened < OPENING_PRESS_MS
	)
}

type OpenChange = { reason: string; event: Event; cancel: () => void }

/**
 * A button held for a while and let go outside the menu takes the menu away, which is how a press,
 * drag and release is given up. The menu opens beside the pointer, so letting go where the button
 * went down is outside it too: that one keeps the menu. Cancels the close and says so.
 */
export function keepsHeldMenu(
	press: Point | undefined,
	open: boolean,
	details: OpenChange,
): boolean {
	if (open || details.reason !== 'cancel-open') return false
	if (!releasedInPlace(press, details.event as Event & Point)) return false
	details.cancel()
	return true
}

/**
 * `pressed` goes on a context menu trigger's `onContextMenu`, `keep` at the head of the root's
 * `onOpenChange`, `released` on the popup's `onMouseUpCapture`.
 */
export function useHeldPress() {
	const press = useRef<(Point & { at: number }) | undefined>(undefined)
	return {
		pressed: (event: MouseEvent) => {
			press.current = {
				clientX: event.clientX,
				clientY: event.clientY,
				at: event.timeStamp,
			}
		},
		keep: (open: boolean, details: OpenChange) => keepsHeldMenu(press.current, open, details),
		released: (event: MouseEvent) => {
			if (!endsTheOpeningPress(press.current?.at, event)) return
			event.stopPropagation()
			// The menu library waits on the page for this release, and is still to hear of it.
			document.dispatchEvent(new window.MouseEvent('mouseup', event.nativeEvent))
		},
	}
}

export const opensContextMenuByKey = (event: {
	key: string
	shiftKey: boolean
}) => event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')

/**
 * Shift+F10 and the context-menu key on a menu's trigger open it at the trigger. A Mac sends no
 * event of its own for Shift+F10, so it is made here. A name being typed keeps its own menu.
 */
export function openContextMenuByKey(event: KeyboardEvent<HTMLElement>): void {
	if (!opensContextMenuByKey(event)) return
	const target = event.target as HTMLElement
	if (!event.currentTarget.contains(target) || target.closest('input, textarea')) return
	event.preventDefault()
	const box = event.currentTarget.getBoundingClientRect()
	event.currentTarget.dispatchEvent(
		new window.MouseEvent('contextmenu', {
			bubbles: true,
			cancelable: true,
			clientX: box.left + 8,
			clientY: box.bottom,
		}),
	)
}

type TriggerEvent = SyntheticEvent<Element> & {
	preventBaseUIHandler?: () => void
}

const fromElsewhere = (event: TriggerEvent) => !event.currentTarget.contains(event.target as Node)

/** A button whose menu is up: the menu's sheet leaves it uncovered. */
const OPEN_MENU_BUTTON = 'button[aria-haspopup="menu"][aria-expanded="true"]'

/**
 * A right-click in something drawn elsewhere on the page (a hover card, an open menu) still reaches
 * the element it was opened from. It is not one on that element. Nor is one on a button whose menu is
 * already up, which would open the same menu on top of it.
 */
export function ownRightClicksOnly(event: TriggerEvent): void {
	if (!fromElsewhere(event) && !(event.target as Element).closest?.(OPEN_MENU_BUTTON)) return
	event.preventBaseUIHandler?.()
	event.preventDefault()
	event.stopPropagation()
}

/**
 * The same for a long press, which starts no count there. The touch itself goes on: it is that of a
 * button or a menu item.
 */
export function ownTouchesOnly(event: TriggerEvent): void {
	if (fromElsewhere(event)) event.preventBaseUIHandler?.()
}

/**
 * Asked by a menu as it closes: another one is already up, so the keyboard is that one's and the
 * closing menu hands nothing back.
 */
export const anotherMenuOpen = (): boolean =>
	document.querySelector('[role="menu"]:not([data-closed])') !== null

/**
 * The same for a row's menu, whose item may also have opened a dialog that has taken the keyboard by
 * the time the menu has left.
 */
export const keyboardTaken = (): boolean =>
	anotherMenuOpen() || !!document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')

/** A menu's `finalFocus` that gives the keyboard to `target`, unless another menu has it by now. */
export const unlessAnotherMenu = (target: RefObject<HTMLElement | null>) => () =>
	anotherMenuOpen() ? false : (target.current ?? true)
