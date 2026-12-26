import { constants } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import {
	ARCHIVE_MAX_BYTES,
	type ProjectArchive,
	isArchivePath,
} from '../shared/archive-protocol.js'
import {
	DOCUMENT_PREVIEW_MAX_BYTES,
	type ProjectDocument,
	documentFormatOf,
	isOfficeFileOpenedElsewhere,
	signatureMatches,
	sniffDocument,
} from '../shared/document-preview-protocol.js'
import { ProjectPathError, confineProjectPath } from './project-files.js'

const refuse = (reason: string): ProjectDocument => ({ kind: 'refused', reason })

/**
 * The bytes of one document in a project, for the page that draws it. The path goes through the
 * same check as every other project file read (inside the folder after symlinks, never `.git`), the
 * name must be a kind the viewer draws, and the first bytes must agree with the name. Answers carry
 * plain sentences and never a path.
 */
export async function readProjectDocument(root: string, path: unknown): Promise<ProjectDocument> {
	const { absolute, relative } = await confineProjectPath(root, path)
	return readDocumentAt(absolute, relative)
}

/** A document the host already decided may be read (a handed-over file outside the folder): the same checks on its bytes. */
export async function readDocumentAt(absolute: string, relative: string): Promise<ProjectDocument> {
	if (isOfficeFileOpenedElsewhere(relative))
		return refuse('This kind of file is older than the preview can show. Open it with its own app.')
	const format = documentFormatOf(relative)
	if (!format) return refuse('This kind of file cannot be previewed.')
	const info = await stat(absolute)
	if (!info.isFile()) return refuse('That is not a file.')
	if (info.size > DOCUMENT_PREVIEW_MAX_BYTES)
		return refuse('This file is too large to preview. Open it with its own app.')
	const handle = await open(absolute, 'r')
	let bytes: Buffer
	try {
		bytes = Buffer.alloc(Math.min(info.size, DOCUMENT_PREVIEW_MAX_BYTES))
		let filled = 0
		while (filled < bytes.length) {
			const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled)
			if (bytesRead === 0) break
			filled += bytesRead
		}
		bytes = bytes.subarray(0, filled)
	} finally {
		await handle.close()
	}
	const signature = sniffDocument(bytes)
	if (signature === 'ole')
		return refuse(
			'This file is protected with a password or saved in an older format, so it cannot be previewed. Open it with its own app.',
		)
	if (!signatureMatches(format, signature))
		return refuse('This file is not what its name says, so it cannot be previewed.')
	return {
		kind: 'document',
		format,
		name: basename(absolute),
		size: bytes.length,
		bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
	}
}

/**
 * The bytes of one ZIP in a project, for the pane that looks into it: the same path check as a
 * document, a name that says ZIP, and its own bound on size.
 */
export async function readProjectArchive(root: string, path: unknown): Promise<ProjectArchive> {
	const { absolute, relative } = await confineProjectPath(root, path)
	return readArchiveAt(absolute, relative, async (opened) => {
		// A folder on the way may have been swapped for a link after the check above.
		const now = await stat((await confineProjectPath(root, relative)).absolute)
		if (now.ino !== opened.ino || now.dev !== opened.dev)
			throw new ProjectPathError('That file changed while it was opened.')
	})
}

export async function readArchiveAt(
	absolute: string,
	relative: string,
	verify?: (opened: { dev: number; ino: number }) => Promise<void>,
): Promise<ProjectArchive> {
	if (!isArchivePath(relative)) throw new ProjectPathError('That file is not a ZIP.')
	// Never a link swapped in for the file itself, and never a pipe that waits for a writer.
	const handle = await open(
		absolute,
		constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0),
	)
	try {
		const info = await handle.stat()
		if (!info.isFile()) throw new ProjectPathError('That path is not a file.')
		await verify?.(info)
		if (info.size > ARCHIVE_MAX_BYTES) return { kind: 'too-large', size: info.size }
		const bytes = Buffer.alloc(info.size)
		let filled = 0
		while (filled < bytes.length) {
			const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled)
			if (bytesRead === 0) break
			filled += bytesRead
		}
		return {
			kind: 'archive',
			size: info.size,
			bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, filled),
		}
	} finally {
		await handle.close()
	}
}
