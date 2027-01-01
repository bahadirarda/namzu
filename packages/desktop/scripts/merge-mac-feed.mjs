// One latest-mac.yml for both processors. electron-builder writes a file per architecture it packs,
// each under the same name, and the updater reads one: it takes the zip for its own processor from
// the file list.
//
//   node scripts/merge-mac-feed.mjs <out latest-mac.yml> <latest-mac.yml> <latest-mac.yml> …
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The version, the urls and the `files:` block of one feed file. */
function readFeed(text) {
	const lines = text.split('\n')
	const version = lines.map((line) => /^version:\s*(\S+)\s*$/.exec(line)?.[1]).find(Boolean)
	const start = lines.findIndex((line) => /^files:\s*$/.test(line))
	if (!version || start < 0) throw new Error('A feed file names no version or no files.')
	let end = start + 1
	while (end < lines.length && /^\s+\S/.test(lines[end])) end += 1
	const entries = lines.slice(start + 1, end)
	const urls = entries.map((line) => /^\s*-\s*url:\s*(\S+)\s*$/.exec(line)?.[1]).filter(Boolean)
	if (urls.length === 0) throw new Error(`The feed file of ${version} lists no file.`)
	return { lines, version, start, end, entries, urls }
}

/** The first file with the file lists of all of them; they must be of one version and name no file twice. */
export function mergeMacFeeds(texts) {
	if (texts.length === 0) throw new Error('No feed file was given.')
	const feeds = texts.map(readFeed)
	const [first] = feeds
	for (const feed of feeds)
		if (feed.version !== first.version)
			throw new Error(`The feed files are of ${first.version} and ${feed.version}.`)
	const urls = feeds.flatMap((feed) => feed.urls)
	const twice = urls.find((url, index) => urls.indexOf(url) !== index)
	if (twice) throw new Error(`${twice} is listed by two feed files.`)
	return [
		...first.lines.slice(0, first.start + 1),
		...feeds.flatMap((feed) => feed.entries),
		...first.lines.slice(first.end),
	].join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [out, ...inputs] = process.argv.slice(2)
	if (!out || inputs.length === 0)
		throw new Error('Usage: merge-mac-feed.mjs <out latest-mac.yml> <latest-mac.yml> …')
	writeFileSync(out, mergeMacFeeds(inputs.map((file) => readFileSync(file, 'utf8'))))
}
