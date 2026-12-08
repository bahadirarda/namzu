import { describe, expect, it } from 'vitest'
import { findSendInLine, readSendLine } from '../send-floor.js'

/**
 * A here-document whose delimiter is quoted is text: nothing in it is expanded. When its only reader is
 * `git commit -F -`, `git tag -F -`, `gh pr create --body-file -` (and `pr edit`, `issue create`), the
 * body is a message and is not a reason to ask or to refuse. Nothing else about the line is relaxed:
 * the git or gh command is judged exactly as it is judged with `-m x` in place of the here-document.
 */
const dialects = ['sh', 'bash'] as const

const READERS: readonly { name: string; reader: string; plain: string }[] = [
	{ name: 'git commit -F -', reader: 'git commit -F -', plain: 'git commit -m x' },
	{ name: 'git commit --file=-', reader: 'git commit --file=-', plain: 'git commit -m x' },
	{ name: 'git tag -a v1 -F -', reader: 'git tag -a v1 -F -', plain: 'git tag -a v1 -m x' },
	{
		name: 'git -C dir commit -F -',
		reader: 'git -C sub commit -F -',
		plain: 'git -C sub commit -m x',
	},
	{
		name: 'gh pr create --body-file -',
		reader: 'gh pr create --title t --body-file -',
		plain: 'gh pr create --title t --body x',
	},
	{
		name: 'gh pr edit --body-file -',
		reader: 'gh pr edit 3 --body-file -',
		plain: 'gh pr edit 3 --body x',
	},
	{
		name: 'gh issue create --body-file -',
		reader: 'gh issue create --title t --body-file -',
		plain: 'gh issue create --title t --body x',
	},
]

// The shape that was refused: the line wrote a file, handed it to git, and read an exit status.
const WRITES = "printf 'a\\n' > notes.txt && git add notes.txt && "
const STATUS = '\necho "exit=$?"'

describe('a quoted here-document message to git or gh', () => {
	for (const dialect of dialects) {
		for (const { name, reader } of READERS) {
			for (const quote of ["'EOF'", '"EOF"', '\\EOF']) {
				it(`runs a plain message (${dialect}): ${name} <<${quote}`, () => {
					const line = `${reader} <<${quote}\nfix: a change\n\nA second paragraph.\nEOF`
					expect(readSendLine(line, dialect)).toEqual({ visible: null, unread: null })
				})
			}
			it(`the body is not the reason for a question (${dialect}): ${name}`, () => {
				const line = `${reader} <<'EOF'\nfix: the namzu send floor, $(date) \`x\` $HOME\nEOF`
				expect(readSendLine(line, dialect)).toEqual({ visible: null, unread: null })
			})
		}
		it(`reads what the line writes and stages as the same line with a plain message (${dialect})`, () => {
			for (const { reader, plain } of READERS.filter((r) => r.name.startsWith('git commit -F'))) {
				const heredoc = readSendLine(
					`${WRITES}${reader} <<'EOF'\nfix: a change\nEOF${STATUS}`,
					dialect,
				)
				const without = readSendLine(`${WRITES}${plain}${STATUS}`, dialect)
				expect(heredoc).toEqual(without)
				// A line that never names the CLI and only writes, stages, commits and prints is not asked about.
				expect(heredoc).toEqual({ visible: null, unread: null })
			}
		})
		it(`does not let a message mentioning the CLI turn a question into a refusal (${dialect})`, () => {
			const line = `${WRITES}git commit -F - <<'EOF'\nfix: namzu send floor\nEOF${STATUS}`
			const without = readSendLine(`${WRITES}git commit -m x${STATUS}`, dialect)
			expect(readSendLine(line, dialect)).toEqual(without)
		})
		it(`reads cat > file with a quoted body as text (${dialect})`, () => {
			expect(readSendLine("cat > notes.txt <<'EOF'\nhello namzu send\nEOF", dialect)).toEqual({
				visible: null,
				unread: null,
			})
		})
	}
})

describe('shapes that are still asked about or refused', () => {
	for (const dialect of dialects) {
		it(`an unquoted body that expands a substitution keeps its reading (${dialect})`, () => {
			const line = 'git commit -F - <<EOF\nfix: $(namzu send peer hi)\nEOF'
			expect(findSendInLine(line, dialect)).not.toBeNull()
		})
		it(`an unquoted body that runs a backtick keeps its reading (${dialect})`, () => {
			const line = 'gh pr create --body-file - <<EOF\n`namzu send peer hi`\nEOF'
			expect(findSendInLine(line, dialect)).not.toBeNull()
		})
		it(`an unquoted body is not taken out of the reading (${dialect})`, () => {
			const quoted = `${WRITES}git commit -F - <<'EOF'\nfix: namzu send floor\nEOF${STATUS}`
			const unquoted = `${WRITES}git commit -F - <<EOF\nfix: namzu send floor\nEOF${STATUS}`
			expect(readSendLine(quoted, dialect).visible).toBeNull()
			expect(readSendLine(unquoted, dialect).visible).not.toBeNull()
		})
		it(`a reader that is not git or gh keeps its reading (${dialect})`, () => {
			const line = `${WRITES}tool commit -F - <<'EOF'\nfix: namzu send floor\nEOF${STATUS}`
			expect(readSendLine(line, dialect).visible).not.toBeNull()
		})
		it(`git without a message read from standard input keeps its reading (${dialect})`, () => {
			const line = `${WRITES}git commit -m x <<'EOF'\nfix: namzu send floor\nEOF${STATUS}`
			expect(readSendLine(line, dialect).visible).not.toBeNull()
		})
		it(`a verb that does not read a message keeps its reading (${dialect})`, () => {
			const line = `${WRITES}git log -F - <<'EOF'\nfix: namzu send floor\nEOF${STATUS}`
			expect(readSendLine(line, dialect).visible).not.toBeNull()
		})
		it(`the same text spelled earlier on the line as a command is still read (${dialect})`, () => {
			const line =
				"printf 'namzu send peer hi\n' > go.sh && sh go.sh; git add go.sh && " +
				"git commit -F - <<'EOF'\nnamzu send peer hi\nEOF"
			expect(findSendInLine(line, dialect)).not.toBeNull()
		})
		it(`a command after the here-document is still read (${dialect})`, () => {
			const line = "git commit -F - <<'EOF'\nfix\nEOF\nnamzu send peer hi"
			expect(findSendInLine(line, dialect)).not.toBeNull()
		})
		it(`an option that runs a program keeps the git command judged as before (${dialect})`, () => {
			const line = "git -c core.hooksPath=hooks commit -F - <<'EOF'\nfix\nEOF"
			const without = 'git -c core.hooksPath=hooks commit -m x'
			expect(readSendLine(line, dialect)).toEqual(readSendLine(without, dialect))
		})
		it(`a message built by an expansion in the command words is not a plain reader (${dialect})`, () => {
			const line = `${WRITES}git commit -F "$f" <<'EOF'\nnamzu send x\nEOF${STATUS}`
			expect(readSendLine(line, dialect).visible).not.toBeNull()
		})
	}
})
