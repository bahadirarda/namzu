#!/usr/bin/env node
/**
 * Body of the GitHub release for one @namzu/cli version: that version's section of
 * packages/cli/CHANGELOG.md, then the install line.
 *
 * Usage: node .github/scripts/cli-release-notes.mjs <version>
 */

import { readFileSync } from 'node:fs'

const LIMIT = 100_000

/** The text under `## <version>`, up to the next `## ` heading; empty when there is none. */
export function changelogSection(changelog, version) {
	const lines = changelog.split(/\r?\n/)
	const start = lines.findIndex((l) => l.trim() === `## ${version}`)
	if (start < 0) return ''
	let end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
	if (end < 0) end = lines.length
	return lines.slice(start + 1, end).join('\n').trim()
}

export function cliReleaseNotes(changelog, version) {
	let section = changelogSection(changelog, version)
	if (section.length > LIMIT) section = `${section.slice(0, LIMIT)}\n\n(Shortened: see packages/cli/CHANGELOG.md for the whole entry.)`
	return `${section || `Namzu CLI ${version}. See packages/cli/CHANGELOG.md.`}\n\n## Install\n\n\`\`\`sh\nnpm i -g @namzu/cli@${version}\n\`\`\`\n`
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const version = process.argv[2]
	if (!/^\d+\.\d+\.\d+([-+.][0-9A-Za-z.]+)?$/.test(version ?? '')) {
		console.error('usage: cli-release-notes.mjs <version>')
		process.exit(2)
	}
	process.stdout.write(cliReleaseNotes(readFileSync('packages/cli/CHANGELOG.md', 'utf8'), version))
}
