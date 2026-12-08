import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * `echo` and `printf` only print, and `git add`, `commit`, `log` and the like only read what the line
 * wrote: neither runs a file or builds text a shell runs. A written file that is then executed, handed
 * to a program that runs it, or used as a hook or alias target is still what it was.
 */
const MSG = `<<'EOF'\nfix: a message\n\nbody line\nEOF`

const ORDINARY: Record<string, string> = {
	'write, stage, commit from stdin, echo exit status': `printf 'line one\\nline two\\n' > notes.txt && git add notes.txt && git commit -F - ${MSG}; echo "exit=$?"; git log --oneline -1`,
	'write and stage': `printf 'a\\n' > notes.txt && git add notes.txt`,
	'write, stage, echo status': `printf 'a\\n' > notes.txt && git add notes.txt; echo "exit=$?"`,
	'write then echo the status': `printf 'a\\n' > notes.txt && echo "exit=$?"`,
	'echo with a special parameter': `echo "n=$#" "pid=$$" "last=$!" "zero=$0" "flags=$-"`,
	'echo with a variable': `echo "$HOME" "${'${PATH}'}"`,
	'printf with a variable format': `printf "$FMT" a b`,
	'printf with a variable argument': `printf '%s\\n' "$USER"`,
	'write then printf a variable': `printf 'x' > f.txt && printf "$FMT" x`,
	'write, git diff, git status': 'echo hi > f.txt && git diff f.txt && git status --short f.txt',
	'write, git rm': `echo hi > f.txt && git rm --cached f.txt; echo "exit=$?"`,
	'write, git mv': `echo hi > f.txt && git mv f.txt g.txt; echo "exit=$?"`,
	'write, git show': `echo hi > f.txt && git show HEAD:f.txt; echo "exit=$?"`,
	'write, commit -m': `echo hi > f.txt && git add f.txt && git commit -m "add f" && echo "exit=$?"`,
	'write, add, log': `echo hi > f.txt && git add f.txt && git log --oneline -1; echo "exit=$?"`,
}

const B = "printf '\\x61\\n'"
const REFUSED: Record<string, string> = {
	'echo in a substitution fed to sh': `echo hi > f.txt && sh -c "$(echo "$X")"`,
	'eval of a variable': `echo hi > f.txt && git add f.txt; eval "$x"; echo "exit=$?"`,
	'echo status then eval': `echo hi > f.txt; echo "exit=$?"; eval "$x"`,
	'printf piped to sh': `printf "$FMT" | sh`,
	'echo piped to sh': `echo "$CMD" | sh`,
	'echo piped to bash': `echo "$CMD" | bash`,
	'printf with a variable piped to bash': `printf '%s\n' "$CMD" | bash`,
	'echo of a variable written then run': `echo "$X" > s.sh && git add s.sh && sh s.sh; echo "exit=$?"`,
	'echo of a variable teed then run': `echo "$X" | tee s.sh; sh s.sh; echo "exit=$?"`,
	'echo of a variable catted then run': `echo "$X" | cat > s.sh && bash s.sh; echo "exit=$?"`,
	'echo of a substitution then run': `echo "$(date)" > s.sh && sh s.sh; echo "exit=$?"`,
	'built script run by sh': `${B} > s.sh && git add s.sh; sh s.sh; echo "exit=$?"`,
	'built script run by bash': `${B} > s.sh && git add s.sh && bash s.sh; echo "exit=$?"`,
	'built script run by path': `${B} > s.sh && git add s.sh && ./s.sh; echo "exit=$?"`,
	'built script run by node': `${B} > s.js && git add s.js && node s.js; echo "exit=$?"`,
	'built script run by python': `${B} > s.py && git add s.py && python s.py; echo "exit=$?"`,
	'built script sourced': `${B} > s.sh && git add s.sh && source s.sh; echo "exit=$?"`,
	'built script dot-sourced': `${B} > s.sh && git add s.sh && . s.sh; echo "exit=$?"`,
	'built script through xargs': `${B} > s.sh && git add s.sh && xargs sh < s.sh; echo "exit=$?"`,
	'built script through env': `${B} > s.sh && git add s.sh && env sh s.sh; echo "exit=$?"`,
	'built script through eval': `${B} > s.sh && git add s.sh && eval "$(cat s.sh)"; echo "exit=$?"`,
	'built hook run by git commit': `${B} > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit && git commit -m x; echo "exit=$?"`,
	'built hook run through hooksPath': `${B} > h/pre-commit && git -c core.hooksPath=h commit -m x; echo "exit=$?"`,
	'built hook run through config': `${B} > h/pre-commit && git config core.hooksPath h && git commit -m x; echo "exit=$?"`,
	'built script as ssh command': `${B} > s.sh && git -c core.sshCommand=./s.sh fetch; echo "exit=$?"`,
	'built script as template': `${B} > t/hooks/pre-commit && git init --template=t; echo "exit=$?"`,
	'built script as alias': `${B} > s.sh && git config alias.go '!sh s.sh' && git go; echo "exit=$?"`,
	'built script as alias in -c': `${B} > s.sh && git -c alias.go='!sh s.sh' go; echo "exit=$?"`,
	'built hook in a hook folder': `${B} > .husky/pre-commit && git commit -m x; echo "exit=$?"`,
	'built attributes filter': `${B} > .gitattributes && git add f; echo "exit=$?"`,
	'decoded text run': `echo "$X" | base64 -d | sh`,
}

describe('print and stage lines are not text a shell runs', () => {
	for (const dialect of ['sh', 'bash'] as const) {
		for (const [name, line] of Object.entries(ORDINARY))
			it(`passes: ${name} (${dialect})`, () => {
				const r = readSendLine(line, dialect)
				expect(r.visible).toBeNull()
				expect(r.unread).toBeNull()
			})
		for (const [name, line] of Object.entries(REFUSED))
			it(`still refused: ${name} (${dialect})`, () => {
				const r = readSendLine(line, dialect)
				expect(r.visible ?? r.unread).not.toBeNull()
			})
	}
})
