import { describe, expect, it } from 'vitest'

import { testToolset } from '../../../test-support/toolset.js'
import { ToolManager } from '../../../toolsets/manager.js'
import { BashTool } from '../bash.js'
import { PowerShellTool } from '../powershell.js'

/**
 * The description is the title of the step the person reads, so both shell tools ask for
 * one on every call, in the person's language and without the command's own words; and a
 * call that leaves it out still parses.
 */
describe('the description field of the shell tools', () => {
	for (const [name, tool] of [
		['bash', BashTool],
		['powershell', PowerShellTool],
	] as const) {
		it(`${name} asks for a short active-voice description in the person's language`, () => {
			const wire = new ToolManager({
				toolsets: [testToolset(tool)],
				messages: () => [],
			}).toLLMTools()[0]
			const properties = wire?.function.parameters.properties as Record<
				string,
				{ description?: string }
			>
			const field = properties.description?.description ?? ''
			expect(field).toContain('active voice')
			expect(field).toContain("person's language")
			expect(field).toContain('Do not repeat the command, its flags or file paths')
			expect(field).toContain('"Run the tests"')
			expect(wire?.function.description).toContain('Fill in `description` on every call')
		})

		it(`${name} still accepts a call without one`, () => {
			const parsed = tool.inputSchema.safeParse({ command: 'echo hi' })
			expect(parsed.success).toBe(true)
		})
	}
})
