import { CUA_DRIVER_MIN_VERSION } from './provision.js'

/** The driver is older than the oldest build this package will drive. */
export class CuaDriverTooOldError extends Error {
	override readonly name = 'CuaDriverTooOldError'

	constructor(
		readonly found: string,
		readonly minimum: string,
	) {
		super(
			`cua-driver ${found} is older than ${minimum}, the oldest Namzu will drive: older builds can send a click to the wrong monitor. Remove the configured path so the pinned build is used, or install ${minimum} or newer.`,
		)
	}
}

/** `0.73.1` or `v0.73.1-rc.1` → `[0, 73, 1]`; undefined when the text carries no three-part number. */
export function parseDriverVersion(text: string): readonly [number, number, number] | undefined {
	const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(text.trim())
	if (!match) return undefined
	return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`; undefined when either is unreadable. */
export function compareDriverVersions(a: string, b: string): number | undefined {
	const left = parseDriverVersion(a)
	const right = parseDriverVersion(b)
	if (!left || !right) return undefined
	for (let i = 0; i < 3; i++) {
		const delta = (left[i] as number) - (right[i] as number)
		if (delta !== 0) return delta
	}
	return 0
}

/**
 * Refuses a driver older than the minimum. A driver that does not report a
 * version, or reports one that cannot be read, is let through: refusing on
 * silence would stop a build that works.
 */
export function assertDriverVersion(
	reported: string | undefined,
	minimum: string = CUA_DRIVER_MIN_VERSION,
): void {
	if (reported === undefined) return
	const order = compareDriverVersions(reported, minimum)
	if (order !== undefined && order < 0) throw new CuaDriverTooOldError(reported, minimum)
}
