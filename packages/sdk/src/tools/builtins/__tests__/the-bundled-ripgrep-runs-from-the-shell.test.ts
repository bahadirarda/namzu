import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { BashTool } from '../bash.js'
import { lookupRipgrep } from '../ripgrep.js'

const posix = process.platform !== 'win32'
const bundled = lookupRipgrep({ env: {} })

afterEach(() => vi.unstubAllEnvs())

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
			const work = mkdtempSync(join(tmpdir(), 'namzu-rg-shell-'))
			// A PATH with the system's commands and no rg.
			const result = await bash.execute(
				{ command: 'rg --version', timeout: 20_000 },
				turn(work, { PATH: '/usr/bin:/bin' }),
			)
			expect(result.output).toMatch(/ripgrep \d+\.\d+\.\d+/)
		},
	)

	it("is the person's own rg when they have one, because the bundled folder is last", async () => {
		const work = mkdtempSync(join(tmpdir(), 'namzu-rg-own-'))
		const own = join(work, 'own-bin')
		mkdirSync(own)
		writeFileSync(join(own, 'rg'), '#!/bin/sh\necho my-own-rg\n')
		chmodSync(join(own, 'rg'), 0o755)
		// The bundled binary is any executable the setting names; its folder must come after the person's.
		const fake = mkdtempSync(join(tmpdir(), 'namzu-rg-bundled-'))
		writeFileSync(join(fake, 'rg'), '#!/bin/sh\necho the-bundled-rg\n')
		chmodSync(join(fake, 'rg'), 0o755)
		vi.stubEnv('NAMZU_RG_PATH', join(fake, 'rg'))
		const result = await bash.execute(
			{ command: 'rg', timeout: 20_000 },
			turn(work, { PATH: ['/usr/bin', '/bin', own].join(delimiter) }),
		)
		expect(result.output).toContain('my-own-rg')
		const without = await bash.execute(
			{ command: 'rg', timeout: 20_000 },
			turn(work, { PATH: '/usr/bin:/bin' }),
		)
		expect(without.output).toContain('the-bundled-rg')
	})
})
