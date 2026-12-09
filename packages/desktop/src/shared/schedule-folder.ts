/**
 * A folder written so two spellings of one place compare equal: forward slashes, no trailing
 * slash, and on a Windows path (a drive letter or a share) no difference in case.
 */
export function normalizeFolder(path: string): string {
	let text = path.trim().replace(/\\/g, '/')
	while (text.length > 1 && text.endsWith('/') && !/^[a-z]:\/$/i.test(text))
		text = text.slice(0, -1)
	return /^([a-z]:\/|\/\/)/i.test(text) ? text.toLowerCase() : text
}
