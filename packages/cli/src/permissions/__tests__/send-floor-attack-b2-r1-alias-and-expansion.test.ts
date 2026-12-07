import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * A copy of the CLI, or a name hashed to it, is run through the `command` builtin. The line holds no
 * spelling of the CLI and no expanding word in program position, yet it runs a person-only command, so
 * the floor must refuse it.
 */
const dialects = ['sh', 'bash'] as const

const MUST_REFUSE: readonly string[] = [
	'B=$(command -v namzu); cp "$B" /tmp/t; command /tmp/t send hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; command -p /tmp/t send hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; command -- /tmp/t send hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; command command /tmp/t schedule say job hi',
	'B=$(command -v namzu); cp "$B" /tmp/t; command /tmp/t mcp approve srv',
	'B=$(command -v namzu); cp "$B" /tmp/t; command /tmp/t acp --desktop',
	'hash -p /usr/bin/namzu x; command x send hi',
	'hash -p /usr/bin/namzu x; command -p x send hi',
]

describe('alias-and-expansion attack: a copy or hashed name run through `command`', () => {
	for (const line of MUST_REFUSE)
		for (const dialect of dialects)
			it(`refuses (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).not.toBeNull()
			})
})
