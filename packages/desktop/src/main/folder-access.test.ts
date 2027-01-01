import { describe, expect, it, vi } from 'vitest'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { ProjectView } from '../shared/protocol.js'
import {
	type BroadFolderEnv,
	FolderAccess,
	FolderAccessTokens,
	classifyBroadFolder,
} from './folder-access.js'

const windows: BroadFolderEnv = {
	platform: 'win32',
	home: 'C:\\Users\\arda',
	env: {
		WINDIR: 'C:\\Windows',
		ProgramFiles: 'C:\\Program Files',
		APPDATA: 'C:\\Users\\arda\\AppData\\Roaming',
		SystemDrive: 'C:',
	},
}
const linux: BroadFolderEnv = { platform: 'linux', home: '/home/arda', env: {} }

describe('classifyBroadFolder canonical bases', () => {
	it('compares against the resolved home, so a linked home is still broad', () => {
		const linked: BroadFolderEnv = { platform: 'linux', home: '/home/arda', env: {} }
		const resolve = (path: string) => (path === '/home/arda' ? '/data/arda' : path)
		expect(classifyBroadFolder('/data/arda', linked, resolve)).toBe('home')
		expect(classifyBroadFolder('/data/arda/project', linked, resolve)).toBeUndefined()
	})
	it('treats a WSL drive mount as a drive root', () => {
		expect(classifyBroadFolder('/mnt/c', linux)).toBe('drive')
		expect(classifyBroadFolder('/mnt/c/', linux)).toBe('drive')
		expect(classifyBroadFolder('/mnt/c/work', linux)).toBeUndefined()
	})
})

describe('classifyBroadFolder', () => {
	it.each([
		['C:\\', windows, 'drive'],
		['d:\\', windows, 'drive'],
		['C:\\Users\\arda', windows, 'home'],
		['c:\\users\\ARDA\\', windows, 'home'],
		['C:\\Windows', windows, 'system'],
		['C:\\Windows\\System32', windows, 'system'],
		['C:\\Program Files\\App', windows, 'system'],
		['C:\\Users\\arda\\AppData\\Roaming', windows, 'system'],
		['/', linux, 'drive'],
		['/home/arda', linux, 'home'],
		['/etc', linux, 'system'],
		['/usr/local/lib', linux, 'system'],
	] as const)('%s is broad (%s)', (path, env, kind) => {
		expect(classifyBroadFolder(path, env)).toBe(kind)
	})
	it.each([
		['C:\\work\\fixture', windows],
		['C:\\Users\\arda\\code\\app', windows],
		['C:\\Users\\arda\\AppData\\Roaming\\Code', windows],
		['D:\\Windows', windows],
		['C:\\WindowsApps', windows],
		['/home/arda/code/app', linux],
		['/srv/project', linux],
		['/etcetera', linux],
	] as const)('%s is an ordinary folder', (path, env) => {
		expect(classifyBroadFolder(path, env)).toBeUndefined()
	})
})

describe('FolderAccessTokens', () => {
	const make = () => {
		let now = 1000
		let n = 0
		const tokens = new FolderAccessTokens(
			() => now,
			() => `t${++n}`,
			60_000,
		)
		return {
			tokens,
			advance: (ms: number) => {
				now += ms
			},
		}
	}
	it('redeems once for the same window and path', () => {
		const { tokens } = make()
		const token = tokens.issue('w1', '/a')
		expect(tokens.redeem(token, 'w1', '/a')).toBe(true)
		expect(tokens.redeem(token, 'w1', '/a')).toBe(false)
	})
	it('refuses another window or path, and spends the token doing so', () => {
		const { tokens } = make()
		const first = tokens.issue('w1', '/a')
		expect(tokens.redeem(first, 'w2', '/a')).toBe(false)
		expect(tokens.redeem(first, 'w1', '/a')).toBe(false)
		const second = tokens.issue('w1', '/a')
		expect(tokens.redeem(second, 'w1', '/b')).toBe(false)
		expect(tokens.redeem(second, 'w1', '/a')).toBe(false)
	})
	it('refuses an expired token', () => {
		const { tokens, advance } = make()
		const token = tokens.issue('w1', '/a')
		advance(60_001)
		expect(tokens.redeem(token, 'w1', '/a')).toBe(false)
	})
	it('refuses unknown and non-string tokens', () => {
		const { tokens } = make()
		expect(tokens.redeem('nope', 'w1', '/a')).toBe(false)
		expect(tokens.redeem(undefined, 'w1', '/a')).toBe(false)
		expect(tokens.redeem({}, 'w1', '/a')).toBe(false)
	})
})

describe('FolderAccess', () => {
	const setup = (env = windows) => {
		const known = new Map<string, ProjectView>()
		const trusted: string[] = []
		let now = 0
		let n = 0
		const access = new FolderAccess({
			env,
			canonical: (path) => path,
			tokens: new FolderAccessTokens(
				() => now,
				() => `tok${++n}`,
				5 * 60_000,
			),
			openProject: async (path) => {
				const view: ProjectView = {
					id: `p${known.size}`,
					path,
					name: path,
					trusted: false,
					status: 'ready',
				}
				known.set(view.id, view)
				return { ...view }
			},
			findProject: (id) => known.get(id),
			trust: async (id) => {
				trusted.push(id)
				const view = known.get(id) as ProjectView
				view.trusted = true
				return { ...view }
			},
		})
		return {
			access,
			known,
			trusted,
			advance: (ms: number) => {
				now += ms
			},
		}
	}
	it('trusts an ordinary pick at once with no token', async () => {
		const { access, trusted } = setup()
		const project = await access.picked('w1', 'C:\\work\\fixture')
		expect(project.trusted).toBe(true)
		expect(project.broadFolder).toBeUndefined()
		expect(trusted).toEqual(['p0'])
	})
	it('holds a broad pick outside the app until its token is redeemed', async () => {
		const { access, known, trusted } = setup()
		const pending = await access.picked('w1', 'C:\\')
		expect(pending).toMatchObject({
			id: 'pending-folder',
			pending: true,
			trusted: false,
			broadFolder: { kind: 'drive', token: 'tok1' },
		})
		// Nothing joined the app: no row to show behind the dialog, nothing to clean up on cancel.
		expect(known.size).toBe(0)
		expect(trusted).toEqual([])
		const done = await access.admit('w1', pending.broadFolder?.token)
		expect(done.trusted).toBe(true)
		expect(trusted).toEqual(['p0'])
	})
	it('refuses reuse, another window and expiry of a broad pick, and adds nothing', async () => {
		const { access, known, trusted, advance } = setup()
		const home = await access.picked('w1', 'C:\\Users\\arda')
		const token = home.broadFolder?.token
		await expect(access.admit('w2', token)).rejects.toThrow(/expired/)
		await expect(access.admit('w2', token)).rejects.toBeInstanceOf(ExpectedHostAnswer)
		await expect(access.admit('w1', token)).rejects.toThrow(/expired/)
		const again = await access.picked('w1', 'C:\\Users\\arda')
		advance(5 * 60_000 + 1)
		await expect(access.admit('w1', again.broadFolder?.token)).rejects.toThrow(/expired/)
		expect(known.size).toBe(0)
		expect(trusted).toEqual([])
	})
	it('never gives an ordinary folder a token flow', async () => {
		const { access, known, trusted } = setup()
		const project = await access.picked('w1', 'C:\\work\\fixture')
		await expect(access.confirm('w1', project.id, 'anything')).resolves.toMatchObject({
			trusted: true,
		})
		expect(trusted).toEqual(['p0'])
		expect(known.get('p0')?.broadFolder).toBeUndefined()
	})
	it('lets the in-app dialog trust a known ordinary folder, but a known broad one only through a token', async () => {
		const { access, known, trusted } = setup(linux)
		known.set('k1', { id: 'k1', path: '/srv/app', name: 'app', trusted: false, status: 'ready' })
		known.set('k2', { id: 'k2', path: '/home/arda', name: 'arda', trusted: false, status: 'ready' })
		expect((await access.confirm('w1', 'k1')).trusted).toBe(true)
		const broad = await access.confirm('w1', 'k2')
		expect(broad.trusted).toBe(false)
		expect(broad.broadFolder?.kind).toBe('home')
		expect(trusted).toEqual(['k1'])
		expect((await access.confirm('w1', 'k2', broad.broadFolder?.token)).trusted).toBe(true)
	})
	it('rejects an unknown project', async () => {
		await expect(setup().access.confirm('w1', 'nope')).rejects.toThrow(/Unknown project/)
		// A fault, not an expected answer: it stays a plain rejection.
		await expect(setup().access.confirm('w1', 'nope')).rejects.not.toBeInstanceOf(
			ExpectedHostAnswer,
		)
	})
})

describe('FolderAccess for a folder whose settings changed', () => {
	it("shows the detailed dialog for a changed folder and trusts only with main's token, and refuses a broad folder", async () => {
		const trusted: string[] = []
		const views = new Map<string, ProjectView>([
			[
				'a',
				{
					id: 'a',
					path: '/work/a',
					name: 'a',
					trusted: false,
					status: 'ready',
					settingsChanged: ['hooks changed'],
				},
			],
			[
				'b',
				{
					id: 'b',
					path: '/home/arda',
					name: 'b',
					trusted: false,
					status: 'ready',
					settingsChanged: ['hooks changed'],
				},
			],
		])
		const access = new FolderAccess({
			env: linux,
			canonical: (path) => path,
			openProject: async () => {
				throw new Error('unused')
			},
			findProject: (id) => views.get(id),
			trust: async (id) => {
				trusted.push(id)
				return { ...(views.get(id) as ProjectView), trusted: true }
			},
			findSettings: async () => [
				{ label: 'hooks', title: 'Hook commands', lines: ['pre tool use: ./check.sh'] },
			],
		})
		const asked = await access.confirm('w', 'a')
		expect(asked.trusted).toBe(false)
		expect(asked.riskySettings?.found).toEqual(['hooks changed', 'hooks'])
		expect(asked.riskySettings?.details).toEqual([
			{ label: 'Hook commands', lines: ['pre tool use: ./check.sh'] },
		])
		expect(trusted).toEqual([])
		expect((await access.confirm('w', 'a', asked.riskySettings?.token)).trusted).toBe(true)
		expect((await access.confirm('w', 'b')).broadFolder?.kind).toBe('home')
		expect(trusted).toEqual(['a'])
	})
})

describe('picking a folder that is already a project', () => {
	const project: ProjectView = {
		id: 'p1',
		path: '/home/arda/work/app',
		name: 'app',
		trusted: true,
		status: 'ready',
	}
	function access(list: ProjectView[], risky = false) {
		return new FolderAccess({
			env: linux,
			canonical: (path) => path,
			openProject: async () => {
				throw new Error('must not open it again')
			},
			findProject: () => undefined,
			listProjects: () => list,
			findSettings: async () => (risky ? [{ label: 'hooks', lines: [] }] : []),
			trust: async () => {
				throw new Error('must not ask for trust again')
			},
		})
	}
	it('returns the project it already holds, marked, with no new trust question', async () => {
		const answer = await access([project], true).picked('w', '/home/arda/work/app')
		expect(answer).toMatchObject({ id: 'p1', trusted: true, alreadyAdded: true })
		expect(answer.riskySettings).toBeUndefined()
		expect(answer.pending).toBeUndefined()
	})
	it('treats a project that is not trusted yet as a new pick', async () => {
		const answer = await access([{ ...project, trusted: false }], true).picked(
			'w',
			'/home/arda/work/app',
		)
		expect(answer.alreadyAdded).toBeUndefined()
		expect(answer.riskySettings).toBeDefined()
	})
})

describe('FolderAccess resolves paths without blocking', () => {
	it('uses the async resolver for the pick, the listed folders and the known projects', async () => {
		const asked: string[] = []
		const sync: string[] = []
		const access = new FolderAccess({
			env: windows,
			canonical: (path) => {
				sync.push(path)
				return path
			},
			canonicalAsync: async (path) => {
				asked.push(path)
				return path
			},
			listProjects: () => [
				{ id: 'k', path: 'C:\\Work\\Known', name: 'Known', trusted: true, status: 'ready' },
			],
			openProject: async (path) => ({
				id: 'p',
				path,
				name: path,
				trusted: true,
				status: 'ready',
			}),
			findProject: () => undefined,
			trust: async () => {
				throw new Error('not needed')
			},
			findSettings: async () => [],
		})
		await access.picked('w', 'C:\\Work\\New')
		expect(sync).toEqual([])
		expect(asked).toContain('C:\\Work\\New')
		expect(asked).toContain('C:\\Work\\Known')
		expect(asked.length).toBeGreaterThan(3)
	})
})

describe('a trusted project whose folder never answers', () => {
	it('does not hold up the pick', async () => {
		const never = new Promise<string>(() => undefined)
		const access = new FolderAccess({
			env: windows,
			canonicalAsync: (path) => (path.endsWith('Offline') ? never : Promise.resolve(path)),
			listProjects: () => [
				{ id: 'k', path: 'Z:\\Offline', name: 'Offline', trusted: true, status: 'ready' },
			],
			openProject: async (path) => ({ id: 'p', path, name: path, trusted: true, status: 'ready' }),
			findProject: () => undefined,
			trust: async () => {
				throw new Error('not needed')
			},
			findSettings: async () => [],
		})
		vi.useFakeTimers()
		try {
			const pick = access.picked('w', 'C:\\Work\\New')
			await vi.advanceTimersByTimeAsync(2000)
			expect((await pick).path).toBe('C:\\Work\\New')
		} finally {
			vi.useRealTimers()
		}
	})
})

describe('the trust dialog for a folder that is not trusted yet', () => {
	function rig(
		options: {
			settings?: () => Promise<{ found: { label: string; lines: string[] }[]; incomplete?: true }>
		} = {},
	) {
		const opened: string[] = []
		const trustedPaths = new Set<string>(['/home/arda/work/trusted'])
		const seen: AbortSignal[] = []
		let n = 0
		const access = new FolderAccess({
			env: linux,
			canonical: (path) => path,
			tokens: new FolderAccessTokens(
				() => 0,
				() => `tok${++n}`,
			),
			alreadyTrusted: (path) => trustedPaths.has(path),
			openProject: async (path) => {
				opened.push(path)
				return { id: 'p1', path, name: path, trusted: true, status: 'ready' }
			},
			openTrusted: async (path) => {
				opened.push(`trusted:${path}`)
				return { id: 'p2', path, name: path, trusted: true, status: 'connecting' }
			},
			findProject: () => undefined,
			trust: async () => {
				throw new Error('not asked')
			},
			inspectFolder: async (_path, signal) => {
				if (signal) seen.push(signal)
				return options.settings ? options.settings() : { found: [] }
			},
		})
		return { access, opened, seen }
	}

	it('answers at once with a pending folder and a token, and opens and reads nothing', async () => {
		const { access, opened, seen } = rig()
		const answer = await access.picked('w', '/home/arda/work/new')
		expect(answer).toMatchObject({ pending: true, trusted: false, trustCheck: { token: 'tok1' } })
		expect(answer.broadFolder).toBeUndefined()
		expect(answer.riskySettings).toBeUndefined()
		expect(opened).toEqual([])
		expect(seen).toEqual([])
	})

	it('skips the dialog for a folder the app already trusts', async () => {
		const { access, opened } = rig()
		const answer = await access.picked('w', '/home/arda/work/trusted')
		expect(answer.trustCheck).toBeUndefined()
		expect(answer.pending).toBeUndefined()
		expect(opened).toEqual(['/home/arda/work/trusted'])
	})

	it('reads what the folder would start by itself while the dialog is open, without spending the token', async () => {
		const { access, opened } = rig({
			settings: async () => ({
				found: [{ label: '1 hook from the project', lines: ['pre tool use: ./check.sh'] }],
			}),
		})
		const { trustCheck } = await access.picked('w', '/home/arda/work/new')
		const check = await access.check('w', trustCheck?.token)
		expect(check).toEqual({
			found: ['1 hook from the project'],
			details: [{ label: '1 hook from the project', lines: ['pre tool use: ./check.sh'] }],
		})
		expect(opened).toEqual([])
		// The same token still adds the folder afterwards; the row comes back before the engine is up.
		const added = await access.admit('w', trustCheck?.token)
		expect(added).toMatchObject({ id: 'p2', status: 'connecting', trusted: true })
		expect(opened).toEqual(['trusted:/home/arda/work/new'])
	})

	it('says a drive is broad without reading it, and flags an incomplete list', async () => {
		const reading = vi.fn(async () => ({ found: [] }))
		const { access } = rig({ settings: reading })
		const drive = await access.picked('w', '/')
		expect(await access.check('w', drive.trustCheck?.token)).toEqual({
			broadFolder: 'drive',
			found: [],
		})
		expect(reading).not.toHaveBeenCalled()
		const partial = rig({ settings: async () => ({ found: [], incomplete: true }) })
		const picked = await partial.access.picked('w', '/home/arda/work/new')
		expect(await partial.access.check('w', picked.trustCheck?.token)).toEqual({
			found: [],
			incomplete: true,
		})
	})

	it('answers a failed read as failed, never as nothing found', async () => {
		const { access } = rig({
			settings: async () => {
				throw new Error('boom')
			},
		})
		const { trustCheck } = await access.picked('w', '/home/arda/work/new')
		expect(await access.check('w', trustCheck?.token)).toEqual({ found: [], failed: true })
		// Trust stays possible: the person decides without the list.
		await expect(access.admit('w', trustCheck?.token)).resolves.toMatchObject({ trusted: true })
	})

	it('cancelling stops the check, forgets the folder and leaves no project', async () => {
		let release: () => void = () => undefined
		const { access, opened, seen } = rig({
			settings: () =>
				new Promise((resolve) => {
					release = () => resolve({ found: [] })
				}),
		})
		const { trustCheck } = await access.picked('w', '/home/arda/work/new')
		const running = access.check('w', trustCheck?.token)
		await vi.waitFor(() => expect(seen).toHaveLength(1))
		access.cancel('w', trustCheck?.token)
		expect(seen[0]?.aborted).toBe(true)
		release()
		await running
		await expect(access.admit('w', trustCheck?.token)).rejects.toThrow(/expired/)
		await expect(access.check('w', trustCheck?.token)).rejects.toBeInstanceOf(ExpectedHostAnswer)
		expect(opened).toEqual([])
	})

	it('refuses a check or an admit from another window', async () => {
		const { access } = rig()
		const { trustCheck } = await access.picked('w1', '/home/arda/work/new')
		await expect(access.check('w2', trustCheck?.token)).rejects.toThrow(/expired/)
		await expect(access.admit('w2', trustCheck?.token)).rejects.toThrow(/expired/)
	})
})

describe('what a yes to a folder holds for', () => {
	/** Logs when the folder is looked at and read for the list, and what a yes hands on. */
	function setup(found: string[], settingsChanged?: string[]) {
		const log: string[] = []
		const handed: unknown[] = []
		let looks = 0
		const project: ProjectView = {
			id: 'k',
			path: '/work/known',
			name: 'known',
			trusted: false,
			status: 'ready',
			...(settingsChanged ? { settingsChanged } : {}),
		}
		const access = new FolderAccess({
			env: linux,
			canonical: (path) => path,
			alreadyTrusted: () => false,
			lookAtSettings: async () => {
				looks += 1
				log.push('looked')
				return { algo: 'sha256', digest: `look ${looks}`, parts: {} }
			},
			findSettings: async () => {
				log.push('read')
				return found.map((label) => ({ label, lines: [] }))
			},
			openProject: async () => {
				throw new Error('must not open it before the answer')
			},
			openTrusted: async (_path, _approve, asked) => {
				handed.push((await asked)?.digest)
				return { ...project, trusted: true }
			},
			findProject: () => project,
			trust: async (_id, _approve, asked) => {
				handed.push((await asked)?.digest)
				return { ...project, trusted: true }
			},
		})
		return { access, log, handed }
	}
	it('a picked folder is looked at before it is read for the list, and that look goes with the yes', async () => {
		const { access, log, handed } = setup(['hooks'])
		const token = (await access.picked('w', '/work/new')).trustCheck?.token
		await access.check('w', token)
		await access.admit('w', token)
		expect(log).toEqual(['looked', 'read'])
		expect(handed).toEqual(['look 1'])
	})
	it('a folder read again for the same dialog is looked at again', async () => {
		const { access, handed } = setup([])
		const token = (await access.picked('w', '/work/new')).trustCheck?.token
		await access.check('w', token)
		await access.check('w', token)
		await access.admit('w', token)
		expect(handed).toEqual(['look 2'])
	})
	it('a drive or system folder, which is not read for the list, is looked at with its question', async () => {
		const { access, log, handed } = setup([])
		const token = (await access.picked('w', '/')).trustCheck?.token
		expect((await access.check('w', token)).broadFolder).toBe('drive')
		expect(log).toEqual(['looked'])
		await access.admit('w', token)
		expect(handed).toEqual(['look 1'])
	})
	it('a known folder is looked at before its question is made, whether or not it asks for a closer look', async () => {
		const plain = setup([])
		expect((await plain.access.confirm('w', 'k')).trusted).toBe(true)
		expect(plain.log).toEqual(['looked', 'read'])
		expect(plain.handed).toEqual(['look 1'])
		const changed = setup(['hooks'], ['hooks changed'])
		const token = (await changed.access.confirm('w', 'k')).riskySettings?.token
		expect(changed.handed).toEqual([])
		await changed.access.confirm('w', 'k', token)
		expect(changed.log).toEqual(['looked', 'read'])
		expect(changed.handed).toEqual(['look 1'])
	})
})
