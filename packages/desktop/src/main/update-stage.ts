import { type ChildProcess, spawn } from 'node:child_process'
import { constants, setPriority } from 'node:os'

/**
 * Staging the downloaded update: the app runs the downloaded installer as `--stage /S`, which
 * unpacks the new copy beside the installed one (`<folder>.update-<version>`) while the app keeps
 * working. It is an accelerator and never a requirement: any failure only means the restart does
 * the whole install itself, with its own window.
 */
export interface StageOutcome {
	ok: boolean
	/** Why it did not stage; the installer's own log has the detail. */
	reason?: 'exit' | 'timeout' | 'spawn'
	code?: number | null
}

/** Staging that has not finished by then is stopped; the restart installs in the usual way. */
export const stageCapMs = 10 * 60_000

export interface StageDeps {
	spawn?: (file: string, args: string[]) => ChildProcess
	/** Lowers the priority of the child so the person's work is not slowed. */
	lower?: (pid: number) => void
	setTimer?: (run: () => void, ms: number) => () => void
	capMs?: number
}

const realSpawn = (file: string, args: string[]): ChildProcess =>
	spawn(file, args, { windowsHide: true, stdio: 'ignore', detached: false })

const realLower = (pid: number): void => {
	setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL)
}

const realTimer = (run: () => void, ms: number): (() => void) => {
	const timer = setTimeout(run, ms)
	timer.unref?.()
	return () => clearTimeout(timer)
}

/** Runs `<installer> --stage /S` and resolves with how it ended. Never rejects. */
export function runStage(file: string, deps: StageDeps = {}): Promise<StageOutcome> {
	return new Promise((resolve) => {
		let child: ChildProcess
		try {
			child = (deps.spawn ?? realSpawn)(file, ['--stage', '/S'])
		} catch {
			resolve({ ok: false, reason: 'spawn' })
			return
		}
		let settled = false
		const finish = (outcome: StageOutcome): void => {
			if (settled) return
			settled = true
			cancelTimer()
			resolve(outcome)
		}
		if (child.pid !== undefined) {
			try {
				;(deps.lower ?? realLower)(child.pid)
			} catch {
				// A priority that cannot be lowered only means staging runs at the usual one.
			}
		}
		const cancelTimer = (deps.setTimer ?? realTimer)(() => {
			try {
				child.kill()
			} catch {
				// Already gone.
			}
			finish({ ok: false, reason: 'timeout' })
		}, deps.capMs ?? stageCapMs)
		child.once('error', () => finish({ ok: false, reason: 'spawn' }))
		child.once('exit', (code) =>
			finish(code === 0 ? { ok: true, code } : { ok: false, reason: 'exit', code }),
		)
	})
}
