import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { lexPowerShellLine } from '../powershell-lexer.js'

interface Fixture {
	readonly name: string
	readonly script: string
	readonly edition: '5.1' | '7'
	readonly expected: string[][] | null
}

const FIXTURES = JSON.parse(
	readFileSync(join(import.meta.dirname, 'powershell-lowering.fixtures.json'), 'utf8'),
) as Fixture[]

function lowered(script: string, edition: '5.1' | '7'): string[][] | null {
	const lexed = lexPowerShellLine(script, { edition })
	if (!lexed.complete || lexed.opaque) return null
	return lexed.commands.map((command) => command.words.map((word) => word.value))
}

describe('the PowerShell reader lowers a literal line and refuses the rest', () => {
	it('has a table with accepted and refused lines on both sides', () => {
		expect(FIXTURES.filter((f) => f.expected !== null).length).toBeGreaterThanOrEqual(30)
		expect(FIXTURES.filter((f) => f.expected === null).length).toBeGreaterThanOrEqual(60)
	})

	for (const fixture of FIXTURES) {
		it(`${fixture.expected === null ? 'refuses' : 'reads'}: ${fixture.name}`, () => {
			expect(lowered(fixture.script, fixture.edition)).toEqual(fixture.expected)
		})
	}

	it('numbers each statement and each place in a pipeline', () => {
		const lexed = lexPowerShellLine('a | b; c', { edition: '7' })
		expect(lexed.commands.map((c) => [c.pipeline, c.position])).toEqual([
			[0, 0],
			[0, 1],
			[1, 0],
		])
	})

	it('records the accepted redirections and the chaining', () => {
		const lexed = lexPowerShellLine('git status 2>$null && git log', { edition: '7' })
		expect(lexed.redirections).toEqual(['2>$null'])
		expect(lexed.chained).toBe(true)
	})

	it('keeps the kind of each word', () => {
		const [command] = lexPowerShellLine(`Get-Content -Path 'a b' "c" d`, { edition: '7' }).commands
		expect(command?.words.map((w) => w.kind)).toEqual([
			'bare',
			'parameter',
			'single',
			'double',
			'bare',
		])
		expect(command?.words.map((w) => w.quoted)).toEqual([false, false, true, true, false])
	})

	it('says why it refused', () => {
		expect(lexPowerShellLine('echo $x', { edition: '7' }).reasons).toContain('it uses a variable')
		expect(lexPowerShellLine('a && b', { edition: '5.1' }).reasons.length).toBeGreaterThan(0)
	})
})
