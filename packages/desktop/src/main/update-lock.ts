import { closeSync, openSync } from 'node:fs'
import { win32 } from 'node:path'

/**
 * The launch guard. namzu-updater holds `%LOCALAPPDATA%\Namzu\updating.lock` open with no sharing
 * for the whole swap, and the system deletes it if the helper dies. A start that finds it held
 * must not run: the install folder is being renamed under it. Node cannot open a mutex, so the
 * file is what the app looks at; the helper holds the mutex too, for the installer.
 */
export type LockState = 'free' | 'held'

export const pollMs = 250
/** After this long the waiting window offers Quit. */
export const slowAfterMs = 60_000

export function updateLockPath(localAppData: string): string {
	return win32.join(localAppData, 'Namzu', 'updating.lock')
}

export interface ProbeDeps {
	open?: (path: string) => number
	close?: (fd: number) => void
}

/**
 * `held` when the file cannot be opened because another handle has it with no sharing.
 * A file that opens is a stale leftover and a missing one means no update: both are free.
 */
export function probeLock(path: string, deps: ProbeDeps = {}): LockState {
	try {
		const fd = (deps.open ?? ((p) => openSync(p, 'r')))(path)
		;(deps.close ?? closeSync)(fd)
		return 'free'
	} catch (error) {
		const code = (error as NodeJS.ErrnoException | undefined)?.code
		return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ? 'held' : 'free'
	}
}

/** The small window shown while the lock is held. */
export interface UpdateNotice {
	/** After a long wait: says so and offers Quit. */
	slow(): void
	close(): void
}

export interface WaitDeps {
	probe: () => LockState
	sleep: (ms: number) => Promise<void>
	now: () => number
	/** Shows the notice; `onQuit` is called when the person presses Quit. */
	showNotice: (onQuit: () => void) => UpdateNotice
	record: (event: string, details?: Record<string, unknown>) => void
}

/**
 * Called right after the single-instance lock. `free`: nothing is updating, start as usual.
 * `waited`: an update was running and has ended. `quit`: the person gave up waiting.
 */
export async function waitWhileUpdating(deps: WaitDeps): Promise<'free' | 'waited' | 'quit'> {
	if (deps.probe() === 'free') return 'free'
	const began = deps.now()
	let quit = false
	const notice = deps.showNotice(() => {
		quit = true
	})
	deps.record('update_wait_started')
	let slow = false
	try {
		while (deps.probe() === 'held') {
			if (quit) {
				deps.record('update_wait_quit', { waitedMs: deps.now() - began })
				return 'quit'
			}
			if (!slow && deps.now() - began >= slowAfterMs) {
				slow = true
				notice.slow()
				deps.record('update_wait_slow')
			}
			await deps.sleep(pollMs)
		}
	} finally {
		notice.close()
	}
	deps.record('update_wait_ended', { waitedMs: deps.now() - began })
	return 'waited'
}
