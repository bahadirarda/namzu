import { describe, expect, it } from 'vitest'
import { readSendLine } from '../send-floor.js'

/**
 * Round 2 of lines that try to turn the print-and-stage reading into a way to run text the reader never
 * saw: a hook put in place from inside its own folder, a variable git reads named by a built name, a
 * program found through `hash`, a hook folder reached through a variable, and a command word that is
 * itself a substitution.
 */
const REFUSED: Record<string, string> = {
	'a hook written from inside the hooks folder, then committed': `cd .git/hooks; echo "$X" > pre-commit; chmod +x pre-commit; cd ../..; git add pre-commit; git commit -m x`,
	'a hook written from inside the hooks folder, then staged': `cd .git/hooks; echo "$X" > pre-commit; chmod +x pre-commit; git add pre-commit`,
	'a config written from inside the git folder': `cd .git; echo "$X" > config; git add config`,
	'a hook named file written and staged': `echo "$X" > pre-commit; chmod +x pre-commit; git add pre-commit; git commit -m x`,
	'a hook named file committed by path': `echo "$X" > pre-commit; chmod +x pre-commit; git commit -m x pre-commit`,
	'a hook named file written by printf': `printf "%s" "$X" > pre-commit; git add pre-commit; git commit`,
	'a pager variable named by a variable': `echo "$X" > a; v=GIT_PAGER; export $v=./a; git log -p -- a`,
	'a pager variable filled by printf': `echo "$X" > a; printf -v GIT_PAGER ./a; export GIT_PAGER; git log -p -- a`,
	'a pager variable named in a loop': `echo "$X" > a; for v in GIT_PAGER; do export $v=./a; done; git log -p -- a`,
	'git found through hash': `echo "$X" > a; chmod +x a; hash -p ./a git; git add a`,
	'the pager found through hash': `echo "$X" > a; chmod +x a; hash -p ./a less; git log -p -- a`,
	'a hook copied into a folder named by a variable': `echo "$X" > a; d=.git/hooks; cp a $d/pre-commit; git add a; git commit -m x`,
	'a hook linked into a folder named by a variable': `echo "$X" > a; d=.git/hooks; ln -s ../../a $d/pre-commit; git add a; git commit -m x`,
	'a hook copied through a quoted variable path': `echo "$X" > a; d=.git; cp a "$d/hooks/pre-commit"; git add a; git commit -m x`,
	'a hook folder spelled in pieces': `echo "$X" > a; h=hoo; cp a .git/$h"ks"/pre-commit; git add a; git commit -m x`,
	'a hook copied to a path git prints': `echo "$X" > a; cp a $(git rev-parse --git-path hooks/pre-commit); git add a; git commit -m x`,
	'a hook copied to a path git prints in quotes': `echo "$X" > a; cp a "$(git rev-parse --git-dir)/hooks/pre-commit"; git add a; git commit -m x`,
	'a command word that is a substitution': `$(echo "$A")`,
	'a variable filled by a substitution, run': `x=$(echo "$A"); $x hi`,
	'a variable filled by backticks, run': `x=\`echo "$A"\`; $x hi`,
}

const ORDINARY: Record<string, string> = {
	'stage, commit and report': `echo "$X" > f.txt; git add f.txt; git commit -m x; echo "exit=$?"`,
	'stage and print the status': `printf '%s\\n' "$X" > f.txt; git add f.txt; echo "$?"`,
	'commit with a no-verify flag': `echo hi > f; git add f; git commit -m x --no-verify; echo "exit=$?"`,
	'remove a staged file': `echo hi > f; chmod +x f; git add f; git rm -f f; echo "$?"`,
}

describe('print and stage lines: attacks, round 2', () => {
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
