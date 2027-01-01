import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'
import { checkMacHelper, checkMacNotificationState } from '../check-packed.mjs'
import {
	CREDENTIALS,
	builderArguments,
	builderEnvironment,
	parseArguments,
	signingMode,
} from '../package-mac.mjs'
import { smokeEnv } from '../packed-smoke.mjs'
import { stageMacHelper } from '../stage-mac-helper.mjs'
import { clangArguments, stageMacNotificationState } from '../stage-mac-notification-state.mjs'

const require = createRequire(import.meta.url)
const { codesignArguments, entitlementsFor, isMachO, signTargets, default: macSign } = require('../mac-sign.cjs')
const { stripNodePty } = require('../installer-after-pack.cjs')

const fresh = () => mkdtempSync(join(tmpdir(), 'namzu-mac-packaging-'))
const MACHO = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1])
const put = (root, file, bytes = MACHO) => {
	mkdirSync(dirname(join(root, file)), { recursive: true })
	writeFileSync(join(root, file), bytes)
}

const plist = (executable) => `<plist><dict><key>CFBundleExecutable</key><string>${executable}</string></dict></plist>`

function fakeApp() {
	const root = fresh()
	const app = join(root, 'Namzu.app')
	const helper = 'Contents/Frameworks/Namzu Helper (Renderer).app'
	const squirrel = 'Contents/Frameworks/Squirrel.framework'
	put(app, 'Contents/Info.plist', plist('Namzu'))
	put(app, 'Contents/MacOS/Namzu')
	put(app, `${helper}/Contents/Info.plist`, plist('Namzu Helper (Renderer)'))
	put(app, `${helper}/Contents/MacOS/Namzu Helper (Renderer)`)
	put(app, `${squirrel}/Versions/A/Squirrel`)
	put(app, `${squirrel}/Versions/A/Resources/ShipIt`)
	symlinkSync('A', join(app, squirrel, 'Versions/Current'))
	put(app, 'Contents/Helpers/Namzu Computer Use.app/Contents/Info.plist', plist('NamzuComputerUse'))
	put(app, 'Contents/Helpers/Namzu Computer Use.app/Contents/MacOS/NamzuComputerUse')
	put(app, 'Contents/Resources/runtime/python/python/bin/python3.12')
	put(app, 'Contents/Resources/cli/node_modules/x/build/x.node')
	put(app, 'Contents/Resources/cli/node_modules/x/Other.class', Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61]))
	put(app, 'Contents/Resources/cli/node_modules/x/index.js', Buffer.from('export {}\n'))
	return { root, app }
}

test('a Mach-O file is told from a Java class and from text', () => {
	const root = fresh()
	put(root, 'thin')
	put(root, 'universal', Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2]))
	put(root, 'class', Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61]))
	put(root, 'short', Buffer.from('#!'))
	assert.equal(isMachO(join(root, 'thin')), true)
	assert.equal(isMachO(join(root, 'universal')), true)
	assert.equal(isMachO(join(root, 'class')), false)
	assert.equal(isMachO(join(root, 'short')), false)
})

test('a Mac app is signed inside out, each bundle through itself', () => {
	const { app, root } = fakeApp()
	const targets = signTargets(app).map((path) => relative(app, path))
	assert.equal(targets.at(-1), '')
	assert.deepEqual(
		[...targets].sort(),
		[
			'',
			'Contents/Frameworks/Namzu Helper (Renderer).app',
			'Contents/Frameworks/Squirrel.framework',
			'Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt',
			'Contents/Helpers/Namzu Computer Use.app',
			'Contents/Resources/cli/node_modules/x/build/x.node',
			'Contents/Resources/runtime/python/python/bin/python3.12',
		].sort(),
	)
	assert.ok(
		targets.indexOf('Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt') <
			targets.indexOf('Contents/Frameworks/Squirrel.framework'),
	)
	rmSync(root, { recursive: true, force: true })
})

test('each part gets only the entitlements it uses', () => {
	const app = '/x/Namzu.app'
	const of = (inside) => entitlementsFor(app, inside ? join(app, inside) : app)
	assert.equal(of(''), 'entitlements.mac.plist')
	assert.equal(of('Contents/Frameworks/Namzu Helper.app'), 'entitlements.mac.helper.plist')
	assert.equal(of('Contents/Frameworks/Namzu Helper (GPU).app'), 'entitlements.mac.jit.plist')
	assert.equal(of('Contents/Frameworks/Namzu Helper (Renderer).app'), 'entitlements.mac.jit.plist')
	assert.equal(of('Contents/Frameworks/Namzu Helper (Plugin).app'), 'entitlements.mac.plugin.plist')
	assert.equal(of('Contents/Resources/runtime/python/python/bin/python3.12'), 'entitlements.mac.python.plist')
	assert.equal(of('Contents/Helpers/Namzu Computer Use.app'), undefined)
	assert.equal(of('Contents/Resources/cli/node_modules/x/build/x.node'), undefined)
	const read = (file) => readFileSync(new URL(`../../build/${file}`, import.meta.url), 'utf8')
	// Only the parts that load other people's code turn library validation off.
	assert.doesNotMatch(read('entitlements.mac.jit.plist'), /library-validation|unsigned-executable/)
	assert.doesNotMatch(read('entitlements.mac.helper.plist'), /library-validation|unsigned-executable/)
	assert.match(read('entitlements.mac.plist'), /device\.audio-input[\s\S]*automation\.apple-events/)
})

test('a Developer ID build has the hardened runtime and a timestamp, an ad hoc one neither', () => {
	const app = '/x/Namzu.app'
	const signed = codesignArguments({ app, path: app, identity: 'ABC', keychain: '/k' })
	assert.deepEqual(signed.slice(0, 9), ['--force', '--sign', 'ABC', '--keychain', '/k', '--options', 'runtime', '--timestamp', '--entitlements'])
	assert.ok(!signed.includes('--requirements'))
	const adHoc = codesignArguments({ app, path: app, identity: '-' })
	assert.ok(!adHoc.includes('runtime'))
	assert.ok(!adHoc.includes('--timestamp'))
	// Without it an ad hoc build could never replace another: its requirement would be its own hash.
	assert.equal(adHoc[adHoc.indexOf('--requirements') + 1], '=designated => identifier "ai.namzu.desktop"')
	assert.ok(!codesignArguments({ app, path: `${app}/Contents/x.dylib`, identity: '-' }).includes('--requirements'))
})

test('signing ends by verifying the whole app', async () => {
	const { app, root } = fakeApp()
	const calls = []
	await macSign({ app, identity: '-' }, undefined, (program, args) => calls.push([program, args]))
	assert.equal(calls.length, 8)
	assert.deepEqual(calls.at(-1), ['codesign', ['--verify', '--deep', '--strict', app]])
	await assert.rejects(macSign({ app }, undefined, () => {}), /No signing identity/)
	rmSync(root, { recursive: true, force: true })
})

test('a refused timestamp is asked for again, and a part that never signs stops the build', async () => {
	const { app, root } = fakeApp()
	const refused = new Error('Command failed: codesign\nThe timestamp service is not available.\n')
	const signer = (failures) => {
		const seen = { runs: 0, pauses: 0 }
		const run = (_program, args) => {
			seen.runs += 1
			if (args.at(-1).endsWith('ShipIt') && failures-- > 0) throw refused
		}
		return { seen, sign: (identity) => macSign({ app, identity }, undefined, run, async () => (seen.pauses += 1)) }
	}
	const twice = signer(2)
	await twice.sign('ABC')
	assert.deepEqual(twice.seen, { runs: 10, pauses: 2 })
	const always = signer(3)
	await assert.rejects(always.sign('ABC'), /timestamp service is not available/)
	assert.equal(always.seen.pauses, 2)
	// An ad hoc signature asks no server, so a failure there is about the file.
	const adHoc = signer(1)
	await assert.rejects(adHoc.sign('-'), /Command failed/)
	assert.equal(adHoc.seen.pauses, 0)
	rmSync(root, { recursive: true, force: true })
})

test('the packed programs are started without the signing credentials', () => {
	const secret = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_KEYCHAIN', 'APPLE_API_KEY', 'APPLE_API_ISSUER', ...CREDENTIALS]
	const env = smokeEnv('/home', { PATH: '/bin', ...Object.fromEntries(secret.map((name) => [name, 'x'])) })
	assert.equal(env.PATH, '/bin')
	assert.deepEqual(secret.filter((name) => name in env), [])
})

test('signing takes all of the credentials or none', () => {
	assert.equal(signingMode({}), 'unsigned')
	assert.equal(signingMode(Object.fromEntries(CREDENTIALS.map((name) => [name, '']))), 'unsigned')
	const all = Object.fromEntries(CREDENTIALS.map((name) => [name, 'x']))
	assert.equal(signingMode(all), 'signed')
	const { APPLE_API_ISSUER: _left, ...some } = all
	assert.throws(() => signingMode(some), /missing APPLE_API_ISSUER/)
})

test('an unsigned build never sees a certificate variable and names no identity', () => {
	const env = builderEnvironment({ PATH: '/bin', CSC_LINK: 'leftover', APPLE_ID: 'a', CSC_NAME: 'me' }, 'unsigned', '/k')
	assert.deepEqual(env, { PATH: '/bin', CSC_IDENTITY_AUTO_DISCOVERY: 'false', NAMZU_MAC_ADHOC: '1' })
	const args = builderArguments({ arch: 'arm64', mode: 'unsigned', electronVersion: '1.0.0', version: '2.0.0' })
	assert.ok(args.includes('--config.mac.identity=null'))
	assert.ok(args.includes('--config.extraMetadata.version=2.0.0'))
	assert.ok(args.includes('--arm64'))
})

test('a signed build hands electron-builder the certificate and the notary key', () => {
	const all = Object.fromEntries(CREDENTIALS.map((name) => [name, name]))
	const env = builderEnvironment({ ...all, NAMZU_MAC_ADHOC: '1' }, 'signed', '/tmp/key.p8')
	assert.equal(env.CSC_LINK, 'MAC_CSC_LINK')
	assert.equal(env.APPLE_API_KEY, '/tmp/key.p8')
	assert.equal(env.APPLE_TEAM_ID, 'APPLE_TEAM_ID')
	assert.equal(env.NAMZU_MAC_ADHOC, undefined)
	assert.equal(env.APPLE_API_KEY_BASE64, undefined)
	const args = builderArguments({ arch: 'x64', mode: 'signed', electronVersion: '1.0.0' })
	assert.ok(args.includes('--config.dmg.sign=true'))
	assert.ok(!args.some((arg) => arg.includes('identity')))
	assert.ok(!args.some((arg) => arg.includes('notarize')))
})

test('the package the smoke updates to is signed, but only a zip and not for the notary', () => {
	const options = parseArguments(['/stage', '--arch', 'arm64', '--version', '1.2.4', '--update-only'])
	assert.deepEqual(options, { stage: '/stage', arch: 'arm64', version: '1.2.4', updateOnly: true })
	const args = builderArguments({ ...options, mode: 'signed', electronVersion: '1.0.0' })
	assert.deepEqual(args.slice(0, 2), ['--mac', 'zip'])
	assert.ok(args.includes('--config.mac.notarize=false'))
	assert.ok(!args.some((arg) => arg.includes('identity')))
	// The released package keeps the targets of electron-builder.yml.
	assert.equal(builderArguments({ arch: 'arm64', mode: 'signed', electronVersion: '1.0.0' })[1], '--arm64')
})

test('the helper is built for the target processor as its own app', async () => {
	const out = fresh()
	const ran = []
	const helper = {
		MAC_HELPER_NAME: 'Namzu Computer Use',
		macHelperSourceHash: () => '0123456789abcdef',
		macHelperInfoPlist: (hash) => `<plist>${hash}</plist>`,
	}
	const run = (program, args) => {
		ran.push([program, args])
		writeFileSync(args[args.indexOf('-o') + 1], MACHO)
	}
	const built = await stageMacHelper(out, { platform: 'darwin', arch: 'x64' }, { run, helper })
	assert.equal(built.app, join(out, 'extra/mac-helper/Namzu Computer Use.app'))
	assert.equal(ran[0][0], 'swiftc')
	assert.equal(ran[0][1][ran[0][1].indexOf('-target') + 1], 'x86_64-apple-macos14.0')
	assert.match(readFileSync(join(built.app, 'Contents/Info.plist'), 'utf8'), /0123456789abcdef/)
	assert.ok(readFileSync(join(built.app, 'Contents/Resources/ComputerUse.icns')).length > 0)
	assert.deepEqual(checkMacHelper(join(out, 'none', 'Resources'), 'win32'), [])
})

test('a Mac app without its helper fails the completeness check', () => {
	const contents = join(fresh(), 'Contents')
	mkdirSync(join(contents, 'Resources'), { recursive: true })
	assert.equal(checkMacHelper(join(contents, 'Resources'), 'darwin').length, 2)
	put(contents, 'Helpers/Namzu Computer Use.app/Contents/Info.plist')
	put(contents, 'Helpers/Namzu Computer Use.app/Contents/MacOS/NamzuComputerUse')
	assert.deepEqual(checkMacHelper(join(contents, 'Resources'), 'darwin'), [])
})

test('the terminal helper of a Mac build can be run', () => {
	const dir = fresh()
	put(dir, 'prebuilds/darwin-arm64/spawn-helper')
	chmodSync(join(dir, 'prebuilds/darwin-arm64/spawn-helper'), 0o644)
	stripNodePty(dir, { platform: 'darwin', arch: 'arm64' })
	const { statSync } = require('node:fs')
	assert.equal(statSync(join(dir, 'prebuilds/darwin-arm64/spawn-helper')).mode & 0o777, 0o755)
})

test('the settings keep the Windows programs out of the Mac app', () => {
	const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
	const shared = config.slice(config.indexOf('\nextraResources:'), config.indexOf('\nwin:'))
	assert.doesNotMatch(shared, /extra\/(native|computer-use|pal-computer|updater)\b/)
	const mac = config.slice(config.indexOf('\nmac:'), config.indexOf('\npublish:'))
	assert.match(mac, /sign: mac-sign\.cjs/)
	assert.match(mac, /- from: extra\/mac-helper\n\s+to: Helpers\n/)
})

test('the notification read is built for the target processor and packed where the app looks', () => {
	const out = fresh()
	const ran = []
	const run = (program, args) => {
		ran.push([program, args])
		writeFileSync(args[args.indexOf('-o') + 1], MACHO)
	}
	const library = stageMacNotificationState(out, { platform: 'darwin', arch: 'x64' }, { run })
	assert.equal(library, join(out, 'extra/mac-native/mac-notification-state.node'))
	assert.equal(ran[0][0], 'clang')
	assert.equal(ran[0][1][ran[0][1].indexOf('-arch') + 1], 'x86_64')
	assert.equal(clangArguments({ arch: 'arm64' }, 'x').includes('arm64'), true)
	// The source it is built from is in the repository.
	assert.ok(readFileSync(ran[0][1].at(-1), 'utf8').includes('getNotificationSettings'))
	const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
	const mac = config.slice(config.indexOf('\nmac:'), config.indexOf('\npublish:'))
	assert.match(mac, /- from: extra\/mac-native\n\s+to: native\n/)
	assert.deepEqual(checkMacNotificationState(join(out, 'none'), 'win32'), [])
	assert.equal(checkMacNotificationState(join(out, 'none'), 'darwin').length, 1)
	put(out, 'Resources/native/mac-notification-state.node')
	assert.deepEqual(checkMacNotificationState(join(out, 'Resources'), 'darwin'), [])
})
