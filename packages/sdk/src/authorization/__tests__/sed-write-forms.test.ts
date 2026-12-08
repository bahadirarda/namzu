import { describe, expect, it } from 'vitest'

import { isReadOnlyCommandLine } from '../readonly-commands.js'
import { readShellLine, shellPathAccess } from '../shell-paths.js'

function uses(line: string) {
	const access = shellPathAccess(readShellLine(line, 'bash'))
	return access.uses.map((u) => `${u.access}:${u.via}:${u.path}${u.unresolved ? '?' : ''}`)
}

/** Whether the line is read as writing `file` or as writing something it cannot name. */
function writes(line: string, file: string): boolean {
	return uses(line).some(
		(u) => u.startsWith('write:') && (u.includes(`:${file}`) || u.endsWith('?')),
	)
}

describe('sed edits in place, in every spelling of the flag', () => {
	const spellings = [
		"sed -i 's/a/b/' f.txt",
		"sed -ni 's/a/b/p' f.txt",
		"sed -n -i 's/a/b/p' f.txt",
		"sed -i.bak 's/a/b/' f.txt",
		"sed -i'' 's/a/b/' f.txt",
		"sed -i '' 's/a/b/' f.txt",
		"sed --in-place 's/a/b/' f.txt",
		"sed --in-place=.bak 's/a/b/' f.txt",
		"sed -E -i 's/a/b/' f.txt",
		"sed -s -i 's/a/b/' f.txt",
		"sed -Ei 's/a/b/' f.txt",
		"sed -si 's/a/b/' f.txt",
		"sed -i -- 's/a/b/' f.txt",
		"sed -i -e 's/a/b/' f.txt",
		"sed -n -e 'p' -i f.txt",
		'sed -i -f script.sed f.txt',
	]
	for (const line of spellings) {
		it(`reads ${line} as a write of f.txt`, () => {
			expect(uses(line)).toContain('write:sed:f.txt')
			expect(isReadOnlyCommandLine(line, 'bash')).toBe(false)
		})
	}

	it('reads the file after a -- stop as the one written', () => {
		expect(uses("sed -i -- 's/a/b/' -weird.txt")).toContain('write:sed:-weird.txt')
	})

	it('does not read the text of a script that spells -i as a flag', () => {
		expect(uses("sed -e 's/-i/x/' f.txt")).toEqual(['read:sed:f.txt'])
	})
})

describe('a sed script that is never read-only', () => {
	const scripts = [
		"sed -n '1e id' f",
		"sed -n 'e' f",
		"sed 'w out.txt' f",
		"sed -n 'W out.txt' f",
		"sed 's/a/b/w out.txt' f",
		"sed 's/a/b/e' f",
		"sed 's/a/b/ew out.txt' f",
		"sed 'r other.txt' f",
		"sed 'R other.txt' f",
		"sed '1r other.txt' f",
		"sed -n 'p;w out.txt' f",
		"sed -n '1p;e ls' f",
		'sed -n -f script.sed f',
		'sed -n --file=script.sed f',
		"sed --sandbox -n 'w x' f",
		"sed -z 'w x' f",
		'sed -n p -i f',
		"sed -n 'p' --in-place f",
		"sed -n 'p' --in-pl f",
	]
	for (const line of scripts) {
		it(`asks about ${line}`, () => {
			expect(isReadOnlyCommandLine(line, 'bash')).toBe(false)
		})
	}

	it('still lets a plain printer through', () => {
		expect(isReadOnlyCommandLine("sed -n '1,5p' f", 'bash')).toBe(true)
	})
})

describe('an in-place edit reached through a runner that supplies the files', () => {
	const lines = [
		"xargs sed -i 's/a/b/'",
		"git ls-files | xargs sed -i 's/a/b/'",
		"git ls-files | xargs -I{} sed -i 's/a/b/' {}",
		"git ls-files | xargs -I {} sed -i.bak 's/a/b/' {}",
		"git ls-files -z | xargs -0 sed -i 's/a/b/'",
		"git ls-files | xargs -n1 sed -ni 's/a/b/p'",
		"find . -name '*.md' -exec sed -i 's/a/b/' {} +",
		"find . -name '*.md' -exec sed -i 's/a/b/' {} ;",
		"find . -name '*.md' -execdir sed -i 's/a/b/' {} +",
		"parallel sed -i 's/a/b/' {} ::: a.txt b.txt",
		"parallel -j4 sed -i 's/a/b/' {} ::: a.txt",
		"ls | parallel sed -i 's/a/b/' {}",
		"xargs perl -pi -e 's/a/b/'",
		"find . -type f -exec perl -pi -e 's/a/b/' {} +",
		"git ls-files | xargs awk -i inplace '{print}'",
	]
	for (const line of lines) {
		it(`writes, or cannot say what it writes: ${line}`, () => {
			const found = uses(line)
			expect(found.some((u) => u.startsWith('write:') && /sed|perl|awk/.test(u))).toBe(true)
			expect(found.some((u) => u.startsWith('write:') && u.endsWith('?'))).toBe(true)
			expect(isReadOnlyCommandLine(line, 'bash')).toBe(false)
		})
	}

	it('names the literal files a parallel list supplies', () => {
		expect(uses("parallel sed -i 's/a/b/' {} ::: a.txt b.txt")).toEqual(
			expect.arrayContaining(['write:sed:a.txt', 'write:sed:b.txt']),
		)
	})

	it('keeps a runner that only reads as a read', () => {
		expect(uses("git ls-files | xargs sed -n '1p'").some((u) => u.startsWith('write:'))).toBe(false)
		expect(uses('git ls-files | xargs grep -l foo').some((u) => u.startsWith('write:'))).toBe(false)
	})
})

describe('other in-place editors write the file they name', () => {
	it('reads awk -i inplace as a write', () => {
		expect(writes("awk -i inplace '{print}' f.txt", 'f.txt')).toBe(true)
		expect(uses("awk -i inplace '{print}' f.txt")).toContain('write:awk:f.txt')
		expect(uses("gawk -i inplace -v x=1 '{print}' f.txt")).toContain('write:gawk:f.txt')
		expect(uses("gawk --include=inplace '{print}' f.txt")).toContain('write:gawk:f.txt')
		expect(uses("gawk -iinplace '{print}' f.txt")).toContain('write:gawk:f.txt')
		expect(uses('awk -f prog.awk -i inplace f.txt')).toContain('write:awk:f.txt')
	})

	it('keeps plain awk reading', () => {
		expect(uses("awk '{print $1}' f.txt")).toEqual(['read:awk:f.txt'])
	})

	it('reads perl -i as a write', () => {
		expect(uses("perl -pi -e 's/a/b/' f.txt")).toContain('write:perl:f.txt')
		expect(uses("perl -i.bak -pe 's/a/b/' f.txt")).toContain('write:perl:f.txt')
	})
})
