/** Why a check the person asked for did not pass. */
export type DocumentRuntimeFailure = 'missing' | 'timeout' | 'import' | 'start'

/** The result of one check the person asked for, with the time it ran. */
export type DocumentRuntimeCheck =
	| { ok: true; at: string }
	| { ok: false; reason: DocumentRuntimeFailure; detail: string; at: string }

/**
 * What Settings shows about the Python the app carries. `installed` is read from the files on disk
 * and never from running Python; `check` is there only after the person pressed Check.
 */
export type DocumentRuntimeStatus =
	| {
			state: 'installed'
			runtimeVersion: string
			pythonVersion: string
			packageCount: number
			/** Libraries added with `pip install` into Namzu's own environment. */
			addedCount: number
			root: string
			source: 'bundled' | 'home'
			check?: DocumentRuntimeCheck
	  }
	/** A check the person asked for is running. */
	| { state: 'checking' }
	/** The folder is truly absent or unreadable. */
	| { state: 'missing'; detail: string }

export interface DocumentRuntimeRequest {
	/** Run a real check now and answer with its result. */
	recheck?: boolean
}
