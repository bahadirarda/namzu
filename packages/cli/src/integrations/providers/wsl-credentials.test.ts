import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { connectionsFrom, listProviderConnections } from './connections.js'
import { discoverProviders, findDetected } from './discover.js'
import {
	readClaudeCredentialFile,
	readClaudeFileCredentialCandidates,
	replaceClaudeCredentialFile,
} from './harness-credentials.js'
import {
	type WslDeps,
	type WslLookup,
	findWslHomes,
	parseLxssRegistry,
	passwdHome,
	resetSharedWslHomes,
	safeDistroName,
	wslDistroKnownStopped,
	wslDistroOfPath,
	wslDistroStillRunning,
} from './wsl-credentials.js'

// Fixture roots live under a scratch folder, never a real home.
const SCRATCH = process.env.NAMZU_TEST_SCRATCH ?? join(tmpdir(), 'namzu-claude-signin-tmp')

function scratch(): string {
	mkdirSync(SCRATCH, { recursive: true })
	return mkdtempSync(join(SCRATCH, 'wsl-'))
}

function write(path: string, value: unknown): void {
	mkdirSync(join(path, '..'), { recursive: true })
	writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
}

/** A distribution root with an /etc/passwd and, optionally, a Claude Code and a Codex sign-in. */
function distro(
	root: string,
	name: string,
	options: { claude?: unknown; codex?: unknown } = {},
): string {
	const base = join(root, name)
	write(
		join(base, 'etc', 'passwd'),
		'root:x:0:0:root:/root:/bin/bash\nana:x:1000:1000:Ana:/home/ana:/bin/bash\n',
	)
	if (options.claude !== undefined)
		write(join(base, 'home', 'ana', '.claude', '.credentials.json'), options.claude)
	if (options.codex !== undefined)
		write(join(base, 'home', 'ana', '.codex', 'auth.json'), options.codex)
	return base
}

const REGISTRY = [
	'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss',
	'    DefaultDistribution    REG_SZ    {aaa}',
	'',
	'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{aaa}',
	'    DistributionName    REG_SZ    Ubuntu',
	'    DefaultUid    REG_DWORD    0x3e8',
	'',
	'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{bbb}',
	'    DistributionName    REG_SZ    Debian',
	'    DefaultUid    REG_DWORD    0x0',
].join('\r\n')

function claudeFile(token: string, expiresInMs = 3_600_000) {
	return {
		claudeAiOauth: {
			accessToken: token,
			refreshToken: `${token}-refresh`,
			expiresAt: Date.now() + expiresInMs,
			scopes: ['user:inference'],
		},
	}
}

function deps(root: string, running: string[] | null, over: Partial<WslDeps> = {}): WslDeps {
	return {
		platform: 'win32',
		listDistros: async () => parseLxssRegistry(REGISTRY),
		listRunning: async () => running,
		rootOf: (name) => join(root, name),
		...over,
	}
}

describe('reading the registry and passwd', () => {
	it('reads each distribution and its default uid', () => {
		expect(parseLxssRegistry(REGISTRY)).toEqual([
			{ name: 'Ubuntu', defaultUid: 1000 },
			{ name: 'Debian', defaultUid: 0 },
		])
	})
	it('finds the home of the default uid and refuses a home that climbs out', () => {
		const text =
			'root:x:0:0::/root:/bin/sh\nana:x:1000:1000::/home/ana:/bin/sh\nbad:x:5:5::/../x:/bin/sh\n'
		expect(passwdHome(text, 1000)).toBe('/home/ana')
		expect(passwdHome(text, 0)).toBe('/root')
		expect(passwdHome(text, 5)).toBeNull()
		expect(passwdHome(text, 77)).toBeNull()
	})
	it('keeps a distribution name that could change the path out', () => {
		expect(safeDistroName('Ubuntu-22.04')).toBe(true)
		expect(safeDistroName('..')).toBe(false)
		expect(safeDistroName('a\\b')).toBe(false)
		expect(safeDistroName('a/b')).toBe(false)
		expect(safeDistroName('Ubuntu.')).toBe(false)
		expect(safeDistroName('Ubuntu ')).toBe(false)
		expect(safeDistroName('U')).toBe(true)
	})
	it('refuses a home that uses Windows separators or drive letters to leave the root', () => {
		for (const home of ['/home/..\\..\\x', '/home/a\u0000b', '/home/a\nb']) {
			expect(passwdHome(`u:x:1000:1000::${home}:/bin/sh\n`, 1000)).toBeNull()
		}
	})
})

describe('which distributions are looked in', () => {
	it('reads only running distributions and reports the stopped one as a hint', async () => {
		const root = scratch()
		distro(root, 'Ubuntu', { claude: claudeFile('inside') })
		distro(root, 'Debian', { claude: claudeFile('stopped-one') })
		const found = await findWslHomes(deps(root, ['Ubuntu']))
		expect(found.homes).toEqual([{ distro: 'Ubuntu', home: join(root, 'Ubuntu', 'home', 'ana') }])
		expect(found.stopped).toEqual(['Debian'])
	})
	it('leaves the service distributions out of the hint', async () => {
		const root = scratch()
		distro(root, 'Ubuntu', {})
		const found = await findWslHomes(
			deps(root, [], {
				listDistros: async () => [
					{ name: 'Ubuntu', defaultUid: 1000 },
					{ name: 'docker-desktop', defaultUid: 0 },
				],
			}),
		)
		expect(found.stopped).toEqual(['Ubuntu'])
	})
	it('never reads a distribution when the running list could not be asked', async () => {
		const root = scratch()
		distro(root, 'Ubuntu', { claude: claudeFile('inside') })
		const reads: string[] = []
		const found = await findWslHomes(
			deps(root, null, {
				readText: (path) => {
					reads.push(path)
					return null
				},
			}),
		)
		expect(found).toEqual({ homes: [], stopped: [] })
		expect(reads).toEqual([])
	})
	it('asks wsl.exe only when the registry names a distribution that could hold files', async () => {
		let asked = 0
		const listRunning = async () => {
			asked += 1
			return ['Ubuntu']
		}
		for (const installed of [[], [{ name: 'docker-desktop', defaultUid: 0 }]]) {
			await findWslHomes(deps(scratch(), [], { listDistros: async () => installed, listRunning }))
		}
		expect(asked).toBe(0)
		await findWslHomes(deps(scratch(), [], { listRunning }))
		expect(asked).toBe(1)
	})
	it('does nothing off Windows', async () => {
		const root = scratch()
		let asked = false
		const found = await findWslHomes(
			deps(root, ['Ubuntu'], {
				platform: 'linux',
				listDistros: async () => {
					asked = true
					return []
				},
			}),
		)
		expect(found).toEqual({ homes: [], stopped: [] })
		expect(asked).toBe(false)
	})
	it('matches a running name whatever its case', async () => {
		const root = scratch()
		distro(root, 'Ubuntu')
		const found = await findWslHomes(deps(root, ['ubuntu']))
		expect(found.homes.map((item) => item.distro)).toEqual(['Ubuntu'])
	})
})

describe('discovery with a WSL sign-in', () => {
	function lookupOf(homes: WslLookup): () => Promise<WslLookup> {
		return async () => homes
	}
	async function discover(windowsHome: string, lookup: WslLookup) {
		return discoverProviders({
			home: windowsHome,
			env: {},
			skipProbes: true,
			skipKeychain: true,
			skipStored: true,
			windowsHome: null,
			wslLookup: lookupOf(lookup),
		})
	}

	it('uses the WSL sign-in when the Windows one is missing, and says where it came from', async () => {
		const root = scratch()
		const windowsHome = scratch()
		const base = distro(root, 'Ubuntu', { claude: claudeFile('from-wsl') })
		const list = await discover(windowsHome, {
			homes: [{ distro: 'Ubuntu', home: join(base, 'home', 'ana') }],
			stopped: [],
		})
		const found = findDetected(list, 'anthropic')
		expect(found?.apiKey).toBe('from-wsl')
		expect(found?.oauth?.origin).toBe('claude-file')
		expect(found?.oauth?.sourcePath).toBe(join(base, 'home', 'ana', '.claude', '.credentials.json'))
		const row = connectionsFrom(list, windowsHome).find((item) => item.id === 'anthropic')
		expect(row).toMatchObject({ state: 'connected', how: 'claude-sign-in', fromWsl: 'Ubuntu' })
	})

	it('treats a blank Windows file as missing', async () => {
		const root = scratch()
		const windowsHome = scratch()
		write(join(windowsHome, '.claude', '.credentials.json'), {
			claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0 },
		})
		const base = distro(root, 'Ubuntu', { claude: claudeFile('from-wsl') })
		const list = await discover(windowsHome, {
			homes: [{ distro: 'Ubuntu', home: join(base, 'home', 'ana') }],
			stopped: [],
		})
		expect(findDetected(list, 'anthropic')?.apiKey).toBe('from-wsl')
	})

	it('keeps the Windows sign-in and never asks WSL while it is usable', async () => {
		const root = scratch()
		const windowsHome = scratch()
		write(join(windowsHome, '.claude', '.credentials.json'), claudeFile('from-windows'))
		write(join(windowsHome, '.codex', 'auth.json'), {
			tokens: { access_token: 'codex-windows', account_id: 'acct-w' },
		})
		const base = distro(root, 'Ubuntu', { claude: claudeFile('from-wsl') })
		let asked = false
		const list = await discoverProviders({
			home: windowsHome,
			env: {},
			skipProbes: true,
			skipKeychain: true,
			skipStored: true,
			windowsHome: null,
			wslLookup: async () => {
				asked = true
				return { homes: [{ distro: 'Ubuntu', home: join(base, 'home', 'ana') }], stopped: [] }
			},
		})
		expect(findDetected(list, 'anthropic')?.apiKey).toBe('from-windows')
		expect(asked).toBe(false)
	})

	it('prefers the newest valid sign-in among several distributions', async () => {
		const root = scratch()
		const windowsHome = scratch()
		const a = distro(root, 'Ubuntu', { claude: claudeFile('older', 600_000) })
		const b = distro(root, 'Debian', { claude: claudeFile('newer', 7_200_000) })
		const list = await discover(windowsHome, {
			homes: [
				{ distro: 'Ubuntu', home: join(a, 'home', 'ana') },
				{ distro: 'Debian', home: join(b, 'home', 'ana') },
			],
			stopped: [],
		})
		expect(findDetected(list, 'anthropic')?.apiKey).toBe('newer')
	})

	it('uses a Codex sign-in from WSL the same way', async () => {
		const root = scratch()
		const windowsHome = scratch()
		const base = distro(root, 'Ubuntu', {
			codex: { tokens: { access_token: 'codex-wsl', account_id: 'acct-1' } },
		})
		const list = await discover(windowsHome, {
			homes: [{ distro: 'Ubuntu', home: join(base, 'home', 'ana') }],
			stopped: [],
		})
		const found = findDetected(list, 'codex')
		expect(found?.apiKey).toBe('codex-wsl')
		expect(found?.source).toEqual({
			kind: 'codex-file',
			path: join(base, 'home', 'ana', '.codex', 'auth.json'),
		})
		expect(connectionsFrom(list, windowsHome).find((item) => item.id === 'codex')?.fromWsl).toBe(
			'Ubuntu',
		)
	})

	it('does not look across the boundary when a custom config folder is named', () => {
		const root = scratch()
		const base = distro(root, 'Ubuntu', { claude: claudeFile('from-wsl') })
		const candidates = readClaudeFileCredentialCandidates(
			scratch(),
			{ CLAUDE_CONFIG_DIR: scratch() },
			null,
			[join(base, 'home', 'ana')],
		)
		expect(candidates).toEqual([])
	})

	it('lists a stopped distribution as a hint on a provider with no sign-in, and reads nothing from it', async () => {
		const windowsHome = scratch()
		const rows = await listProviderConnections({
			home: windowsHome,
			env: {},
			skipProbes: true,
			skipKeychain: true,
			skipStored: true,
			windowsHome: null,
			wslLookup: async () => ({ homes: [], stopped: ['Ubuntu'] }),
		})
		expect(rows.find((row) => row.id === 'anthropic')?.wslStopped).toEqual(['Ubuntu'])
		expect(rows.find((row) => row.id === 'openai')?.wslStopped).toBeUndefined()
	})
})

describe('write-back goes to the file the sign-in came from', () => {
	it('replaces the WSL file in place and touches no Windows file', () => {
		const root = scratch()
		const windowsHome = scratch()
		const winFile = join(windowsHome, '.claude', '.credentials.json')
		write(winFile, claudeFile('windows-token'))
		const before = readFileSync(winFile, 'utf8')
		const base = distro(root, 'Ubuntu', { claude: { ...claudeFile('old'), other: 'kept' } })
		const path = join(base, 'home', 'ana', '.claude', '.credentials.json')
		const expected = readClaudeCredentialFile(path)
		if (!expected) throw new Error('fixture unreadable')
		const result = replaceClaudeCredentialFile(path, expected, {
			...expected,
			accessToken: 'rotated',
			refreshToken: 'rotated-refresh',
		})
		expect(result.replaced).toBe(true)
		const after = JSON.parse(readFileSync(path, 'utf8'))
		expect(after.claudeAiOauth.accessToken).toBe('rotated')
		expect(after.other).toBe('kept')
		expect(readFileSync(winFile, 'utf8')).toBe(before)
	})

	it('refuses a blank WSL file: it is not a sign-in and is left as it was', async () => {
		const root = scratch()
		const blank = { claudeAiOauth: { accessToken: '', refreshToken: 'x', expiresAt: 0 } }
		const base = distro(root, 'Ubuntu', { claude: blank })
		const path = join(base, 'home', 'ana', '.claude', '.credentials.json')
		const text = readFileSync(path, 'utf8')
		expect(readClaudeCredentialFile(path)).toBeNull()
		const result = replaceClaudeCredentialFile(
			path,
			{ accessToken: 'a', refreshToken: 'x', expiresAt: 0 },
			{ accessToken: 'b' },
		)
		expect(result.replaced).toBe(false)
		expect(readFileSync(path, 'utf8')).toBe(text)
		const list = await discoverProviders({
			home: scratch(),
			env: {},
			skipProbes: true,
			skipKeychain: true,
			skipStored: true,
			windowsHome: null,
			wslLookup: async () => ({
				homes: [{ distro: 'Ubuntu', home: join(base, 'home', 'ana') }],
				stopped: [],
			}),
		})
		expect(findDetected(list, 'anthropic')).toBeFalsy()
	})
})

describe('the distribution a path belongs to', () => {
	it('reads it from a network-share path', () => {
		expect(
			wslDistroOfPath('\\\\wsl.localhost\\Ubuntu\\home\\ana\\.claude\\.credentials.json'),
		).toBe('Ubuntu')
		expect(wslDistroOfPath('C:\\Users\\ana\\.claude\\.credentials.json')).toBeUndefined()
	})
})

describe('asking again whether a distribution still runs', () => {
	it('answers from a fresh list, remembers a stopped one, and treats an unknown list as stopped', async () => {
		resetSharedWslHomes()
		const win = { platform: 'win32' as const }
		expect(
			await wslDistroStillRunning('Ubuntu', { ...win, listRunning: async () => ['ubuntu'] }),
		).toBe(true)
		expect(wslDistroKnownStopped('Ubuntu')).toBe(false)
		expect(await wslDistroStillRunning('Ubuntu', { ...win, listRunning: async () => [] })).toBe(
			false,
		)
		expect(wslDistroKnownStopped('Ubuntu')).toBe(true)
		expect(await wslDistroStillRunning('Ubuntu', { ...win, listRunning: async () => null })).toBe(
			false,
		)
	})

	it('is inert off Windows: nothing is asked and nothing is marked stopped', async () => {
		resetSharedWslHomes()
		let asked = false
		const answer = await wslDistroStillRunning('Ubuntu', {
			platform: 'linux',
			listRunning: async () => {
				asked = true
				return []
			},
		})
		expect(answer).toBe(true)
		expect(asked).toBe(false)
		expect(wslDistroKnownStopped('Ubuntu')).toBe(false)
	})
})
