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
/**
 * A start that finds the lock held shows its notice this long and then ends. The helper starts the
 * app itself when it is done, so a waiting copy has nothing to add, and one that stayed would sit in
 * the install folder (blocking the swap until the helper ended it) and hold the single-instance lock
 * against the app the helper starts.
 */
export const handOffAfterMs = 3_000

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
	close(): void
}

export interface WaitDeps {
	probe: () => LockState
	sleep: (ms: number) => Promise<void>
	now: () => number
	showNotice: () => UpdateNotice
	record: (event: string, details?: Record<string, unknown>) => void
}

/**
 * Called right after the single-instance lock. `free`: nothing is updating, start as usual.
 * `waited`: an update was running and ended within the notice time, start as usual.
 * `handed-off`: it is still running; the helper starts the app when it is done, so this start ends.
 */
export async function waitWhileUpdating(deps: WaitDeps): Promise<'free' | 'waited' | 'handed-off'> {
	if (deps.probe() === 'free') return 'free'
	const began = deps.now()
	// The line is written before the window exists: whoever sees the notice can rely on the log
	// already saying the start is waiting (the update smoke reads it the moment the title shows).
	deps.record('update_wait_started')
	const notice = deps.showNotice()
	try {
		while (deps.probe() === 'held') {
			if (deps.now() - began >= handOffAfterMs) {
				deps.record('update_wait_handed_off', { waitedMs: deps.now() - began })
				return 'handed-off'
			}
			await deps.sleep(pollMs)
		}
	} finally {
		notice.close()
	}
	deps.record('update_wait_ended', { waitedMs: deps.now() - began })
	return 'waited'
}
