import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { failures, missing, parseArguments, quitProblem, readEvents, refusal } from '../install-smoke-mac.mjs'
import { buildNotes } from '../feed-release-notes.mjs'
import { withMacDownloads } from '../mac-release-notes.mjs'
import { mergeMacFeeds } from '../merge-mac-feed.mjs'
import { appProblems, imageProblems } from '../verify-mac-release.mjs'

const feed = (version, arch) =>
	[
		`version: ${version}`,
		'files:',
		`  - url: Namzu-${version}-${arch}.zip`,
		`    sha512: sum-${arch}`,
		'    size: 10',
		`path: Namzu-${version}-${arch}.zip`,
		`sha512: sum-${arch}`,
		"releaseDate: '2026-01-01T00:00:00.000Z'",
		'',
	].join('\n')

test('the two feed files become one that lists both processors', () => {
	const merged = mergeMacFeeds([feed('1.2.3', 'arm64'), feed('1.2.3', 'x64')])
	assert.equal(
		merged,
		[
			'version: 1.2.3',
			'files:',
			'  - url: Namzu-1.2.3-arm64.zip',
			'    sha512: sum-arm64',
			'    size: 10',
			'  - url: Namzu-1.2.3-x64.zip',
			'    sha512: sum-x64',
			'    size: 10',
			'path: Namzu-1.2.3-arm64.zip',
			'sha512: sum-arm64',
			"releaseDate: '2026-01-01T00:00:00.000Z'",
			'',
		].join('\n'),
	)
})

test('feed files of two versions, of one processor twice or without files are not merged', () => {
	assert.throws(() => mergeMacFeeds([feed('1.2.3', 'arm64'), feed('1.2.4', 'x64')]), /1\.2\.3 and 1\.2\.4/)
	assert.throws(() => mergeMacFeeds([feed('1.2.3', 'x64'), feed('1.2.3', 'x64')]), /listed by two/)
	assert.throws(() => mergeMacFeeds(['version: 1.2.3\n']), /no version or no files/)
	assert.throws(() => mergeMacFeeds([]), /No feed file/)
})

test('the release says which disk image is for which Mac, once', () => {
	const notes = buildNotes({
		version: '1.2.3',
		file: 'Namzu-Setup-1.2.3.exe',
		facts: { megabytes: 1, sha256: 'abc' },
		sections: [{ version: '1.2.3', bullets: [] }],
		unsigned: true,
	})
	const lines =
		'**Download for Mac (new install):** macOS 13 or later.\n- Apple silicon: `Namzu-1.2.3-arm64.dmg`\n- Intel: `Namzu-1.2.3-x64.dmg`'
	const added = withMacDownloads(notes, '1.2.3')
	assert.equal(added.replace(`${lines}\n\n`, ''), notes)
	assert.ok(added.indexOf('Get-FileHash') < added.indexOf(lines))
	assert.ok(added.indexOf(lines) < added.indexOf('### This preview'))
	assert.equal(withMacDownloads(added, '1.2.3'), added)
	assert.equal(withMacDownloads('Other notes.\n', '1.2.3'), `Other notes.\n\n${lines}\n`)
	// The macOS it names is the one the app is built for.
	const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
	assert.match(config, /minimumSystemVersion: '13\.0'/)
})

const DEVELOPER_ID =
	'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1\nAuthority=Developer ID Application: A Person (TEAM123456)\nTeamIdentifier=TEAM123456\n'
const AD_HOC = 'CodeDirectory v=20400 size=1 flags=0x2(adhoc) hashes=1\nSignature=adhoc\nTeamIdentifier=not set\n'

const machine = (described, refused = []) => (program, args) => ({
	status: refused.includes(args[0] === 'stapler' ? 'stapler' : program) ? 1 : 0,
	stdout: '',
	stderr: args[0] === '--display' ? described : '',
})

test('a Developer ID app that is notarised may be published', () => {
	assert.deepEqual(appProblems('/x/Namzu.app', 'TEAM123456', machine(DEVELOPER_ID)), [])
	assert.deepEqual(imageProblems('/x/Namzu.dmg', machine(DEVELOPER_ID)), [])
})

test('an ad hoc, foreign or unstapled Mac package is refused', () => {
	const adHoc = appProblems('/x/Namzu.app', 'TEAM123456', machine(AD_HOC, ['stapler', 'spctl']))
	assert.equal(adHoc.length, 5)
	assert.match(adHoc.join('\n'), /Developer ID[\s\S]*team TEAM123456[\s\S]*hardened runtime[\s\S]*ticket[\s\S]*Gatekeeper/)
	assert.match(appProblems('/x/Namzu.app', 'OTHER', machine(DEVELOPER_ID)).join(), /team OTHER/)
	assert.equal(imageProblems('/x/Namzu.dmg', machine('', ['stapler', 'spctl'])).length, 2)
})

test('the smoke reads the app log by event name and waits for all three', () => {
	const line = (name, extra = '') => `{"eventName":"namzu.desktop.${name}"${extra}}`
	const events = readEvents(`${line('window_shown')}\nnot json\n${line('cli_started')}\n${line('ipc_failed')}\n{"eventName":"other"}\n`)
	assert.deepEqual(missing(events, ['window_shown', 'cli_started', 'engine_ready']), ['engine_ready'])
	assert.deepEqual(failures(events), ['ipc_failed'])
})

test('the smoke fails on an engine that ended by itself, not on one the app put to sleep', () => {
	const event = (name, connection, more = {}) => ({
		name,
		attributes: { 'namzu.desktop.connection': connection, ...more },
	})
	const closed = (connection, code) => event('cli_closed', connection, { 'namzu.desktop.exitCode': code })
	const asleep = event('engine_stopped', 'a')
	assert.deepEqual(failures([asleep, closed('a', 0)]), [])
	assert.deepEqual(failures([asleep, closed('b', 0)]), ['cli_closed'])
	assert.deepEqual(failures([asleep, closed('a', 1)]), ['cli_closed'])
	assert.deepEqual(failures([closed('a', 0)]), ['cli_closed'])
	assert.deepEqual(failures([closed('a', 0), asleep]), ['cli_closed'])
})

test('the smoke takes only a quit that saved and stopped everything for a clean one', () => {
	const events = ['quit_requested', 'shutdown_timing', 'process_exit'].map((name) => ({ name, attributes: {} }))
	const clean = { code: 0, signal: null }
	assert.equal(quitProblem(events, clean), undefined)
	assert.match(quitProblem([], { code: null, signal: 'SIGTERM' }), /ended by SIGTERM/)
	assert.match(quitProblem(events, { code: 143, signal: null }), /ended by code 143/)
	assert.match(quitProblem(events.slice(1), clean), /without quit_requested/)
	assert.match(quitProblem([...events, { name: 'shutdown_failed', attributes: {} }], clean), /logged shutdown_failed/)
})

test('the smoke installs only on a throwaway Mac with no Namzu', () => {
	const there = mkdtempSync(join(tmpdir(), 'namzu-smoke-'))
	writeFileSync(join(there, 'x'), '')
	assert.match(refusal({}, 'darwin', []), /CI=true/)
	assert.match(refusal({ CI: 'true' }, 'linux', []), /on a Mac/)
	assert.match(refusal({ CI: 'true' }, 'darwin', [join(there, 'x')]), /already there/)
	assert.equal(refusal({ CI: 'true' }, 'darwin', [join(there, 'none')]), undefined)
	assert.deepEqual(parseArguments(['--dmg', '/a.dmg', '--out', '/o', '--update-feed', '/f']), {
		dmg: '/a.dmg',
		out: '/o',
		feed: '/f',
	})
	assert.throws(() => parseArguments(['--dmg', '/a.dmg']), /required/)
})
