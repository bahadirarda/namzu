import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import {
	DOCUMENT_PREVIEW_MAX_BYTES,
	type ProjectDocument,
	documentFormatOf,
	isOfficeFileOpenedElsewhere,
	signatureMatches,
	sniffDocument,
} from '../shared/document-preview-protocol.js'
import { confineProjectPath } from './project-files.js'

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
