/**
 * A friendly name for a machine, such as `quiet-harbor`: two short words from small built-in
 * lists. It is made once and kept, so it says nothing about the computer or its owner, unlike
 * the host name, which often carries a person's name.
 *
 * Pure and dependency-free, so a screen can import it from `@namzu/sdk/machine-name` without
 * pulling in the engine.
 */

const ADJECTIVES = [
	'amber',
	'bold',
	'bright',
	'brisk',
	'calm',
	'clever',
	'cosy',
	'crisp',
	'dawn',
	'eager',
	'early',
	'fair',
	'fresh',
	'gentle',
	'golden',
	'happy',
	'honest',
	'jolly',
	'keen',
	'kind',
	'light',
	'lively',
	'lucky',
	'mellow',
	'merry',
	'mild',
	'neat',
	'noble',
	'quick',
	'quiet',
	'rapid',
	'ready',
	'silver',
	'smooth',
	'snug',
	'steady',
	'sunny',
	'swift',
	'tidy',
	'warm',
] as const

const NOUNS = [
	'acorn',
	'anchor',
	'aspen',
	'bay',
	'birch',
	'breeze',
	'brook',
	'canyon',
	'cedar',
	'cliff',
	'cloud',
	'cove',
	'creek',
	'dune',
	'falcon',
	'fern',
	'field',
	'fjord',
	'forest',
	'garden',
	'glade',
	'grove',
	'harbor',
	'heron',
	'hill',
	'island',
	'lagoon',
	'lake',
	'maple',
	'meadow',
	'orchard',
	'otter',
	'pebble',
	'pine',
	'river',
	'spruce',
	'summit',
	'trail',
	'valley',
	'willow',
] as const

/** How many different names there are. */
export const MACHINE_NAME_COUNT = ADJECTIVES.length * NOUNS.length

/** A number in `[0, max)`; the default draws from the system's random source. */
export type MachineNameRandom = (max: number) => number

function systemRandom(max: number): number {
	const limit = Math.floor(0x1_0000_0000 / max) * max
	const buffer = new Uint32Array(1)
	for (;;) {
		globalThis.crypto.getRandomValues(buffer)
		const draw = buffer[0] as number
		if (draw < limit) return draw % max
	}
}

/** Two words joined by a hyphen, for example `quiet-harbor`. */
export function generateMachineName(random: MachineNameRandom = systemRandom): string {
	const adjective = ADJECTIVES[random(ADJECTIVES.length)] ?? ADJECTIVES[0]
	const noun = NOUNS[random(NOUNS.length)] ?? NOUNS[0]
	return `${adjective}-${noun}`
}

/**
 * A name different from `current`; the lists are small enough that two draws in a row can
 * match, and "another" must read as another.
 */
export function generateAnotherMachineName(
	current: string | undefined,
	random: MachineNameRandom = systemRandom,
): string {
	for (let attempt = 0; attempt < 8; attempt++) {
		const next = generateMachineName(random)
		if (next !== current) return next
	}
	return generateMachineName(random)
}
