import { chmodSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendDirsToPath } from '../../plugin/bin-path.js'
import {
	RIPGREP_PLATFORMS,
	bundledRipgrep,
	bundledToolDirectories,
	describeRipgrep,
	lookupRipgrep,
	ripgrepFallbackNotice,
	ripgrepPlatformPackage,
} from '../builtins/ripgrep.js'

afterEach(() => vi.unstubAllEnvs())

/** A module resolver over a made-up set of installed packages. */
function installed(...files: string[]) {
	return (specifier: string, from?: string): string => {
		const known: Record<string, string> = {
			'@vscode/ripgrep': '/modules/@vscode/ripgrep/lib/index.js',
		}
		const direct = known[specifier]
		if (direct !== undefined && files.includes(direct)) return direct
		if (from === '/modules/@vscode/ripgrep/lib/index.js' && files.includes(specifier)) {
			return `/modules/${specifier}`
		}
		throw new Error(`Cannot find module '${specifier}'`)
	}
}

const everythingRuns = () => true

describe('the bundled ripgrep is found by where its package put it', () => {
	it.each([
		['linux', 'x64', '@vscode/ripgrep-linux-x64/bin/rg'],
		['linux', 'arm64', '@vscode/ripgrep-linux-arm64/bin/rg'],
		['darwin', 'arm64', '@vscode/ripgrep-darwin-arm64/bin/rg'],
		['darwin', 'x64', '@vscode/ripgrep-darwin-x64/bin/rg'],
		['win32', 'x64', '@vscode/ripgrep-win32-x64/bin/rg.exe'],
		['win32', 'arm64', '@vscode/ripgrep-win32-arm64/bin/rg.exe'],
	])('%s-%s resolves %s', (platform, arch, specifier) => {
		const found = lookupRipgrep({
			env: {},
			platform,
			arch,
			resolve: installed('/modules/@vscode/ripgrep/lib/index.js', specifier),
			isExecutable: everythingRuns,
		})
		expect(found).toEqual({ found: true, path: `/modules/${specifier}`, source: 'package' })
	})

	it('names a binary package for every platform the package publishes', () => {
		expect(RIPGREP_PLATFORMS).toContain('linux-x64')
		expect(RIPGREP_PLATFORMS).toContain('win32-arm64')
		expect(ripgrepPlatformPackage('darwin', 'arm64')).toBe('@vscode/ripgrep-darwin-arm64')
	})

	it('says so for a platform with no published binary', () => {
		const found = lookupRipgrep({ env: {}, platform: 'freebsd', arch: 'x64' })
		expect(found).toMatchObject({ found: false })
		expect(found.found === false && found.reason).toContain('freebsd-x64')
	})

	it('says so when the packages are missing, and which one', () => {
		const noPackage = lookupRipgrep({
			env: {},
			platform: 'linux',
			arch: 'x64',
			resolve: installed(),
		})
		expect(noPackage.found === false && noPackage.reason).toContain(
			'@vscode/ripgrep is not installed',
		)
		const noBinary = lookupRipgrep({
			env: {},
			platform: 'linux',
			arch: 'x64',
			resolve: installed('/modules/@vscode/ripgrep/lib/index.js'),
		})
		expect(noBinary.found === false && noBinary.reason).toContain('@vscode/ripgrep-linux-x64')
		expect(noBinary.found === false && noBinary.reason).toContain('optional dependencies')
	})

	it('refuses a file that is not executable', () => {
		const found = lookupRipgrep({
			env: {},
			platform: 'linux',
			arch: 'x64',
			resolve: installed(
				'/modules/@vscode/ripgrep/lib/index.js',
				'@vscode/ripgrep-linux-x64/bin/rg',
			),
			isExecutable: () => false,
			makeExecutable: () => false,
		})
		expect(found.found === false && found.reason).toContain('not an executable file')
	})

	it('gives a binary that arrived as 0644 its execute bit, where it can', () => {
		const dir = mkdtempSync(join(tmpdir(), 'namzu-rg-mode-'))
		const file = join(dir, 'rg')
		writeFileSync(file, '#!/bin/sh\n')
		chmodSync(file, 0o644)
		const options = {
			env: {},
			platform: 'linux',
			arch: 'x64',
			resolve: (specifier: string) =>
				specifier === '@vscode/ripgrep' ? '/modules/@vscode/ripgrep/lib/index.js' : file,
		}
		if (process.platform === 'win32') return
		expect(lookupRipgrep(options)).toEqual({ found: true, path: file, source: 'package' })
		expect(statSync(file).mode & 0o111).not.toBe(0)
	})

	it('never looks through PATH', () => {
		const dir = mkdtempSync(join(tmpdir(), 'namzu-rg-path-'))
		const fake = join(dir, 'rg')
		writeFileSync(fake, '#!/bin/sh\n')
		chmodSync(fake, 0o755)
		const found = lookupRipgrep({
			env: { PATH: dir },
			platform: 'linux',
			arch: 'x64',
			resolve: installed(),
		})
		expect(found.found).toBe(false)
	})

	it('takes NAMZU_RG_PATH when it names an executable, and says so when it does not', () => {
		const ok = lookupRipgrep({
			env: { NAMZU_RG_PATH: '/opt/rg' },
			platform: 'linux',
			arch: 'x64',
			isExecutable: everythingRuns,
		})
		expect(ok).toEqual({ found: true, path: '/opt/rg', source: 'override' })
		const relative = lookupRipgrep({
			env: { NAMZU_RG_PATH: 'rg' },
			platform: 'linux',
			arch: 'x64',
			isExecutable: everythingRuns,
		})
		expect(relative.found === false && relative.reason).toContain('NAMZU_RG_PATH')
		const missing = lookupRipgrep({
			env: { NAMZU_RG_PATH: '/nope/rg' },
			platform: 'linux',
			arch: 'x64',
			isExecutable: () => false,
		})
		expect(missing.found).toBe(false)
	})

	it('turns off with NAMZU_NO_BUNDLED_RG=1, and marks that as deliberate', () => {
		const off = lookupRipgrep({ env: { NAMZU_NO_BUNDLED_RG: '1' } })
		expect(off).toMatchObject({ found: false, disabled: true })
	})

	it('finds the binary this repository installed for this machine', () => {
		const found = lookupRipgrep()
		// A machine without the optional package is a supported state: the search then runs in process.
		if (!found.found) return
		expect(found.source).toBe('package')
		expect(found.path).toMatch(/@vscode[\\/]ripgrep-.*[\\/]bin[\\/]rg(\.exe)?$/)
	})
})

describe('the bundled ripgrep on a shell command PATH', () => {
	it('adds its folder at the end, so a rg the person installed wins', () => {
		const dir = mkdtempSync(join(tmpdir(), 'namzu-rg-dir-'))
		const fake = join(dir, 'rg')
		mkdirSync(dirname(fake), { recursive: true })
		writeFileSync(fake, '#!/bin/sh\necho fake\n')
		chmodSync(fake, 0o755)
		vi.stubEnv('NAMZU_RG_PATH', fake)
		expect(bundledToolDirectories()).toEqual([dir])
		const env = appendDirsToPath({ PATH: '/usr/bin:/bin' }, bundledToolDirectories(), 'linux')
		expect(env.PATH).toBe(`/usr/bin:/bin:${dir}`)
		// Already on PATH: not added twice, and not moved.
		const again = appendDirsToPath({ PATH: `${dir}:/usr/bin` }, bundledToolDirectories(), 'linux')
		expect(again.PATH).toBe(`${dir}:/usr/bin`)
	})

	it('adds nothing when the binary is absent', () => {
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '1')
		expect(bundledToolDirectories()).toEqual([])
	})

	it('remembers a lookup per setting', () => {
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '1')
		expect(bundledRipgrep()).toBe(bundledRipgrep())
		const off = bundledRipgrep()
		vi.stubEnv('NAMZU_NO_BUNDLED_RG', '')
		expect(bundledRipgrep()).not.toBe(off)
	})
})

describe('what the person is told', () => {
	it('doctor reports the version when the binary runs', async () => {
		const status = await describeRipgrep(
			{ found: true, path: '/modules/rg', source: 'package' },
			(_file, args, done) => {
				expect(args).toEqual(['--version'])
				done(null, 'ripgrep 15.0.0\nfeatures:+pcre2\n')
			},
		)
		expect(status).toEqual({ status: 'pass', message: 'Bundled ripgrep 15.0.0 at /modules/rg.' })
	})

	it('doctor warns, with a way out, when it is missing or does not run', async () => {
		const missing = await describeRipgrep({ found: false, reason: 'It is not installed.' })
		expect(missing.status).toBe('warn')
		expect(missing.message).toContain('It is not installed.')
		expect(missing.remediation).toContain('optional dependencies')
		const broken = await describeRipgrep(
			{ found: true, path: '/modules/rg', source: 'package' },
			(_file, _args, done) => done(new Error('EACCES'), ''),
		)
		expect(broken.status).toBe('warn')
		expect(broken.message).toContain('did not run')
	})

	it('a search says it ran in process, and why', () => {
		const notice = ripgrepFallbackNotice('The package @vscode/ripgrep is not installed.')
		expect(notice).toContain('Searched in process')
		expect(notice).toContain('@vscode/ripgrep is not installed')
		expect(notice).toContain('namzu doctor')
	})
})
