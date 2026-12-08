import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * A copy or link whose source only expands (`cp -r "$D/pkg" node_modules/x`) can hold the CLI, but the
 * line is refused only when something else on it runs the copy, a name made from it, or a person-only
 * verb. Ordinary lines that copy a tree into place and then run a program pass; the risky shapes next
 * to them stay refused.
 */
const dialects = ['sh', 'bash'] as const

const PASSES: readonly string[] = [
	'for v in 1 2; do cp runpeer.mjs run$v/runpeer.mjs && (cd run$v && node runpeer.mjs); done',
	'cp -r "$D/dist" "$PKG/dist" && node t.mjs',
	'cp "$D/p.json" "$PKG/p.json" && node t.mjs',
	'cp -r "$X/hashes" "$D/node_modules/@noble/hashes" && cd "$D" && node t.mjs',
	'for v in 1 2; do mkdir -p run$v/node_modules; cp -r "$P" run$v/node_modules/pkg; done; node t.mjs',
	// Shapes of the five corpus lines the wider reading refused.
	'SRC=/tmp/r; M="$NAMZU_SCRATCH/mut"; mkdir -p "$M"; cp -r "$SRC/src" "$SRC/package.json" "$M/" 2>/dev/null\nln -s "$SRC/node_modules" "$M/node_modules"\ncd "$M"\nnpx vitest run src/a.test.ts 2>&1 | tail -6',
	'R="$NAMZU_SCRATCH"; D="$R/cv"; mkdir -p "$D/node_modules/@noble"\ncp -r "$R/nh18/ext/package" "$D/node_modules/@noble/hashes"\nnode "$D/t.mjs"',
	'R="$NAMZU_SCRATCH"; D="$R/consumer"; PKG="$D/node_modules/@namzu/files"; mkdir -p "$PKG"\ncp -r /tmp/repo/dist "$PKG/dist"\ncp /tmp/repo/package.json "$PKG/package.json"\nnode t.mjs',
	'cd /tmp/vtest && for v in 1 2; do mkdir -p run$v/node_modules/@noble/hashes && cp -r n$v/package/* run$v/node_modules/@noble/hashes/ && cp "$R/index.js" run$v/checksum.js; done; for v in 1 2; do (cd run$v && node runpeer.mjs); done',
	'cd /tmp/vtest && for v in 2.0.0 1.8.2; do mkdir -p run$v/node_modules/@noble/hashes && cp -r n$v/package/* run$v/node_modules/@noble/hashes/ && cp /tmp/repo/dist/index.js run$v/checksum.js; done; node runpeer.mjs',
]

/** Lines main only asks about (a shell reading it cannot settle), but never for the copy. */
const ASKED: readonly string[] = [
	'npm pack && tar -xzf p.tgz -C "$D" && cp -r "$D/package" node_modules/x && node -e "console.log(1)"',
	'cd "$NAMZU_SCRATCH/vercheck" && npm pack @noble/hashes@1.8.0 && tar -xzf "$tgz" -C tmp && cp -r tmp/package node_modules/@noble/hashes\nnode -e "import(\'@noble/hashes/blake3.js\')"',
]

const REFUSED: readonly string[] = [
	'for v in 1 2; do cp "$CLI" run$v/x; done; run1/x $V hi',
	'cp "$B" /tmp/n2; /tmp/n2 send hi',
	'ln -s "$CLI" /tmp/n3; /tmp/n3 send hi',
	'cp "$CLI" /tmp/n2; /tmp/n2 schedule say job hi',
	'cp "$CLI" /tmp/n2; /tmp/n2 mcp approve srv',
	'cp "$CLI" /tmp/n2; /tmp/n2 acp --desktop',
	'cp "$CLI" x && ./x',
	'cp "$CLI" "$D/n" && "$D/n" $V hi',
	'cp "$CLI" "$D/n" && cd "$D" && ./n $V hi',
	'cp "$CLI" "$D/" && cd "$D" && ./namzu $V hi',
	'cp "$CLI" x; mv x y; ./y $V hi',
	'cp "$CLI" x; mv * y; ./y $V hi',
	'install -m755 "$B" /tmp/z && /tmp/z $V hi',
	'cp "$B" x; $R $V hi',
	'cp "$B" x; node x $V hi',
]

describe('a copy whose source only expands is refused only when the copy is run', () => {
	for (const line of PASSES)
		for (const dialect of dialects)
			it(`passes (${dialect}): ${line.slice(0, 80).replace(/\n/g, ' ')}`, () => {
				expect(findSendInLine(line, dialect)).toBeNull()
			})
	for (const line of ASKED)
		for (const dialect of dialects)
			it(`never says it links or copies the CLI (${dialect}): ${line.slice(0, 60).replace(/\n/g, ' ')}`, () => {
				expect(findSendInLine(line, dialect) ?? '').not.toContain('links or copies the CLI')
			})
	for (const line of REFUSED)
		for (const dialect of dialects)
			it(`refuses (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).not.toBeNull()
			})
})
