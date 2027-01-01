// The release job's last look before a Mac file leaves it: every zip's app and every disk image is
// signed with a Developer ID certificate of the owner's team, notarised and stapled. An ad hoc build
// fails here, so it cannot be published.
//
//   APPLE_TEAM_ID=… node scripts/verify-mac-release.mjs <folder with Namzu-*.zip and .dmg>
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `codesign -d` writes to standard error. */
function described(app, run) {
	const result = run('codesign', ['--display', '--verbose=4', app])
	return `${result.stdout ?? ''}${result.stderr ?? ''}`
}

/** Why `app` may not be published; empty when it may. */
export function appProblems(app, team, run) {
	const problems = []
	const ok = (program, args, what) => {
		if (run(program, args).status !== 0) problems.push(`${app}: ${what}`)
	}
	ok('codesign', ['--verify', '--deep', '--strict', app], 'its signature does not verify')
	const facts = described(app, run)
	if (!/^Authority=Developer ID Application: /m.test(facts))
		problems.push(`${app}: it is not signed with a Developer ID certificate`)
	if (!new RegExp(`^TeamIdentifier=${team}$`, 'm').test(facts))
		problems.push(`${app}: it is not signed by the team ${team}`)
	if (!/flags=0x[0-9a-f]+\([^)]*runtime/.test(facts))
		problems.push(`${app}: it has no hardened runtime`)
	ok('xcrun', ['stapler', 'validate', app], 'it carries no notarisation ticket')
	ok('spctl', ['--assess', '--type', 'execute', app], 'Gatekeeper refuses it')
	return problems
}

/** Why the disk image may not be published; empty when it may. */
export function imageProblems(image, run) {
	const problems = []
	if (run('xcrun', ['stapler', 'validate', image]).status !== 0)
		problems.push(`${image}: it carries no notarisation ticket`)
	const assess = ['--assess', '--type', 'open', '--context', 'context:primary-signature', image]
	if (run('spctl', assess).status !== 0) problems.push(`${image}: Gatekeeper refuses it`)
	return problems
}

function main() {
	const [folder] = process.argv.slice(2)
	const team = process.env.APPLE_TEAM_ID?.trim()
	if (!folder || !team) throw new Error('Usage: APPLE_TEAM_ID=… verify-mac-release.mjs <folder>')
	const run = (program, args) => spawnSync(program, args, { encoding: 'utf8' })
	const names = readdirSync(folder)
	const zips = names.filter((name) => /^Namzu-.*\.zip$/.test(name))
	const images = names.filter((name) => /^Namzu-.*\.dmg$/.test(name))
	if (zips.length === 0 || images.length === 0)
		throw new Error(`${folder} holds no Mac package to publish.`)
	const problems = images.flatMap((name) => imageProblems(join(folder, name), run))
	for (const name of zips) {
		const into = mkdtempSync(join(tmpdir(), 'namzu-mac-verify-'))
		try {
			execFileSync('ditto', ['-x', '-k', join(folder, name), into])
			problems.push(...appProblems(join(into, 'Namzu.app'), team, run))
		} finally {
			rmSync(into, { recursive: true, force: true })
		}
	}
	if (problems.length > 0)
		throw new Error(`These Mac files are not published:\n  ${problems.join('\n  ')}`)
	console.log(`${zips.length} zips and ${images.length} disk images are signed, notarised and stapled.`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
