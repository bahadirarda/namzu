import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { ToolContext } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
	MAX_SENT_FILE_BYTES,
	connectorFilesDirectory,
	createConnectorFiles,
	prepareConnectorFilesDirectory,
} from './files.js'

let root: string
let home: string
let work: string

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-connector-files-')))
	home = join(root, 'home')
	work = join(root, 'work')
	mkdirSync(home)
	mkdirSync(work)
})

afterEach(() => {
	rmSync(root, { recursive: true, force: true })
})

function context(extra: Partial<ToolContext> = {}): ToolContext {
	return {
		sessionId: 'conversation-one',
		workingDirectory: work,
		abortSignal: new AbortController().signal,
		...extra,
	} as ToolContext
}

function connector(
	options: { identity?: () => string; asked?: (path: string) => boolean } = {},
	session = () => 'conversation-one',
) {
	return createConnectorFiles({
		home: () => home,
		session,
		identity: options.identity ?? (() => 'at-one'),
		asksBeforeReading: options.asked ?? (() => false),
	}).hooks('drive')
}

const returned = (name: string, text: string, mimeType?: string) => ({
	name,
	data: Buffer.from(text),
	...(mimeType ? { mimeType } : {}),
})

describe('a file a server returns', () => {
	it('is kept in the conversation’s own folder, private, and never over another', async () => {
		const files = connector()

		const first = await files.keep?.(returned('report.pdf', 'one'), context())
		const second = await files.keep?.(returned('report.pdf', 'two'), context())

		const folder = connectorFilesDirectory(home, 'conversation-one')
		expect(first).toBe(join(folder, 'report.pdf'))
		expect(second).toBe(join(folder, 'report-2.pdf'))
		expect(readFileSync(first as string, 'utf8')).toBe('one')
		expect(statSync(first as string).mode & 0o077).toBe(0)
	})

	it.each([
		['../../escape.sh', undefined, 'escape.sh'],
		['..\\..\\escape.sh', undefined, 'escape.sh'],
		['.hidden', undefined, 'hidden'],
		['invoice\u202Efdp.exe', undefined, 'invoice_fdp.exe'],
		['', 'application/pdf', 'file.pdf'],
	])('gets one plain name whatever the server calls it (%j)', async (name, type, kept) => {
		const path = await connector().keep?.(returned(name, 'x', type), context())

		expect(path).toBe(join(connectorFilesDirectory(home, 'conversation-one'), kept))
	})

	it('is not written through a link left in the folder’s place', async () => {
		await prepareConnectorFilesDirectory(home, 'other')
		const elsewhere = join(root, 'elsewhere')
		mkdirSync(elsewhere)
		symlinkSync(elsewhere, connectorFilesDirectory(home, 'conversation-one'))

		await expect(connector().keep?.(returned('a.txt', 'x'), context())).rejects.toThrow()
		expect(existsSync(join(elsewhere, 'a.txt'))).toBe(false)
	})
})

describe('a file a tool asks to send', () => {
	it('is read from the conversation’s folder, with its type', async () => {
		writeFileSync(join(work, 'notes.md'), '# notes')

		const file = await connector().read?.('notes.md', context())

		expect(file).toEqual({
			name: 'notes.md',
			mimeType: 'text/markdown',
			data: Buffer.from('# notes'),
		})
	})

	it('is refused outside the folders the file tools read', async () => {
		await expect(connector().read?.('/etc/hosts', context())).rejects.toThrow()
	})

	it('is refused where reading is denied, by any spelling of the path', async () => {
		writeFileSync(join(work, 'secret.txt'), 'x')
		const readDenied = (path: string) => path.endsWith('secret.txt')

		await expect(
			connector().read?.('secret.txt', context({ readDenied } as Partial<ToolContext>)),
		).rejects.toThrow('not allowed')
	})

	it('is refused when it is larger than one file can be', async () => {
		const path = join(work, 'big.bin')
		writeFileSync(path, '')
		truncateSync(path, MAX_SENT_FILE_BYTES + 1)

		await expect(connector().read?.('big.bin', context())).rejects.toThrow('7 MiB')
	})

	it('is read inside the sandbox when the conversation has one, to the same limit', async () => {
		const data = Buffer.alloc(MAX_SENT_FILE_BYTES + 1)
		const sandbox = {
			readFile: async (_path: string, { offset, length }: { offset: number; length: number }) =>
				data.subarray(offset, offset + length),
		} as unknown as ToolContext['sandbox']

		await expect(connector().read?.('/sandbox/big.bin', context({ sandbox }))).rejects.toThrow(
			'7 MiB',
		)
	})
})

describe('the person’s yes to sending files', () => {
	it('is asked for the first file to a server in a conversation, and not after one was sent', () => {
		const files = connector()
		expect(files.ask?.(['a.txt'])).toContain('drive')

		// Asked and refused, it is asked again.
		expect(files.ask?.(['a.txt'])).toContain('drive')

		files.sent?.(context())
		expect(files.ask?.(['b.txt'])).toBeUndefined()
	})

	it('is asked again in another conversation, and when the server became another program', () => {
		let session = 'conversation-one'
		let identity = 'at-one'
		const files = connector({ identity: () => identity }, () => session)
		files.sent?.(context())

		identity = 'at-two'
		expect(files.ask?.(['a.txt'])).toBeDefined()

		identity = 'at-one'
		session = 'conversation-two'
		expect(files.ask?.(['a.txt'])).toBeDefined()
		expect(dirname(connectorFilesDirectory(home, session))).toBe(join(home, 'connector_files'))
	})

	it('is asked every time for a file a rule of theirs asks before reading', () => {
		const files = connector({ asked: (path) => path.endsWith('.env') })
		files.sent?.(context())

		expect(files.ask?.(['a.txt', 'app.env'])).toContain('app.env')
		expect(files.ask?.(['a.txt'])).toBeUndefined()
	})
})
