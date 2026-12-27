/**
 * What the helper's pattern route says about a press, in the words the tool
 * reports: which helper action a host action maps to, and how its read-back
 * becomes a delivery verdict.
 *
 * The route is used for the three stateful actions (toggle, expand and
 * collapse, select), where the helper reads the pattern's state before and
 * after and cua-driver cannot. An invoke stays with cua-driver.
 */
import type { UiActResult, UiElementAction } from '@namzu/sdk'
import type { A11yAction } from '../a11y/interface.js'
import type { NativeActKind } from './protocol.js'
import type { NativeActReply } from './protocol.js'

/** The host actions the helper acts on, with the helper's name for each and the pattern it needs. */
const ROUTED: Readonly<
	Partial<Record<UiElementAction, { kind: NativeActKind; needs: A11yAction }>>
> = {
	toggle: { kind: 'toggle', needs: 'toggle' },
	expand: { kind: 'expand', needs: 'expandCollapse' },
	collapse: { kind: 'collapse', needs: 'expandCollapse' },
	select: { kind: 'select', needs: 'selectionItem' },
}

export function helperRouteFor(
	action: UiElementAction,
): { kind: NativeActKind; needs: A11yAction } | undefined {
	return ROUTED[action]
}

function observedOf(action: UiElementAction, reply: NativeActReply): string | undefined {
	const after = reply.after
	if (!after) return undefined
	if (action === 'toggle') return after.toggle
	if (action === 'expand' || action === 'collapse') return after.expand
	return after.selected === undefined ? undefined : String(after.selected)
}

/** A press the helper sent through the control's own pattern, judged by its own read-back. */
export function judgeHelperAct(
	action: UiElementAction,
	what: string,
	reply: NativeActReply,
): UiActResult {
	const observed = observedOf(action, reply)
	const readBack = observed !== undefined ? { readBack: { observed } } : {}
	if (reply.verified === true)
		return {
			ok: true,
			delivery: 'delivered_verified',
			// A second toggle would undo it; a second select or expand changes nothing more.
			retrySafety: action === 'toggle' ? 'unsafe' : 'safe',
			...readBack,
			detail: `${what}: the control's own state changed (${observed ?? 'read back'}).`,
		}
	if (reply.verified === false)
		return {
			ok: true,
			delivery: 'delivered_unverified',
			// A control can show a change late: a second toggle would then undo the first, and so
			// would the click that opens or closes it. A second select changes nothing more.
			retrySafety: action === 'select' ? 'safe' : 'unsafe',
			...readBack,
			detail: `pressed ${what}, nothing changed${observed !== undefined ? ` (state: ${observed})` : ''}.${
				action === 'select'
					? ''
					: ' It may show the change late, and a second press would undo it: look before pressing again.'
			}`,
		}
	return {
		ok: true,
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		...readBack,
		detail: `${what} was pressed through its own pattern, but it has no state to read back. Look at the window before repeating it.`,
	}
}
