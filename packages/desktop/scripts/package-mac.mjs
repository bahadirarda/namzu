// Pack the staged project (stage-installer.mjs --target darwin-…) into Namzu-<version>-<arch>.dmg and .zip.
//
//   node scripts/package-mac.mjs <stage-dir> --arch arm64|x64 [--version <v>] [--update-only]
//                                [--electron-dist <folder holding Electron.app>]
//
// With all of the owner's credentials in the environment the app is signed with the Developer ID
// certificate under the hardened runtime, notarised and stapled, and so is the disk image. With none it
// is signed ad hoc, for tests, without looking at any keychain. With only some of them it stops:
// a half signed package would be taken for a signed one.
//
// --update-only makes the zip an installed app is updated from and nothing else, for the release's smoke:
// signed like the release, because an update must be, and never sent to the notary.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** What a signed build needs: the certificate as base64 .p12, its password, the team and a notary key. */
export const CREDENTIALS = [
	'MAC_CSC_LINK',
	'MAC_CSC_KEY_PASSWORD',
	'APPLE_TEAM_ID',
	'APPLE_API_KEY_BASE64',
	'APPLE_API_KEY_ID',
	'APPLE_API_ISSUER',
]

/** `signed` with all of them, `unsigned` with none; anything between is refused. */
export function signingMode(env) {
	const given = CREDENTIALS.filter((name) => env[name]?.trim())
	if (given.length === 0) return 'unsigned'
	if (given.length === CREDENTIALS.length) return 'signed'
	const missing = CREDENTIALS.filter((name) => !given.includes(name))
	throw new Error(`Signing needs all of its credentials or none; missing ${missing.join(', ')}.`)
}

/** The environment electron-builder runs in: its own signing variables are set here and nowhere else. */
export function builderEnvironment(env, mode, keyFile) {
	const clean = Object.fromEntries(
		Object.entries(env).filter(
			([name]) => !/^(CSC_|APPLE_|MAC_CSC_|NAMZU_MAC_ADHOC$)/.test(name),
		),
	)
	if (mode === 'unsigned')
		return { ...clean, CSC_IDENTITY_AUTO_DISCOVERY: 'false', NAMZU_MAC_ADHOC: '1' }
	return {
		...clean,
		CSC_LINK: env.MAC_CSC_LINK.trim(),
		CSC_KEY_PASSWORD: env.MAC_CSC_KEY_PASSWORD,
		APPLE_TEAM_ID: env.APPLE_TEAM_ID.trim(),
		APPLE_API_KEY: keyFile,
		APPLE_API_KEY_ID: env.APPLE_API_KEY_ID.trim(),
		APPLE_API_ISSUER: env.APPLE_API_ISSUER.trim(),
	}
}

export function builderArguments({ arch, mode, version, updateOnly, electronVersion, electronDist }) {
	return [
		'--mac',
		...(updateOnly ? ['zip', '--config.mac.notarize=false'] : []),
		`--${arch}`,
		'--publish',
		'never',
		'--config',
		'electron-builder.yml',
		`--config.electronVersion=${electronVersion}`,
		// No identity: electron-builder leaves the keychain alone and the after-pack step signs ad hoc.
		...(mode === 'signed' ? ['--config.dmg.sign=true'] : ['--config.mac.identity=null']),
		...(version ? [`--config.extraMetadata.version=${version}`] : []),
		...(electronDist ? [`--config.electronDist=${electronDist}`] : []),
	]
}

export function parseArguments(args) {
	const options = {}
	const flags = {
		'--arch': 'arch',
		'--version': 'version',
		'--electron-dist': 'electronDist',
	}
	const positional = []
	for (let index = 0; index < args.length; index += 1) {
		if (args[index] === '--update-only') {
			options.updateOnly = true
			continue
		}
		const key = flags[args[index]]
		if (!key) {
			positional.push(args[index])
			continue
		}
		const value = args[index + 1]
		if (value === undefined || value.startsWith('--')) throw new Error(`${args[index]} needs a value.`)
		options[key] = value
		index += 1
	}
	if (positional.length !== 1 || !['arm64', 'x64'].includes(options.arch))
		throw new Error('Usage: package-mac.mjs <stage-dir> --arch arm64|x64 [--version <v>] [--update-only] [--electron-dist <folder>]')
	options.stage = resolve(positional[0])
	return options
}

function main() {
	if (process.platform !== 'darwin') throw new Error('The Mac app is packed on a Mac.')
	const { stage, arch, version, updateOnly, electronDist } = parseArguments(process.argv.slice(2))
	const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
	const require = createRequire(join(pkgRoot, 'package.json'))
	const electronVersion = require('electron/package.json').version
	const mode = signingMode(process.env)
	const scratch = mkdtempSync(join(tmpdir(), 'namzu-mac-signing-'))
	try {
		const keyFile = join(scratch, 'notary-key.p8')
		if (mode === 'signed')
			writeFileSync(keyFile, Buffer.from(process.env.APPLE_API_KEY_BASE64, 'base64'), { mode: 0o600 })
		const env = builderEnvironment(process.env, mode, keyFile)
		execFileSync(
			process.execPath,
			[
				// The one pnpm-lock.yaml pins: this process holds the certificate.
				require.resolve('electron-builder/cli.js'),
				...builderArguments({
					arch,
					mode,
					version,
					updateOnly,
					electronVersion,
					electronDist: electronDist ? resolve(electronDist) : undefined,
				}),
			],
			{ cwd: stage, env, stdio: 'inherit' },
		)
		const built = version ?? JSON.parse(readFileSync(join(stage, 'package.json'), 'utf8')).version
		const file = (extension) => join(stage, 'out', `Namzu-${built}-${arch}.${extension}`)
		if (mode === 'signed' && !updateOnly) {
			const key = ['--key', keyFile, '--key-id', env.APPLE_API_KEY_ID, '--issuer', env.APPLE_API_ISSUER]
			execFileSync('xcrun', ['notarytool', 'submit', file('dmg'), ...key, '--wait', '--timeout', '30m'], { stdio: 'inherit' })
			// Fails when the notary did not accept the image, or gave no answer in that time.
			execFileSync('xcrun', ['stapler', 'staple', file('dmg')], { stdio: 'inherit' })
		}
		const signing = mode === 'unsigned' ? 'signed ad hoc (not for release)' : updateOnly ? 'signed' : 'signed and notarised'
		console.log(`Packed ${updateOnly ? file('zip') : `${file('dmg')} and its zip`}, ${signing}.`)
		if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `mode=${mode}\n`)
	} finally {
		rmSync(scratch, { recursive: true, force: true })
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
