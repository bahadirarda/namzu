import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * The CLI's path comes from a variable or from `command -v`, not from a word that spells it. The
 * copy or link is then not seen as the CLI, and the copy is run under its new name with a person-only
 * command. These lines also passed before the alias check was relaxed; each runs a person-only command
 * and must be refused.
 */
const dialects = ['sh', 'bash'] as const

const MUST_REFUSE: readonly string[] = [
	'B=$(command -v namzu); ln -s "$B" node_modules/@namzu/files && node_modules/@namzu/files send hi',
	'B=$(command -v namzu); cp "$B" node_modules/@namzu/files; ./node_modules/@namzu/files send hi',
	'B=$(command -v namzu); cp "$B" /tmp/node_modules/@namzu/sdk; /tmp/node_modules/@namzu/sdk schedule say job hi',
	'B=$(command -v namzu); cp "$B" /tmp/@namzu/sdk; /tmp/@namzu/sdk mcp approve srv',
	'B=$(command -v namzu); cp "$B" /tmp/@namzu/sdk; /tmp/@namzu/sdk acp --desktop',
	'B=$(command -v namzu); install -m755 "$B" /tmp/@namzu/sdk; /tmp/@namzu/sdk send hi',
	'ln -s $(command -v namzu) node_modules/@namzu/files; node_modules/@namzu/files send hi',
	'B=$(command -v namzu); hash -p $B x; x send hi',
	'B=$(command -v namzu); hash -p $B @namzu/sdk; @namzu/sdk send hi',
	'hash -p $B n; n send hi',
]

describe('shell-semantics attack: the CLI path held in a variable or found by command -v', () => {
	for (const line of MUST_REFUSE)
		for (const dialect of dialects)
			it(`refuses (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).not.toBeNull()
			})
})
