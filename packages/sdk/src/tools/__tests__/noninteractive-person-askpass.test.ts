import { describe, expect, it } from 'vitest'

import { withNonInteractiveEnv } from '../git-config-env.js'

type Env = Record<string, string | undefined>

describe('a person who set their own askpass program', () => {
	it('keeps ssh asking through it', () => {
		const env: Env = { SSH_ASKPASS: '/home/me/bin/ask', DISPLAY: ':0' }
		const out = withNonInteractiveEnv(env, 'linux')
		expect(out.SSH_ASKPASS_REQUIRE).toBeUndefined()
		expect(out.SSH_ASKPASS).toBe('/home/me/bin/ask')
	})

	it('leaves their GIT_ASKPASS and credential settings untouched', () => {
		const env: Env = { GIT_ASKPASS: '/home/me/bin/gitask', GIT_CONFIG_COUNT: '1' }
		const out = withNonInteractiveEnv(env, 'linux')
		expect(out.GIT_ASKPASS).toBe('/home/me/bin/gitask')
		expect(out.GIT_CONFIG_COUNT).toBe('1')
		expect(out.GIT_TERMINAL_PROMPT).toBe('0')
	})

	it('still stops ssh when nobody set an askpass program', () => {
		const env: Env = {}
		expect(withNonInteractiveEnv(env, 'linux').SSH_ASKPASS_REQUIRE).toBe('never')
	})
})
