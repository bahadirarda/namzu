import type { ToolOutputWindow } from '../types/tool/index.js'

/**
 * What a running call has printed, for a tool that does not report it as
 * progress. Keyed by the call's own abort signal, so the executor can ask at the
 * moment it stops waiting and nobody else is told.
 */
const readers = new WeakMap<AbortSignal, () => ToolOutputWindow | undefined>()

export function offerPrintedOutput(
	signal: AbortSignal,
	read: () => ToolOutputWindow | undefined,
): void {
	readers.set(signal, read)
}

export function readPrintedOutput(signal: AbortSignal): ToolOutputWindow | undefined {
	return readers.get(signal)?.()
}

/**
 * Whether the calls a running call made could have changed something. The
 * executor knows; a tool that writes its own stop message asks it here.
 */
const changes = new WeakMap<AbortSignal, () => boolean>()

export function offerMayChange(signal: AbortSignal, read: () => boolean): void {
	changes.set(signal, read)
}

export function readMayChange(signal: AbortSignal): boolean | undefined {
	return changes.get(signal)?.()
}
