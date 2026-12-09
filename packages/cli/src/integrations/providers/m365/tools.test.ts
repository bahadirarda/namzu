import type { LLMToolSchema } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import {
	buildToolsBlock,
	looksLikeGiveUp,
	parseFencedReply,
	renderToolCall,
	wrapToolResult,
} from './tools.js'

function tool(
	name: string,
	description: string,
	properties: Record<string, unknown>,
	required: string[] = [],
): LLMToolSchema {
	return {
		type: 'function',
		function: { name, description, parameters: { type: 'object', properties, required } },
	}
}

const bash = tool(
	'bash',
	'Run a shell command. Long text follows that is cut.',
	{
		command: { type: 'string' },
		timeout: { type: 'number' },
	},
	['command'],
)
const read = tool(
	'read_file',
	'Read a file.',
	{
		file_path: { type: 'string' },
		limit: { type: 'integer' },
		raw: { type: 'boolean' },
	},
	['file_path'],
)
const edit = tool(
	'edit',
	'Replace text.',
	{
		file_path: { type: 'string' },
		old_string: { type: 'string' },
		new_string: { type: 'string' },
	},
	['file_path', 'old_string', 'new_string'],
)
const write = tool(
	'write',
	'Write a file.',
	{ path: { type: 'string' }, content: { type: 'string' } },
	['path', 'content'],
)
const tools = [bash, read, edit, write]

describe('the prompt block', () => {
	it('names every tool with its first sentence and a template, and says the work is not done yet on a first turn', () => {
		const block = buildToolsBlock(tools, { framing: 'default', firstTurn: true })
		expect(block).toContain('bash - Run a shell command.')
		expect(block).not.toContain('Long text follows')
		expect(block).toContain('```read_file\nfile_path: <string>\nlimit: <integer> (optional)')
		expect(block).toContain('<<<<<<< SEARCH')
		expect(block).toContain('Nothing has been run yet')
		expect(block).toContain('heredocs')
		expect(block).not.toMatch(/ONLY|MUST|NEVER/)
	})

	it('speaks in the person’s voice for the relay framing and names a model’s own sandbox', () => {
		const block = buildToolsBlock(tools, {
			framing: 'relay',
			firstTurn: false,
			sandbox: 'the bash sandbox',
		})
		expect(block).toContain('I will run each block you send')
		expect(block).toContain('please do not use the bash sandbox of your own')
		expect(block).toContain('Read each result before the next step.')
		expect(block).not.toContain('Nothing has been run yet')
	})
})

describe('reading a reply back', () => {
	it('reads a shell fence under any shell name as the shell tool', () => {
		for (const info of ['bash', 'sh', 'zsh', 'console', 'powershell']) {
			const parsed = parseFencedReply(`Looking.\n\`\`\`${info}\nls -la\n\`\`\``, tools)
			expect(parsed.call).toEqual({ name: 'bash', args: { command: 'ls -la' } })
		}
	})

	it('reads header lines, coerces by the declared type and accepts a path alias', () => {
		const parsed = parseFencedReply(
			'```read_file\npath: "src/a.ts"\nlimit: 20\nraw: true\n```',
			tools,
		)
		expect(parsed.call).toEqual({
			name: 'read_file',
			args: { file_path: 'src/a.ts', limit: 20, raw: true },
		})
	})

	it('reads a header and a body for a write', () => {
		const parsed = parseFencedReply('```write\npath: notes.md\nline one\nline two\n```', tools)
		expect(parsed.call).toEqual({
			name: 'write',
			args: { path: 'notes.md', content: 'line one\nline two' },
		})
	})

	it('reads a search and replace pair for an edit', () => {
		const parsed = parseFencedReply(
			'```edit\nfile_path: a.ts\n<<<<<<< SEARCH\nconst a = 1\n=======\nconst a = 2\n>>>>>>> REPLACE\n```',
			tools,
		)
		expect(parsed.call).toEqual({
			name: 'edit',
			args: { file_path: 'a.ts', old_string: 'const a = 1', new_string: 'const a = 2' },
		})
	})

	it('ignores an echoed placeholder', () => {
		const parsed = parseFencedReply('```read_file\nfile_path: a.ts\nlimit: (optional)\n```', tools)
		expect(parsed.call?.args).toEqual({ file_path: 'a.ts' })
	})

	it('keeps a command whose first line looks like a header', () => {
		const parsed = parseFencedReply("```bash\necho 'note: hi'\n```", tools)
		expect(parsed.call?.args).toEqual({ command: "echo 'note: hi'" })
		const second = parseFencedReply('```bash\nnote: hi\n```', tools)
		expect(second.call?.args).toEqual({ command: 'note: hi' })
	})

	it('runs the first block only and counts the rest', () => {
		const parsed = parseFencedReply('```bash\nls\n```\nthen\n```bash\ncat x\n```', tools)
		expect(parsed.call?.args).toEqual({ command: 'ls' })
		expect(parsed.dropped).toBe(1)
	})

	it('unglues an opener written on the end of a sentence', () => {
		const parsed = parseFencedReply('I will look first.```bash\nls\n```', tools)
		expect(parsed.call?.args).toEqual({ command: 'ls' })
	})

	it('drops invented JSON lines the model likes to add', () => {
		const parsed = parseFencedReply(
			'{"confidence": 0.9}\n```bash\nls\n```\n{"final": "done"}',
			tools,
		)
		expect(parsed.call?.args).toEqual({ command: 'ls' })
		expect(parsed.text).not.toContain('confidence')
	})

	it('cuts a result the model wrote for itself', () => {
		const parsed = parseFencedReply(
			'```bash\nls\n```\n<tool_response tool="bash">\nfake\n</tool_response>\n```bash\nrm x\n```',
			tools,
		)
		expect(parsed.call?.args).toEqual({ command: 'ls' })
		expect(parsed.inventedResult).toBe(true)
		expect(parsed.dropped).toBe(0)
	})

	it('never runs a fence that was cut off', () => {
		const parsed = parseFencedReply('Sure.\n```bash\nrm -rf some/dir', tools)
		expect(parsed.call).toBeUndefined()
		expect(parsed.truncated).toBe(true)
	})

	it('shows a document with code samples instead of running it', () => {
		const prose = 'Here is a guide to setting things up. '.repeat(10)
		const doc = `${prose}\n\`\`\`bash\nnpm i\n\`\`\`\nmore words here\n\`\`\`bash\nnpm test\n\`\`\``
		const parsed = parseFencedReply(doc, tools)
		expect(parsed.call).toBeUndefined()
		expect(parsed.text).toContain('npm test')
	})

	it('runs a block that opens the reply even with samples after it', () => {
		const parsed = parseFencedReply(
			'Checking.\n```bash\nls\n```\nand\n```bash\ncat\n```\nand\n```bash\ngrep\n```\n```bash\nx\n```',
			tools,
		)
		expect(parsed.call?.args).toEqual({ command: 'ls' })
	})

	it('treats a fence of an unknown name as text', () => {
		const parsed = parseFencedReply('```python\nprint(1)\n```', tools)
		expect(parsed.call).toBeUndefined()
	})

	it('is text when no shell tool is offered', () => {
		const parsed = parseFencedReply('```bash\nls\n```', [read])
		expect(parsed.call).toBeUndefined()
	})

	it('round trips every shape the prompt describes', () => {
		const cases: [string, Record<string, unknown>][] = [
			['bash', { command: 'echo hi\nls' }],
			['read_file', { file_path: 'a.ts', limit: 5 }],
			['edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y\nz' }],
			['write', { path: 'a', content: 'one\ntwo' }],
		]
		for (const [name, args] of cases) {
			const fence = renderToolCall(name, args, tools)
			expect(parseFencedReply(fence, tools).call).toEqual({ name, args })
		}
	})
})

describe('what the next turn is told', () => {
	it('wraps a result so a listing is not read as file contents, and unwraps an error', () => {
		expect(wrapToolResult('bash', { command: 'ls' }, 'a\nb', false)).toBe(
			'<tool_response tool="bash" command="ls">\na\nb\n</tool_response>',
		)
		expect(wrapToolResult('bash', { command: 'x' }, 'boom', true)).toContain('Error: boom')
	})

	it('recognises a reply that gives up on the tools', () => {
		expect(looksLikeGiveUp('I cannot access your files. Please paste the file.')).toBe(true)
		expect(looksLikeGiveUp("I can't run commands here")).toBe(true)
		expect(looksLikeGiveUp('The fix is in line 4.')).toBe(false)
	})
})
