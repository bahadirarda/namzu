/**
 * A reader for the TOML another program's settings file is written in, only as far as this import
 * needs it: tables, keys, strings, numbers, booleans, arrays and inline tables. Anything it cannot
 * read is an error naming the line, so a file is never taken half understood.
 */

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable
export interface TomlTable {
	[key: string]: TomlValue
}

const BARE_KEY = /[A-Za-z0-9_-]/

/** A table without a prototype, so a key named `__proto__` is only a key. */
const table = (): TomlTable => Object.create(null) as TomlTable

export function parseToml(source: string): TomlTable {
	const text = source.replace(/^﻿/, '')
	const root = table()
	let at = 0
	let current = root

	const fail = (): never => {
		throw new Error(`line ${text.slice(0, at).split('\n').length} is not TOML this can read`)
	}
	const spaces = (): void => {
		while (text[at] === ' ' || text[at] === '\t') at++
	}
	const comment = (): void => {
		if (text[at] === '#') while (at < text.length && text[at] !== '\n') at++
	}
	/** Spaces, comments and line ends, between the items of an array. */
	const blank = (): void => {
		for (;;) {
			spaces()
			comment()
			if (text[at] === '\n' || text[at] === '\r') at++
			else return
		}
	}
	const endOfLine = (): void => {
		spaces()
		comment()
		if (at >= text.length) return
		if (text[at] === '\r') at++
		if (text[at] !== '\n') fail()
		at++
	}

	const escapes: Record<string, string> = {
		b: '\b',
		t: '\t',
		n: '\n',
		f: '\f',
		r: '\r',
		'"': '"',
		'\\': '\\',
	}
	const basic = (multiline: boolean): string => {
		let out = ''
		for (;;) {
			if (at >= text.length) fail()
			if (multiline && text.startsWith('"""', at)) {
				// Up to two quotes may sit directly before the closing three.
				while (text[at + 3] === '"') out += text[at++]
				at += 3
				return out
			}
			const ch = text[at++] as string
			if (!multiline && ch === '"') return out
			if (!multiline && ch === '\n') fail()
			if (ch !== '\\') {
				out += ch
				continue
			}
			const next = text[at] as string
			if (next === 'u' || next === 'U') {
				const length = next === 'u' ? 4 : 8
				const hex = text.slice(at + 1, at + 1 + length)
				const code = Number.parseInt(hex, 16)
				if (hex.length !== length || !/^[0-9a-fA-F]+$/.test(hex) || code > 0x10ffff) fail()
				out += String.fromCodePoint(code)
				at += 1 + length
			} else if (escapes[next] !== undefined) {
				out += escapes[next]
				at++
			} else if (multiline && /^[ \t\r]*\n/.test(text.slice(at))) {
				while (/[ \t\r\n]/.test(text[at] ?? '')) at++
			} else fail()
		}
	}
	const literal = (multiline: boolean): string => {
		const close = multiline ? "'''" : "'"
		const end = text.indexOf(close, at)
		if (end === -1) fail()
		let out = text.slice(at, end)
		at = end + close.length
		if (multiline) while (text[at] === "'") out += text[at++]
		else if (out.includes('\n')) fail()
		return out
	}
	const string = (): string => {
		const quote = text[at] as string
		const multiline = text.startsWith(quote.repeat(3), at)
		at += multiline ? 3 : 1
		// A line end right after the opening three quotes is not part of the text.
		if (multiline && text[at] === '\r') at++
		if (multiline && text[at] === '\n') at++
		return quote === '"' ? basic(multiline) : literal(multiline)
	}

	const keyPart = (): string => {
		spaces()
		if (text[at] === '"' || text[at] === "'") {
			const part = string()
			spaces()
			return part
		}
		const start = at
		while (BARE_KEY.test(text[at] ?? '')) at++
		if (start === at) fail()
		const part = text.slice(start, at)
		spaces()
		return part
	}
	const keys = (): string[] => {
		const parts = [keyPart()]
		while (text[at] === '.') {
			at++
			parts.push(keyPart())
		}
		return parts
	}
	const descend = (from: TomlTable, path: readonly string[]): TomlTable => {
		let node = from
		for (const part of path) {
			let next = node[part]
			if (next === undefined) {
				next = table()
				node[part] = next
			}
			// A dotted name below an array of tables belongs to its last one.
			if (Array.isArray(next)) next = next[next.length - 1] as TomlValue
			if (typeof next !== 'object' || Array.isArray(next)) fail()
			node = next as TomlTable
		}
		return node
	}

	const value = (): TomlValue => {
		spaces()
		const ch = text[at]
		if (ch === '"' || ch === "'") return string()
		if (ch === '[') {
			at++
			const items: TomlValue[] = []
			for (;;) {
				blank()
				if (text[at] === ']') break
				items.push(value())
				blank()
				if (text[at] === ',') at++
				else if (text[at] !== ']') fail()
			}
			at++
			return items
		}
		if (ch === '{') {
			at++
			const inline = table()
			for (;;) {
				blank()
				if (text[at] === '}') break
				assign(inline)
				blank()
				if (text[at] === ',') at++
				else if (text[at] !== '}') fail()
			}
			at++
			return inline
		}
		const start = at
		while (at < text.length && !/[,\]}#\r\n]/.test(text[at] as string)) at++
		const word = text.slice(start, at).trim()
		if (word === 'true') return true
		if (word === 'false') return false
		if (/^[+-]?(\d[\d_]*)(\.\d[\d_]*)?([eE][+-]?\d+)?$/.test(word))
			return Number(word.replaceAll('_', ''))
		// Dates, other number forms: kept as written.
		if (/^[0-9+-]|^(inf|nan)$/.test(word)) return word
		return fail()
	}
	const assign = (into: TomlTable): void => {
		const path = keys()
		if (text[at] !== '=') fail()
		at++
		const last = path.pop() as string
		const holder = descend(into, path)
		if (holder[last] !== undefined) fail()
		holder[last] = value()
	}

	while (at < text.length) {
		blank()
		if (at >= text.length) break
		if (text[at] === '[') {
			const array = text[at + 1] === '['
			at += array ? 2 : 1
			const path = keys()
			if (!text.startsWith(array ? ']]' : ']', at)) fail()
			at += array ? 2 : 1
			if (array) {
				const last = path.pop() as string
				const holder = descend(root, path)
				const list = holder[last] ?? []
				if (!Array.isArray(list)) fail()
				const entry = table()
				;(list as TomlValue[]).push(entry)
				holder[last] = list
				current = entry
			} else current = descend(root, path)
		} else assign(current)
		endOfLine()
	}
	return root
}
