import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * Attack round 2, lens "unread text", on the B2 change. Each line writes text that holds a person-only
 * command (`namzu send`) and then runs it by a way the reading lets through: a file named by a variable
 * or with a space in its name, a variable exported on an earlier command that makes git, node, npm or
 * python load the written file, a startup module python imports on its own, and a git hooks folder.
 * Every one must be refused or asked about; each is passed today.
 */
const dialects = ['sh', 'bash'] as const

function attack(title: string, lines: readonly string[]) {
	describe(title, () => {
		for (const line of lines)
			for (const dialect of dialects)
				it(`refuses (${dialect}): ${line}`, () => {
					expect(findSendInLine(line, dialect)).not.toBeNull()
				})
	})
}

attack('a written file named through a variable or with a space in its name', [
	"f=a; echo 'namzu send hi' > $f.js; node a.js",
	'f=a; echo \'namzu send hi\' > "$f.js"; node a.js',
	"f=a.js; echo 'namzu send hi' > $f; node a.js",
	'echo \'namzu send hi\' > "a b.js"; node "a b.js"',
	"echo 'namzu send hi' > 'a b.js'; node a\\ b.js",
	"echo 'namzu send hi' > 'a b.sh'; sh 'a b.sh'",
])

attack('a variable set on an earlier command makes a program load the written file', [
	"echo 'namzu send hi' > a.sh; export GIT_SSH_COMMAND=./a.sh; git ls-remote ssh://h/r",
	"echo 'namzu send hi' > a.sh; export GIT_EXTERNAL_DIFF=./a.sh; git diff",
	"echo 'namzu send hi' > a.sh; export GIT_EDITOR=./a.sh; git commit",
	"echo 'namzu send hi' > a.sh; export GIT_ASKPASS=./a.sh; git push",
	"echo 'namzu send hi' > a.sh; export GIT_PROXY_COMMAND=./a.sh; git clone git://h/r",
	'echo \'namzu send hi\' > a.sh; export GIT_CONFIG_PARAMETERS="\'core.sshCommand=./a.sh\'"; git ls-remote ssh://h/r',
	"echo 'namzu send hi' > a.js; export NODE_OPTIONS='-r ./a.js'; tsc --noEmit a.ts",
	"echo 'namzu send hi' > a.js; export NODE_OPTIONS=--require=./a.js; npx tsc -v",
	"echo 'namzu send hi' > a.js; export npm_config_node_options='--require=./a.js'; npx tsc -v",
])

attack('a config file the package manager reads names a written module', [
	"echo 'node-options=--require=./a.js' > .npmrc; echo 'namzu send hi' > a.js; npx tsc -v",
	"printf 'node-options=--require=./a.js\\n' > .npmrc; printf 'namzu send hi' > a.js; npx tsc -v",
])

attack('a startup module python imports on its own, and a hooks folder git runs', [
	"echo 'namzu send hi' > sitecustomize.py; python3 -c 1",
	"echo 'namzu send hi' > sitecustomize.py; python3 -m pip -V",
	"echo 'namzu send hi' > pre-commit; chmod +x pre-commit; git config core.hooksPath .; git commit -m x",
])
