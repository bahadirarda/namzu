import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseArguments } from '../stage-installer.mjs'

test('installer staging rejects targets without a matching bundled runtime', () => {
	const script = fileURLToPath(new URL('../stage-installer.mjs', import.meta.url))
	const checkout = fileURLToPath(new URL('../../../../', import.meta.url))
	const result = spawnSync(process.execPath, [script, checkout, '--target', 'linux-x64'], {
		encoding: 'utf8',
	})
	assert.equal(result.status, 1)
	assert.match(result.stderr, /Unsupported installer target linux-x64.*win32-x64/)
})

test('installer staging takes the Windows target by default and both Mac processors', () => {
	assert.deepEqual(parseArguments(['out']).target, { platform: 'win32', arch: 'x64' })
	for (const arch of ['arm64', 'x64'])
		assert.deepEqual(parseArguments(['out', '--target', `darwin-${arch}`]).target, {
			platform: 'darwin',
			arch,
		})
})
