import { expect, it } from 'vitest'
import { parseToml } from '../toml.js'

const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown

it('reads the settings file the other program writes', () => {
	const read = parseToml(
		[
			'﻿model = "x" # the chosen one',
			'',
			'[mcp_servers.docs]',
			"command = 'C:\\tools\\docs.exe'",
			'args = [',
			'  "serve", # one',
			'  "a \\"b\\" \\u00e9",',
			']',
			'env = { KEY = "${KEY}", N = 1_000 }',
			'startup_timeout_sec = 2.5',
			'enabled = false',
			'',
			'[mcp_servers."with space"]',
			'note = """',
			'two \\',
			'   words"""',
			'[[profiles]]',
			'name = "a"',
			'[[profiles]]',
			'name = "b"',
			'since = 2026-01-01',
		].join('\r\n'),
	)
	expect(plain(read)).toEqual({
		model: 'x',
		mcp_servers: {
			docs: {
				command: 'C:\\tools\\docs.exe',
				args: ['serve', 'a "b" é'],
				env: { KEY: '${KEY}', N: 1000 },
				startup_timeout_sec: 2.5,
				enabled: false,
			},
			'with space': { note: 'two words' },
		},
		profiles: [{ name: 'a' }, { name: 'b', since: '2026-01-01' }],
	})
})

it.each([
	['a line it cannot read', 'ok = 1\nbroken'],
	['an unclosed string', 'a = "open\n'],
	['a key given twice', 'a = 1\na = 2'],
	['a bare word', 'a = yes'],
])('refuses the whole file for %s, so nothing is taken half understood', (_name, text) => {
	expect(() => parseToml(text)).toThrow('is not TOML')
})

it('takes a key named __proto__ as only a key', () => {
	const read = parseToml('[__proto__]\npolluted = true')
	expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
	expect(Object.keys(read)).toEqual(['__proto__'])
})
