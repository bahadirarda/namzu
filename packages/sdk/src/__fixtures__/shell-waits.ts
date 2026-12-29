/**
 * Loops for a shell command a test holds and releases. A test run that is stopped in the middle
 * runs no clean-up, and a loop that only waits for its release then stays on the machine for days:
 * these also end when the test's process is gone, or the folder the release would appear in.
 */

/** True, as a shell condition, while the test's process lives and `folder` stands. */
export function whileRunLasts(folder: string, pid: number = process.pid): string {
	return `kill -0 ${pid} 2>/dev/null && [ -d '${folder}' ]`
}

/** Holds the command until the test makes `file`; exits 1 once nothing can make it any more. */
export function waitForFile(file: string, folder: string, pid: number = process.pid): string {
	return `until [ -e '${file}' ]; do ${whileRunLasts(folder, pid)} || exit 1; sleep 0.05; done`
}
