/**
 * Ten numbered slots for the things a person sends again and again, kept in
 * `~/.namzu/presets.json`. A slot holds a prompt or a slash command and an
 * optional label (written by hand; the screens here keep it and show it). A
 * `!` command is not one: a slot runs on one keypress, and a shell command
 * runs on the host.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { namzuHomePath } from '../integrations/state/home.js'
import {
	readFailureReason,
	saveStateFile,
	unreadableStateFile,
	withStateFileLock,
} from '../integrations/state/state-file.js'

/** The slots, in the order a keyboard's number row has them. */
export const PRESET_SLOTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as const

export type PresetSlot = (typeof PRESET_SLOTS)[number]

export function isPresetSlot(value: string): value is PresetSlot {
	return (PRESET_SLOTS as readonly string[]).includes(value)
}

export interface Preset {
	readonly input: string
	readonly label?: string
}

export type Presets = ReadonlyMap<PresetSlot, Preset>

export const PRESET_INPUT_MAX_BYTES = 8_000

/** Why this text cannot be kept in a slot; undefined when it can. */
export function presetProblem(input: string): string | undefined {
	if (input.trim() === '') return 'Preset input cannot be empty.'
	if (input.trimStart().startsWith('!'))
		return 'Presets support prompts and slash commands, not shell commands.'
	if (Buffer.byteLength(input, 'utf8') > PRESET_INPUT_MAX_BYTES)
		return 'Preset input cannot exceed 8,000 UTF-8 bytes.'
	return undefined
}

/** The line a slot is known by: its label, else the first line of what it sends. */
export function presetLabel(preset: Preset): string {
	const text = preset.label?.trim() ? preset.label : preset.input
	return text.trimStart().split('\n', 1)[0] ?? ''
}

export function presetsPath(home?: string): string {
	return join(namzuHomePath(home), 'presets.json')
}

/** The file's text as slots; throws on anything that is not the file's shape. */
function parsePresets(text: string): Map<PresetSlot, Preset> {
	const parsed: unknown = JSON.parse(text)
	const slots = (parsed as { presets?: unknown } | null)?.presets
	if (typeof slots !== 'object' || slots === null || Array.isArray(slots))
		throw new Error('it has no "presets" object')
	const presets = new Map<PresetSlot, Preset>()
	for (const [slot, value] of Object.entries(slots)) {
		const { input, label } = (value ?? {}) as { input?: unknown; label?: unknown }
		if (!isPresetSlot(slot) || typeof input !== 'string')
			throw new Error(`"${slot}" is not a slot with an "input"`)
		presets.set(slot, { input, ...(typeof label === 'string' && label ? { label } : {}) })
	}
	return presets
}

/** The saved slots, and why they could not be read when the file is damaged. */
export function readPresets(home?: string): { presets: Presets; problem?: string } {
	const path = presetsPath(home)
	if (!existsSync(path)) return { presets: new Map() }
	try {
		return { presets: parsePresets(readFileSync(path, 'utf8')) }
	} catch (error) {
		return {
			presets: new Map(),
			problem: `${path} could not be read (${readFailureReason(error)}).`,
		}
	}
}

/**
 * Save one slot, or delete it (`preset` undefined), keeping every other. Throws
 * with the reason when the file cannot be read or written: a file that does not
 * read is never replaced. `seen` is what the slot held when the person decided:
 * one that another terminal changed meanwhile is not written over.
 */
export function writePreset(
	slot: PresetSlot,
	preset: Preset | undefined,
	seen: { readonly held: Preset | undefined },
	home?: string,
): void {
	const path = presetsPath(home)
	const root = namzuHomePath(home)
	withStateFileLock(path, () => {
		let presets = new Map<PresetSlot, Preset>()
		if (existsSync(path)) {
			try {
				presets = parsePresets(readFileSync(path, 'utf8'))
			} catch (error) {
				throw unreadableStateFile(path, readFailureReason(error), root)
			}
		}
		const held = presets.get(slot)
		if (held?.input !== seen.held?.input || held?.label !== seen.held?.label)
			throw new Error('the slot changed since this list was opened')
		if (preset) presets.set(slot, preset)
		else presets.delete(slot)
		const entries = PRESET_SLOTS.flatMap((each) => {
			const saved = presets.get(each)
			return saved ? [[each, saved]] : []
		})
		saveStateFile(path, `${JSON.stringify({ presets: Object.fromEntries(entries) }, null, 2)}\n`, {
			home: root,
		})
	})
}
