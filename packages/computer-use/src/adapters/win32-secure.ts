/**
 * The Windows side of the password-field rule: what the accessibility host reports of `IsPassword`
 * (`A11yNode.secure`), read before a press or a key goes out. It stands in front of every Windows
 * backend, since none of them is told what a field is by the input it sends.
 */
import type {
	ComputerUseAction,
	ComputerUseResult,
	DisplayInfo,
	Point,
	UiElement,
	WindowInputAction,
	WindowScreenshotResult,
} from '@namzu/sdk'
import {
	A11yError,
	type A11yNode,
	type A11yRect,
	type A11yWindow,
	type AccessibilityBackend,
} from '../a11y/interface.js'
import { JOIN_BOUNDS_TOLERANCE_PX, roleKey } from '../native/join.js'
import {
	type SecureAnswer,
	type SecureCheck,
	keyboardAnswer,
	sendUnlessSecure,
} from '../secure-fields.js'
import { currentCallSignal } from '../util/call-scope.js'
import type { Adapter } from './types.js'

/**
 * A read cut short still lists every control that has the keyboard or is a password field, and
 * nothing else of a window is used here, so no more than the window itself is asked for.
 */
const MARKED_ONLY = { maxNodes: 1, allowChromium: true } as const
/**
 * A window with fewer controls may be a browser's frame alone: its page is built when it is first
 * asked for, and the next read shows it.
 */
export const SPARSE_TREE = 12
/** Pictures an input can still be addressed to. */
const KEPT_CAPTURES = 16

interface Capture {
	readonly windowId: string
	readonly bounds: A11yRect
	readonly width: number
	readonly height: number
}

const holds = (rect: A11yRect, point: Point): boolean =>
	point.x >= rect.x &&
	point.y >= rect.y &&
	point.x < rect.x + rect.width &&
	point.y < rect.y + rect.height

/**
 * The windows as the host lists them. None where the host is off, which is a machine without it, and
 * input is then sent as it was before there was one; 'unread' where a host that is there did not say.
 */
async function windowsOf(a11y: AccessibilityBackend): Promise<readonly A11yWindow[] | 'unread'> {
	try {
		return await a11y.listWindows({ includeOwned: true }, currentCallSignal())
	} catch (error) {
		currentCallSignal()?.throwIfAborted()
		return error instanceof A11yError && error.code === 'unavailable' ? [] : 'unread'
	}
}

/** A window's password fields and the control with the keyboard, and how many controls it has. */
async function read(
	a11y: AccessibilityBackend,
	windowId: string,
): Promise<{ nodes: readonly A11yNode[]; total: number } | undefined> {
	const request = { windowId, ...MARKED_ONLY }
	try {
		const first = await a11y.snapshot(request, currentCallSignal())
		if (first.total >= SPARSE_TREE) return first
		return await a11y.snapshot(request, currentCallSignal())
	} catch {
		currentCallSignal()?.throwIfAborted()
		return undefined
	}
}

/** Whether the keys would go to a password field: of `windowId`, or of the window in front. */
async function keyboardOf(a11y: AccessibilityBackend, windowId?: string): Promise<SecureAnswer> {
	let id = windowId
	if (id === undefined) {
		const windows = await windowsOf(a11y)
		if (windows === 'unread') return 'unread'
		id = windows.find((window) => window.focused)?.windowId
		if (id === undefined) return 'other'
	}
	const tree = await read(a11y, id)
	if (!tree) return 'unread'
	return keyboardAnswer(
		tree.nodes.map((node) => ({
			focused: node.focused,
			secure: node.secure === true,
			showing: !node.offscreen,
		})),
		true,
	)
}

const passwordAmong = (nodes: readonly A11yNode[], point: Point): SecureAnswer =>
	nodes.some((node) => node.secure && !node.offscreen && holds(node.bounds, point))
		? 'password'
		: 'other'

/** What a press at a point of the desktop would go to, in the window in front there. */
async function pointOf(a11y: AccessibilityBackend, point: Point): Promise<SecureAnswer> {
	const windows = await windowsOf(a11y)
	if (windows === 'unread') return 'unread'
	const under = windows
		.filter((window) => !window.minimized && holds(window.bounds, point))
		.sort((a, b) => a.z - b.z)
	for (const window of under) {
		const tree = await read(a11y, window.windowId)
		if (!tree) return 'unread'
		// A see-through window laid over the others says nothing of what is under it.
		if (tree.total > 1) return passwordAmong(tree.nodes, point)
	}
	return 'other'
}

/**
 * `adapter` with no press and no key into a password field. Without an accessibility host there is
 * no mark to read, and the adapter is returned as it is.
 */
export function guardSecureFields(
	adapter: Adapter,
	a11y: AccessibilityBackend | undefined,
): Adapter {
	if (!a11y) return adapter
	const captures = new Map<string, Capture>()
	/** The display of the last picture: points that name none are relative to it. */
	let shown: DisplayInfo | undefined

	const desktopPoint = async (point: Point, display: string | undefined): Promise<Point> => {
		const origin =
			display === undefined || display === shown?.id
				? shown
				: (await adapter.listDisplays?.())?.find((found) => found.id === display)
		return { x: point.x + (origin?.x ?? 0), y: point.y + (origin?.y ?? 0) }
	}

	const execute = async (action: ComputerUseAction): Promise<ComputerUseResult> => {
		const display = 'display' in action ? action.display : undefined
		const check: SecureCheck = {
			keyboard: () => keyboardOf(a11y),
			at: async (point) => pointOf(a11y, await desktopPoint(point, display)),
		}
		const result = await sendUnlessSecure(
			action,
			check,
			(part) => adapter.execute(part),
			(held): ComputerUseResult => ({ type: 'ok', ...held }),
		)
		if (result.type === 'screenshot') shown = result.result.display
		return result
	}

	const captureWindow = async (id: string): Promise<WindowScreenshotResult> => {
		const picture = await (adapter.captureWindow as NonNullable<Adapter['captureWindow']>).call(
			adapter,
			id,
		)
		captures.delete(picture.captureId)
		captures.set(picture.captureId, {
			windowId: picture.window.id,
			bounds: picture.window.bounds,
			width: picture.width,
			height: picture.height,
		})
		for (const oldest of captures.keys()) {
			if (captures.size <= KEPT_CAPTURES) break
			captures.delete(oldest)
		}
		return picture
	}

	const executeWindow = async (captureId: string, action: WindowInputAction) => {
		const send = (part: WindowInputAction) =>
			(adapter.executeWindow as NonNullable<Adapter['executeWindow']>).call(
				adapter,
				captureId,
				part,
			)
		const capture = captures.get(captureId)
		// A picture this adapter did not give is one the backend refuses as stale.
		if (!capture) return send(action)
		const check: SecureCheck = {
			keyboard: () => keyboardOf(a11y, capture.windowId),
			at: async (point) => {
				const tree = await read(a11y, capture.windowId)
				if (!tree) return 'unread'
				const { bounds, width, height } = capture
				return passwordAmong(tree.nodes, {
					x: bounds.x + Math.floor((point.x * bounds.width) / width),
					y: bounds.y + Math.floor((point.y * bounds.height) / height),
				})
			},
		}
		return sendUnlessSecure(action, check, send, (held) => held)
	}

	return new Proxy(adapter, {
		get(target, key) {
			if (key === 'execute') return execute
			if (key === 'captureWindow' && target.captureWindow) return captureWindow
			if (key === 'executeWindow' && target.executeWindow) return executeWindow
			const value = Reflect.get(target, key, target) as unknown
			return typeof value === 'function' ? value.bind(target) : value
		},
	})
}

const nearBounds = (a: A11yRect, b: A11yRect): boolean =>
	Math.abs(a.x - b.x) <= JOIN_BOUNDS_TOLERANCE_PX &&
	Math.abs(a.y - b.y) <= JOIN_BOUNDS_TOLERANCE_PX &&
	Math.abs(a.width - b.width) <= JOIN_BOUNDS_TOLERANCE_PX &&
	Math.abs(a.height - b.height) <= JOIN_BOUNDS_TOLERANCE_PX

/**
 * The state `secure` put on every element of a driver's read that is one of the host's password
 * fields: the driver does not say what one is. What it holds is left out. Two controls are taken for
 * one by their place and kind, and where two fit both are marked.
 */
export function markSecureElements(root: UiElement, nodes: readonly A11yNode[]): UiElement {
	const secure = nodes.filter((node) => node.secure)
	if (secure.length === 0) return root
	const mark = (element: UiElement): UiElement => {
		const bounds = element.bounds
		const kind = roleKey(element.role)
		const marked = secure.some(
			(node) =>
				roleKey(node.role) === kind &&
				((element.automationId !== undefined && node.automationId === element.automationId) ||
					(bounds !== undefined && nearBounds(node.bounds, bounds))),
		)
		const children = element.children?.map(mark)
		const changed = children?.some((child, index) => child !== element.children?.[index])
		if (!marked && !changed) return element
		const { value, ...rest } = element
		return Object.freeze({
			...(marked ? rest : element),
			...(marked ? { states: [...(element.states ?? []), 'secure'] } : {}),
			...(changed ? { children: Object.freeze(children as UiElement[]) } : {}),
		})
	}
	return mark(root)
}

/** `root` with the mark from the host's read of its window; as it was where there is no read. */
export async function withSecureStates(
	root: UiElement,
	windowId: string,
	a11y: AccessibilityBackend | undefined,
): Promise<UiElement> {
	if (!a11y) return root
	const tree = await read(a11y, windowId)
	return tree ? markSecureElements(root, tree.nodes) : root
}
