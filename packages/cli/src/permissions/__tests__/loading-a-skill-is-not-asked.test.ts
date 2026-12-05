/**
 * Loading a skill only hands the model written instructions. It changes nothing on disk and reaches
 * no other host, so the question "Allow Namzu to skill?" had nothing to protect: the shell commands
 * a skill's text holds, and every call the model makes after reading it, still go through the gate
 * one by one. These tests run the real `skill` tool through the real session gate.
 */

import { AuthorizationGate, NOOP_LOGGER, SKILL_TOOL_NAME, createSkillTool } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { cliGate } from '../read-only-gate.js'

const skillTool = createSkillTool({})
const decide = (gate: AuthorizationGate, input: unknown) =>
	gate.evaluate({
		toolName: SKILL_TOOL_NAME,
		toolInput: input,
		toolDef: skillTool,
		commandDialect: 'sh',
	}).decision

describe('loading a skill under the session gate', () => {
	it('runs without a question, for a built-in skill and for any other', () => {
		const gate = new AuthorizationGate(cliGate([]), NOOP_LOGGER)
		expect(decide(gate, { name: 'document' })).toBe('allow')
		expect(decide(gate, { name: 'someone-elses-skill' })).toBe('allow')
		expect(decide(gate, {})).toBe('allow')
	})

	it('still yields to a rule the person wrote for the skill tool', () => {
		const gate = new AuthorizationGate(
			cliGate([{ type: 'deny_by_name', toolNames: [SKILL_TOOL_NAME] }]),
			NOOP_LOGGER,
		)
		expect(decide(gate, { name: 'document' })).toBe('deny')
	})
})
