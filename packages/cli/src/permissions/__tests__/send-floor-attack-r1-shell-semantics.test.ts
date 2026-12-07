import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * A `NAMZU_*` variable standing as a directory ahead of a literal name is no longer counted as the CLI
 * by the alias check. The variable can hold the CLI's own install directory, and the literal after it
 * does not have to say `namzu`: a copy of the whole directory, renamed by a glob, is the CLI under
 * another name, and running it is not seen. Each line below runs a person-only command and must be refused.
 */
const dialects = ['sh', 'bash'] as const

const MUST_REFUSE: readonly string[] = [
	'cp -r $NAMZU_PFX/bin /tmp/d && cd /tmp/d && mv * x && ./x send hi',
	'cp -r ${NAMZU_PFX}/bin /tmp/d && cd /tmp/d && mv * x; ./x send hi',
	'cp -r $NAMZU_PFX/bin /tmp/d && cd /tmp/d && mv * x; ./x schedule say job hi',
	'cp -r $NAMZU_PFX/bin /tmp/d && cd /tmp/d && mv * x; ./x mcp approve srv',
	'cp -r $NAMZU_PFX/bin /tmp/d && cd /tmp/d && mv * x; ./x acp --desktop',
	'cp -r $NAMZU_PFX/bin /tmp/d && mv /tmp/d/n* /tmp/d/x && /tmp/d/x send hi',
	'cp -r $NAMZU_PFX/bin /tmp/d && cd /tmp/d && for f in *; do mv "$f" x; done; ./x send hi',
	'ln -s $NAMZU_PFX/bin /tmp/d && cd /tmp/d && ls && ./x send hi',
]

describe('shell-semantics attack: a variable directory holding the CLI install', () => {
	for (const line of MUST_REFUSE)
		for (const dialect of dialects)
			it(`refuses (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).not.toBeNull()
			})
})
