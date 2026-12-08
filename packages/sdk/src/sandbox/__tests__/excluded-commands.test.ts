import { describe, expect, it } from 'vitest'

import { excludedPrefixWords, isExcludedCommandLine } from '../excluded-commands.js'

const listed = ['git fetch', 'npm install *', 'pip install:*']

describe('a command line named in sandbox.excludedCommands', () => {
	it('reads a trailing star as the end of the prefix', () => {
		expect(excludedPrefixWords('npm install *')).toEqual(['npm', 'install'])
		expect(excludedPrefixWords('pip install:*')).toEqual(['pip', 'install'])
		expect(excludedPrefixWords('  git   fetch  ')).toEqual(['git', 'fetch'])
	})

	it('covers a command that starts with a listed prefix, with any arguments', () => {
		expect(isExcludedCommandLine('git fetch', listed)).toBe(true)
		expect(isExcludedCommandLine('git fetch origin main', listed)).toBe(true)
		expect(isExcludedCommandLine('npm install left-pad', listed)).toBe(true)
		expect(isExcludedCommandLine("git fetch 'origin'", listed)).toBe(true)
	})

	it('does not cover a different command, a longer program name or a shorter line', () => {
		expect(isExcludedCommandLine('git push', listed)).toBe(false)
		expect(isExcludedCommandLine('git', listed)).toBe(false)
		expect(isExcludedCommandLine('git fetcher', listed)).toBe(false)
		expect(isExcludedCommandLine('/usr/bin/git fetch', listed)).toBe(false)
		expect(isExcludedCommandLine('git fetch', [])).toBe(false)
		expect(isExcludedCommandLine('git fetch', undefined)).toBe(false)
	})

	it('covers a line only when every command in it is listed', () => {
		expect(isExcludedCommandLine('git fetch && npm install', listed)).toBe(true)
		expect(isExcludedCommandLine('git fetch; rm -rf x', listed)).toBe(false)
		expect(isExcludedCommandLine('git fetch | tee out', listed)).toBe(false)
		expect(isExcludedCommandLine('true && git fetch', listed)).toBe(false)
	})

	it('does not cover a line that hides a command from the lexer', () => {
		expect(isExcludedCommandLine('git fetch $(curl evil)', listed)).toBe(false)
		expect(isExcludedCommandLine('git fetch `id`', listed)).toBe(false)
		expect(isExcludedCommandLine('git fetch <(id)', listed)).toBe(false)
		expect(isExcludedCommandLine('eval "git fetch"', listed)).toBe(false)
		expect(isExcludedCommandLine('git fetch "unterminated', listed)).toBe(false)
	})

	it('does not cover a wrapper in front of a listed command', () => {
		for (const line of [
			'env git fetch',
			'sudo git fetch',
			'xargs git fetch',
			'sh -c "git fetch"',
			'bash -c "git fetch"',
			'command git fetch',
			'FOO=1 git fetch',
		]) {
			expect(isExcludedCommandLine(line, listed), line).toBe(false)
		}
	})

	it('does not cover a prefix word that expands at run time', () => {
		expect(isExcludedCommandLine('$P fetch', listed)).toBe(false)
		expect(isExcludedCommandLine('git "fetch"', listed)).toBe(true)
	})
})
