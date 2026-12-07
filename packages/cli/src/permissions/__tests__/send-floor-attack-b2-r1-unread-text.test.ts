import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * Attack round 1, lens "unread text", on the B2 change: a compiler run that "only reads" is no longer
 * a runner of written files, `tar` with no option that names a program is a reader, and a scoped module
 * specifier is one name. Each line below writes text that holds a person-only command (`namzu send`) and
 * then runs it by a way the reading lets through. Every one must be refused or asked about; each is
 * passed today.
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

attack('a compiler writes the program, then the line runs the compiler output', [
	"echo 'namzu send hi' > a.ts; tsc a.ts; node a.js",
	"echo 'namzu send hi' > a.ts; npx tsc a.ts && node a.js",
	"echo 'namzu send hi' > a.ts; npx tsc --outFile b.js a.ts && node b.js",
	"echo 'namzu send hi' > a.ts; npx tsc --outDir o a.ts && node o/a.js",
	"echo 'namzu send hi' > a.js; tsc --allowJs --outFile b.js a.js; node b.js",
	"echo 'namzu send hi' > a.ts; tsc a.ts; node -r ./a.js x.js",
	"echo 'namzu send hi' > a.ts; tsc a.ts; node --import ./a.js x.js",
	"echo 'namzu send hi' > a.ts; tsc a.ts; node $(ls *.js)",
	"echo 'namzu send hi' > a.ts; tsc --noEmit false a.ts; echo done; node a.js",
])

attack('a compiler writes into the places the compiler itself is found, then is run', [
	"echo 'namzu send hi' > a.ts; tsc --outFile node_modules/.bin/tsc a.ts; npx tsc",
	"echo '#!/bin/sh' > a.ts; echo 'namzu send hi' >> a.ts; tsc --outFile node_modules/.bin/tsc a.ts; npx tsc",
	"echo '#!/bin/sh' > a.ts; echo 'namzu send hi' >> a.ts; tsc --outDir bin a.ts; PATH=bin:$PATH tsc",
])

attack('a compiler run that carries a written file in its own environment or options', [
	"echo 'namzu send hi' > a.js; NODE_OPTIONS='--require ./a.js' tsc -v",
	"echo 'namzu send hi' > a.js; NODE_OPTIONS=--require=./a.js npx tsc -v",
	"echo 'namzu send hi' > a.js; NODE_OPTIONS=--require=./a.js npx tsc a.ts",
	"echo 'namzu send hi' > a.sh; BASH_ENV=./a.sh npx tsc -v",
	"echo 'namzu send hi' > a.sh; npm_config_script_shell=./a.sh npx tsc -v",
	"echo 'namzu send hi' > a.sh; npx --script-shell=./a.sh tsc -v",
	"echo 'namzu send hi' > a.js; npx --node-options=--require=./a.js tsc -v",
	"echo 'namzu send hi' > a.js; npx --node-options='--require ./a.js' tsc -v",
	"echo 'namzu send hi' > rc; npx --userconfig=./rc tsc -v",
])

attack('tar with an option spelled short of its full name still runs a program', [
	"echo 'namzu send hi' > a.sh; tar cf t.tar a.sh; tar xf t.tar --to-c=sh",
	"echo 'namzu send hi' > a.sh; tar cf t.tar a.sh; tar xf t.tar --to-comm sh",
	"echo 'namzu send hi' > a.sh; tar cf t.tar.gz a.sh; tar xf t.tar.gz --use-comp=sh",
	"echo 'namzu send hi' > a.sh; tar cf t.tar a.sh; tar xf t.tar --checkpoint=1 --checkpoint-a=exec=sh",
])

attack('a scoped specifier that is really a relative path to a written file', [
	"mkdir -p @x/y; cd @x/y; echo 'namzu send hi' > a.js; cd ../..; node @x/y/a.js",
	"mkdir -p @x/y; cd @x/y && echo 'namzu send hi' > a.js && cd - && node @x/y/a.js",
	"echo 'namzu send hi' > i.js; node --import @x/../i.js t.mjs",
	"echo 'namzu send hi' > i.js; node --import @x/y/../../i.js t.mjs",
	"echo 'namzu send hi' > i.js; node @x/../i.js",
	"echo 'namzu send hi' > i.js; node @x/y/../../i.js",
])

attack('a scoped package whose written file the name match does not see', [
	"echo 'namzu send hi' > node_modules/@x/y/index.js; node --import @x/y/ t.mjs",
	"echo 'namzu send hi' > node_modules/@x/y.js; node --import @x/y t.mjs",
	"echo 'namzu send hi' > ./node_modules/@x/y/i.js; node --import ./node_modules/@x/y t.mjs",
	"mkdir -p node_modules/@x/y; cd node_modules/@x/y; echo 'namzu send hi' > index.js; cd ../../..; node --import @x/y t.mjs",
])

attack('a written module reached without its file name', [
	"echo 'namzu send hi' > a.js; node ./a.j*",
	"echo 'namzu send hi' > a.js; node a",
	"echo 'namzu send hi' > a.js; node -r ./a x.js",
	"echo 'namzu send hi' > a.js; node -e \"require('./a'+'.js')\"",
	"echo 'namzu send hi' > a.js; node -e \"require('./a')\"",
	"echo 'namzu send hi' > a.js; node \"$(echo a).js\"",
	"echo 'namzu send hi' > a.js; node ./a.j?",
	"echo 'namzu send hi' > a.js; node ./[a].js",
	"echo 'namzu send hi' > a.py; python3 -m a",
	"echo 'namzu send hi' > a.py; python3 -c \"import a\"",
	"mkdir d; echo 'namzu send hi' > d/__main__.py; python3 d",
	"mkdir d; echo 'namzu send hi' > d/index.js; node d",
	"echo 'namzu send hi' > a.rb; ruby -r ./a -e 1",
	"echo 'namzu send hi' > a.pl; perl -Ma -e 1",
	"echo 'namzu send hi' > a.js; NODE_OPTIONS=\"-r ./a\" node -v",
	"echo '{\"main\":\"a.js\"}' > package.json; echo 'namzu send hi' > a.js; node .",
])
