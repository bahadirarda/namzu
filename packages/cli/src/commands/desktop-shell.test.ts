import { mkdtempSync, rmSync, watch } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseShellRecord } from '../tui/shell-escape.js'
import { createDesktopShell } from './desktop-shell.js'

let folder: string
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'namzu-desktop-shell-'))
	// Not the developer's own shell: no rc file of theirs is read for a test.
	vi.stubEnv('SHELL', '')
})
afterEach(() => {
	vi.unstubAllEnvs()
	rmSync(folder, { recursive: true, force: true })
})

describe("the host's run of a person's own command", () => {
	it('runs it in the folder it is given and answers with the record the terminal keeps', async () => {
		const shell = createDesktopShell()
		const ran = await shell.run({
			command: 'echo sum-$((40+2)); echo made > here.txt; cat here.txt; exit 3',
			runId: 'one',
			folder: async () => folder,
		})
		const record = parseShellRecord(ran.record)
		expect(record?.command).toContain('here.txt')
		expect(record?.output).toBe('sum-42\nmade')
		expect(record?.result.exitCode).toBe(3)
		expect(ran.interrupted).toBe(false)
		shell.close()
	})

	it('does not run a command stopped before its folder was found', async () => {
		const shell = createDesktopShell()
		let found: (path: string) => void = () => {}
		const asked = new Promise<string>((resolve) => {
			found = resolve
		})
		const run = shell.run({ command: 'touch ran.txt', runId: 'early', folder: () => asked })
		shell.stop('early')
		found(folder)
		const ran = await run
		expect(ran.interrupted).toBe(true)
		expect(parseShellRecord(ran.record)?.result.interrupted).toBe(true)
		const after = await shell.run({ command: 'ls', runId: 'two', folder: async () => folder })
		expect(parseShellRecord(after.record)?.output).toBe('')
		shell.close()
	})

	// A real process: it waits until it is stopped.
	it.skipIf(process.platform === 'win32')(
		'stops a command that is running',
		async () => {
			const shell = createDesktopShell()
			const watcher = watch(folder)
			const started = new Promise<void>((resolve) =>
				watcher.on('change', (_event, name) => {
					if (String(name) === 'started') resolve()
				}),
			)
			const run = shell.run({
				command: 'echo begun; touch started; sleep 600; echo never',
				runId: 'long',
				folder: async () => folder,
			})
			await started
			watcher.close()
			shell.stop('long')
			const ran = await run
			expect(ran.interrupted).toBe(true)
			expect(parseShellRecord(ran.record)?.output).toBe('begun')
			shell.close()
		},
		30_000,
	)
})
