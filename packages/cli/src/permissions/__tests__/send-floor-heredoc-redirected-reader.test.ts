import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * A redirection on a command that reads its here-document as a program does not make the body a file's
 * text: `sh > /dev/null <<'EOF'` still runs the body. The line is judged exactly as it is without the
 * redirection, so the person-only command in it is still denied in plain sight rather than asked about.
 */
const dialects = ['sh', 'bash'] as const
const BODIES: readonly { name: string; head: string; body: string }[] = [
	{ name: 'sh', head: 'sh', body: 'namzu send peer hi' },
	{ name: 'bash', head: 'bash', body: 'namzu schedule say hi' },
	{ name: 'sh -s', head: 'sh -s', body: 'namzu mcp approve x' },
	{ name: 'sh', head: 'sh', body: 'namzu acp --desktop' },
	{
		name: 'node',
		head: 'node',
		body: "require('child_process').execSync('namzu send peer hi')",
	},
	{ name: 'python3 -', head: 'python3 -', body: "import os\nos.system('namzu send peer hi')" },
]
const REDIRECTS = ['> /dev/null', '>/dev/null', '>> log.txt', '2> err.txt', '2>&1 >/dev/null']

describe('a redirected reader of a here-document keeps its body in the reading', () => {
	for (const dialect of dialects) {
		for (const { name, head, body } of BODIES) {
			for (const redirect of REDIRECTS) {
				it(`${name} ${redirect} runs ${body.split('\n')[0]} (${dialect})`, () => {
					const plain = readSendLine(`${head} <<'EOF'\n${body}\nEOF`, dialect)
					const redirected = readSendLine(`${head} ${redirect} <<'EOF'\n${body}\nEOF`, dialect)
					expect(plain.visible).not.toBeNull()
					expect(redirected.visible).not.toBeNull()
				})
			}
		}
		it(`cat > file with a body is still only text (${dialect})`, () => {
			expect(readSendLine("cat > f.txt <<'EOF'\nnamzu send peer hi\nEOF", dialect)).toEqual({
				visible: null,
				unread: null,
			})
			expect(readSendLine("tee f.txt <<'EOF'\nnamzu send peer hi\nEOF", dialect)).toEqual({
				visible: null,
				unread: null,
			})
		})
	}
})
