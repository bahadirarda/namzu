/**
 * The pointer server's wire messages, protocol version 106 (`vla_protocol/messages.py` and
 * `vla_protocol/config.py` of the Dexter repository).
 *
 * Each message is one binary WebSocket frame holding a msgpack map whose first key is `type`.
 * Messages to the server are written in the field order of the Python `to_map` methods, so the
 * bytes match what the Python client sends. Every message from the server is parsed strictly:
 * an unknown type, a message only a client sends, a missing, extra or mistyped field, a number
 * out of range or a value outside the msgpack subset is refused with a `PointerProtocolError`,
 * and nothing of it is used. An error names only this file's own field names, never a key or
 * a value the server chose.
 */
import { randomUUID } from 'node:crypto'
import {
	Float64,
	MAX_MESSAGE_BYTES,
	type MsgLimits,
	type MsgMap,
	type MsgValue,
	MsgpackError,
	decode,
	encode,
} from './msgpack.js'

export const PROTOCOL_VERSION = 106
/** The only model this client plays. */
export const POINTER_MODEL = 'dexter-1-0.8b'
export const ROW_WIDTH = 5
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u
/** The server sends 4 rows a step. More than this is not a step of this model. */
export const MAX_ROWS = 64
/** An instruction is one short sentence for the pointer, never a task description. */
export const MAX_INSTRUCTION_CHARS = 500

export type StepStatus = 'none' | 'complete' | 'impossible'
export type CombineRuleName = 'play_to_end' | 'replace' | 'play_steps'
export type Feature = 'play_settings' | 'step_mode' | 'debug_data'
export type Platform = 'macos' | 'linux' | 'windows'

/** A rectangle in display points. */
export interface Rect {
	readonly x: number
	readonly y: number
	readonly w: number
	readonly h: number
}

/** `[x, y, left, right, scroll]`: x and y from 0 to 1 of the capture, buttons 0 to 1, scroll -1 to 1. */
export type Row = readonly [number, number, number, number, number]

export interface ImageSchedule {
	readonly requestStride: number
	readonly imagesPerRequest: number
	readonly imageStride: number
	readonly imageOnEveryCapture: boolean
}

export interface PlayNumbers {
	readonly buttonThreshold: number
	readonly cursorDeadzone: number
	readonly scrollThreshold: number
	readonly scrollGain: number
}

export interface ServerConfig {
	readonly protocolVersion: number
	readonly controlHz: number
	readonly imageSchedule: ImageSchedule
	readonly play: PlayNumbers
	readonly combine: {
		readonly name: CombineRuleName
		readonly numbers: ReadonlyMap<string, number>
	}
	readonly model: string | undefined
	readonly allowedFeatures: readonly Feature[]
}

export interface ActionsMessage {
	readonly type: 'actions'
	readonly sessionId: string
	readonly rows: readonly Row[]
	readonly firstFrameId: number
	readonly readFrameId: number
	readonly inferenceMs: number
	/** Absent when the server sent none. The session refuses that for a step model. */
	readonly stepStatus: StepStatus | undefined
}

export type ServerMessage =
	| { readonly type: 'server_config'; readonly config: ServerConfig }
	| { readonly type: 'view_set'; readonly capture: Rect }
	| { readonly type: 'view_refused'; readonly reason: string }
	| { readonly type: 'warmup_done' }
	| { readonly type: 'keepalive' }
	| { readonly type: 'session_ready'; readonly sessionId: string }
	| { readonly type: 'session_ended'; readonly sessionId: string }
	| { readonly type: 'obs_ack'; readonly sessionId: string; readonly frameId: number }
	| ActionsMessage

export class PointerProtocolError extends Error {
	override readonly name = 'PointerProtocolError'
}

/** Nothing the server sends carries bytes or long text. */
export const SERVER_LIMITS: MsgLimits = {
	maxBytes: 1024 * 1024,
	maxDepth: 4,
	maxEntries: 256,
	maxStringBytes: 4096,
	maxBinBytes: 0,
}

/** A client frame is at most the server's own cap. */
export const CLIENT_LIMITS: MsgLimits = {
	maxBytes: MAX_MESSAGE_BYTES,
	maxDepth: 4,
	maxEntries: 256,
	maxStringBytes: 4096,
	maxBinBytes: MAX_MESSAGE_BYTES - 4096,
}

const COMBINE_NAMES: readonly CombineRuleName[] = ['play_to_end', 'replace', 'play_steps']
const FEATURES: readonly Feature[] = ['play_settings', 'step_mode', 'debug_data']
const STEP_STATUSES: readonly StepStatus[] = ['none', 'complete', 'impossible']
/** No display coordinate is this large. */
const MAX_COORDINATE = 1_000_000

// --- Reading a server message -------------------------------------------------------------

function fail(message: string): never {
	throw new PointerProtocolError(message)
}

function asMap(value: MsgValue | undefined, what: string): MsgMap {
	if (!(value instanceof Map)) fail(`${what} must be a map`)
	return value as MsgMap
}

/** Exactly these keys: a field the client does not know is refused, never ignored. */
function exactKeys(
	map: MsgMap,
	what: string,
	required: readonly string[],
	optional: readonly string[] = [],
) {
	for (const key of required) if (!map.has(key)) fail(`${what} has no ${key}`)
	for (const key of map.keys())
		if (!required.includes(key) && !optional.includes(key))
			fail(`${what} has a field this client does not know`)
}

function field(map: MsgMap, name: string): MsgValue {
	const value = map.get(name)
	if (value === undefined) fail(`missing field ${name}`)
	return value
}

function readInt(map: MsgMap, name: string, min = -MAX_COORDINATE, max = MAX_COORDINATE): number {
	const value = field(map, name)
	if (typeof value !== 'number') fail(`field ${name} must be an integer`)
	if (value < min || value > max) fail(`field ${name} is out of range`)
	return value
}

function readFloat(map: MsgMap, name: string, min: number, max: number): number {
	const value = field(map, name)
	const number = value instanceof Float64 ? value.value : value
	if (typeof number !== 'number' || !Number.isFinite(number))
		fail(`field ${name} must be a finite number`)
	if (number < min || number > max) fail(`field ${name} is out of range`)
	return number
}

function readBool(map: MsgMap, name: string): boolean {
	const value = field(map, name)
	if (typeof value !== 'boolean') fail(`field ${name} must be a boolean`)
	return value
}

function readString(map: MsgMap, name: string): string {
	const value = field(map, name)
	if (typeof value !== 'string') fail(`field ${name} must be a string`)
	return value
}

function readList(map: MsgMap, name: string): readonly MsgValue[] {
	const value = field(map, name)
	if (!Array.isArray(value)) fail(`field ${name} must be an array`)
	return value as readonly MsgValue[]
}

function readSessionId(map: MsgMap): string {
	const id = readString(map, 'session_id')
	if (!SESSION_ID_PATTERN.test(id)) fail('a bad session id')
	return id
}

function readEnum<T extends string>(value: MsgValue, allowed: readonly T[], what: string): T {
	if (typeof value !== 'string' || !allowed.includes(value as T)) fail(`an unknown ${what}`)
	return value as T
}

function readRect(value: MsgValue | undefined, what: string): Rect {
	const map = asMap(value, what)
	exactKeys(map, what, ['x', 'y', 'w', 'h'])
	return {
		x: readInt(map, 'x'),
		y: readInt(map, 'y'),
		w: readInt(map, 'w', 1),
		h: readInt(map, 'h', 1),
	}
}

function readServerConfig(map: MsgMap): ServerConfig {
	exactKeys(
		map,
		'server_config',
		[
			'type',
			'protocol_version',
			'control_hz',
			'image_schedule',
			'play',
			'combine',
			'allowed_features',
		],
		['model'],
	)
	const version = field(map, 'protocol_version')
	if (version !== PROTOCOL_VERSION) fail(`protocol_version is not ${PROTOCOL_VERSION}`)
	const schedule = asMap(map.get('image_schedule'), 'image_schedule')
	exactKeys(schedule, 'image_schedule', [
		'request_stride',
		'images_per_request',
		'image_stride',
		'image_on_every_capture',
	])
	const play = asMap(map.get('play'), 'play')
	exactKeys(play, 'play', [
		'button_threshold',
		'cursor_deadzone',
		'scroll_threshold',
		'scroll_gain',
	])
	const combine = asMap(map.get('combine'), 'combine')
	exactKeys(combine, 'combine', ['name', 'numbers'])
	const numbers = asMap(combine.get('numbers'), 'combine numbers')
	const combineNumbers = new Map<string, number>()
	for (const [key, value] of numbers) {
		const number = value instanceof Float64 ? value.value : value
		// The key is the server's text: never part of a message.
		if (typeof number !== 'number' || !Number.isFinite(number) || Math.abs(number) > 1e9)
			fail('a combine number is not a finite number')
		combineNumbers.set(key, number)
	}
	const features = readList(map, 'allowed_features').map((value) =>
		readEnum(value, FEATURES, 'feature'),
	)
	if (new Set(features).size !== features.length) fail('a feature is named twice')
	// `read_optional`: an absent model and a nil one are the same.
	const model = map.get('model')
	if (model !== undefined && model !== null && typeof model !== 'string')
		fail('field model must be a string')
	return {
		protocolVersion: PROTOCOL_VERSION,
		controlHz: readInt(map, 'control_hz', 1, 1000),
		imageSchedule: {
			requestStride: readInt(schedule, 'request_stride', 1, 1000),
			imagesPerRequest: readInt(schedule, 'images_per_request', 1, 1000),
			imageStride: readInt(schedule, 'image_stride', 1, 1000),
			imageOnEveryCapture: readBool(schedule, 'image_on_every_capture'),
		},
		play: {
			buttonThreshold: readFloat(play, 'button_threshold', -1e9, 1e9),
			cursorDeadzone: readFloat(play, 'cursor_deadzone', -1e9, 1e9),
			scrollThreshold: readFloat(play, 'scroll_threshold', -1e9, 1e9),
			scrollGain: readFloat(play, 'scroll_gain', -1e9, 1e9),
		},
		combine: {
			name: readEnum(field(combine, 'name'), COMBINE_NAMES, 'combine rule'),
			numbers: combineNumbers,
		},
		model: typeof model === 'string' ? model : undefined,
		allowedFeatures: features,
	}
}

function readRow(value: MsgValue): Row {
	if (!Array.isArray(value) || value.length !== ROW_WIDTH)
		fail(`a row must have ${ROW_WIDTH} numbers`)
	const values = (value as readonly MsgValue[]).map((item) => {
		const number = item instanceof Float64 ? item.value : item
		if (typeof number !== 'number' || !Number.isFinite(number))
			fail('a row holds a value that is not a number')
		return number
	})
	const [x, y, left, right, scroll] = values as [number, number, number, number, number]
	// The server clamps every row to these ranges (`dexter_model/inference.py`). Anything else is not its answer.
	const unit = (n: number) => n >= 0 && n <= 1
	if (!unit(x) || !unit(y) || !unit(left) || !unit(right) || scroll < -1 || scroll > 1)
		fail('a row value is out of range')
	return [x, y, left, right, scroll]
}

function readActions(map: MsgMap): ActionsMessage {
	exactKeys(
		map,
		'actions',
		['type', 'session_id', 'rows', 'first_frame_id', 'read_frame_id', 'inference_ms'],
		['step_status'],
	)
	const rows = readList(map, 'rows')
	if (rows.length === 0) fail('actions carry no rows')
	if (rows.length > MAX_ROWS) fail(`actions carry more than ${MAX_ROWS} rows`)
	const firstFrameId = readInt(map, 'first_frame_id', 0, Number.MAX_SAFE_INTEGER)
	const readFrameId = readInt(map, 'read_frame_id', 0, Number.MAX_SAFE_INTEGER)
	if (firstFrameId <= readFrameId) fail('first_frame_id is not after read_frame_id')
	return {
		type: 'actions',
		sessionId: readSessionId(map),
		rows: rows.map(readRow),
		firstFrameId,
		readFrameId,
		inferenceMs: readFloat(map, 'inference_ms', 0, 3_600_000),
		stepStatus: map.has('step_status')
			? readEnum(field(map, 'step_status'), STEP_STATUSES, 'step status')
			: undefined,
	}
}

/** One frame from the server. Throws `PointerProtocolError` for anything but a valid server message. */
export function parseServerMessage(data: Uint8Array): ServerMessage {
	let raw: MsgValue
	try {
		raw = decode(data, SERVER_LIMITS)
	} catch (error) {
		if (error instanceof MsgpackError) fail(`not a message of this protocol: ${error.message}`)
		throw error
	}
	const map = asMap(raw, 'a message')
	const type = map.get('type')
	if (typeof type !== 'string') fail('a message has no type')
	switch (type) {
		case 'server_config':
			return { type, config: readServerConfig(map) }
		case 'view_set':
			exactKeys(map, type, ['type', 'capture'])
			return { type, capture: readRect(map.get('capture'), 'capture') }
		case 'view_refused':
			exactKeys(map, type, ['type', 'reason'])
			return { type, reason: readString(map, 'reason') }
		case 'warmup_done':
		case 'keepalive':
			exactKeys(map, type, ['type'])
			return { type }
		case 'session_ready':
		case 'session_ended':
			exactKeys(map, type, ['type', 'session_id'])
			return { type, sessionId: readSessionId(map) }
		case 'obs_ack':
			exactKeys(map, type, ['type', 'session_id', 'frame_id'])
			return {
				type,
				sessionId: readSessionId(map),
				frameId: readInt(map, 'frame_id', 0, Number.MAX_SAFE_INTEGER),
			}
		case 'actions':
			return readActions(map)
		default:
			// Includes the types only a client sends: config, view, warmup, session_begin, …
			return fail('not a server message type')
	}
}

// --- Writing a client message -------------------------------------------------------------

function message(type: string, fields: readonly (readonly [string, MsgValue])[]): Uint8Array {
	return encode(new Map<string, MsgValue>([['type', type], ...fields]), CLIENT_LIMITS)
}

function rectMap(rect: Rect): MsgMap {
	for (const n of [rect.x, rect.y, rect.w, rect.h])
		if (!Number.isSafeInteger(n) || Math.abs(n) > MAX_COORDINATE)
			fail('a rect needs integer points')
	if (rect.w < 1 || rect.h < 1) fail('a rect needs a positive size')
	return new Map<string, MsgValue>([
		['x', rect.x],
		['y', rect.y],
		['w', rect.w],
		['h', rect.h],
	])
}

function sessionId(id: string): string {
	if (!SESSION_ID_PATTERN.test(id)) fail('a bad session id')
	return id
}

function frameId(id: number): number {
	if (!Number.isSafeInteger(id) || id < 0) fail('a frame id is a whole number from 0')
	return id
}

/** A new id in the form the Python client uses (`uuid4().hex`). */
export function newSessionId(): string {
	return randomUUID().replaceAll('-', '')
}

export function configMessage(packageVersion: string, platform: Platform = 'macos'): Uint8Array {
	return message('config', [
		['protocol_version', PROTOCOL_VERSION],
		['package_version', packageVersion],
		['platform', platform],
		// This client asks for no feature, and refuses a server that grants one.
		['features', []],
	])
}

export function viewMessage(display: Rect, wanted: Rect): Uint8Array {
	return message('view', [
		['display', rectMap(display)],
		['wanted', rectMap(wanted)],
	])
}

export function warmupMessage(jpeg: Uint8Array): Uint8Array {
	return message('warmup', [['frame', jpeg]])
}

export function sessionBeginMessage(id: string): Uint8Array {
	return message('session_begin', [['session_id', sessionId(id)]])
}

export function sessionEndMessage(id: string): Uint8Array {
	return message('session_end', [['session_id', sessionId(id)]])
}

export function keepaliveMessage(): Uint8Array {
	return message('keepalive', [])
}

/**
 * The text goes into the model's prompt after `Task: `. Control characters (a line break could
 * start a prompt section of its own) and blank or long text are refused.
 */
export function instructionMessage(id: string, text: string, frame: number): Uint8Array {
	if (!text.trim() || text.length > MAX_INSTRUCTION_CHARS || /\p{Cc}/u.test(text))
		fail('an instruction is one short line of text')
	return message('instruction', [
		['session_id', sessionId(id)],
		['text', text],
		['frame_id', frameId(frame)],
	])
}

/** The Python client sends every state value and `t` as a float, so does this one. */
export function obsMessage(
	id: string,
	jpeg: Uint8Array,
	state: Row,
	frame: number,
	t: number,
	request: boolean,
): Uint8Array {
	if (state.length !== ROW_WIDTH || !state.every(Number.isFinite))
		fail('a state is 5 finite numbers')
	if (!Number.isFinite(t) || t < 0) fail('t is the time from the step start, in seconds')
	return message('obs', [
		['session_id', sessionId(id)],
		['frame', jpeg],
		['state', state.map((value) => new Float64(value))],
		['frame_id', frameId(frame)],
		['t', new Float64(t)],
		['request', request],
	])
}
