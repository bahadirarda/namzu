/**
 * Whether anyone is looking at this conversation, for the one place deep in the engine that asks: a
 * step that works the computer waits while nobody is. A process that is not kept is always looked
 * at. It imports nothing, so asking costs a start nothing.
 */
export interface Attendance {
	/** Resolves once someone looks; rejects when `signal` aborts first. */
	wait(signal?: AbortSignal): Promise<void>
}

let current: Attendance | undefined

export function setAttendance(attendance: Attendance | undefined): void {
	current = attendance
}

/** Whether this process is one that can be left with nobody looking. */
export function canBeUnattended(): boolean {
	return current !== undefined
}

export async function someoneLooking(signal?: AbortSignal): Promise<void> {
	await current?.wait(signal)
}
