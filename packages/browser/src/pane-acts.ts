/**
 * What a call over the app's pane asks the app before and around a press, and what the host judges
 * on the control itself. The calls go the way the driver's own do; the app answers them and no page
 * hears one.
 */

/** What the app says of a tab: what the person did on it, and whether it can be pressed now. */
export interface PaneTabState {
	/** How often the person has pressed or typed on the page. The agent's own input is not counted. */
	readonly used: number
	/** Milliseconds since they last pressed, typed or scrolled there; absent when they never did. */
	readonly usedAgo?: number
	readonly loading: boolean
	/** A dialog an act of the agent's opened is still up. */
	readonly dialog?: boolean
	/** How often the person took back a choice that allowed the site the tab shows. */
	readonly revoked?: number
	/** The person pressed or typed on the page since it loaded. */
	readonly pressed?: boolean
}

/** What happened on a tab while an act was on it. */
export interface PaneActEvents {
	readonly popups?: readonly string[]
	readonly downloads?: readonly string[]
	readonly blocked?: readonly string[]
}

export const PANE_TAB_STATE = 'Namzu.state'
export const PANE_ACT = 'Namzu.act'
export const PANE_ACT_END = 'Namzu.actEnd'
export const PANE_ACT_STOP = 'Namzu.stop'
export const PANE_TAB_CLOSE = 'Namzu.close'
/**
 * Closes a tab of the agent's own that it only read, at the end of its turn, unless the app knows
 * of a reason to leave it: the person had a hand on it, it is in front of them, or it was shown or
 * acted on. The app answers `{ closed }`; one that does not know the call refuses it.
 */
export const PANE_TAB_DONE = 'Namzu.done'
/** Lays a page of the agent's own out at a size, or at the pane's again. */
export const PANE_VIEWPORT = 'Namzu.viewport'

/** A navigation of the person's tab waits out their own use of it by this long. */
export const PERSON_USE_YIELD_MS = 5_000

/**
 * Whether pressing this element sends a form: a submit button of a form that posts, or Enter in a
 * field of one. It reads the control and the form and changes nothing; a page that sends by script
 * cannot be told this way, which is why the call also says what it is for.
 *
 * Runs in the page, so it uses nothing from outside itself.
 */
export function sendsForm(element: Element, how: 'click' | 'key'): boolean {
	const submits = (candidate: Element | null): candidate is HTMLButtonElement | HTMLInputElement =>
		(candidate?.tagName === 'BUTTON' && (candidate as HTMLButtonElement).type === 'submit') ||
		(candidate?.tagName === 'INPUT' &&
			['submit', 'image'].includes((candidate as HTMLInputElement).type))
	const posts = (form: HTMLFormElement, submitter?: Element): boolean =>
		(submitter?.getAttribute('formmethod') || form.getAttribute('method') || '').toLowerCase() ===
		'post'
	const control = element.closest('button, input')
	if (submits(control)) return control.form !== null && posts(control.form, control)
	// Enter in a single-line field sends its form by the form's first submit button.
	if (how !== 'key' || element.tagName !== 'INPUT') return false
	const { form, type } = element as HTMLInputElement
	if (!form || ['button', 'reset', 'checkbox', 'radio', 'file'].includes(type)) return false
	return posts(form, Array.from(form.elements).find(submits))
}

/** An address as an effect prints it: no sign-in part, query values and fragment blanked. */
export function blankedAddress(address: string): string {
	const [, head = '', query, fragment] = /^([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/.exec(address) ?? []
	const names = query
		?.slice(1)
		.split('&')
		.map((part) => {
			const at = part.indexOf('=')
			return at === -1 ? (part ? '…' : '') : `${part.slice(0, at)}=…`
		})
		.join('&')
	const bare = head.replace(/^((?:[a-z]+:)?\/\/)[^/]*@/i, '$1')
	return `${bare}${names === undefined ? '' : `?${names}`}${fragment ? '#…' : ''}`
}

/** Pages this machine serves, which need no site question of their own. */
export function isLoopbackOrigin(origin: string): boolean {
	return /^https?:\/\/(?:(?:[^/:]+\.)?localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?$/.test(
		origin,
	)
}
