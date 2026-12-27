import { createHash } from 'node:crypto'
import type { Rect, UiElement, UiElementAction, WindowInfo } from '@namzu/sdk'

/** One window as the helper lists it. */
export interface AtspiWindowRecord {
	readonly id: string
	readonly title: string
	readonly app: string
	readonly pid: number
	readonly bounds: readonly number[] | null
	readonly active: boolean
	readonly iconified: boolean
}

/** One node as the helper walks it. `path` is child indexes from the window. */
export interface AtspiNodeRecord {
	readonly path: readonly number[]
	readonly role: string
	readonly name: string
	readonly value: string | null
	readonly states: readonly string[]
	readonly actions: readonly string[]
	/** `a` action, `t` text, `e` editable text, `v` value, `s` selection, `c` component. */
	readonly ifaces: readonly string[]
	readonly bounds: readonly number[] | null
	readonly children: readonly AtspiNodeRecord[]
	/** Children left unread (depth or size bound). */
	readonly hidden: number
}

/** What the TypeScript side remembers about a ref, to send the helper back to the control. */
export interface AtspiRefEntry {
	readonly windowId: string
	readonly path: readonly number[]
	/** The role and name as the helper read them: the control is found again by these when its place moved. */
	readonly role: string
	readonly name: string
	readonly app: string
	readonly pid: number
	/**
	 * The window's title when the control was read. AT-SPI numbers windows by position, so two windows of one
	 * application can swap places; the helper refuses a window whose title is no longer this one.
	 */
	readonly windowTitle?: string
	/** A region of children left unexpanded: a root for a drill-down, never a target. */
	readonly region: boolean
}

const num = (value: unknown): number =>
	typeof value === 'number' && Number.isFinite(value) ? value : 0

function rectOf(raw: readonly number[] | null | undefined): Rect | undefined {
	if (!raw || raw.length < 4) return undefined
	const [x, y, width, height] = raw.map(num) as [number, number, number, number]
	// A compositor that hides geometry from programs answers zero by zero.
	if (width <= 0 || height <= 0) return undefined
	return { x, y, width, height }
}

/** `push button` becomes `PushButton`, the way role names read in the other trees. */
export function roleName(raw: string): string {
	const words = raw.split(/[\s_-]+/).filter(Boolean)
	if (words.length === 0) return 'Unknown'
	return words.map((w) => w[0]?.toUpperCase() + w.slice(1)).join('')
}

export function windowInfo(record: AtspiWindowRecord): WindowInfo {
	const bounds = rectOf(record.bounds) ?? { x: 0, y: 0, width: 0, height: 0 }
	return {
		id: record.id,
		title: record.title,
		app: record.app,
		pid: record.pid,
		bounds,
		focused: record.active,
		minimized: record.iconified,
		// Controls are pressed and filled in through the accessibility tree, never through the pointer.
		delivery: 'background',
	}
}

const INVOKE_NAMES = new Set(['click', 'press', 'activate', 'invoke', 'open', 'jump'])
const TOGGLE_ROLES =
	/^(check ?box|toggle ?button|radio ?button|check ?menu ?item|radio ?menu ?item|switch)$/i
const SELECT_ROLES =
	/^(list ?item|tree ?item|page ?tab|table ?cell|table ?row|menu ?item|combo ?box)$/i
/** Containers that say nothing: passed through, their children take their place. */
const TRANSPARENT =
	/^(filler|panel|section|redundant ?object|unknown|layered ?pane|viewport|scroll ?pane|generic|grouping)$/i

/** What an element can be asked to do, from the interfaces and actions the helper read. */
export function actionsOf(node: AtspiNodeRecord): UiElementAction[] {
	const out: UiElementAction[] = []
	const names = node.actions.map((n) => n.toLowerCase())
	const hasAction = node.ifaces.includes('a') && names.length > 0
	const role = node.role.replace(/\s+/g, '')
	if (hasAction) {
		if (TOGGLE_ROLES.test(role) || TOGGLE_ROLES.test(node.role)) out.push('toggle')
		else if (names.some((n) => INVOKE_NAMES.has(n)) || names.length === 1) out.push('invoke')
		if (node.states.includes('expandable')) out.push('expand', 'collapse')
	}
	if (node.ifaces.includes('e') && !node.states.includes('read_only')) out.push('set_value')
	else if (node.ifaces.includes('v') && node.role.toLowerCase() !== 'progress bar')
		out.push('set_value')
	if (node.ifaces.includes('c') && node.states.includes('focusable')) out.push('focus')
	if (SELECT_ROLES.test(node.role) || SELECT_ROLES.test(role)) out.push('select')
	return [...new Set(out)]
}

export function statesOf(node: AtspiNodeRecord, offStates = false): string[] {
	const out: string[] = []
	if (
		node.states.length > 0 &&
		!node.states.includes('enabled') &&
		!node.states.includes('sensitive')
	)
		out.push('disabled')
	if (node.states.includes('focused')) out.push('focused')
	if (node.states.includes('selected')) out.push('selected')
	if (node.states.includes('indeterminate')) out.push('mixed')
	else if (node.states.includes('checked') || node.states.includes('pressed')) out.push('checked')
	// A control that reports no states at all says nothing about being off.
	else if (
		offStates &&
		node.states.length > 0 &&
		(TOGGLE_ROLES.test(roleName(node.role)) || TOGGLE_ROLES.test(node.role))
	)
		out.push('unchecked')
	if (node.states.includes('expanded')) out.push('expanded')
	if (node.states.includes('collapsed')) out.push('collapsed')
	// The system says what the field is: its role, whatever the field is named.
	if (roleName(node.role) === 'PasswordText') out.push('secure')
	return out
}

/** `at` and eight hex digits, naming the control by its window, role, name and parent, not by one reading. */
export function refFor(windowId: string, node: AtspiNodeRecord): string {
	const parent = node.path.slice(0, -1).join('.')
	const digest = createHash('sha1')
		.update(`${windowId}|${node.role}|${node.name}|${parent}`)
		.digest('hex')
	return `at${digest.slice(0, 8)}`
}

export interface BuiltTree {
	readonly element: UiElement
	readonly refs: ReadonlyMap<string, AtspiRefEntry>
}

export interface BuildOptions {
	readonly windowId: string
	readonly app: string
	readonly pid: number
	/** Only controls whose text contains this (case-insensitive), with the elements above them. */
	readonly query?: string
	/** Only controls of these roles (comma separated, case-insensitive), with the elements above them. */
	readonly role?: string
	/** Say of a switch that is off that it is `unchecked`. */
	readonly offStates?: boolean
}

/**
 * Turns the helper's tree into the SDK's element tree and the refs the model
 * may act on. Containers that carry no name and no action are passed through;
 * a region the helper left unread keeps `hiddenChildren` and a ref that is a
 * root for reading it.
 */
export function buildTree(root: AtspiNodeRecord, options: BuildOptions): BuiltTree {
	const refs = new Map<string, AtspiRefEntry>()
	const query = options.query?.toLowerCase()
	const roles = options.role
		?.split(',')
		.map((r) => r.trim().toLowerCase())
		.filter(Boolean)

	const matches = (node: AtspiNodeRecord): boolean => {
		const hay = `${node.name}\n${node.value ?? ''}`.toLowerCase()
		if (query !== undefined && !hay.includes(query)) return false
		if (
			roles &&
			roles.length > 0 &&
			!roles.includes(roleName(node.role).toLowerCase()) &&
			!roles.includes(node.role.toLowerCase())
		)
			return false
		return true
	}
	const filtering = query !== undefined || (roles !== undefined && roles.length > 0)

	const visit = (node: AtspiNodeRecord, top: boolean): UiElement[] => {
		const kids = node.children.flatMap((child) => visit(child, false))
		const actions = actionsOf(node)
		const transparent =
			!top &&
			TRANSPARENT.test(node.role) &&
			node.name === '' &&
			actions.length === 0 &&
			node.hidden === 0
		if (transparent) return kids
		if (filtering && !top && kids.length === 0 && !matches(node)) return []
		const ref =
			actions.length > 0
				? refFor(options.windowId, node)
				: node.hidden > 0
					? refFor(options.windowId, node)
					: ''
		if (ref !== '') {
			refs.set(ref, {
				windowId: options.windowId,
				path: node.path,
				role: node.role,
				name: node.name,
				app: options.app,
				pid: options.pid,
				region: actions.length === 0,
			})
		}
		const bounds = rectOf(node.bounds)
		const states = statesOf(node, options.offStates === true)
		return [
			{
				ref: actions.length > 0 || node.hidden > 0 ? ref : '',
				role: roleName(node.role),
				name: node.name,
				...(node.value !== null && node.value !== '' ? { value: node.value } : {}),
				...(bounds ? { bounds } : {}),
				...(states.length > 0 ? { states } : {}),
				...(actions.length > 0 ? { actions } : {}),
				...(kids.length > 0 ? { children: kids } : {}),
				...(node.hidden > 0 ? { hiddenChildren: node.hidden } : {}),
			},
		]
	}
	const [element] = visit(root, true)
	return {
		element: element ?? { ref: '', role: roleName(root.role), name: root.name },
		refs,
	}
}

/** What a `tree` or `act` reply says when the helper itself failed, in a sentence the model can use. */
export function helperFailure(reply: {
	readonly error?: string
	readonly detail?: string
}): string {
	switch (reply.error) {
		case 'no_atspi':
			return 'the accessibility service is not available to this program (python3 with PyGObject and gir1.2-atspi-2.0 is needed)'
		case 'gone':
			return 'the window or control is gone'
		default:
			return reply.detail
				? `the accessibility service failed: ${reply.detail}`
				: 'the accessibility service failed'
	}
}
