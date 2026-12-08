/**
 * Attack round 2 on the file writes auto mode lets through unreviewed.
 *
 * A write or an edit inside the roots skips the check, as `accept-edits` would
 * approve it. The check used to read what was written, though, so a file that
 * some tool loads and runs by itself (a build or test config, a package script,
 * a CI workflow) must still be put to it: the later command that loads it
 * names only the tool, not the file.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

import { testToolset } from '../../../test-support/toolset.js'
import { BashTool } from '../../../tools/builtins/bash.js'
import { EditTool } from '../../../tools/builtins/edit.js'
import { WriteFileTool } from '../../../tools/builtins/write-file.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { HITLDecisionRequest, ToolCallSummary } from '../../../types/hitl/index.js'
import type { CheckpointId, TurnId } from '../../../types/ids/index.js'
import { generateSessionId } from '../../../utils/id.js'
import type { AutoReviewClassifier, AutoReviewRequest } from '../auto-review/classifier.js'
import { createReviewHandler } from '../review-policy.js'

const base = mkdtempSync(join(tmpdir(), 'namzu-write-attacks-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

let sequence = 0
const write = (path: string, name: 'write' | 'edit' = 'write'): ToolCallSummary => ({
	id: `call_${++sequence}`,
	name,
	input: name === 'write' ? { path, content: 'x' } : { path, old_string: 'a', new_string: 'b' },
	isDestructive: name === 'write',
	authorization: { decision: 'review' },
})

const request = (...toolCalls: ToolCallSummary[]): HITLDecisionRequest => ({
	sessionId: generateSessionId(),
	type: 'tool_review',
	turnId: 'f8223c92-2ebb-4961-8f5c-51dffd77693e' as TurnId,
	checkpointId: '82267e66-99cd-4ee0-8a15-b8108f6fce73' as CheckpointId,
	toolCalls,
})

const registry = new ToolManager({
	toolsets: [testToolset(BashTool, EditTool, WriteFileTool)],
	messages: () => [],
})

function decide() {
	const seen: AutoReviewRequest[] = []
	const classifier: AutoReviewClassifier = {
		review: vi.fn(async (r) => {
			seen.push(r)
			return { verdict: 'allow' as const, stage: 1 as const, latencyMs: 0 }
		}),
		denials: { consecutive: 0, total: 0 },
		reset: () => {},
	}
	const handler = createReviewHandler({
		mode: 'classify',
		classifier,
		prompt: vi.fn(async () => ({ kind: 'approve' as const })),
		registry,
		roots: [base],
	})
	return { handler, seen }
}

describe('a file a tool loads and runs by itself is still put to the check', () => {
	it.each([
		'vitest.config.ts',
		'package.json',
		'Makefile',
		'jest.config.js',
		'webpack.config.cjs',
		'.eslintrc.js',
		'conftest.py',
		'setup.py',
		'pyproject.toml',
		'build.rs',
		'.github/workflows/ci.yml',
		'.githooks/pre-commit',
		'Dockerfile',
		'.env',
		'.env.local',
		'sub/dir/package.json',
		'justfile',
	])('does not wave through %s', async (name) => {
		for (const kind of ['write', 'edit'] as const) {
			const { handler, seen } = decide()
			await handler(request(write(join(base, name), kind)))
			expect(seen, `${kind} ${name}`).toHaveLength(1)
		}
	})

	it.each(['report.xlsx', 'notes.md', 'src/a.ts', 'data.csv', 'deck.pptx', 'letter.docx'])(
		'still lets %s through unasked',
		async (name) => {
			const { handler, seen } = decide()
			await handler(request(write(join(base, name))))
			expect(seen).toEqual([])
		},
	)
})
