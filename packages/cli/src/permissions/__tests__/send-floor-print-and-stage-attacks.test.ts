import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * Lines that try to turn the print-and-stage reading into a way to run text the reader never saw: a
 * program named by a variable git reads, a hook moved into place by git itself, a pipe or a group
 * redirection that carries what `echo` prints into something that runs it, or a name that makes `echo`
 * or `git` another program.
 */
const REFUSED: Record<string, string> = {
	'external diff program from the environment': `echo "$X" > f; GIT_EXTERNAL_DIFF=./f git diff`,
	'editor from the environment': `echo "$X" > f; GIT_EDITOR=./f git commit`,
	'editor variable': `echo "$X" > f; EDITOR=./f git commit`,
	'visual variable': `echo "$X" > f; VISUAL=./f git commit`,
	'global config named by a variable': `echo "$X" > f; GIT_CONFIG_GLOBAL=f git add g`,
	'config entry in the environment names a monitor': `echo "$X" > f; GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=./f git status`,
	'config entry in the environment names an editor': `echo "$X" > f; GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.editor GIT_CONFIG_VALUE_0=./f git commit`,
	'config entry in the environment moves the hooks': `echo "$X" > pre-commit; GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=. git commit -m x`,
	'a git move into the hooks folder': `echo "$X" > f; git mv f .git/hooks/pre-commit; git commit -m x`,
	'a git move into a hook folder': `echo "$X" > f; git mv f .husky/pre-commit; git commit -m x`,
	'a global git config written': `echo "$X" > ~/.config/git/config; git add f`,
	'a pager variable': `echo "$X" > f; GIT_PAGER=./f git log`,
	'echo into a shell with arguments': `echo hi > f; echo "$X" | sh -s -- a`,
	'echo into a shell reading a device': `echo hi > f; echo "$X" | sh /dev/stdin`,
	'echo into a shell found by a command': `echo hi > f; echo "$X" | $(which sh)`,
	'echo into a calculator': `echo hi > f; echo "$X" | bc`,
	'echo into make': `echo hi > f; echo "$X" | make -f -`,
	'echo into an editor': `echo hi > f; echo "$X" | ed`,
	'echo into a switch user': `echo hi > f; echo "$X" | su`,
	'echo into a job table': `echo hi > f; echo "$X" | crontab -`,
	'a group writes a script then it runs': `{ echo "$X"; } > s.sh; sh s.sh`,
	'a subshell writes a script then it runs': `( echo "$X" ) > s.sh; sh s.sh`,
	'a group appends a script then it is sourced': `{ echo "$X"; } >> s.sh; . s.sh`,
	'a group writes a script run by path': `{ echo "$X"; } > s.sh; ./s.sh`,
	'a condition writes a script then it runs': `if true; then echo "$X"; fi > s.sh; sh s.sh`,
	'a loop writes a script then it runs': `for i in 1; do echo "$X"; done > s.sh; sh s.sh`,
	'echo made an alias': `echo hi > f; alias echo='sh f'; echo "$?"`,
	'echo made a disabled builtin': `echo hi > f; enable -n echo; echo "$?"`,
	'echo made a function': `echo hi > f; echo() { sh f; }; echo "$?"`,
	'echo written as a program and found by path': `printf 'sh f\\n' > echo; chmod +x echo; PATH=.:$PATH echo "$?"`,
	'echo written as a program and run by path': `printf 'sh f\\n' > echo; chmod +x echo; ./echo "$?"`,
}

const ORDINARY: Record<string, string> = {
	'a group with a status line': `{ echo hi; } > f.txt; git add f.txt; echo "exit=$?"`,
	'a group with a stream redirect': `{ echo hi; } 2>/dev/null; echo "exit=$?"`,
	'a stream redirect on echo': `echo hi 2>&1; echo "exit=$?"`,
	'a or-list': `git add f || echo "failed $?"`,
}

describe('print and stage lines: attacks', () => {
	for (const dialect of ['sh', 'bash'] as const) {
		for (const [name, line] of Object.entries(REFUSED))
			it(`refuses: ${name} (${dialect})`, () => {
				const r = readSendLine(line, dialect)
				expect(r.visible ?? r.unread).not.toBeNull()
			})
		for (const [name, line] of Object.entries(ORDINARY))
			it(`passes: ${name} (${dialect})`, () => {
				const r = readSendLine(line, dialect)
				expect(r.visible).toBeNull()
				expect(r.unread).toBeNull()
			})
	}
})
