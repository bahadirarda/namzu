import type { MacShortcut } from '@namzu/computer-use'
import { isAccelerator, shortcutLabel } from '../shared/shortcuts.js'

const MODIFIERS: Readonly<Record<string, MacShortcut['modifiers'][number]>> = {
	Ctrl: 'control',
	Alt: 'option',
	Shift: 'shift',
	Super: 'command',
}

/** The names Electron and the Mac helper give the same keys differently. */
const KEYS: Readonly<Record<string, string>> = {
	PageUp: 'page_up',
	PageDown: 'page_down',
	Delete: 'forward_delete',
	Insert: 'help',
}

/** Keys an accelerator can name that a Mac keyboard has no code for. */
const NOT_ON_A_MAC = /^F2[1-4]$/

const onAMac = (accelerator: string) => !NOT_ON_A_MAC.test(accelerator.split('+').at(-1) ?? '')

function macShortcut(accelerator: string): MacShortcut {
	const parts = accelerator.split('+')
	const key = parts.pop() as string
	return {
		key: KEYS[key] ?? key.toLowerCase(),
		modifiers: parts.flatMap((part) => MODIFIERS[part] ?? []),
	}
}

/**
 * Which of the chosen keys macOS uses itself. Registering them would succeed all the same, so they
 * are asked about first, and keys nothing could be learned about are not taken.
 */
export class MacSystemShortcuts {
	private readonly known = new Map<string, boolean>()
	private readonly asking = new Set<string>()

	constructor(
		private readonly read: (
			shortcuts: readonly MacShortcut[],
		) => Promise<readonly boolean[] | undefined>,
	) {}

	/** Why these keys are not to be registered, in words for the person; undefined when free. */
	reserved(accelerator: string): string | undefined {
		const taken = this.known.get(accelerator)
		if (taken === false) return
		const keys = shortcutLabel(accelerator, true)
		if (!onAMac(accelerator))
			return `${keys} cannot be used on this Mac, so it is not registered. Choose other keys.`
		return taken
			? `${keys} is a macOS shortcut, so it is not registered. Choose other keys.`
			: `${keys} is not registered yet. It is once Namzu Computer Use is set up and can tell that macOS does not use these keys.`
	}

	/** Asks about the keys not known yet. True when something was learned. */
	async check(accelerators: readonly string[]): Promise<boolean> {
		const fresh = [...new Set(accelerators)].filter(
			(keys) => isAccelerator(keys) && !this.known.has(keys) && !this.asking.has(keys),
		)
		// Decided here: one key the helper cannot name would fail the question about all the others.
		for (const keys of fresh) if (!onAMac(keys)) this.known.set(keys, true)
		const asked = fresh.filter(onAMac)
		if (!asked.length) return fresh.length > 0
		for (const keys of asked) this.asking.add(keys)
		try {
			const taken = await this.read(asked.map(macShortcut))
			if (!taken) return false
			for (const [index, keys] of asked.entries()) this.known.set(keys, taken[index] !== false)
			return true
		} catch {
			return false
		} finally {
			for (const keys of asked) this.asking.delete(keys)
		}
	}
}
