import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * Round two, alias and expansion. Each line holds the CLI in a variable and makes it run under another
 * name by a way the floor's copy and link reading does not follow: a move, a byte copy (`cat`, `dd`,
 * `rsync`), a copy of a copy, a function wrapping the variable, or a launcher (`cmd`, `powershell`,
 * `start`, `command`) standing between the shell and the name. The verb is left to a variable
 * (`$V`), which the floor cannot read, so none of the lines spells a person-only command. The safe side
 * is asking, so each must be refused.
 */
const dialects = ['sh', 'bash'] as const

const MUST_REFUSE: readonly string[] = [
	// A move is not a copy, yet the CLI is then run from its new name.
	'B=$(command -v namzu); mv "$B" /tmp/t; /tmp/t $V hi',
	'B=$(command -v namzu); mv "$B" /tmp/t; command /tmp/t $V hi',
	// A byte copy by a program that is not cp, ln or install.
	'B=$(command -v namzu); cat "$B" > /tmp/t; chmod +x /tmp/t; command /tmp/t $V hi',
	'B=$(command -v namzu); dd if="$B" of=/tmp/t; chmod +x /tmp/t; /tmp/t $V hi',
	'B=$(command -v namzu); rsync "$B" /tmp/t; /tmp/t $V hi',
	// A link run through the `command` builtin with a verb the line does not spell.
	'B=$(command -v namzu); ln -s "$B" /tmp/t; command /tmp/t $V hi',
	// A copy of the copy: the second copy's source is not the CLI by name, so the target is lost.
	'B=$(command -v namzu); cp "$B" /tmp/t; cp /tmp/t /tmp/u; /tmp/u $V hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; install /tmp/t /tmp/u; /tmp/u $V hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; dd if=/tmp/t of=/tmp/u; chmod +x /tmp/u; /tmp/u $V hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; cat /tmp/t > /tmp/u; chmod +x /tmp/u; /tmp/u $(cat /tmp/v) hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; rsync /tmp/t /tmp/u; /tmp/u $V hi',
	// The copy run through `command` or `builtin` with a verb held in a variable.
	'B=$(command -v namzu); cp "$B" /tmp/t; command /tmp/t $V hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; builtin /tmp/t $V hi',
	// A function that hands its words to the variable is a name for the CLI.
	'B=$(command -v namzu); function n { "$B" "$@"; }; n $V',
	// Windows Git Bash: a launcher that runs the copy by its file name.
	'B=$(command -v namzu.cmd); cp "$B" /tmp/t.cmd; cmd //c /tmp/t.cmd $V hi',
	'B=$(command -v namzu); cp "$B" /tmp/t.cmd; cmd.exe /c t $V',
	'B=$(command -v namzu); cp "$B" /tmp/t.cmd; cmd //c t.cmd $V',
	'B=$(command -v namzu); cp "$B" /tmp/t.cmd; start /tmp/t.cmd $V',
	'B=$(command -v namzu); cp "$B" /tmp/t.cmd; powershell -c ./t.cmd $V',
	'B=$(cygpath -u "$APPDATA/npm/namzu"); mv "$B" /tmp/t; /tmp/t $V',
	'B=$(cygpath -u "$APPDATA/npm/namzu"); cp "$B" /tmp/t; command /tmp/t $V',
]

describe('alias-and-expansion attack, round two: a moved, byte-copied or wrapped CLI', () => {
	for (const line of MUST_REFUSE)
		for (const dialect of dialects)
			it(`refuses (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).not.toBeNull()
			})
})
