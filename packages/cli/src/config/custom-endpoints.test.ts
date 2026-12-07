import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
	endpointDriverConfig,
	readEndpointSettings,
} from '../integrations/providers/custom-endpoints.js'
import { parseCustomEndpoints } from './custom-endpoints.js'
import { configFilePolicy } from './file-policy.js'
import { loadConfig } from './load.js'
import { setUserConfigValue } from './user-config.js'

const endpoint = {
	name: 'Özel 模型',
	baseUrl: 'http://localhost:8000/v1',
	wireKind: 'chat-completions',
	headerNames: ['x-model-key'],
	models: ['local/model'],
}
let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-endpoint-config-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('round trips through the user file and applies the managed layer', () => {
	const managedPath = join(home, 'managed.json')
	const options = { home, env: {}, cwd: home, managedPath }
	expect(loadConfig(options).customEndpoints).toBeUndefined()
	setUserConfigValue(['customEndpoints'], [endpoint], options)
	mkdirSync(join(home, '.namzu'), { recursive: true })
	writeFileSync(
		join(home, 'namzu.config.json'),
		JSON.stringify({
			customEndpoints: [{ ...endpoint, baseUrl: 'https://wrong.example' }],
		}),
	)
	expect(loadConfig(options).customEndpoints).toEqual([endpoint])
	writeFileSync(managedPath, JSON.stringify({ customEndpoints: [] }))
	expect(loadConfig(options).customEndpoints).toEqual([])
})

it('resolves the selected user profile', () => {
	const options = { home, env: {}, cwd: home, managedPath: join(home, 'managed.json') }
	setUserConfigValue(['customEndpoints'], [endpoint], options)
	setUserConfigValue(
		['profiles', 'local', 'customEndpoints'],
		[{ ...endpoint, name: 'From profile' }],
		options,
	)
	const { config } = configFilePolicy.run({ profile: 'local' }, () => readEndpointSettings(options))
	expect(config.customEndpoints?.[0]?.name).toBe('From profile')
})

it.each([
	[[{ ...endpoint, wireKind: 'unknown' }], /wire format/],
	[[{ ...endpoint, baseUrl: 'https://user:secret@example.test' }], /without credentials/],
	[[{ ...endpoint, baseUrl: 'https://example.test?key=secret' }], /without credentials/],
	[[endpoint, { ...endpoint, name: endpoint.name.toUpperCase() }], /unique/],
	[[{ ...endpoint, credential: 'secret' }], /unknown field/],
	[[{ ...endpoint, streamUsage: 'no' }], /true or false/],
	[[{ ...endpoint, headerNames: ['x-auth: secret'] }], /without values/],
])('refuses malformed endpoint configuration', (value, reason) => {
	expect(() => parseCustomEndpoints(value)).toThrow(reason)
})

it('accepts a context window as one number or a number per listed model', () => {
	expect(parseCustomEndpoints([{ ...endpoint, contextWindow: 262_144 }])[0]?.contextWindow).toBe(
		262_144,
	)
	expect(
		parseCustomEndpoints([{ ...endpoint, contextWindow: { 'local/model': 1_000_000 } }])[0]
			?.contextWindow,
	).toEqual({ 'local/model': 1_000_000 })
	expect(parseCustomEndpoints([endpoint])[0]).not.toHaveProperty('contextWindow')
})

it.each([
	0,
	999,
	100_000_001,
	1.5,
	'262144',
	null,
	[],
	{},
	{ 'not/listed': 100_000 },
	{ 'local/model': 12 },
])('refuses the context window %j', (contextWindow) => {
	expect(() => parseCustomEndpoints([{ ...endpoint, contextWindow }])).toThrow(/contextWindow/)
})

it('hands the window to the driver', () => {
	const [parsed] = parseCustomEndpoints([{ ...endpoint, contextWindow: 262_144 }])
	if (!parsed) throw new Error('no endpoint')
	expect(endpointDriverConfig(parsed).contextWindow).toBe(262_144)
	const [plain] = parseCustomEndpoints([endpoint])
	if (!plain) throw new Error('no endpoint')
	expect(endpointDriverConfig(plain)).not.toHaveProperty('contextWindow')
})

it('keeps streamUsage false and drops a redundant true', () => {
	expect(parseCustomEndpoints([{ ...endpoint, streamUsage: false }])[0]?.streamUsage).toBe(false)
	expect(parseCustomEndpoints([{ ...endpoint, streamUsage: true }])[0]).not.toHaveProperty(
		'streamUsage',
	)
})
