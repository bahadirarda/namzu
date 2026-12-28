import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('no file that needs the test runner reaches the packed main process', () => {
	const packed = read('electron-builder.yml')
	const leftOut = [
		["  - '!**/*.test.*'", (file) => /\.test\.[^/]*$/.test(file)],
		["  - '!dist/**/__fixtures__/**'", (file) => file.includes('__fixtures__/')],
	].filter(([line]) => packed.includes(`\n${line}\n`))
	const src = fileURLToPath(new URL('../../src/', import.meta.url))
	const wrong = readdirSync(src, { recursive: true, encoding: 'utf8' })
		.map((file) => file.replaceAll('\\', '/'))
		.filter((file) => /^(?:main|shared)\/.*\.(?:m|c)?ts$/.test(file) && /from 'vitest'/.test(read(`src/${file}`)))
		.filter((file) => !leftOut.some(([, matches]) => matches(file)))
	assert.deepEqual(wrong, [])
})
