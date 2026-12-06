import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { consumeUpdateResult, parseUpdateResult, updateResultFile } from './update-result.js'

const vectors = JSON.parse(
	readFileSync(
		new URL('../../../../conformance/namzu-updater/result.json', import.meta.url),
		'utf8',
	),
) as {
	failures: { failure: string; kind: string; message: string }[]
	recovered: { kind: string; message: string }[]
	files: { name: string; text: string; shown: unknown }[]
}

describe('the line the helper leaves (conformance/namzu-updater/result.json)', () => {
	for (const file of vectors.files)
		it(`reads ${file.name}`, () => {
			expect(parseUpdateResult(file.text) ?? null).toEqual(file.shown)
		})

	it('reads every line the helper can write', () => {
		for (const entry of [...vectors.failures, ...vectors.recovered]) {
			const text = JSON.stringify({ kind: entry.kind, version: '2.0.0', message: entry.message })
			expect(parseUpdateResult(text)).toEqual({
				kind: entry.kind,
				version: '2.0.0',
				message: entry.message,
			})
		}
	})
})

describe('which helper ran', () => {
	it('is kept when the helper wrote it and absent when it did not', () => {
		const base = { kind: 'rolled-back', version: '2.0.0', message: 'It was restored.' }
		expect(parseUpdateResult(JSON.stringify({ ...base, via: 'staged-helper' }))).toEqual({
			...base,
			via: 'staged-helper',
		})
		expect(parseUpdateResult(JSON.stringify({ ...base, via: 7 }))).toEqual(base)
		expect(parseUpdateResult(JSON.stringify(base))).toEqual(base)
	})
})

describe('consumeUpdateResult', () => {
	const path = `C:\\Users\\ada\\AppData\\Roaming\\Namzu\\${updateResultFile}`
	const good = JSON.stringify({
		kind: 'rolled-back',
		version: '2.0.0',
		message: 'It was restored.',
	})

	function files(initial: Record<string, string>) {
		const held = { ...initial }
		return {
			held,
			deps: {
				exists: (p: string) => p in held,
				read: (p: string) => held[p] ?? '',
				remove: (p: string) => {
					delete held[p]
				},
			},
		}
	}

	it('shows the line once and removes the file', () => {
		const { held, deps } = files({ [path]: good })
		expect(consumeUpdateResult('C:\\Users\\ada\\AppData\\Roaming\\Namzu', deps)?.message).toBe(
			'It was restored.',
		)
		expect(held).toEqual({})
		expect(consumeUpdateResult('C:\\Users\\ada\\AppData\\Roaming\\Namzu', deps)).toBeUndefined()
	})

	it('removes a file it cannot make sense of, so it is not read again', () => {
		const { held, deps } = files({ [path]: '{"kind":"exploded"}' })
		expect(consumeUpdateResult('C:\\Users\\ada\\AppData\\Roaming\\Namzu', deps)).toBeUndefined()
		expect(held).toEqual({})
	})

	it('answers nothing when there is no file', () => {
		const { deps } = files({})
		expect(consumeUpdateResult('C:\\Users\\ada\\AppData\\Roaming\\Namzu', deps)).toBeUndefined()
	})
})
