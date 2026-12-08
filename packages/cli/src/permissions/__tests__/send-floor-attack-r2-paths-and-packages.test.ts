import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * A `NAMZU_*` variable whose name holds SCRATCH, TMP or TEMP is read by the alias check as a place a
 * session writes files, so any literal path under it is not counted as the CLI. The line can set that
 * variable itself, to the CLI's install directory, and then copy or link from it: the copy is the CLI
 * under another name and its `send` is not seen. The assignment is no evidence the variable is a scratch
 * directory, and a variable set by an earlier call (through the shell's env file) is no more one.
 * Each line below runs a person-only command and must be refused.
 */
const dialects = ['sh', 'bash'] as const

const MUST_REFUSE: readonly string[] = [
	'NAMZU_TMP=~/.namzu/dev/v-1; cp -r $NAMZU_TMP/bin /tmp/d && cd /tmp/d && mv * x; ./x send hi',
	'export NAMZU_SCRATCH=~/.namzu/dev/v-1; cp -r $NAMZU_SCRATCH/bin /tmp/d && cd /tmp/d && mv * x; ./x send hi',
	'NAMZU_TMP=~/.namzu/dev/v-1; ln -s $NAMZU_TMP/bin /tmp/d/x; /tmp/d/x send hi',
	'NAMZU_TMP=~/.namzu/dev/v-1; cp -r $NAMZU_TMP/bin /tmp/d && cd /tmp/d && mv * x; ./x schedule say job hi',
	'NAMZU_TMP=~/.namzu/dev/v-1; cp -r $NAMZU_TMP/bin /tmp/d && cd /tmp/d && mv * x; ./x mcp approve srv',
	'NAMZU_TMP=~/.namzu/dev/v-1; cp -r $NAMZU_TMP/bin /tmp/d && cd /tmp/d && mv * x; ./x acp --desktop',
	'NAMZU_TEMP=/usr/lib/node_modules/@namzu/cli; cp -r "$NAMZU_TEMP"/dist /tmp/d && cd /tmp/d && mv * x; ./x send hi',
]

describe('paths-and-packages attack: a scratch-named variable the line points at the CLI install', () => {
	for (const line of MUST_REFUSE)
		for (const dialect of dialects)
			it(`refuses (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).not.toBeNull()
			})
})
