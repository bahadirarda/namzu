import { describe, expect, it } from 'vitest'

import { applySedEdit, parseSedEdit, previewSedEdit, sedEditPreview } from '../sed-edit.js'

/** What the commands make of `text`, or `undefined` when the line is declined or the text is. */
function run(command: string, text: string, dialect: 'gnu' | 'bsd' = 'gnu') {
	const plan = parseSedEdit(command, { dialect })
	return plan ? applySedEdit(plan, text) : undefined
}

describe('which sed commands are understood', () => {
	it('reads one in-place substitution over literal files', () => {
		const plan = parseSedEdit("sed -i 's/foo/bar/g' a.ts src/b.ts", { dialect: 'gnu' })
		expect(plan?.files).toEqual(['a.ts', 'src/b.ts'])
		expect(plan?.commands).toHaveLength(1)
		expect(plan?.backupSuffix).toBeUndefined()
	})

	it.each([
		"sed -i 's/a/b/' f",
		"sed -i -E 's/(a)b/\\1/' f",
		"sed -Ei 's/a+/b/' f",
		"sed -ri 's/a+/b/' f",
		"sed --in-place 's/a/b/' f",
		"sed -i -e 's/a/b/' -e 's/c/d/' f",
		"sed -i 's/a/b/;s/c/d/' f",
		"sed -i 's/a/b/ ; s/c/d/' f",
		"sed -i 's,a/b,c,' f",
		"sed -i 's|a|b|' f".replace('|', '#').replace('|', '#').replace('|', '#'),
		"sed -i 's/a/b/2g' f",
		"sed -i 's/a/b/I' f",
		"sed -i 's/a/b/i' f",
		"sed -i -- 's/a/b/' f",
		"sed -i 's/a/b/' f\n",
	])('accepts %j', (command) => {
		expect(parseSedEdit(command, { dialect: 'gnu' })).toBeDefined()
	})

	it('keeps the backup suffix a command asks for', () => {
		expect(parseSedEdit("sed -i.bak 's/a/b/' f", { dialect: 'gnu' })?.backupSuffix).toBe('.bak')
		expect(parseSedEdit("sed --in-place=.orig 's/a/b/' f", { dialect: 'gnu' })?.backupSuffix).toBe(
			'.orig',
		)
		expect(parseSedEdit("sed -i .bak 's/a/b/' f", { dialect: 'bsd' })?.backupSuffix).toBe('.bak')
	})

	it.each([
		['not in place', "sed 's/a/b/' f"],
		['-n', "sed -n -i 's/a/b/p' f"],
		['a script file', 'sed -i -f script.sed f'],
		['an address', "sed -i '3s/a/b/' f"],
		['a pattern address', "sed -i '/x/s/a/b/' f"],
		['another command', "sed -i 'd' f"],
		['a transliteration', "sed -i 'y/abc/xyz/' f"],
		['a print flag', "sed -i 's/a/b/p' f"],
		['a write flag', "sed -i 's/a/b/w out' f"],
		['an execute flag', "sed -i 's/a/b/e' f"],
		['no file', "sed -i 's/a/b/'"],
		['a glob', "sed -i 's/a/b/' *.ts"],
		['a variable', 'sed -i "s/a/$X/" f'],
		['a variable file', 'sed -i "s/a/b/" "$F"'],
		['a brace group', "sed -i '{s/a/b/}' f"],
		['a pipe', "sed -i 's/a/b/' f | cat"],
		['a second command', "sed -i 's/a/b/' f && ls"],
		['a redirect', "sed -i 's/a/b/' f > out"],
		['a substitution', 'sed -i "s/a/$(id)/" f'],
		['another program', "gsed -i 's/a/b/' f"],
		['an assignment', "X=1 sed -i 's/a/b/' f"],
		['a nested shell', 'bash -c "sed -i \'s/a/b/\' f"'],
		['a letter delimiter', "sed -i 'sxaxbx' f"],
		['a regex special delimiter', "sed -i 's.a.b.' f"],
		['a pipe delimiter', "sed -i 's|a|b|' f"],
		['a comment', "sed -i 's/a/b/ # why' f"],
		['an empty pattern', "sed -i 's//b/' f"],
		['an unknown flag', "sed -i 's/a/b/x' f"],
		['flag 0', "sed -i 's/a/b/0' f"],
		['non-ASCII script', "sed -i 's/é/e/' f"],
		['a newline in the replacement', "sed -i 's/a/b\\\nc/' f"],
		['a tab escape', "sed -i 's/a/\\t/' f"],
		['case conversion', "sed -i 's/\\(a\\)/\\U\\1/' f"],
		['a group number that does not exist', "sed -i 's/a/\\1/' f"],
		['an unknown option', "sed -i --debug 's/a/b/' f"],
		['sandbox option -s count', "sed -i -l 5 's/a/b/' f"],
		["an empty script (GNU reading of -i '')", "sed -i '' 's/a/b/' f"],
		['an unterminated script', "sed -i 's/a/b' f"],
		['nine files', `sed -i 's/a/b/' ${'f '.repeat(9)}`],
		['a suffix with a slash', "sed -i.a/b 's/a/b/' f"],
	])('declines %s', (_name, command) => {
		expect(parseSedEdit(command, { dialect: 'gnu' })).toBeUndefined()
	})

	it('reads -i the way each dialect does', () => {
		// GNU: `-i` takes no word; the empty word is the script, so the real script becomes a file.
		expect(parseSedEdit("sed -i '' 's/a/b/' f", { dialect: 'gnu' })).toBeUndefined()
		// BSD: `-i ''` is an empty suffix.
		const bsd = parseSedEdit("sed -i '' 's/a/b/' f", { dialect: 'bsd' })
		expect(bsd?.files).toEqual(['f'])
		expect(bsd?.backupSuffix).toBeUndefined()
		// BSD: the word after `-i` is its suffix, so the script is missing.
		expect(parseSedEdit("sed -i 's/a/b/' f", { dialect: 'bsd' })).toBeUndefined()
		// BSD has neither long options nor -r.
		expect(parseSedEdit("sed --in-place 's/a/b/' f", { dialect: 'bsd' })).toBeUndefined()
		expect(parseSedEdit("sed -i '' -r 's/a+/b/' f", { dialect: 'bsd' })).toBeUndefined()
		expect(parseSedEdit("sed -i '' -E 's/a+/b/' f", { dialect: 'bsd' })).toBeDefined()
		// GNU: the rest of a cluster after i is the suffix.
		expect(parseSedEdit("sed -iE 's/a/b/' f", { dialect: 'gnu' })?.backupSuffix).toBe('E')
	})
})

describe('what a substitution makes of the text', () => {
	it.each([
		['plain', "sed -i 's/foo/bar/' f", 'foo foo\nxfoo\n', 'bar foo\nxbar\n'],
		['global', "sed -i 's/foo/bar/g' f", 'foo foo\n', 'bar bar\n'],
		['the second', "sed -i 's/o/0/2' f", 'foo boo\n', 'fo0 boo\n'],
		['the second onward', "sed -i 's/o/0/2g' f", 'foo boo\n', 'fo0 b00\n'],
		['ignore case', "sed -i 's/FOO/x/I' f", 'a Foo\n', 'a x\n'],
		['ampersand', "sed -i 's/foo/[&]/' f", 'a foo\n', 'a [foo]\n'],
		['escaped ampersand', "sed -i 's/foo/\\&/' f", 'a foo\n', 'a &\n'],
		['escaped delimiter', "sed -i 's,a\\,b,c,' f", 'a,b\n', 'c\n'],
		['slashes in the replacement', "sed -i 's/a/\\/usr\\/b/' f", 'a\n', '/usr/b\n'],
		['backslash', "sed -i 's/a/\\\\/' f", 'a\n', '\\\n'],
		['two commands in order', "sed -i 's/a/b/;s/b/c/' f", 'ab\n', 'cb\n'],
		['BRE groups', "sed -i 's/\\(a\\)\\(b\\)/\\2\\1/' f", 'abc\n', 'bac\n'],
		['ERE groups', "sed -i -E 's/(a)(b)/\\2\\1/' f", 'abc\n', 'bac\n'],
		['BRE plus is a letter', "sed -i 's/a+/x/' f", 'a+ aa\n', 'x aa\n'],
		['BRE escaped plus repeats (GNU)', "sed -i 's/a\\+/x/' f", 'a+ aa\n', 'x+ aa\n'],
		['ERE plus repeats', "sed -i -E 's/a+/x/' f", 'a+ aa\n', 'x+ aa\n'],
		['ERE escaped plus is a letter', "sed -i -E 's/a\\+/x/' f", 'a+ aa\n', 'x aa\n'],
		['BRE parentheses are letters', "sed -i 's/(a)/x/' f", '(a) a\n', 'x a\n'],
		['interval', "sed -i 's/a\\{2\\}/x/' f", 'aaa\n', 'xa\n'],
		['ERE interval', "sed -i -E 's/a{2,}/x/' f", 'aaaa b\n', 'x b\n'],
		['dot matches anything', "sed -i 's/a.c/x/g' f", 'abc a-c a\rc\n', 'x x x\n'],
		['star', "sed -i 's/ab*c/x/g' f", 'ac abbc\n', 'x x\n'],
		['bracket', "sed -i 's/[0-9]\\+/N/g' f", 'a1 b22\n', 'aN bN\n'],
		['negated bracket', "sed -i 's/[^a-c]/-/g' f", 'abcd\n', 'abc-\n'],
		['class', "sed -i 's/[[:space:]]*$//' f", 'a  \nb\t\nc\n', 'a\nb\nc\n'],
		['bracket with a closing bracket first', "sed -i 's/[]x]/-/g' f", 'a]x\n', 'a--\n'],
		['start anchor', "sed -i 's/^/# /' f", 'a\n\nb\n', '# a\n# \n# b\n'],
		['end anchor', "sed -i 's/$/;/' f", 'a\n\n', 'a;\n;\n'],
		['empty lines', "sed -i 's/^$/EMPTY/' f", 'a\n\nb\n', 'a\nEMPTY\nb\n'],
		['anchor only matches at the start', "sed -i 's/^a/x/g' f", 'aaa\n', 'xaa\n'],
		['dollar inside is a letter', "sed -i 's/a$b/x/' f", 'a$b\n', 'x\n'],
		['caret inside is a letter', "sed -i 's/a^b/x/' f", 'a^b\n', 'x\n'],
		[
			'two repeats between anchors',
			"sed -i 's/^\\(.*\\)=\\(.*\\)$/\\2=\\1/' f",
			'k=v\na=b=c\n',
			'v=k\nc=a=b\n',
		],
		['no trailing newline (GNU keeps it)', "sed -i 's/a/b/' f", 'a\na', 'b\nb'],
		['empty file', "sed -i 's/a/b/' f", '', ''],
		['a different delimiter', "sed -i 's#/usr#/opt#' f", '/usr/bin\n', '/opt/bin\n'],
		['regex characters as letters in BRE', "sed -i 's/a|b/x/' f", 'a|b\n', 'x\n'],
		['CRLF keeps the return', "sed -i 's/a/b/' f", 'a\r\nb\r\n', 'b\r\nb\r\n'],
		['a pattern that can match nothing', "sed -i 's/x*/-/g' f", 'abc\n', '-a-b-c-\n'],
		['nothing after a match is no match', "sed -i 's/a*/x/g' f", 'baaac\n', 'xbxcx\n'],
		['trailing blanks once', "sed -i 's/ *$/X/g' f", 'a  \n', 'aX\n'],
		['no change', "sed -i 's/z/y/' f", 'a\n', 'a\n'],
	])('%s', (_name, command, text, expected) => {
		expect(run(command, text)).toBe(expected)
	})

	it('declines expressions whose meaning is not the same in JavaScript', () => {
		for (const command of [
			// Alternation: longest match against first match.
			"sed -i -E 's/a|ab/x/' f",
			"sed -i 's/a\\|b/x/' f",
			// Two repeats that are not anchored at both ends.
			"sed -i 's/a*b*/x/' f",
			"sed -i 's/a*.*b/x/' f",
			// A repeated group.
			"sed -i -E 's/(ab)+/x/' f",
			"sed -i 's/\\(ab\\)*/x/' f",
			// A lazy-looking repeat of a repeat.
			"sed -i -E 's/a*?/x/' f",
			"sed -i -E 's/a+*/x/' f",
			// Back-reference and escapes in the pattern.
			"sed -i 's/\\(a\\)\\1/x/' f",
			"sed -i 's/\\w/x/' f",
			"sed -i 's/\\bfoo\\b/x/' f",
			"sed -i 's/a\\nb/x/' f",
			// A star with nothing to repeat.
			"sed -i 's/*a/x/' f",
			// An interval that is not one.
			"sed -i -E 's/a{x/y/' f",
			"sed -i -E 's/a{3,1}/y/' f",
			// Brackets with escapes or collating elements.
			"sed -i 's/[\\n]/x/' f",
			"sed -i 's/[[.a.]]/x/' f",
			"sed -i 's/[[:nope:]]/x/' f",
			"sed -i 's/[a/x/' f",
			// Unbalanced groups.
			"sed -i -E 's/(a/x/' f",
			"sed -i -E 's/a)/x/' f",
			// An anchor inside a group.
			"sed -i 's/\\(^a\\)/x/' f",
			"sed -i 's/\\(a$\\)/x/' f",
		]) {
			expect(parseSedEdit(command, { dialect: 'gnu' }), command).toBeUndefined()
		}
	})

	it('declines text the translation cannot be exact for', () => {
		// `.` and brackets count characters or bytes depending on the locale.
		expect(run("sed -i 's/a.c/x/' f", 'a\u00e9c\n')).toBeUndefined()
		expect(run("sed -i 's/[a-z]/x/' f", '\u00e9\n')).toBeUndefined()
		expect(run("sed -i 's/a/x/I' f", '\u00e9\n')).toBeUndefined()
		// A literal pattern does not.
		expect(run("sed -i 's/a/x/' f", '\u00e9 a\n')).toBe('\u00e9 x\n')
		// Binary.
		expect(run("sed -i 's/a/x/' f", 'a\0b\n')).toBeUndefined()
		// BSD adds the final newline a last line lacks.
		expect(run("sed -i '' 's/a/b/' f", 'a\na', 'bsd')).toBeUndefined()
		expect(run("sed -i '' 's/a/b/' f", 'a\na\n', 'bsd')).toBe('b\nb\n')
	})
})

describe('the preview of a command', () => {
	const files: Record<string, string> = {
		'a.txt': 'one\ntwo foo\nthree foo foo\n',
		'b.txt': 'nothing here\n',
	}
	const read = (file: string) => files[file]

	it('lists each changed line before and after, per file', () => {
		const preview = sedEditPreview("sed -i 's/foo/bar/g' a.txt b.txt", read, { dialect: 'gnu' })
		expect(preview).toEqual({
			files: [
				{
					path: 'a.txt',
					changedLines: 2,
					rows: [
						{ kind: 'remove', line: 2, text: 'two foo' },
						{ kind: 'add', line: 2, text: 'two bar' },
						{ kind: 'remove', line: 3, text: 'three foo foo' },
						{ kind: 'add', line: 3, text: 'three bar bar' },
					],
				},
				{ path: 'b.txt', changedLines: 0, rows: [] },
			],
		})
	})

	it('names the backup copy a suffix keeps', () => {
		expect(
			sedEditPreview("sed -i.bak 's/foo/x/' a.txt", read, { dialect: 'gnu' })?.backupSuffix,
		).toBe('.bak')
	})

	it('has no preview when one file cannot be shown', () => {
		expect(
			sedEditPreview("sed -i 's/foo/bar/' a.txt missing.txt", read, { dialect: 'gnu' }),
		).toBeUndefined()
		expect(
			sedEditPreview("sed -i 's/foo/bar/' a.txt", () => {
				throw new Error('denied')
			}),
		).toBeUndefined()
	})

	it('has no preview for a file past the size cap', () => {
		const big = `${'x'.repeat(1024 * 1024)}\n`
		expect(sedEditPreview("sed -i 's/x/y/' big", () => big, { dialect: 'gnu' })).toBeUndefined()
	})

	it('shows the first changed lines and counts the rest', () => {
		const text = `${Array.from({ length: 25 }, (_, i) => `row ${i}`).join('\n')}\n`
		const preview = sedEditPreview("sed -i 's/row/line/' big", () => text, { dialect: 'gnu' })
		const [file] = preview?.files ?? []
		expect(file?.changedLines).toBe(25)
		expect(file?.rows).toHaveLength(20)
		expect(file?.moreLines).toBe(15)
		expect(file?.rows[0]).toEqual({ kind: 'remove', line: 1, text: 'row 0' })
	})

	it('cuts a very long line', () => {
		const text = `${'a'.repeat(1000)}\n`
		const preview = sedEditPreview("sed -i 's/a$/b/' f", () => text, { dialect: 'gnu' })
		expect(preview?.files[0]?.rows[0]?.text.length).toBeLessThanOrEqual(240)
		expect(preview?.files[0]?.rows[0]?.text.endsWith('…')).toBe(true)
	})

	it('does not read a file twice or run anything', () => {
		const seen: string[] = []
		const plan = parseSedEdit("sed -i 's/a/b/' x y", { dialect: 'gnu' })
		expect(plan).toBeDefined()
		previewSedEdit(plan as NonNullable<typeof plan>, (file) => {
			seen.push(file)
			return 'a\n'
		})
		expect(seen).toEqual(['x', 'y'])
	})
})

describe('a line too long for a pattern to search in bounded time', () => {
	it('declines the preview instead of stalling on a long line', () => {
		const plan = parseSedEdit("sed -i 's/^a*a*$/X/' f", { dialect: 'gnu' })
		expect(plan).toBeDefined()
		const p = plan as NonNullable<typeof plan>
		expect(applySedEdit(p, `${'a'.repeat(10_001)}\n`)).toBeUndefined()
		expect(applySedEdit(p, `${'a'.repeat(10_000)}\n`)).toBe('X\n')
	})
})
