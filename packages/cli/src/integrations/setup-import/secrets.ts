/** Telling what must not be copied out of another program's files. */

import { redactSecrets, secretRedactionGuardrail } from '@namzu/sdk'

import { isCredentialParameter } from '../mcp/user-config.js'

/** `${NAME}`: a variable of the person's own environment, which holds no value here. */
export const ENV_REFERENCE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/

export const VALUE_IN_FILE = 'its value is written in the file, so it is not copied'

/**
 * A value of a setting is copied only when it cannot be a secret: a yes or no, or a short number
 * under a name that is not a credential's. Anything else written out stays where it is.
 */
export function plainSettingValue(name: string, value: string): boolean {
	return /^(true|false)$/i.test(value) || (/^\d{1,5}$/.test(value) && !isCredentialParameter(name))
}

/** Whether a word of a command, or an address, carries something that reads as a key or token. */
export function holdsSecret(text: string): boolean {
	return redactSecrets(text) !== text || /\/\/[^/@\s]+:[^/@\s]+@/.test(text)
}

/** A value that only names where the secret is: `$NAME`, `${NAME}`, `$(command)`. */
export function isReference(value: string): boolean {
	const bare = value.trim().replace(/^(["'])(.*)\1$/, '$2')
	return /^(?:(?:bearer|basic|token)\s+)?(?:\$\{[A-Za-z_]\w*\}|\$[A-Za-z_]\w*|\$\([^()]*\))$/i.test(
		bare,
	)
}

/** A name a credential goes by; `pat` is a personal access token. */
const namesCredential = (name: string): boolean =>
	isCredentialParameter(name) || /(^|[_.-])pat$/i.test(name)

/** The words of a command or a short script: quotes taken off, `$(command)` kept whole. */
function shellWords(text: string): string[] {
	const words: string[] = []
	let word = ''
	let quote = ''
	let depth = 0
	const end = () => {
		if (word) words.push(word)
		word = ''
	}
	for (const letter of text) {
		if (quote) {
			if (letter === quote) quote = ''
			else word += letter
		} else if (letter === '"' || letter === "'") quote = letter
		else if (depth === 0 && /[\s;]/.test(letter)) end()
		else {
			if (letter === '(' && (depth > 0 || word.endsWith('$'))) depth++
			else if (letter === ')' && depth > 0) depth--
			word += letter
		}
	}
	end()
	return words
}

/** Whether a web address anywhere in the text gives a key or token a written-out value. */
function addressHoldsSecret(text: string): boolean {
	return (text.match(/https?:\/\/[^\s"'<>;]+/gi) ?? []).some((address) => {
		try {
			return [...new URL(address).searchParams].some(
				([name, value]) => value !== '' && namesCredential(name) && !isReference(value),
			)
		} catch {
			return false
		}
	})
}

/**
 * `X-API-Key: abc`, as a header is written. With no space after the colon it is one only where the
 * name is a header's or a header flag stands before it, so that `auth:check` is left a word.
 */
function headerHoldsSecret(word: string, before: string | undefined): boolean {
	const header = /^([A-Za-z][A-Za-z0-9_-]*):(\s*)([^\s:/][\s\S]*)$/.exec(word)
	if (!header) return false
	const [, name = '', space, value = ''] = header
	return (
		namesCredential(name) &&
		(space !== '' || /^authorization$|-/i.test(name) || /^(-H|--header)$/.test(before ?? '')) &&
		!isReference(value)
	)
}

/** `name:password`, as `-u` of `curl` takes it. Numbers and `root:root` name a user and a group. */
function userPassword(value: string): boolean {
	const pair = /^([A-Za-z0-9._@\\-]+):([\s\S]+)$/.exec(value)
	if (!pair || value.includes('://')) return false
	const [, name, password = ''] = pair
	return !/^\d+$/.test(password) && password !== name && !isReference(password)
}

/** The password `sshpass -p` takes, among the options that stand right after the program's name. */
function sshpassPassword(words: readonly string[], at: number): boolean {
	for (let index = at + 1; words[index]?.startsWith('-'); index++) {
		const option = words[index] as string
		if (option.startsWith('-p')) {
			const value = option.slice(2) || words[index + 1]
			return value !== undefined && !isReference(value)
		}
		if (option === '-f' || option === '-d' || option === '-P') index++
	}
	return false
}

/**
 * Whether the arguments of a command write a secret out: `--api-key=abc`, `--token` followed by a
 * word, a header, an assignment or an address with a key in it, also inside a quoted script.
 */
export function argumentHoldsSecret(args: readonly string[], depth = 0): boolean {
	return args.some((arg, index) => {
		if (holdsSecret(arg) || addressHoldsSecret(arg)) return true
		if (headerHoldsSecret(arg, args[index - 1])) return true
		if (/(^|[\\/])sshpass(\.exe)?$/.test(arg)) return sshpassPassword(args, index)
		const next = args[index + 1]
		if ((arg === '-u' || arg === '--user') && next !== undefined) return userPassword(next)
		const flag = /^--?([A-Za-z][A-Za-z0-9_-]*)(?:=([\s\S]*))?$/.exec(arg)
		if (flag) {
			const [, name = '', given] = flag
			if (name === 'user' && given !== undefined && userPassword(given)) return true
			if (!namesCredential(name))
				// `--env=API_KEY=abc`: what the flag is given is read as a word of its own.
				return given !== undefined && depth < 4 && argumentHoldsSecret([given], depth + 1)
			const value = given ?? next
			// A long flag after it is the next flag, not its value; a password may start with `-`.
			return (
				value !== undefined &&
				value !== '' &&
				(given !== undefined || !/^--[A-Za-z]/.test(value)) &&
				!isReference(value)
			)
		}
		const words = depth < 4 ? shellWords(arg) : []
		if (words.length > 1 || (words.length === 1 && words[0] !== arg))
			return argumentHoldsSecret(words, depth + 1)
		// `DB_PASSWORD=abc`, before a command or among its words.
		const assigned = /^([A-Za-z_]\w*)=([\s\S]+)$/.exec(arg)
		return Boolean(
			assigned && namesCredential(assigned[1] as string) && !isReference(assigned[2] as string),
		)
	})
}

/**
 * Whether a parsed value writes a credential out anywhere in it: a text or number under a name such
 * as `password` or `api_key` that is not a variable's reference.
 */
export function writesCredential(value: unknown, depth = 0): boolean {
	if (depth > 8 || value === null || typeof value !== 'object') return false
	return Object.entries(value).some(([name, held]) => {
		if (typeof held === 'string' || typeof held === 'number') {
			const text = String(held)
			return text !== '' && !isReference(text) && isCredentialParameter(name)
		}
		return writesCredential(held, depth + 1)
	})
}

const keyShapes = secretRedactionGuardrail({ onMatch: 'block' })

/**
 * Whether a whole file holds a key. Narrower than `holdsSecret`: a skill's text often shows an
 * example header, and only the shapes real keys have count there.
 */
export async function fileHoldsSecret(text: string): Promise<boolean> {
	// The check reads `output` and nothing else of its context.
	const verdict = await keyShapes.check({ output: text } as Parameters<typeof keyShapes.check>[0])
	return verdict.action !== 'pass'
}
