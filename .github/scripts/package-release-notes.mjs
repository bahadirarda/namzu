#!/usr/bin/env node
/**
 * Body, title and flags of the GitHub release for one published package version: that version's section of
 * <package dir>/CHANGELOG.md, then the install line. One release per package sits on the git tag
 * `<name>@<version>` that `changeset publish` pushed; none of them is ever Latest (that is the Desktop release).
 *
 * Usage:
 *   node .github/scripts/package-release-notes.mjs <package dir> <version>   body on stdout
 *   node .github/scripts/package-release-notes.mjs --list '<published-packages JSON>'
 *       one line per package: <name> TAB <version> TAB <dir> TAB <prerelease|stable>
 *   node .github/scripts/package-release-notes.mjs --newest-desktop < tags
 *       the newest desktop-v<version> tag among the lines on stdin; nothing when there is none
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const LIMIT = 100_000
const VERSION = /^\d+\.\d+\.\d+([-+.][0-9A-Za-z.]+)?$/

/** The text under `## <version>`, up to the next `## ` heading; empty when there is none. */
export function changelogSection(changelog, version) {
	const lines = changelog.split(/\r?\n/)
	const start = lines.findIndex((l) => l.trim() === `## ${version}`)
	if (start < 0) return ''
	let end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
	if (end < 0) end = lines.length
	return lines.slice(start + 1, end).join('\n').trim()
}

/** The command a reader runs: the command line app installs globally, every other package as a dependency. */
export function installLine(name, version) {
	return name === '@namzu/cli' ? `npm i -g ${name}@${version}` : `npm i ${name}@${version}`
}

/** A version with a suffix (`1.0.0-beta.1`) is a prerelease; build metadata alone (`1.0.0+x`) is not. */
export function isPrerelease(version) {
	return /^\d+\.\d+\.\d+-/.test(version)
}

export function releaseTag(name, version) {
	return `${name}@${version}`
}

export function packageReleaseNotes(changelog, name, version, changelogPath = 'CHANGELOG.md') {
	let section = changelogSection(changelog, version)
	if (section.length > LIMIT) section = `${section.slice(0, LIMIT)}\n\n(Shortened: see ${changelogPath} for the whole entry.)`
	return `${section || `${name} ${version}. See ${changelogPath}.`}\n\n## Install\n\n\`\`\`sh\n${installLine(name, version)}\n\`\`\`\n`
}

/** The notes for the package in `dir` (relative to `root`), read from its CHANGELOG.md and package.json. */
export function notesForDir(root, dir, version) {
	const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'))
	const file = join(root, dir, 'CHANGELOG.md')
	const changelog = existsSync(file) ? readFileSync(file, 'utf8') : ''
	return packageReleaseNotes(changelog, pkg.name, version, `${dir}/CHANGELOG.md`)
}

/**
 * The folder whose package.json names `name`, relative to `root`; null when none does. Looks where
 * pnpm-workspace.yaml puts packages: `packages/<dir>` and `packages/providers/<dir>`, and any other
 * `packages/<group>/<dir>`.
 */
export function dirOfPackage(root, name) {
	const nameAt = (dir) => {
		try {
			return JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).name
		} catch {
			return undefined
		}
	}
	const subdirs = (dir) => {
		try {
			return readdirSync(join(root, dir), { withFileTypes: true })
				.filter((e) => e.isDirectory() && e.name !== 'node_modules')
				.map((e) => e.name)
				.sort()
		} catch {
			return []
		}
	}
	for (const d of subdirs('packages')) {
		if (nameAt(`packages/${d}`) === name) return `packages/${d}`
	}
	for (const d of subdirs('packages')) {
		for (const c of subdirs(`packages/${d}`)) {
			if (nameAt(`packages/${d}/${c}`) === name) return `packages/${d}/${c}`
		}
	}
	return null
}

function compareVersions(a, b) {
	const core = (v) => v.split('-')[0].split('.').map(Number)
	const [x, y] = [core(a), core(b)]
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
	const [pa, pb] = [a.includes('-'), b.includes('-')]
	if (pa !== pb) return pa ? -1 : 1
	return a < b ? -1 : a > b ? 1 : 0
}

/** The newest `desktop-v<version>` among `tags`; undefined when there is none. */
export function newestDesktopTag(tags) {
	return tags
		.map((t) => t.trim())
		.filter((t) => /^desktop-v\d+\.\d+\.\d+([-+.][0-9A-Za-z.]+)?$/.test(t))
		.sort((a, b) => compareVersions(a.slice('desktop-v'.length), b.slice('desktop-v'.length)))
		.pop()
}

/** One tab-separated line per published package: name, version, folder, prerelease|stable. */
export function listPublished(root, publishedJson) {
	const rows = JSON.parse(publishedJson || '[]')
	return rows.map(({ name, version }) => {
		const dir = dirOfPackage(root, name)
		if (!dir) throw new Error(`no folder under packages/ is named ${name}`)
		return [name, version, dir, isPrerelease(version) ? 'prerelease' : 'stable'].join('\t')
	})
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const [a, b] = process.argv.slice(2)
	if (a === '--list') {
		const lines = listPublished(process.cwd(), b)
		if (lines.length) process.stdout.write(`${lines.join('\n')}\n`)
	} else if (a === '--newest-desktop') {
		const tag = newestDesktopTag(readFileSync(0, 'utf8').split(/\r?\n/))
		if (tag) process.stdout.write(`${tag}\n`)
	} else {
		if (!a || !VERSION.test(b ?? '')) {
			console.error('usage: package-release-notes.mjs <package dir> <version>')
			process.exit(2)
		}
		process.stdout.write(notesForDir(process.cwd(), a, b))
	}
}
