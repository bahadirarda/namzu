import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/** A group's written file that the line reaches by a pattern or a built name is still the file it runs. */
const REFUSED: Record<string, string> = {
	'a pattern for the last letters': `{ echo "$X"; } >> w.log; ./w.lo?`,
	'a star': `{ echo "$X"; } > run.sh; sh ./r*`,
	'a brace list': `{ echo "$X"; } > run.sh; sh ./{run,x}.sh`,
	'a bracket set': `{ echo "$X"; } > run.sh; sh ./[r]un.sh`,
	'a variable and a suffix': `{ echo "$X"; } > run.sh; f=run; sh $f.sh`,
	'two variables': `{ echo "$X"; } > run.sh; f=ru; g=n.sh; sh $f$g`,
	'a folder locator and a variable': `{ echo "$X"; } > run.sh; n=run; "$(dirname "$0")/$n.sh"`,
	'a folder locator and a star': `{ echo "$X"; } > run.sh; "$(dirname "$0")/r*"`,
}

describe('a group redirect target reached by a pattern or a built name', () => {
	for (const dialect of ['sh', 'bash'] as const)
		for (const [name, line] of Object.entries(REFUSED))
			it(`refuses: ${name} (${dialect})`, () => {
				const r = readSendLine(line, dialect)
				expect(r.visible ?? r.unread).not.toBeNull()
			})
})
