import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-desktop-auto-verify-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.namzu'), { recursive: true })
})
afterEach(() => removeTempDir(root))

it('reads and writes the project file’s choice, only in a trusted folder', async () => {
	const owner = createCliAcpRuntime(
		{
			config: {},
			formatter: { name: 'text', print: () => {}, info: () => {}, error: () => {} },
		},
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const ask = createDesktopHostExtensions(owner, cwd)['namzu/project/auto-verify']
	const file = join(cwd, '.namzu', 'launch.json')
	try {
		expect(await ask({})).toBeNull()
		createDesktopHostExtensions(owner, cwd)['namzu/project/trust']({ confirmed: true, cwd })

		// Without the file the tick is on, and there is nothing to write it into.
		expect(await ask({})).toEqual({ on: true })
		expect(await ask({ on: false })).toEqual({
			on: true,
			reason: 'Not saved. Check that .namzu/launch.json exists and is not a link.',
		})

		writeFileSync(file, '{\n  // mine\n  "configurations": []\n}\n')
		expect(await ask({ on: false })).toEqual({ on: false })
		expect(await ask({})).toEqual({ on: false })
		expect(readFileSync(file, 'utf8')).toBe(
			'{\n  "autoVerify": false,\n  // mine\n  "configurations": []\n}\n',
		)

		await expect(ask({ on: 'yes' })).rejects.toThrow('Invalid')
		await expect(ask({ path: '/etc' })).rejects.toThrow('Invalid')
	} finally {
		await owner.close()
	}
})
