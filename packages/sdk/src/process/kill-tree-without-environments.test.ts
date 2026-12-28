import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { killTree, registerProcessTag } from './kill-tree.js'

/**
 * On macOS the environment listing is large and can fail by itself. The process
 * table already read still names what a command's parents lead to.
 */

vi.mock('node:child_process', async (actual) => ({
	...(await actual<typeof import('node:child_process')>()),
	execFileSync: vi.fn(),
}))

const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor

afterEach(() => {
	Object.defineProperty(process, 'platform', platform)
	vi.restoreAllMocks()
})

describe('stopping a command on macOS when the environments cannot be listed', () => {
	it('still ends what left the group, found by its parents', () => {
		Object.defineProperty(process, 'platform', { value: 'darwin' })
		// Above any process number a system hands out; nothing is sent either way.
		const command = 2_000_000_001
		const own = 2_000_000_002
		const started = 'Sat Dec 26 07:12:35 2026'
		vi.mocked(execFileSync).mockImplementation((_file, args) => {
			if ((args as string[]).includes('-axEww')) throw new Error('maxBuffer length exceeded')
			return [
				`${command} 1 ${command} ${started} /bin/bash`,
				`${own} ${command} ${own} ${started} /opt/x/bin/node`,
			].join('\n')
		})
		const sent = vi.spyOn(process, 'kill').mockImplementation(() => true)
		const child = { pid: command }
		registerProcessTag(child, 'tag')

		killTree(child, 'SIGTERM')

		expect(sent.mock.calls.map(([pid]) => pid)).toContain(own)
	})
})
