/**
 * The files of a project made without a folder: what the Context tab lists, copies in and takes
 * out. Everything lives under the project's own files folder in the Namzu home; paths here are
 * relative to it, written with `/`, and never leave it.
 */

/** A file above this size asks before it is copied in. */
export const PROJECT_FILE_LARGE_BYTES = 512 * 1024 * 1024
/** A file dropped without a path on disk (dragged from another app) is taken up to this size. */
export const PROJECT_DROPPED_BLOB_MAX_BYTES = 32 * 1024 * 1024
/** The most entries one listing carries; more is said as "and more". */
export const PROJECT_FILES_LIST_MAX = 5000
/** The most files one copy takes, so a drop of a whole disk is refused in words. */
export const PROJECT_COPY_FILES_MAX = 20_000

export interface ProjectFileEntry {
	/** Relative to the files folder, `/` between parts. */
	path: string
	name: string
	kind: 'file' | 'folder'
	size: number
	/** Milliseconds since the epoch. */
	modified: number
}

export interface ProjectFilesView {
	entries: ProjectFileEntry[]
	/** The listing stopped at the limit; there is more than is shown. */
	truncated: boolean
}

export interface ProjectStorageView {
	usedBytes: number
	/** The walk ran out of time: the number is a floor. */
	capped: boolean
	/** Free space on the volume the files live on; absent when the system could not say. */
	freeBytes?: number
}

/** What the person (or a drop) asked to copy in. */
export type ProjectFilesAddRequest =
	| { from: 'files' | 'folder'; into: string }
	| {
			from: 'dropped'
			into: string
			paths: string[]
			/** Files that came without a path on disk, with their bytes. */
			blobs?: { name: string; data: Uint8Array }[]
			/** Names of dropped files that came without a path and were too large to take as bytes. */
			unreadable?: string[]
	  }

export interface ProjectFilesRefusal {
	name: string
	reason: string
}

export interface ProjectFilesAddResult {
	/** Top-level names now in the project. */
	added: string[]
	/** Files copied in all, counting those inside folders. */
	copied: number
	refused: ProjectFilesRefusal[]
	/** Nothing was copied yet: these files are large; confirm to copy everything. */
	confirm?: { token: string; large: { name: string; bytes: number }[] }
	/** The person closed the dialog. */
	cancelled?: true
}
