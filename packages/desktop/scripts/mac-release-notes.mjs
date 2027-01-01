// Adds the Mac downloads to the notes of a versioned release, which feed-release-notes.mjs wrote for the
// setup file alone. Notes that name them already are left as they are, so a re-run adds nothing.
//
//   node scripts/mac-release-notes.mjs <notes.md> --version <v>
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `notes` with a line for each disk image, under the setup file's own lines, or at the end without them. */
export function withMacDownloads(notes, version) {
	const [apple, intel] = ['arm64', 'x64'].map((arch) => `Namzu-${version}-${arch}.dmg`)
	if (notes.includes(apple) && notes.includes(intel)) return notes
	const lines = [
		'**Download for Mac (new install):** macOS 13 or later.',
		`- Apple silicon: \`${apple}\``,
		`- Intel: \`${intel}\``,
	].join('\n')
	const setup = /^To check it in PowerShell:.*$/m
	return setup.test(notes)
		? notes.replace(setup, (line) => `${line}\n\n${lines}`)
		: `${notes.trimEnd()}\n\n${lines}\n`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [file, flag, version] = process.argv.slice(2)
	if (!file || flag !== '--version' || !version)
		throw new Error('Usage: mac-release-notes.mjs <notes.md> --version <v>')
	writeFileSync(file, withMacDownloads(readFileSync(file, 'utf8'), version))
}
