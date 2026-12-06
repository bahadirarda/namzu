/** Why the app's Python for documents does not work. */
export type DocumentRuntimeFailure = 'missing' | 'timeout' | 'import' | 'start'

/** What Settings shows about the Python the app carries for documents. */
export type DocumentRuntimeStatus =
	| {
			state: 'ready'
			runtimeVersion: string
			pythonVersion: string
			packageCount: number
			/** Libraries added with `pip install` into Namzu's own environment. */
			addedCount: number
			root: string
			source: 'bundled' | 'home'
			checkedAt: string
	  }
	| { state: 'checking' }
	| { state: 'unavailable'; reason: DocumentRuntimeFailure; detail: string }

export interface DocumentRuntimeRequest {
	/** Run the check again now and answer with its result. */
	recheck?: boolean
}
