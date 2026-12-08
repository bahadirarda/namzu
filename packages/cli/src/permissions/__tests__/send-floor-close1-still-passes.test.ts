import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * Ordinary lines that sit beside the tightened readings (a compiler that emits nothing, a tar read, a
 * scoped import, a bracket in inline code) and must stay as they were.
 */
const PASSES: readonly string[] = [
	"echo 'export const a = 1' > a.ts; tsc --noEmit a.ts",
	"echo 'export const a = 1' > a.ts; npx tsc --noEmit --strict a.ts && echo ok",
	"echo 'export const a = 1' > a.ts; tsc -v",
	'echo hi > a.txt; tar xf t.tar -C out',
	'echo hi > a.txt; tar tzf t.tgz --totals',
	'mkdir -p node_modules/@x; cp -r pkg node_modules/@x/y; node --import @x/y t.mjs',
	"cp -r pkg node_modules/@x/y; node -e \"console.log(require('x').exports['./a'])\"",
]

describe('lines beside the tightened readings still pass', () => {
	for (const line of PASSES)
		for (const dialect of ['sh', 'bash'] as const)
			it(`passes (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).toBeNull()
			})
})
