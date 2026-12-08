import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * Ordinary lines that were allowed before the print-and-stage narrowing and stay allowed: a variable a
 * locator fills (`find`, `dirname`), a log written by a group redirect that nothing on the line names or
 * runs, and a command word that is a path built from a locator.
 */
const ORDINARY: Record<string, string> = {
	'a program found by find, printed, listed and run': `cd work && B=$(find node_modules/.pnpm/tool@1 -name "tool" -type f -path "*bin*" 2>/dev/null | head -1); echo "tool=$B"; ls -la "$B"; "$B" check src/ | tail -30; echo "exit=$?"`,
	'a group of reads appended to a log': `{ date -Is; tail -c 4000 $R/run1/raw.log | sed 's/\\x1b\\[[0-9;?]*[a-zA-Z]//g' | grep -E '\\$|description' | head -8; echo ---; } >> $R/run1/watch.log`,
	'a script next to this one, with a variable set for it': `MSYS2_ARG_CONV_EXCL='*' "$(dirname "\${BASH_SOURCE[0]}")/run_tool.py" "$@"`,
	'a script next to this one': `"$(dirname "\${BASH_SOURCE[0]}")/run_tool.py" "$@"`,
}

/** The closed ways the narrowing must keep: text a line builds and runs, and a written file that is named. */
const REFUSED: Record<string, string> = {
	'a command word that is an echo': `$(echo "$A")`,
	'a variable filled by an echo, run': `x=$(echo "$A"); $x hi`,
	'a group writes a script that then runs': `{ echo "$X"; } > s.sh; sh s.sh`,
	'a group writes a log that is then run through a pipe': `{ date; } >> w.log; sed 's/a/b/' w.log | sh`,
	'a variable filled by a file read, run': `echo "$X" > s.txt; x=$(head -1 s.txt); $x hi`,
}

describe('lines whose verdict is unchanged by the print-and-stage narrowing', () => {
	for (const dialect of ['sh', 'bash'] as const) {
		for (const [name, line] of Object.entries(ORDINARY))
			it(`passes: ${name} (${dialect})`, () => {
				const r = readSendLine(line, dialect)
				expect(r.visible).toBeNull()
				expect(r.unread).toBeNull()
			})
		for (const [name, line] of Object.entries(REFUSED))
			it(`refuses: ${name} (${dialect})`, () => {
				const r = readSendLine(line, dialect)
				expect(r.visible ?? r.unread).not.toBeNull()
			})
	}
})
