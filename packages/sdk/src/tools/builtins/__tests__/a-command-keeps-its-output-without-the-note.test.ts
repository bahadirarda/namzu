import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'

import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { BashTool } from '../bash.js'

/** The note on a search from the top of a disk is loaded after the command has run. */
vi.mock('../search-root-note.js', () => {
	throw new Error('the file is gone')
})

const run = (command: string) =>
	BashTool.execute(BashTool.inputSchema.parse({ command }), {
		workingDirectory: tmpdir(),
		abortSignal: new AbortController().signal,
		env: { PATH: '/usr/bin:/bin' },
		log: () => {},
	} as unknown as ToolContext) as Promise<ToolResult>

describe.skipIf(process.platform === 'win32')('when the note cannot be loaded', () => {
	it('keeps the output of a command that succeeded', async () => {
		const result = await run('echo it-ran')
		expect(result.success).toBe(true)
		expect(result.output).toContain('it-ran')
	})

	it('keeps the output of a command that failed', async () => {
		const result = await run('echo it-ran; exit 3')
		expect(result.success).toBe(false)
		expect(result.output).toContain('it-ran')
	})
})
