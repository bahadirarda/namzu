import { describe, expect, it } from 'vitest'

import { buildDoctorRegistry } from '../../live.js'
import { ripgrepCheck } from '../ripgrep.js'

const context = { env: {} } as never

describe('the bundled ripgrep check', () => {
	it('passes and names the binary when it runs', async () => {
		const check = ripgrepCheck(
			() => ({ found: true, path: '/app/rg', source: 'package' }),
			async () => ({ status: 'pass', message: 'Bundled ripgrep 15.0.0 at /app/rg.' }),
		)
		expect(check.id).toBe('runtime.bundled-ripgrep')
		expect(await check.run(context)).toEqual({
			status: 'pass',
			message: 'Bundled ripgrep 15.0.0 at /app/rg.',
		})
	})

	it('warns, with what to do, when the binary is missing', async () => {
		const check = ripgrepCheck(() => ({ found: false, reason: 'The package is not installed.' }))
		const result = await check.run(context)
		expect(result.status).toBe('warn')
		expect(result.message).toContain('The package is not installed.')
		expect(result.remediation).toContain('optional dependencies')
	})

	it('is part of the registry namzu doctor runs', () => {
		const ids = buildDoctorRegistry()
			.list()
			.map((check) => check.id)
		expect(ids).toContain('runtime.bundled-ripgrep')
	})
})
