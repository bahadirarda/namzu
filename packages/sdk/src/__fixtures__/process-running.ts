import { readFileSync } from 'node:fs'

/**
 * Whether a process is still running. One that was killed and not yet collected
 * answers a signal on Linux all the same; it is not running.
 */
export function running(pid: number): boolean {
	try {
		process.kill(pid, 0)
	} catch {
		return false
	}
	if (process.platform !== 'linux') return true
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, 'utf-8')
		return !stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')
	} catch {
		return false
	}
}
