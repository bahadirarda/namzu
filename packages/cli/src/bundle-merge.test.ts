import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Which chunks of the bundle become one file, on made-up bundles: no build, no disk. What the real
 * bundle's two starts read is held by the build itself (`START_MAX_FILES` and `ENGINE_MAX_FILES` in
 * scripts/bundle.mjs).
 */
type Outputs = Record<
	string,
	{ bytes: number; imports: { kind: string; path: string; external?: boolean }[] }
>
interface Starts {
	before: string[]
	apart: string[]
	steps: string[][]
	engine: string[]
	commands: string[]
}
const { startGroups } = (await import(
	pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../scripts/bundle-merge.mjs')).href
)) as { startGroups: (outputs: Outputs, starts: Starts) => string[][] }

const bundle = (chunks: Record<string, [bytes: number, ...imports: string[]]>): Outputs =>
	Object.fromEntries(
		Object.entries(chunks).map(([path, [bytes, ...imports]]) => [
			path,
			{ bytes, imports: imports.map((next) => ({ kind: 'import-statement', path: next })) },
		]),
	)
const starts = { before: ['bin'], apart: ['crash'], steps: [['main'], ['screen']] }
const groups = (outputs: Outputs, engine: string[], commands: string[]) =>
	startGroups(outputs, { ...starts, engine, commands }).map((files) => [...files].sort())

describe('the files both starts are joined into', () => {
	it('joins what only the engine reads, and never with what the screen reads', () => {
		const found = groups(
			bundle({
				bin: [1],
				crash: [1],
				main: [1],
				screen: [1, 'both-1', 'both-2', 'screen-only'],
				'both-1': [10],
				'both-2': [10],
				'screen-only': [10],
				engine: [1, 'both-1', 'both-2', 'own-1', 'own-2', 'own-3'],
				'own-1': [10],
				'own-2': [10],
				'own-3': [10],
			}),
			['engine'],
			['engine'],
		)
		expect(found).toContainEqual(['own-1', 'own-2', 'own-3'])
		expect(found.find((files) => files.includes('both-1'))).toContain('both-2')
		// `import()` asks for the engine by its own address, so it stays a file of its own.
		expect(found.flat()).not.toContain('engine')
	})

	it('joins for the engine first where a command has room for only one join', () => {
		const found = groups(
			bundle({
				bin: [1],
				crash: [1],
				main: [1],
				screen: [1, 'both-1', 'both-2', 'screen-1', 'screen-2'],
				// Either join makes `command` read a megabyte it has no use for; both are too much.
				'both-1': [1_000_000],
				'both-2': [1_000_000],
				'screen-1': [900_000],
				'screen-2': [900_000],
				engine: [1, 'both-1', 'both-2'],
				command: [1, 'both-1', 'screen-1'],
			}),
			['engine'],
			['command'],
		)
		expect(found.find((files) => files.includes('both-1'))).toContain('both-2')
	})

	it('never makes two files need each other, however far round', () => {
		const outputs = bundle({
			bin: [1],
			crash: [1],
			main: [1],
			screen: [1, 'a', 'b', 'c', 'd'],
			a: [10, 'b'],
			b: [10],
			c: [10, 'd'],
			d: [10, 'a'],
			one: [1, 'a', 'b'],
			two: [1, 'c', 'd', 'a', 'b'],
		})
		const found = groups(outputs, ['one'], ['one', 'two'])
		const of = (path: string) => found.find((files) => files.includes(path)) ?? [path]
		const needs = (file: string[], seen = new Set<string>()): Set<string> => {
			for (const path of file)
				for (const { path: next } of outputs[path]?.imports ?? []) {
					const other = of(next)
					if (other.join() === file.join() || seen.has(other.join())) continue
					seen.add(other.join())
					needs(other, seen)
				}
			return seen
		}
		for (const file of found) expect(needs(file)).not.toContain(file.join())
	})
})
