import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { BashTool } from '../bash.js'
import { lookupRipgrep } from '../ripgrep.js'

const posix = process.platform !== 'win32'
const bundled = lookupRipgrep({ env: {} })

let work: string

beforeEach(() => {
	work = mkdtempSync(join(tmpdir(), 'namzu-rg-shell-'))
	// Keep the shell from adding login directories or the host Node directory, either of which may contain rg.
	vi.stubEnv('NAMZU_DISABLE_LOGIN_PATH', '1')
	vi.stubEnv('NAMZU_NO_BUNDLED_RG', undefined)
	vi.stubEnv('NAMZU_RG_PATH', undefined)
	symlinkSync(process.execPath, join(work, 'node'))
})

afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(work)
})

function turn(workingDirectory: string, env: Record<string, string>): ToolContext {
	return {
		workingDirectory,
		abortSignal: new AbortController().signal,
		env,
		log: () => {},
	} as unknown as ToolContext
}

const bash = BashTool as unknown as {
	execute(
		input: { command: string; timeout: number },
		context: ToolContext,
	): Promise<{ output: string }>
}

describe.skipIf(!posix)('rg in a shell command', () => {
	it.skipIf(!bundled.found)(
		'is the bundled program when the machine has none of its own',
		async () => {
			const result = await bash.execute(
				{ command: 'rg --version', timeout: 20_000 },
				turn(work, { PATH: work }),
			)
			expect(result.output).toMatch(/ripgrep \d+\.\d+\.\d+/)
		},
	)

	it("is the person's own rg when they have one, because the bundled folder is last", async () => {
		const own = join(work, 'own-bin')
		mkdirSync(own)
		writeFileSync(join(own, 'rg'), '#!/bin/sh\necho my-own-rg\n')
		chmodSync(join(own, 'rg'), 0o755)
		// The bundled binary is any executable the setting names; its folder must come after the person's.
		const fake = join(work, 'bundled-bin')
		mkdirSync(fake)
		writeFileSync(join(fake, 'rg'), '#!/bin/sh\necho the-bundled-rg\n')
		chmodSync(join(fake, 'rg'), 0o755)
		vi.stubEnv('NAMZU_RG_PATH', join(fake, 'rg'))
		const result = await bash.execute(
			{ command: 'rg', timeout: 20_000 },
			turn(work, { PATH: [work, own].join(delimiter) }),
		)
		expect(result.output).toContain('my-own-rg')
		const without = await bash.execute(
			{ command: 'rg', timeout: 20_000 },
			turn(work, { PATH: work }),
		)
		expect(without.output).toContain('the-bundled-rg')
	})
})
