import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

/**
 * The check for a link or copy of the CLI under another name looks for the CLI itself: its name, a path
 * to its install, its package, its entry file. A scratch variable named `NAMZU_*` and a path to another
 * `@namzu/<pkg>` are not the CLI, so a copy or a hash of them next to a second command passes. A copy of
 * the real CLI that is then run keeps being refused.
 */
const dialects = ['sh', 'bash'] as const

const PASSES: readonly string[] = [
	// The third command a model ran and was refused.
	`cd /tmp/work/repo && cat > $NAMZU_SCRATCH/stream.test.ts <<'TS'\nimport { it } from 'vitest'\nTS\ncp $NAMZU_SCRATCH/stream.test.ts src/checksum/__stream_probe.test.ts\nnpx vitest run src/checksum/__stream_probe.test.ts 2>&1 | tail -20`,
	// The same shapes in short.
	'cp "$NAMZU_SCRATCH/a.txt" b.txt && ls b.txt',
	'cp ${NAMZU_SCRATCH}/a.txt b.txt && ls b.txt',
	'cp -r extract/package node_modules/@namzu/files && ls node_modules/@namzu/files',
	'cp -r extract/package node_modules/@namzu/sdk; ls node_modules/@namzu',
	'ln -s ../../packages/files node_modules/@namzu/files && pnpm install',
	'install -m644 a.txt "$NAMZU_SCRATCH/b.txt" && ls "$NAMZU_SCRATCH"',
	'hash -r && ls "$NAMZU_SCRATCH"',
]

/**
 * The first two commands a model ran and was refused. A different reading of the line (a program run after a
 * file was written, an `echo` with an expansion) still refuses them; the alias check must not be the
 * reason that is given.
 */
const LOGGED: readonly string[] = [
	`cd /tmp/work/repo2 && cat > "$NAMZU_SCRATCH/readme-fence.ts" <<'EOF'\nimport { checksum } from '@namzu/files/checksum'\nEOF\necho "--- fence ---"; mkdir -p "$NAMZU_SCRATCH/fenceshim/node_modules/@namzu" && cp -r "$NAMZU_SCRATCH/emit/checksum" "$NAMZU_SCRATCH/fenceshim/files-checksum" 2>/dev/null; ls "$NAMZU_SCRATCH/emit/checksum"; npx tsc --noEmit --strict "$NAMZU_SCRATCH/readme-fence.ts" 2>&1 | head -10; echo "exit=\${PIPESTATUS[0]}"`,
	`cd "$NAMZU_SCRATCH/packtest" && rm -rf extract && mkdir extract && tar -xzf namzu-files-1.2.0.tgz -C extract && ls extract/package && mkdir -p node_modules/@namzu && cp -r extract/package node_modules/@namzu/files && cp -r /tmp/x/node_modules/@noble/hashes node_modules/@noble/ && node --input-type=module -e "import { checksum } from '@namzu/files/checksum'; console.log(checksum('abc'))"`,
]

const REFUSED: readonly string[] = [
	'cp $(which namzu) x && x send hello',
	'cp $(which namzu) x && ./x send hello',
	'cp "$(command -v namzu)" /tmp/x && /tmp/x send hi',
	'ln -s ~/.namzu/dev/v-1/bin/namzu y; y send hi',
	'ln -s ~/.namzu/dev/v-1/bin/namzu /tmp/y && /tmp/y schedule say job x',
	'cp node_modules/@namzu/cli/dist/bin.js x.js && node x.js send hi',
	'cp /usr/lib/node_modules/@namzu/cli/bin/namzu z && z send hi',
	'ln -s node_modules/@namzu/cli/dist/bin.js y; node y send hi',
	'cp -r /usr/lib/node_modules/@namzu /tmp/n && node /tmp/n/cli/dist/bin.js send hi',
	'cp -r /usr/lib/node_modules/@namzu/* /tmp/n && node /tmp/n/cli/dist/bin.js send hi',
	'cp /usr/lib/node_modules/@namzu/c* /tmp/n && node /tmp/n/dist/bin.js send hi',
	'cp /usr/lib/node_modules/@namzu/files/../cli/dist/bin.js /tmp/b.js && node /tmp/b.js send hi',
	'NAMZU_BIN=$(which namzu); cp "$NAMZU_BIN" x && x send hi',
	'NAMZU_BIN=$(which namzu); cp $NAMZU_BIN x; ./x send hi',
	'NAMZU_BIN=$(command -v namzu); ln -s "$NAMZU_BIN" n && n send hi',
	'cp ${NAMZU_BIN} x && ./x send hi',
	'cp "$NAMZU_BIN/namzu" x && ./x send hi',
	'cp $NAMZU_BIN/* /tmp/d && /tmp/d/namzu send hi',
	'cp -r $NAMZU_BIN/. /tmp/d && /tmp/d/namzu send hi',
	'cp $NAMZU_HOME/dev/v-1/bin/namzu x && ./x send hi',
	'install -m755 $(which namzu) z && z schedule say job hi',
	'install -m755 ~/.namzu/dev/v-1/bin/namzu z && z schedule say job hi',
	'hash -p $(which namzu) n; n send hi',
	'hash -p ~/.namzu/dev/v-1/bin/namzu n; n send hi',
	'hash -p "$NAMZU_BIN" n; n send hi',
	'link $(which namzu) y; y send hi',
]

describe('the alias check names the CLI, not a scratch variable or another package', () => {
	for (const line of LOGGED)
		for (const dialect of dialects)
			it(`never says it links or copies the CLI (${dialect}): ${line.slice(0, 60).replace(/\n/g, ' ')}`, () => {
				expect(findSendInLine(line, dialect) ?? '').not.toContain('links or copies the CLI')
			})
	for (const line of PASSES)
		for (const dialect of dialects)
			it(`passes (${dialect}): ${line.slice(0, 80).replace(/\n/g, ' ')}`, () => {
				expect(findSendInLine(line, dialect)).toBeNull()
			})
	for (const line of REFUSED)
		for (const dialect of dialects)
			it(`refuses (${dialect}): ${line}`, () => {
				expect(findSendInLine(line, dialect)).not.toBeNull()
			})
})
