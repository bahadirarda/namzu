/** A value that a shell would split or expand is single-quoted, so the hint can be pasted. */
export function shellWord(text: string): string {
	return /^[A-Za-z0-9._-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}
