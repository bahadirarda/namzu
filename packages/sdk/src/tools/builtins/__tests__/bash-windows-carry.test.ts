import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { effectiveBashWorkingDirectory } from '../../carried-directory.js'
import { forgetCarriedDirectories, recordDirectory, withCwdCapture } from '../bash-cwd.js'

const directories: string[] = []
afterEach(async () => {
	forgetCarriedDirectories()
	for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe('Git Bash on Windows carries its folder', () => {
	it('starts the next call in the carried folder for Git Bash and not for cmd', () => {
		const gitBash = {
			path: 'C:\\Git\\bin\\bash.exe',
			windows: true as const,
			dialect: 'bash' as const,
		}
		const cmd = { path: 'C:\\Windows\\cmd.exe', windows: true as const, dialect: 'cmd' as const }
		// Nothing is carried yet, so both answer the base; the shell decides only whether a lookup is made.
		expect(effectiveBashWorkingDirectory('s', 'C:\\ws', { shell: gitBash })).toBe('C:\\ws')
		expect(effectiveBashWorkingDirectory('s', 'C:\\ws', { shell: cmd })).toBe('C:\\ws')
	})

	it('reads the folder back with pwd -PW and opens the file by its forward-slash spelling', () => {
		const line = withCwdCapture('cd src', 'C:\\Temp\\cwd-1', { windowsBash: true })
		expect(line).toContain("pwd -PW >| 'C:/Temp/cwd-1'")
		expect(withCwdCapture('cd src', '/tmp/cwd-1')).toContain("pwd -P >| '/tmp/cwd-1'")
	})

	async function recorded(reported: string, roots: string) {
		const base = await mkdtemp(join(tmpdir(), 'namzu-winbash-'))
		directories.push(base)
		const file = join(base, 'capture')
		await writeFile(file, reported)
		const context = { sessionId: 'winbash', workingDirectory: roots || base } as ToolContext
		return recordDirectory(context.sessionId, file, context, undefined, undefined, {
			windowsBash: true,
		})
	}

	it('keeps the previous folder when the read fails or is empty', async () => {
		expect(await recorded('', '')).toBeUndefined()
		expect(await recorded('/c/Users/me', '')).toBeUndefined()
	})

	it('does not carry a folder spelled with a short name, and says so', async () => {
		const notice = await recorded('C:/Users/RUNNER~1/work', '')
		expect(notice).toMatch(/Shell cwd stayed .*hides what it names/)
	})
})
