import { describe, expect, it } from 'vitest'

import { isReadOnlyCommandLine } from '../readonly-commands.js'

const allowed = (line: string) => isReadOnlyCommandLine(line)

describe('a print-only line cannot be turned into a way to read secrets or assign variables', () => {
	it.each([
		['a connection string', 'echo "$DATABASE_URL"'],
		['a connection string, braced', 'printf "%s" "${REDIS_URL}"'],
		['a personal access token without the word token', 'echo $GH_PAT'],
		['a signing value', 'echo $JWT'],
		['a DSN', 'echo ${SENTRY_DSN}'],
		['a variable nobody named', 'echo $SOME_UNKNOWN_NAME'],
		['printf with a variable as its format, unquoted', 'printf $FMT hi'],
		['printf with a braced variable as its format', 'printf ${FMT} hi'],
		['printf with a quoted variable as its format', 'printf "$FMT" hi'],
		['printf with a variable in the flag position', 'printf $HOME -v PATH'],
		['a locale name nobody listed', 'echo $LC_API_KEY'],
		['printf storing with %n', 'printf "%n" x'],
		['printf with a huge width', 'printf "%1000000000s" x'],
		['printf with a width taken from an argument', 'printf "%*s" 5 x'],
	])('does not read: %s', (_name, line) => {
		expect(allowed(line)).toBe(false)
	})

	it.each([
		'printf "%s\\n" "$NAMZU_SCRATCH"',
		'echo "$NAMZU_SCRATCH"',
		'echo $HOME',
		'printf "%s\\n" "$HOME" "$USER"',
	])('still reads: %s', (line) => {
		expect(allowed(line)).toBe(true)
	})
})
