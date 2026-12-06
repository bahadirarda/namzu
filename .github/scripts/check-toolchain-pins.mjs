// Every program Namzu downloads or bundles is pinned by version and SHA-256, and the places that name the
// same build agree. A pin that lost its hash, a download from somewhere that is not the publisher's own host,
// or Desktop and the CLI pinning two different Gits fails here, before a release build or a person's first run.
//
//   node .github/scripts/check-toolchain-pins.mjs [repo-root]
//
// What it reads (nothing is downloaded):
//   packages/desktop/scripts/stage-toolchain.mjs   NPM and MINGIT, the pins Desktop packs
//   packages/desktop/scripts/cua-driver-pin.json   the computer use driver Desktop packs
//   packages/computer-use/src/adapters/cua-driver/provision.ts   the same driver, as the CLI downloads it
//   packages/sdk/src/utils/toolchain-provision.ts  MINGIT_PINS, the Git the CLI downloads
//   scripts/runtime/pins.json                      the document runtime's Python
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HEX64 = /^[0-9a-f]{64}$/
/** Hosts a pinned file may come from: the publishers' own release hosts and the npm registry. */
export const ALLOWED_HOSTS = new Set(['github.com', 'registry.npmjs.org', 'files.pythonhosted.org'])

const read = (root, path) => readFileSync(join(root, path), 'utf8')

function checkUrl(failures, where, url) {
	let parsed
	try {
		parsed = new URL(url)
	} catch {
		failures.push(`${where}: "${url}" is not a URL.`)
		return
	}
	if (parsed.protocol !== 'https:') failures.push(`${where}: ${url} is not https.`)
	if (!ALLOWED_HOSTS.has(parsed.hostname)) failures.push(`${where}: ${parsed.hostname} is not a publisher host a pin may download from.`)
}

function checkHash(failures, where, value) {
	if (typeof value !== 'string' || !HEX64.test(value)) failures.push(`${where}: sha256 is missing or is not 64 lowercase hex digits.`)
}

/** Every value that must equal the pin's, found in a TypeScript source as text. */
function expectIn(failures, where, source, values) {
	for (const value of values) if (!source.includes(value)) failures.push(`${where} does not contain ${value}; it pins another build than Desktop does.`)
}

export async function checkToolchainPins(root) {
	const failures = []
	const stage = await import(pathToFileURL(join(root, 'packages/desktop/scripts/stage-toolchain.mjs')).href)
	// npm, MinGit (both architectures).
	const pins = {
		'npm': stage.NPM,
		'MinGit x64': stage.MINGIT.x64,
		'MinGit arm64': stage.MINGIT.arm64,
	}
	for (const [name, pin] of Object.entries(pins)) {
		checkUrl(failures, name, pin.url)
		checkHash(failures, name, pin.sha256)
		if (!pin.url.endsWith(pin.file)) failures.push(`${name}: the url does not end with the file name ${pin.file}.`)
	}
	if (!/^[A-Za-z0-9+/]{86}==$/.test(stage.NPM.sha512 ?? '')) failures.push('npm: sha512 is missing or malformed.')
	if (!stage.MINGIT.x64.url.includes(stage.MINGIT.release) || !stage.MINGIT.arm64.url.includes(stage.MINGIT.release))
		failures.push(`MinGit: a url does not name the release ${stage.MINGIT.release}.`)

	// The CLI's MinGit is the same build as Desktop's.
	const provision = read(root, 'packages/sdk/src/utils/toolchain-provision.ts')
	expectIn(failures, 'packages/sdk/src/utils/toolchain-provision.ts', provision, [
		stage.MINGIT.x64.sha256,
		stage.MINGIT.arm64.sha256,
		stage.MINGIT.x64.file,
		stage.MINGIT.arm64.file,
		stage.MINGIT.release,
		`version: '${stage.MINGIT.version}'`,
	])

	// The computer use driver: both architectures pinned, and the CLI's pin is Desktop's.
	const cua = JSON.parse(read(root, 'packages/desktop/scripts/cua-driver-pin.json'))
	checkUrl(failures, 'cua-driver', `${cua.baseUrl}/${cua.tag}/x`)
	for (const arch of ['x64', 'arm64']) {
		const asset = cua.win32?.[arch]
		if (!asset) {
			failures.push(`cua-driver: no ${arch} entry for Windows.`)
			continue
		}
		checkHash(failures, `cua-driver ${arch} archive`, asset.archiveSha256)
		checkHash(failures, `cua-driver ${arch} executable`, asset.exeSha256)
		if (!Number.isInteger(asset.archiveSize) || asset.archiveSize <= 0 || !Number.isInteger(asset.exeSize) || asset.exeSize <= 0)
			failures.push(`cua-driver ${arch}: a size is missing, so a truncated file would not be noticed.`)
		const source = read(root, 'packages/computer-use/src/adapters/cua-driver/provision.ts')
		const grouped = (n) => String(n).replace(/(\d)(?=(\d{3})+$)/g, '$1_')
		expectIn(failures, `packages/computer-use provision.ts (${arch})`, source, [asset.archive, asset.archiveSha256, asset.exeSha256, grouped(asset.archiveSize), grouped(asset.exeSize)])
	}

	// The document runtime's Python: every platform pinned by hash from the publisher.
	const runtime = JSON.parse(read(root, 'scripts/runtime/pins.json'))
	for (const platform of ['win32-x64', 'win32-arm64', 'darwin-arm64', 'darwin-x64', 'linux-x64']) {
		const pin = runtime.platforms?.[platform]
		if (!pin) {
			failures.push(`document runtime: no pin for ${platform}.`)
			continue
		}
		checkUrl(failures, `document runtime ${platform}`, pin.url)
		checkHash(failures, `document runtime ${platform}`, pin.sha256)
	}
	return failures
}

async function main(args) {
	const root = resolve(args[0] ?? join(dirname(fileURLToPath(import.meta.url)), '../..'))
	const failures = await checkToolchainPins(root)
	for (const failure of failures) console.error(`✗ ${failure}`)
	if (failures.length > 0) {
		console.error(`\n${failures.length} toolchain pin problem(s).`)
		process.exit(1)
	}
	console.log('✓ toolchain pin gate passed (npm, MinGit, cua-driver, document runtime)')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
