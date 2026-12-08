/**
 * How long an idle wake waits for one more command to end before it starts the
 * turn. Two commands that end within a moment of each other are one piece of
 * news, so the model is told once instead of once per command. Zero starts the
 * turn at once (what the tests use unless they are about this wait).
 */
let settleMs = 300

export function wakeSettleMs(): number {
	return settleMs
}

export function setWakeSettleMs(ms: number): void {
	settleMs = Math.max(0, ms)
}
