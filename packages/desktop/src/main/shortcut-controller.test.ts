import { expect, it } from 'vitest'
import { sameShortcut } from '../shared/shortcuts.js'
import {
	ShortcutController,
	type ShortcutSystem,
	keptForComputerUse,
} from './shortcut-controller.js'

function setup(taken: string[] = []) {
	const held = new Map<string, () => void>()
	const system: ShortcutSystem = {
		register: (accelerator, run) => {
			if (taken.includes(accelerator)) return false
			held.set(accelerator, run)
			return true
		},
		unregister: (accelerator) => void held.delete(accelerator),
	}
	const opened: string[] = []
	const controller = new ShortcutController(system, {
		quickEntry: () => opened.push('quick'),
		voice: () => opened.push('voice'),
	})
	return { held, opened, controller }
}

it('registers what is wanted and runs the slot action when pressed', () => {
	const { held, opened, controller } = setup()
	controller.sync({ quickEntry: 'Ctrl+Alt+Space', voice: '' })
	expect(controller.state('quickEntry')).toEqual({ registered: true })
	expect(controller.state('voice')).toEqual({ registered: false })
	held.get('Ctrl+Alt+Space')?.()
	expect(opened).toEqual(['quick'])
})

it('says plainly that keys another app holds are not registered', () => {
	const { controller } = setup(['Ctrl+Alt+Space'])
	controller.sync({ quickEntry: 'Ctrl+Alt+Space', voice: '' })
	const state = controller.state('quickEntry')
	expect(state.registered).toBe(false)
	expect(state.problem).toContain('Ctrl+Alt+Space is taken by another app')
})

it('clearing removes the shortcut at once, and changing it moves the registration', () => {
	const { held, controller } = setup()
	controller.sync({ quickEntry: 'Ctrl+Alt+Space', voice: 'Ctrl+Alt+V' })
	expect([...held.keys()].sort()).toEqual(['Ctrl+Alt+Space', 'Ctrl+Alt+V'])
	controller.sync({ quickEntry: '', voice: 'Ctrl+Alt+B' })
	expect([...held.keys()]).toEqual(['Ctrl+Alt+B'])
	expect(controller.state('quickEntry')).toEqual({ registered: false })
})

it('refuses the same keys for both slots and keys that are not a shortcut', () => {
	const { held, controller } = setup()
	controller.sync({ quickEntry: 'Ctrl+Alt+Q', voice: 'Ctrl+Alt+Q' })
	expect(controller.state('quickEntry').registered).toBe(true)
	expect(controller.state('voice').problem).toContain('already the other Namzu shortcut')
	controller.sync({ quickEntry: 'Ctrl+Alt+Q', voice: 'nonsense' })
	expect(controller.state('voice').problem).toContain('not a shortcut')
	controller.dispose()
	expect(held.size).toBe(0)
})

it('a key one slot gives up in a sync can be claimed by the other slot in the same sync', () => {
	const { held, controller } = setup()
	controller.sync({ quickEntry: 'Ctrl+Alt+Q', voice: 'Ctrl+Alt+V' })
	controller.sync({ quickEntry: 'Ctrl+Alt+V', voice: 'Ctrl+Alt+Q' })
	expect(controller.state('quickEntry')).toEqual({ registered: true })
	expect(controller.state('voice')).toEqual({ registered: true })
	expect(held.size).toBe(2)
	controller.sync({ quickEntry: 'Ctrl+Alt+V', voice: '' })
	controller.sync({ quickEntry: '', voice: 'Ctrl+Alt+V' })
	expect(controller.state('voice')).toEqual({ registered: true })
})

it('does not register keys kept for Computer Use, and lets the mini window go once they are', () => {
	const held = new Map<string, () => void>()
	let computerUse = 'Ctrl+Alt+S'
	const controller = new ShortcutController(
		{
			register: (accelerator, run) => !!held.set(accelerator, run),
			unregister: (accelerator) => void held.delete(accelerator),
			reserved: (slot, accelerator) =>
				slot === 'miniWindow' && sameShortcut(computerUse, accelerator)
					? 'That is a Computer Use shortcut.'
					: undefined,
		},
		{ quickEntry: () => {}, voice: () => {}, miniWindow: () => {} },
	)
	const wanted = { quickEntry: '', voice: '', miniWindow: 'Ctrl+Alt+P' }
	controller.sync(wanted)
	expect(controller.state('miniWindow')).toEqual({ registered: true })
	// Computer Use is given the keys the mini window holds, however they are written.
	computerUse = 'alt+ctrl+p'
	controller.sync(wanted)
	expect(held.size).toBe(0)
	expect(controller.state('miniWindow')).toEqual({
		registered: false,
		problem: 'That is a Computer Use shortcut.',
	})
	computerUse = 'Ctrl+Alt+S'
	controller.sync(wanted)
	expect([...held.keys()]).toEqual(['Ctrl+Alt+P'])
})

it('keeps the keys of Computer Use from every other Namzu shortcut, also ones held before', () => {
	const keys = { controlStopShortcut: 'Super+Shift+.', controlVoiceShortcut: 'Ctrl+Alt+V' }
	for (const slot of ['dictateAnywhere', 'quickEntry', 'voice', 'miniWindow'] as const) {
		expect(keptForComputerUse(slot, 'shift+super+.', keys, 'darwin')).toContain(
			'is a Computer Use shortcut',
		)
		expect(keptForComputerUse(slot, 'Ctrl+Alt+D', keys, 'darwin')).toBeUndefined()
	}
	expect(keptForComputerUse('controlStop', 'Super+Shift+.', keys, 'darwin')).toBeUndefined()
	// Only the voice key is Computer Use's on Windows.
	expect(keptForComputerUse('dictateAnywhere', 'Super+Shift+.', keys, 'win32')).toBeUndefined()
	expect(keptForComputerUse('quickEntry', 'Ctrl+Alt+V', keys, 'win32')).toBeDefined()

	const held = new Map<string, () => void>()
	const settings = { controlStopShortcut: 'Super+Shift+.' }
	const controller = new ShortcutController(
		{
			register: (accelerator, run) => !!held.set(accelerator, run),
			unregister: (accelerator) => void held.delete(accelerator),
			reserved: (slot, accelerator) => keptForComputerUse(slot, accelerator, settings, 'darwin'),
		},
		{ quickEntry: () => {}, voice: () => {}, dictateAnywhere: () => {}, controlStop: () => {} },
	)
	const wanted = { quickEntry: '', voice: '', dictateAnywhere: 'Ctrl+Alt+D' }
	controller.sync(wanted)
	expect(controller.state('dictateAnywhere')).toEqual({ registered: true })
	// The stop key is changed to the keys dictation holds: dictation lets them go.
	settings.controlStopShortcut = 'Ctrl+Alt+D'
	controller.sync(wanted)
	expect(held.size).toBe(0)
	controller.sync({ ...wanted, controlStop: 'Ctrl+Alt+D' })
	expect(controller.state('controlStop')).toEqual({ registered: true })
	expect(controller.state('dictateAnywhere').registered).toBe(false)
})
