/** Why a check the person asked for did not pass. */
export type DocumentRuntimeFailure = 'missing' | 'timeout' | 'import' | 'start'

/** The result of one check the person asked for, with the time it ran. */
export type DocumentRuntimeCheck =
	| { ok: true; at: string }
	| { ok: false; reason: DocumentRuntimeFailure; detail: string; at: string }

/** Why the engine could not fetch a runtime. */
export type PythonInstallFailure = 'network' | 'checksum' | 'disk' | 'unpack' | 'unsupported'

/**
 * What Settings shows about Namzu's Python. `installed` is read from the files on disk and never
 * from running Python; `check` is there only after the person pressed Check. `external` marks a
 * runtime that did not come with this copy of the app; `installing` and `failed` are only ever that.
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
			source: 'bundled' | 'home' | 'desktop'
			check?: DocumentRuntimeCheck
	  }
	/** A check the person asked for is running. */
	| { state: 'checking'; external?: true }
	/** The folder is truly absent or unreadable. */
	| { state: 'missing'; detail: string; external?: true }
	/** The engine is fetching a runtime now. */
	| { state: 'installing'; phase: 'downloading' | 'unpacking'; percent?: number }
	/** The last fetch did not finish. */
	| { state: 'failed'; reason?: PythonInstallFailure }

export interface DocumentRuntimeRequest {
	/** Run a real check now and answer with its result. */
	recheck?: boolean
}
