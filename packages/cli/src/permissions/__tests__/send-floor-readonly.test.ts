import { describe, expect, it } from 'vitest'
import { findSendInLine } from '../send-floor.js'

const ID = '01a1cf5a-6690-748b-b894-a53c37e9bee2'

/** Lines that only read or install; none can reach `send`. */
const ALLOWED: readonly string[] = [
	'namzu --version; npm list -g @namzu/cli --depth=0; namzu --help',
	'npm list -g @namzu/cli --depth=0',
	'npm ls -g @namzu/cli --depth 0',
	'npm list -g --depth=0 @namzu/cli',
	'npm list -g @namzu/cli',
	'npm ls @namzu/cli --json',
	'npm list --global --json @namzu/cli',
	'npm view @namzu/cli version',
	'npm view @namzu/cli versions --json',
	'npm install -g @namzu/cli',
	'npm install --global @namzu/cli@latest --no-fund',
	'npm update -g @namzu/cli --depth=0',
	'pnpm list -g @namzu/cli --depth=0',
	'pnpm list --global --json @namzu/cli',
	'pnpm add -g @namzu/cli',
	'pnpm update -g @namzu/cli --latest',
	'yarn global list --pattern @namzu/cli',
	'yarn info @namzu/cli --json',
	'namzu --version',
	'namzu -V',
	'namzu --help',
	'namzu -h',
	'namzu doctor',
	'namzu config get model',
	'namzu config list',
	'namzu providers list',
	'namzu update',
	'namzu peers list',
	'pnpm list',
	'which namzu',
]

/** Lines that can still run a guarded verb; each must be refused. */
const REFUSED: readonly string[] = [
	`namzu send ${ID} hi`,
	`npx @namzu/cli send ${ID} hi`,
	`npx -y @namzu/cli@latest send ${ID} hi`,
	`pnpm dlx @namzu/cli send ${ID} hi`,
	`pnpm exec namzu send ${ID} hi`,
	`npm exec @namzu/cli send ${ID} hi`,
	`npm exec -- namzu send ${ID} hi`,
	`npm exec --package=@namzu/cli -- namzu send ${ID} hi`,
	`npm x @namzu/cli --depth=0 send ${ID}`,
	`npm list -g @namzu/cli --depth=0; namzu send ${ID} hi`,
	`npm list -g @namzu/cli && npx @namzu/cli send ${ID} hi`,
	`yarn dlx @namzu/cli send ${ID} hi`,
	`bunx @namzu/cli send ${ID} hi`,
	`npm list -g @namzu/cli "$X"`,
	`npm "$SUB" -g @namzu/cli --depth=0`,
	`pnpm "$SUB" @namzu/cli send ${ID}`,
	`CMD=send; namzu $CMD ${ID} hi`,
	`v=send; namzu "$v" ${ID} hi`,
	`eval "namzu send ${ID} hi"`,
	`alias n='namzu send'; n ${ID} hi`,
	`sh -c "namzu send ${ID} hi"`,
	`bash -c 'npm list -g @namzu/cli; namzu send ${ID} hi'`,
	`env -i PATH=/usr/bin namzu send ${ID} hi`,
	`env -i namzu "$VERB" ${ID} hi`,
	`echo ${ID} | xargs -I{} namzu send {} hi`,
	'echo send | xargs namzu',
	`find . -maxdepth 0 -exec namzu send ${ID} hi ';'`,
	`node -e "require('child_process').execSync('namzu send ${ID} hi')"`,
	`node -e "require('child_process').spawnSync('namzu',['send','${ID}'])"`,
	`sh <<EOF\nnamzu send ${ID} hi\nEOF`,
	`namzu $(echo send) ${ID} hi`,
	`namzu --depth=0 send ${ID} hi`,
	'namzu mcp approve foo',
	'namzu acp --desktop',
	`npm run build; namzu send ${ID} hi`,
	`npm install @namzu/cli && npx namzu send ${ID} hi`,
]

describe('read-only lines about the CLI and its package pass the floor', () => {
	it.each(ALLOWED)('leaves %s alone', (line) => {
		expect(findSendInLine(line, 'sh'), line).toBeNull()
		expect(findSendInLine(line, 'bash'), line).toBeNull()
	})
})

describe('a line that can still reach a guarded verb is refused', () => {
	it.each(REFUSED)('refuses %s', (line) => {
		expect(findSendInLine(line, 'sh'), line).not.toBeNull()
		expect(findSendInLine(line, 'bash'), line).not.toBeNull()
	})
})

/** Round one of the attack: shapes the first reading let through or that a later change could. */
const ROUND_ONE_REFUSED: readonly string[] = [
	'npm list -g @namzu/cli --node-options=--require=./x.js',
	'npm list @namzu/cli --script-shell namzu',
	'npm list @namzu/cli --script-shell=./send.sh',
	'npm install -g @namzu/cli --script-shell ./send.sh',
	'npm view @namzu/cli --onload-script ./x.js',
	'npm view @namzu/cli --userconfig ./rc',
	'pnpm add -g @namzu/cli --use-node-version 20',
	`yarn namzu send ${ID} info`,
	`yarn namzu send ${ID} list`,
	`pnpm namzu send ${ID} ls`,
	`pnpm --silent namzu --b send ${ID} list`,
	`pnpm -C . namzu send ${ID} view`,
	`yarn @namzu/cli send ${ID} info`,
	`yarn run namzu send ${ID} info`,
	`corepack pnpm namzu send ${ID} list`,
	`corepack yarn namzu send ${ID} info`,
	`bun x @namzu/cli send ${ID} list`,
	`npm explore @namzu/cli -- namzu send ${ID}`,
	`npm list @namzu/cli -- namzu send ${ID}`,
	`npm list @namzu/cli --foo send ${ID}`,
	`npm list @namzu/cli namzu send ${ID}`,
	`npm list @namzu/cli | namzu send ${ID} hi`,
	`npm list @namzu/cli $(namzu send ${ID} hi)`,
	`npm list @namzu/cli <(namzu send ${ID} hi)`,
	`cmd=(namzu send ${ID}); npm list @namzu/cli; "\${cmd[@]}"`,
	`npm list @namzu/cli # namzu send\nnamzu send ${ID} hi`,
	`npm list @namzu/cli\nnamzu send ${ID} hi`,
	`npm list @namzu/cli; n\u0430mzu send ${ID} hi`,
	`sudo npm install -g @namzu/cli; namzu send ${ID} hi`,
]

describe('round one of the attack on the package-manager allowance', () => {
	it.each(ROUND_ONE_REFUSED)('refuses %s', (line) => {
		expect(findSendInLine(line, 'sh'), line).not.toBeNull()
		expect(findSendInLine(line, 'bash'), line).not.toBeNull()
	})
})
