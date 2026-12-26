/**
 * A ZIP the Files pane looks into: how large it may be and what the host answers when asked for
 * its bytes. Nothing is ever unpacked onto the disk; one entry at a time is read in memory.
 */
export const ARCHIVE_MAX_BYTES = 45 * 1024 * 1024

export type ProjectArchive =
	| { kind: 'archive'; size: number; bytes: Uint8Array }
	| { kind: 'too-large'; size: number }

export const isArchivePath = (path: string) => /\.zip$/i.test(path)
