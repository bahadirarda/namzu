// The notes of one version as Markdown, for the "What's new" dialog the build carries.
import { parseChangelog } from './feed-release-notes.mjs'

/** The CHANGELOG.md entries of `version`, without the dependency lines; empty when it has none. */
export function releaseNotesOf(changelog, version) {
	const section = parseChangelog(changelog).find((entry) => entry.version === version)
	return (section?.bullets ?? [])
		.filter((bullet) => !/^Updated dependencies\b/.test(bullet))
		.map((bullet) => `- ${bullet}`)
		.join('\n')
}
