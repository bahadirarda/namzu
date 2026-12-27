import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'

import { resolveNamzuHome } from '../integrations/state/home.js'
import {
	type PresetEditorRequest,
	type PresetHost,
	type PresetPickerState,
	choosePreset,
	openPresets,
	presetBack,
	presetListKey,
	presetWritten,
} from './preset-flow.js'
import { type Presets, presetsPath, readPresets, writePreset } from './presets.js'

/** `/presets`: what a slot holds is saved, replaced and sent only as the person confirmed it. */

beforeEach(() => {
	mkdirSync(resolveNamzuHome(), { recursive: true })
	rmSync(presetsPath(), { force: true })
})

function host() {
	const said: string[] = []
	const sent: string[] = []
	let picker: PresetPickerState | null = null
	let editor: PresetEditorRequest | undefined
	const made: PresetHost = {
		say: (text) => said.push(text),
		show: (next) => {
			picker = next
		},
		edit: (request) => {
			editor = request
		},
		draft: () => undefined,
		send: (input) => sent.push(input),
	}
	return {
		made,
		said,
		sent,
		editor: () => editor,
		picker: <K extends PresetPickerState['kind']>(kind: K) => {
			expect(picker?.kind).toBe(kind)
			return picker as Extract<PresetPickerState, { kind: K }>
		},
		closed: () => picker === null,
	}
}

const stored = (slot: '1' | '2') => readPresets().presets.get(slot)?.input

describe('presets', () => {
	it('saves what was written into the slot chosen, and sends it by its digit', () => {
		const t = host()

		presetWritten(t.made, { preset: { input: 'review this' } })
		choosePreset(t.made, t.picker('preset-slot'), '1')
		openPresets(t.made)
		presetListKey(t.made, t.picker('presets').presets, '1')

		expect(stored('1')).toBe('review this')
		expect(t.sent).toEqual(['review this'])
		expect(t.closed()).toBe(true)
	})

	it('asks before replacing a slot, and Esc goes back to the text written', () => {
		writePreset('1', { input: 'old' }, { held: undefined })
		const t = host()

		presetWritten(t.made, { preset: { input: 'new' } })
		choosePreset(t.made, t.picker('preset-slot'), '1')
		const question = t.picker('preset-confirm')

		expect(stored('1')).toBe('old')
		expect(presetBack(t.made, question)).toBe(true)
		expect(t.editor()?.initialValue).toBe('new')

		choosePreset(t.made, question, 'yes')
		expect(stored('1')).toBe('new')
	})

	it('does not write over a slot another terminal changed while the question was up', () => {
		writePreset('1', { input: 'old' }, { held: undefined })
		const t = host()
		presetWritten(t.made, { slot: '1', preset: { input: 'mine' } })
		const question = t.picker('preset-confirm')
		writePreset('1', { input: 'theirs' }, { held: { input: 'old' } })

		choosePreset(t.made, question, 'yes')

		expect(stored('1')).toBe('theirs')
		expect(t.said.join('\n')).toContain('changed since this list was opened')
		expect(t.editor()).toMatchObject({ slot: '1', initialValue: 'mine' })
	})

	it('never replaces a file it cannot read', () => {
		writeFileSync(presetsPath(), 'half a fi')
		const t = host()

		expect(openPresets(t.made)).toBe(false)
		presetWritten(t.made, { preset: { input: 'kept in the editor' } })

		expect(t.said[0]).toContain('could not be read')
		expect(t.editor()?.initialValue).toBe('kept in the editor')
		expect(() => writePreset('1', { input: 'x' }, { held: undefined })).toThrow()
		expect(readFileSync(presetsPath(), 'utf8')).toBe('half a fi')
	})

	it('does not send a shell command written into the file by hand', () => {
		writeFileSync(presetsPath(), JSON.stringify({ presets: { '2': { input: '!rm -rf x' } } }))
		const t = host()

		presetListKey(t.made, readPresets().presets as Presets, '2')

		expect(t.sent).toEqual([])
		expect(t.said.join('\n')).toContain('not shell commands')
	})
})
