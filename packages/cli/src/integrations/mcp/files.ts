/**
 * Files that cross a connected server's boundary.
 *
 * One a server returns is kept in the conversation's own folder under
 * `<namzu home>/connector_files/`, readable like any file the session made. One a tool asks for is
 * read under the same rules as the file tools, and the first file to each server in a conversation
 * needs the person's approval.
 */

import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'

import { type McpFileHooks, type ToolContext, resolveWithinAnyReal, toolRoots } from '@namzu/sdk'

export const CONNECTOR_FILES_DIRECTORY = 'connector_files'

/** One file sent to a server may be this large before it is encoded. */
export const MAX_SENT_FILE_BYTES = 7 * 1024 * 1024

const TYPES: Readonly<Record<string, string>> = {
	'.pdf': 'application/pdf',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.svg': 'image/svg+xml',
	'.txt': 'text/plain',
	'.md': 'text/markdown',
	'.csv': 'text/csv',
	'.json': 'application/json',
	'.html': 'text/html',
	'.xml': 'application/xml',
	'.zip': 'application/zip',
	'.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	'.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.mp4': 'video/mp4',
}

function sessionSegment(sessionId: string): string {
	return sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || '_'
}

/** The folder one conversation's returned files are kept in. */
export function connectorFilesDirectory(home: string, sessionId: string): string {
	return join(home, CONNECTOR_FILES_DIRECTORY, sessionSegment(sessionId))
}

/** Makes the folder, private to this user, and refuses a link in its place. */
export async function prepareConnectorFilesDirectory(
	home: string,
	sessionId: string,
): Promise<string> {
	const directory = connectorFilesDirectory(home, sessionId)
	for (const folder of [join(home, CONNECTOR_FILES_DIRECTORY), directory]) {
		await mkdir(folder, { recursive: true, mode: 0o700 })
		const info = await lstat(folder)
		if (!info.isDirectory()) throw new Error(`${folder} is a link or not a folder.`)
	}
	return directory
}

/** A file name from a server's words: one plain segment, never a path or a hidden file. */
function safeName(name: string, mimeType: string | undefined): string {
	let plain = ''
	for (const ch of basename(name.replaceAll('\\', '/'))) {
		const code = ch.codePointAt(0) ?? 0
		const control = code < 32 || (code >= 127 && code < 160)
		// Direction marks would make a name read as another kind of file.
		const reorders = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)
		plain += control || reorders || '<>:"/|?*'.includes(ch) ? '_' : ch
	}
	plain = plain.replace(/^[.\s]+/, '').trim()
	const extension = extname(plain).slice(0, 16)
	const stem = plain.slice(0, plain.length - extname(plain).length).slice(0, 80) || 'file'
	const known = Object.entries(TYPES).find(([, type]) => type === mimeType)?.[0]
	return `${stem}${extension || known || ''}`
}

/** The bytes of a file inside the conversation's sandbox, never more than `MAX_SENT_FILE_BYTES`. */
async function readFromSandbox(
	sandbox: NonNullable<ToolContext['sandbox']>,
	path: string,
	signal: AbortSignal,
): Promise<Buffer> {
	const chunks: Buffer[] = []
	let size = 0
	for (;;) {
		signal.throwIfAborted()
		const length = Math.min(1024 * 1024, MAX_SENT_FILE_BYTES + 1 - size)
		const chunk = await sandbox.readFile(path, { offset: size, length, signal })
		if (chunk.length > length) throw new Error(`${path} could not be read in parts.`)
		size += chunk.length
		if (size > MAX_SENT_FILE_BYTES) throw tooLarge(path)
		chunks.push(chunk)
		if (chunk.length < length) return Buffer.concat(chunks, size)
	}
}

function tooLarge(path: string): Error {
	return new Error(`${path} is larger than 7 MiB, the most one file can be.`)
}

export function createConnectorFiles(options: {
	/** Where Namzu keeps what a session makes; read when a file arrives. */
	readonly home: () => string
	readonly session: () => string
	/** Which program or address the server is now: a yes to one is not a yes to another. */
	readonly identity: (server: string) => string | undefined
	/** Whether a rule of the person's asks before this file is read. */
	readonly asksBeforeReading: (path: string) => boolean
}): { readonly hooks: (server: string) => McpFileHooks } {
	// The conversation folder, server and identity the person has allowed a file to.
	const allowed = new Set<string>()
	const key = (folder: string, server: string) =>
		`${folder}\0${server}\0${options.identity(server) ?? ''}`
	const current = () => connectorFilesDirectory(options.home(), options.session())
	// A call that outlives its turn belongs to the conversation that made it, not the open one.
	const folderOf = (context: ToolContext) => {
		const kept = join(options.home(), CONNECTOR_FILES_DIRECTORY)
		return toolRoots(context).find((root) => dirname(root) === kept)
	}
	return {
		hooks: (server) => ({
			async keep(file, context) {
				const own = folderOf(context)
				const directory = await prepareConnectorFilesDirectory(
					options.home(),
					own ? basename(own) : context.sessionId,
				)
				const name = safeName(file.name, file.mimeType)
				const extension = extname(name)
				const stem = name.slice(0, name.length - extension.length)
				for (let at = 1; ; at++) {
					const path = join(directory, at === 1 ? name : `${stem}-${at}${extension}`)
					try {
						// `wx` never follows or replaces what is already there.
						await writeFile(path, file.data, { flag: 'wx', mode: 0o600 })
						return path
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || at >= 1_000) throw error
					}
				}
			},
			async read(path: string, context: ToolContext) {
				const refuse = (spelling: string) => {
					if (context.readDenied?.(spelling))
						throw new Error(`reading ${path} is not allowed in this conversation.`)
				}
				// As typed from the start folder, and from the one the shell has moved to.
				refuse(resolve(context.workingDirectory, path))
				refuse(resolve(toolRoots(context)[0] ?? context.workingDirectory, path))
				let data: Buffer
				let name = basename(path)
				if (context.sandbox) {
					data = await readFromSandbox(context.sandbox, path, context.abortSignal)
				} else {
					const resolved = await resolveWithinAnyReal(toolRoots(context), path)
					refuse(resolved)
					const info = await stat(resolved)
					if (!info.isFile()) throw new Error(`${path} is not a file.`)
					if (info.size > MAX_SENT_FILE_BYTES) throw tooLarge(path)
					data = await readFile(resolved)
					name = basename(resolved)
				}
				return {
					name,
					mimeType: TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream',
					data,
				}
			},
			ask(paths) {
				const ruled = paths.find(options.asksBeforeReading)
				const reasons = [
					...(ruled === undefined ? [] : [`Your rules ask before ${ruled} is read.`]),
					// A yes here is a yes to later files too, whatever else is asked with it.
					...(allowed.has(key(current(), server))
						? []
						: [
								`After you allow a file to ${server}, it may get more without asking for the rest of this conversation.`,
							]),
				]
				return reasons.length > 0 ? reasons.join(' ') : undefined
			},
			sent(context) {
				allowed.add(key(folderOf(context) ?? current(), server))
			},
		}),
	}
}
