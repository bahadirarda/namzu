import type { UpdateInstallResult } from '../shared/update-protocol.js'

/** The text updater.ts answers with while its status is not yet `ready`. */
const NOT_READY = 'No update is ready to install.'

export interface SmokeUpdateRequestOptions {
	file: string
	exists(path: string): boolean
	remove(path: string): void
	install(): Promise<UpdateInstallResult>
}

/**
 * Install smoke only: a file at `file` asks for "Restart to update" the way the button does. The file
 * is taken only once the app has answered the request. The stage process writes `.ready` slightly
 * before the status turns `ready`, and a request answered "No update is ready" in that gap used to be
 * thrown away; now it stays and is asked again on the next poll.
 */
export function createSmokeUpdateRequest(options: SmokeUpdateRequestOptions): {
	poll(): Promise<void>
} {
	let busy = false
	return {
		async poll() {
			if (busy || !options.exists(options.file)) return
			busy = true
			try {
				const result = await options.install()
				const notReady = !result.ok && 'error' in result && result.error === NOT_READY
				if (!notReady) options.remove(options.file)
			} finally {
				busy = false
			}
		},
	}
}
