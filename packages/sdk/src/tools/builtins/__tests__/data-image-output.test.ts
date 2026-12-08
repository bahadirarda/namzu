import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { BashTool } from '../bash.js'
import { DATA_IMAGE_MAX_CHARS, dataImageResult } from '../data-image-output.js'

// A valid 1x1 PNG.
const PNG =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs) removeTempDir(dir)
	dirs.length = 0
})
const signal = new AbortController().signal

describe('a command that prints one data:image block', () => {
	it('returns the picture as an image block', async () => {
		const result = await dataImageResult(`data:image/png;base64,${PNG}\n`, signal)
		expect(result?.success).toBe(true)
		expect(Array.isArray(result?.content)).toBe(true)
		const blocks = result?.content as readonly { type: string; mediaType?: string }[]
		expect(blocks.map((b) => b.type)).toEqual(['text', 'image'])
		expect(blocks[1]?.mediaType).toBe('image/png')
		expect(result?.output).toContain('image/png')
	})

	it('names the type the bytes really are, not the one the output claimed', async () => {
		const result = await dataImageResult(`data:image/jpeg;base64,${PNG}`, signal)
		const blocks = result?.content as readonly { type: string; mediaType?: string }[]
		expect(blocks[1]?.mediaType).toBe('image/png')
		expect(result?.output).toContain('image/png')
	})

	it('leaves anything else as text', async () => {
		expect(await dataImageResult(`here: data:image/png;base64,${PNG}`, signal)).toBeUndefined()
		expect(await dataImageResult(`data:image/png;base64,${PNG}\nmore`, signal)).toBeUndefined()
		expect(await dataImageResult('data:image/svg+xml;base64,PHN2Zy8+', signal)).toBeUndefined()
		expect(await dataImageResult('hello', signal)).toBeUndefined()
		expect(
			await dataImageResult(`data:image/png;base64,${'A'.repeat(DATA_IMAGE_MAX_CHARS)}`, signal),
		).toBeUndefined()
	})

	it('says so in text when the bytes are not an image', async () => {
		const result = await dataImageResult('data:image/png;base64,AAAA', signal)
		expect(result?.content).toBeUndefined()
		expect(result?.output).toContain('cannot be shown')
	})

	it('is what the bash tool returns, and a failing command is not', async () => {
		const workingDirectory = mkdtempSync(join(tmpdir(), 'namzu-data-image-'))
		dirs.push(workingDirectory)
		const run = (command: string) =>
			BashTool.execute(
				BashTool.inputSchema.parse({ command, timeout: 20_000 }) as never,
				{ workingDirectory } as ToolContext,
			)
		const shown = await run(`printf 'data:image/png;base64,${PNG}'`)
		expect(shown.success).toBe(true)
		expect(Array.isArray(shown.content)).toBe(true)
		const plain = await run('echo hi')
		expect(plain.content).toBeUndefined()
		const none = await run('grep -q zzz /dev/null')
		expect(none.success).toBe(true)
		expect(none.output).toContain('[Exit code 1: No matches found]')
	})
})
