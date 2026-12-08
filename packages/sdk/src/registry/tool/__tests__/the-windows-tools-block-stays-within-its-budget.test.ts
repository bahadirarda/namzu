import { describe, expect, it } from 'vitest'

import { testToolset } from '../../../test-support/toolset.js'
import { getBuiltinTools } from '../../../tools/builtins/index.js'
import { PowerShellTool, powershellToolDescription } from '../../../tools/builtins/powershell.js'
import { ToolManager } from '../../../toolsets/manager.js'

/**
 * The `tools` block a Windows host sends: the default builtin toolset plus
 * `powershell`. The POSIX block has its own gate
 * (`the-default-tools-block-stays-within-its-budget.test.ts`) and does not
 * carry the tool, so this one sizes the extra a Windows session pays on every
 * request, inside the cached prefix.
 *
 * Both editions' descriptions are sized, each in its longest form (the one that
 * steers away from `bash`), and the larger one is held under the ceiling.
 *
 * RAISING THE CEILING: edit `CEILING_BYTES` and add one line to `REASONS`
 * saying what the new bytes buy the model.
 *
 * Deterministic: the schemas are rendered from the source and the descriptions
 * are the functions' own output; nothing here reads a clock, a network or the host.
 */
const CEILING_BYTES = 24_650

const REASONS: readonly string[] = [
	'Initial ceiling: 24171 bytes measured when this gate landed (the Windows 5.1 description, the longer one: the powershell tool is 3821 of them), plus about 2% headroom.',
]

function windowsToolsBlock(edition: '5.1' | '7') {
	const withDescription = {
		...PowerShellTool,
		description: powershellToolDescription(edition, true),
	}
	const manager = new ToolManager({
		toolsets: [testToolset(...getBuiltinTools(), withDescription)],
		messages: () => [],
	})
	return manager.toLLMTools()
}

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8')

describe('the Windows tools block', () => {
	for (const edition of ['5.1', '7'] as const) {
		it(`stays under its committed byte ceiling with the ${edition} description`, () => {
			const block = windowsToolsBlock(edition)
			const total = bytes(block)
			const perTool = block
				.map((tool) => `${tool.function.name}=${bytes(tool)}`)
				.sort()
				.join(', ')
			expect(
				total,
				`The Windows tools block is ${total} bytes, over the ${CEILING_BYTES} ceiling (${perTool}). Trim the text, or raise CEILING_BYTES and add a reason to REASONS. Reasons so far: ${REASONS.join(' | ')}`,
			).toBeLessThanOrEqual(CEILING_BYTES)
		})
	}

	it('adds the one tool and leaves the others as they are', () => {
		const names = windowsToolsBlock('7').map((tool) => tool.function.name)
		expect(names).toContain('powershell')
		expect(names.filter((name) => name === 'powershell')).toHaveLength(1)
	})
})
