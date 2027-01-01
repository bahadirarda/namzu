import { createHash, randomBytes } from 'node:crypto'
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { type Socket, connect } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { hasExecutable, runCommand } from '../util/spawn.js'
import type { A11yProcess } from './a11y.js'
import { A11yError } from './interface.js'
import {
	type MacSigningIdentity,
	ensureSigningIdentity,
	lockSigningKeychain,
	macSigningDir,
	unlockSigningKeychain,
} from './macos-signing.js'

/**
 * The macOS accessibility helper: a small Swift app, "Namzu Computer Use", that
 * LaunchServices starts in the person's own GUI session.
 *
 * Why an app and not a command: macOS gives the Accessibility and Screen
 * Recording permissions to a signed program, and a program started from a
 * terminal or from sshd borrows the terminal's or sshd's (usually none).
 * Started with `open -a`, the helper is its own program, so the person turns
 * two switches on once, for "Namzu Computer Use", and every later session works.
 *
 * How it is shipped: the Swift source travels in this package
 * (`helper-macos/main.swift`) and is compiled on first use with `swiftc`
 * (Xcode Command Line Tools, which a Mac used for development has) and kept at
 * a stable path, `<NAMZU_HOME>/computer-use/macos/Namzu Computer Use.app`, which a
 * new build replaces in place (the old app is moved to `replaced/`). It is
 * signed with a per-user local identity (see `macos-signing.ts`) so that the
 * permission the person gave survives every rebuild; on macOS 27 an ad-hoc
 * signature is not trusted at all, and it is used only when the identity
 * cannot be made. A prebuilt binary per architecture would have to be signed
 * with a paid identity to carry a permission across versions and notarised to
 * open without a warning; building on the person's Mac needs neither and
 * makes the binary one that was compiled from the source they can read. The
 * cost is the Command Line Tools and a few seconds the first time (3 to 4
 * seconds on an M-series Mac mini). The socket is keyed by the source's digest,
 * so an old helper still running is left to end by itself (it exits after 15
 * quiet minutes) and never answers a newer client. Nothing needs sudo.
 *
 * A program that is itself packaged for macOS carries the helper already built
 * and signed, and names it in `NAMZU_MAC_HELPER` (see {@link bundledMacHelper}).
 * That app is used as it is: nothing is compiled or signed on the person's Mac.
 */

export const MAC_HELPER_NAME = 'Namzu Computer Use'
export const MAC_HELPER_BUNDLE_ID = 'com.namzu.computer-use'
/** Names a built "Namzu Computer Use.app" that the program running us carries. */
export const MAC_HELPER_APP_ENV = 'NAMZU_MAC_HELPER'
const EXECUTABLE = 'NamzuComputerUse'
const ICON = 'ComputerUse.icns'
/** A unix socket path must be shorter than this on macOS. */
const SOCKET_PATH_LIMIT = 100

/** Variable names never handed to a helper or to the compiler. */
const SECRET_NAME = /(API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i

export interface MacHelperPaths {
	/** `<NAMZU_HOME>/computer-use/macos` */
	readonly root: string
	readonly hash: string
	/** `…/Namzu Computer Use.app`: one path for every build, so the person's grant keeps pointing at it. */
	readonly bundle: string
	readonly executable: string
	readonly socket: string
	/** Where window captures are written for the client to read; owner only. */
	readonly captures: string
	/** What was built and how it was signed. */
	readonly state: string
	/** Where the local signing identity lives. */
	readonly signing: string
}

export function macHelperSourcePath(): string {
	return fileURLToPath(new URL('../../helper-macos/main.swift', import.meta.url))
}

export function macHelperSourceHash(source: string): string {
	// Cosmetic changes must not replace a previously authorized signed helper.
	// Stage the icon only when a source or functional plist change requires a build.
	return createHash('sha256')
		.update(macHelperInfoPlist('', false))
		.update(source)
		.digest('hex')
		.slice(0, 16)
}

function namzuHome(env: NodeJS.ProcessEnv): string {
	return env.NAMZU_HOME && env.NAMZU_HOME.length > 0 ? env.NAMZU_HOME : join(homedir(), '.namzu')
}

export function macHelperPaths(env: NodeJS.ProcessEnv, hash: string): MacHelperPaths {
	const root = join(namzuHome(env), 'computer-use', 'macos')
	const bundle = join(root, `${MAC_HELPER_NAME}.app`)
	let socket = join(root, `h-${hash.slice(0, 8)}.sock`)
	if (Buffer.byteLength(socket) >= SOCKET_PATH_LIMIT) {
		socket = join(tmpdir(), `namzu-${process.getuid?.() ?? 0}-${hash.slice(0, 8)}`, 'h.sock')
	}
	return {
		root,
		hash,
		bundle,
		executable: join(bundle, 'Contents', 'MacOS', EXECUTABLE),
		socket,
		captures: join(root, 'captures'),
		state: join(root, 'helper-build.json'),
		signing: macSigningDir(root),
	}
}

/**
 * The helper named in `NAMZU_MAC_HELPER`, when it is this helper and is there:
 * its own bundle id, a build stamp and an executable. Its socket is keyed by
 * its build and where it is: a helper still running from another copy of the
 * app, or one compiled here from the same source, is not the one asked for.
 * Undefined otherwise, and the helper is then built from source.
 */
export function bundledMacHelper(env: NodeJS.ProcessEnv): MacHelperPaths | undefined {
	const named = env[MAC_HELPER_APP_ENV]?.trim()
	if (!named) return undefined
	const bundle = resolve(named)
	let plist: string
	try {
		plist = readFileSync(join(bundle, 'Contents', 'Info.plist'), 'utf8')
	} catch {
		return undefined
	}
	const value = (key: string): string | undefined =>
		new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(plist)?.[1]
	const build = value('CFBundleVersion')
	const executable = join(bundle, 'Contents', 'MacOS', EXECUTABLE)
	if (value('CFBundleIdentifier') !== MAC_HELPER_BUNDLE_ID) return undefined
	if (!build || !/^[0-9a-f]{16}$/u.test(build) || !existsSync(executable)) return undefined
	const paths = macHelperPaths(env, build)
	const copy = createHash('sha256').update(`${build}\0${bundle}`).digest('hex').slice(0, 8)
	return {
		...paths,
		bundle,
		executable,
		socket: join(dirname(paths.socket), `b-${copy}.sock`),
		// Never written: what a build from source recorded is not about this app.
		state: join(paths.root, 'bundled-helper.json'),
	}
}

export function macHelperInfoPlist(hash: string, includeIcon = true): string {
	const icon = includeIcon ? `\t<key>CFBundleIconFile</key><string>${ICON}</string>\n` : ''
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleIdentifier</key><string>${MAC_HELPER_BUNDLE_ID}</string>
	<key>CFBundleName</key><string>${MAC_HELPER_NAME}</string>
	<key>CFBundleDisplayName</key><string>${MAC_HELPER_NAME}</string>
	<key>CFBundleExecutable</key><string>${EXECUTABLE}</string>
${icon}	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleShortVersionString</key><string>1.0</string>
	<key>CFBundleVersion</key><string>${hash}</string>
	<key>LSMinimumSystemVersion</key><string>14.0</string>
	<key>LSUIElement</key><true/>
	<key>NSHighResolutionCapable</key><true/>
	<key>NSScreenCaptureUsageDescription</key><string>Namzu reads the windows it is asked to work in, to show them to the model.</string>
</dict>
</plist>
`
}

function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const out: NodeJS.ProcessEnv = {}
	for (const [name, value] of Object.entries(env)) if (!SECRET_NAME.test(name)) out[name] = value
	return out
}

export interface EnsureMacHelperOptions {
	readonly env: NodeJS.ProcessEnv
	/** Told once, in plain words, before the helper is compiled. */
	readonly onNotice?: (notice: string) => void
	/** Takes what is only true while the build runs; {@link onNotice} takes it when absent. */
	readonly onProgress?: (notice: string) => void
	/** Gives up the wait for another build and ends the compiler. */
	readonly signal?: AbortSignal
	/** For tests. */
	readonly sourcePath?: string
	readonly run?: typeof runCommand
	readonly hasTool?: (name: string) => Promise<boolean>
}

const NO_COMPILER_TEXT =
	'the macOS accessibility helper is built on this Mac the first time, and the Swift compiler is missing. Run `xcode-select --install` once (Xcode Command Line Tools), then try again.'

/** What the last build left, kept beside the app. */
interface BuildState {
	readonly hash: string
	readonly signing: 'identity' | 'adhoc'
	readonly identity?: string
	/** For an ad-hoc build: when to try to make the identity again, ms since the epoch. */
	readonly retryAfter?: number
}

const RETRY_IDENTITY_MS = 24 * 60 * 60 * 1000

function readState(path: string): BuildState | undefined {
	try {
		const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<BuildState>
		if (typeof value.hash !== 'string') return undefined
		return {
			hash: value.hash,
			signing: value.signing === 'identity' ? 'identity' : 'adhoc',
			...(typeof value.identity === 'string' ? { identity: value.identity } : {}),
			...(typeof value.retryAfter === 'number' ? { retryAfter: value.retryAfter } : {}),
		}
	} catch {
		return undefined
	}
}

function writeState(path: string, state: BuildState): void {
	writeFileSync(path, `${JSON.stringify(state)}\n`, { mode: 0o600 })
}

const NO_IDENTITY_NOTICE = (reason: string): string =>
	`Namzu could not make its local signing identity (${reason.slice(0, 200)}), so the macOS helper is signed ad hoc. macOS 27 does not trust an ad-hoc app even with its switch on, and an older macOS asks for the switches again after every rebuild.`

/**
 * Whether a helper compiled here is kept beside the carried one. macOS knows both by one name but ties
 * a permission to the signer, so its row in System Settings can be on and not count for the carried one.
 */
export function olderMacHelper(env: NodeJS.ProcessEnv): boolean {
	const carried = bundledMacHelper(env)
	const built = macHelperPaths(env, '')
	return carried !== undefined && carried.bundle !== built.bundle && existsSync(built.executable)
}

/**
 * The helper's paths, compiling and signing it first when this source has
 * not been built on this machine. Throws {@link A11yError} (`no_compiler`,
 * `build_failed`) with what the person can do.
 */
/** The helper that is carried, or that of this source where already built; nothing is built. */
export function builtMacHelper(env: NodeJS.ProcessEnv): MacHelperPaths | undefined {
	const bundled = bundledMacHelper(env)
	if (bundled) return bundled
	const source = readFileSync(macHelperSourcePath(), 'utf8')
	const paths = macHelperPaths(env, macHelperSourceHash(source))
	return existsSync(paths.executable) && readState(paths.state)?.hash === paths.hash
		? paths
		: undefined
}

export async function ensureMacHelper(options: EnsureMacHelperOptions): Promise<MacHelperPaths> {
	const bundled = bundledMacHelper(options.env)
	if (bundled) {
		mkdirSync(bundled.root, { recursive: true, mode: 0o700 })
		return bundled
	}
	const source = readFileSync(options.sourcePath ?? macHelperSourcePath(), 'utf8')
	const paths = macHelperPaths(options.env, macHelperSourceHash(source))
	const run = options.run ?? runCommand
	const env = cleanEnv(options.env)
	const current = (): BuildState | undefined => {
		const state = readState(paths.state)
		return existsSync(paths.executable) && state?.hash === paths.hash ? state : undefined
	}
	const done = current()
	if (done?.signing === 'identity') return paths
	if (done && Date.now() < (done.retryAfter ?? 0)) return paths
	mkdirSync(paths.root, { recursive: true, mode: 0o700 })
	const release = await takeBuildLock(paths.root, () => current() !== undefined, options.signal)
	if (!release) return paths
	try {
		return await buildMacHelper(options, paths, source, run, env)
	} finally {
		release()
	}
}

const LOCK_STALE_MS = 10 * 60 * 1000

/**
 * One build at a time per Namzu home. Resolves a release function, or
 * `undefined` when another process finished a usable app while this one waited.
 */
async function takeBuildLock(
	root: string,
	ready: () => boolean,
	signal?: AbortSignal,
): Promise<(() => void) | undefined> {
	const lock = join(root, 'build.lock')
	for (let attempt = 0; attempt < 240; attempt++) {
		signal?.throwIfAborted()
		try {
			writeFileSync(lock, `${process.pid}\n`, { flag: 'wx', mode: 0o600 })
			return () => rmSync(lock, { force: true })
		} catch {
			if (ready()) return undefined
			let holder = 0
			let age = 0
			try {
				holder = Number.parseInt(readFileSync(lock, 'utf8'), 10)
				age = Date.now() - statSync(lock).mtimeMs
			} catch {
				continue
			}
			let alive = true
			try {
				process.kill(holder, 0)
			} catch {
				alive = false
			}
			if (!alive || age > LOCK_STALE_MS) rmSync(lock, { force: true })
			else await new Promise<void>((resolve) => setTimeout(resolve, 500))
		}
	}
	return undefined
}

async function buildMacHelper(
	options: EnsureMacHelperOptions,
	paths: MacHelperPaths,
	source: string,
	run: typeof runCommand,
	env: NodeJS.ProcessEnv,
): Promise<MacHelperPaths> {
	const state = readState(paths.state)
	const haveApp = existsSync(paths.executable) && state?.hash === paths.hash
	// A manually provisioned signed build has no Namzu-managed signing key.
	// Never silently replace it with an unrelated identity or an ad hoc build.
	if (
		!haveApp &&
		state?.signing === 'identity' &&
		!state.identity &&
		/^[0-9a-f]{16}$/u.test(state.hash) &&
		existsSync(paths.executable)
	) {
		options.onNotice?.(
			'Keeping the externally signed Namzu Computer Use app. Rebuild it with the same signing identity to enable new controls.',
		)
		return macHelperPaths(options.env, state.hash)
	}
	// Built ad hoc earlier: the identity is tried again once a day, and the app is replaced only if it signs with it.
	const retrying = haveApp
	const giveUp = (error: A11yError): MacHelperPaths => {
		if (!retrying || !state) throw error
		writeState(paths.state, { ...state, retryAfter: Date.now() + RETRY_IDENTITY_MS })
		return paths
	}
	let regrant = false
	const onBroken = (): void => {
		regrant = true
	}
	let identity: MacSigningIdentity | undefined
	if (retrying) {
		identity = await ensureSigningIdentity({ root: paths.root, env, run, onBroken })
		if (!identity) return giveUp(new A11yError('build_failed', 'no signing identity'))
	}
	const has = options.hasTool ?? hasExecutable
	const noCompiler = new A11yError('no_compiler', NO_COMPILER_TEXT)
	if (!(await has('swiftc'))) return giveUp(noCompiler)
	// Without the Command Line Tools /usr/bin/swiftc is still there, as a shim
	// that opens an install dialog, so presence on PATH proves nothing.
	const developerDir = await run('xcode-select', ['-p'], {
		timeoutMs: 5_000,
		env,
	}).catch(() => undefined)
	if (!developerDir || developerDir.exitCode !== 0) return giveUp(noCompiler)
	options.signal?.throwIfAborted()
	;(options.onProgress ?? options.onNotice)?.(
		`Namzu is building its macOS helper (${MAC_HELPER_NAME}) from source, once. It takes a few seconds.`,
	)
	const stage = join(
		paths.root,
		`build-${paths.hash}-${process.pid}-${randomBytes(4).toString('hex')}`,
	)
	const app = join(stage, `${MAC_HELPER_NAME}.app`)
	try {
		mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true, mode: 0o700 })
		const resources = join(app, 'Contents', 'Resources')
		mkdirSync(resources, { recursive: true, mode: 0o700 })
		writeFileSync(
			join(resources, ICON),
			readFileSync(new URL(`../../helper-macos/${ICON}`, import.meta.url)),
		)
		writeFileSync(join(app, 'Contents', 'Info.plist'), macHelperInfoPlist(paths.hash))
		// Electron can read an app.asar path, but swiftc needs a real file. Compile the same
		// bytes we hashed and remove this copy with the rest of the build directory.
		const main = join(stage, 'main.swift')
		writeFileSync(main, source, { mode: 0o600 })
		const compile = await run(
			'swiftc',
			[
				'-O',
				'-swift-version',
				'5',
				main,
				'-o',
				join(app, 'Contents', 'MacOS', EXECUTABLE),
				'-framework',
				'AppKit',
				'-framework',
				'ApplicationServices',
				'-framework',
				'ScreenCaptureKit',
			],
			{ timeoutMs: 300_000, env, ...(options.signal ? { signal: options.signal } : {}) },
		)
		if (compile.exitCode !== 0) {
			if (/xcode-select|developer tools/i.test(compile.stderr)) return giveUp(noCompiler)
			return giveUp(
				new A11yError(
					'build_failed',
					`the macOS helper did not compile: ${compile.stderr.trim().slice(0, 600)}`,
				),
			)
		}
		let why = ''
		const make = (): Promise<MacSigningIdentity | undefined> =>
			ensureSigningIdentity({
				root: paths.root,
				env,
				run,
				onBroken,
				onFailure: (reason) => {
					why = reason
				},
			})
		// A cancelled build signs, installs and records nothing, and is no signing failure.
		const stop = options.signal ? { signal: options.signal } : {}
		const signWith = async (id: MacSigningIdentity): Promise<boolean> => {
			options.signal?.throwIfAborted()
			try {
				if (!(await unlockSigningKeychain(id, env, run))) {
					why = 'the signing keychain would not open'
					return false
				}
				const sign = await run(
					'codesign',
					[
						'--force',
						'--keychain',
						id.keychain,
						'--sign',
						id.identity,
						'--identifier',
						MAC_HELPER_BUNDLE_ID,
						app,
					],
					{ timeoutMs: 60_000, env, ...stop },
				)
				if (sign.exitCode !== 0) why = sign.stderr.trim()
				return sign.exitCode === 0
			} finally {
				await lockSigningKeychain(id.keychain, env, run)
			}
		}
		identity ??= await make()
		options.signal?.throwIfAborted()
		let signedBy: MacSigningIdentity | undefined
		if (identity && (await signWith(identity))) signedBy = identity
		else if (identity) {
			options.signal?.throwIfAborted()
			// The identity listed fine but would not open or sign: set it aside once and make a new one.
			const dir = macSigningDir(paths.root)
			try {
				renameSync(dir, `${dir}.broken-${Date.now()}`)
				regrant = true
				const fresh = await make()
				if (fresh && (await signWith(fresh))) signedBy = fresh
			} catch {
				// Stays ad hoc below, with the reason.
			}
			options.signal?.throwIfAborted()
		}
		if (retrying && !signedBy) return giveUp(new A11yError('build_failed', why))
		if (!signedBy) {
			options.onNotice?.(NO_IDENTITY_NOTICE(why || 'the tools it needs are missing'))
			const sign = await run(
				'codesign',
				['--force', '--sign', '-', '--identifier', MAC_HELPER_BUNDLE_ID, app],
				{ timeoutMs: 60_000, env, ...stop },
			)
			if (sign.exitCode !== 0)
				throw new A11yError(
					'build_failed',
					`the macOS helper did not sign: ${sign.stderr.trim().slice(0, 600)}`,
				)
		}
		options.signal?.throwIfAborted()
		if (regrant)
			options.onNotice?.(
				`Namzu made a new signing identity for ${MAC_HELPER_NAME}, so macOS needs the permissions again: remove the old "${MAC_HELPER_NAME}" row in Privacy & Security first, then turn them on for the new one.`,
			)
		// The old app is moved aside, not deleted (a helper still running from it keeps its files), and
		// moved back if the new one cannot take its place.
		let aside: string | undefined
		if (existsSync(paths.bundle)) {
			const dir = join(paths.root, 'replaced', `${state?.hash ?? 'old'}-${Date.now()}`)
			mkdirSync(dir, { recursive: true, mode: 0o700 })
			aside = join(dir, `${MAC_HELPER_NAME}.app`)
			renameSync(paths.bundle, aside)
		}
		try {
			renameSync(app, paths.bundle)
		} catch (error) {
			if (aside && !existsSync(paths.bundle)) renameSync(aside, paths.bundle)
			throw error
		}
		writeState(
			paths.state,
			signedBy
				? { hash: paths.hash, signing: 'identity', identity: signedBy.identity }
				: { hash: paths.hash, signing: 'adhoc', retryAfter: Date.now() + RETRY_IDENTITY_MS },
		)
		pruneReplaced(join(paths.root, 'replaced'))
		return paths
	} finally {
		// This build's own staging folder, nothing else.
		rmSync(stage, { recursive: true, force: true })
	}
}

/** Keeps the last few moved-aside apps (names start with the time-ordered suffix) and drops older ones. */
function pruneReplaced(dir: string, keep = 3): void {
	try {
		const entries = readdirSync(dir)
			.map((name) => ({ name, time: Number(name.slice(name.lastIndexOf('-') + 1)) || 0 }))
			.sort((a, b) => b.time - a.time)
		for (const old of entries.slice(keep))
			rmSync(join(dir, old.name), { recursive: true, force: true })
	} catch {
		// Nothing to prune.
	}
}

/** Starts the helper through LaunchServices, in the GUI session, without bringing it forward. */
export async function launchMacHelper(
	paths: MacHelperPaths,
	env: NodeJS.ProcessEnv,
	run: typeof runCommand = runCommand,
	signal?: AbortSignal,
): Promise<void> {
	const result = await run(
		'open',
		['-g', '-n', '-a', paths.bundle, '--args', '--socket', paths.socket, '--build', paths.hash],
		{ timeoutMs: 20_000, env: cleanEnv(env), ...(signal ? { signal } : {}) },
	)
	if (result.exitCode !== 0) {
		throw new A11yError(
			'launch_failed',
			`macOS would not start ${MAC_HELPER_NAME}: ${result.stderr.trim().slice(0, 300) || `exit ${result.exitCode}`}. It must be started from a logged-in desktop session.`,
		)
	}
}

function tryConnect(socketPath: string): Promise<Socket | undefined> {
	return new Promise((resolve) => {
		const socket = connect(socketPath)
		socket.once('connect', () => {
			socket.removeAllListeners('error')
			resolve(socket)
		})
		socket.once('error', () => {
			socket.destroy()
			resolve(undefined)
		})
	})
}

export interface ConnectMacHelperOptions {
	readonly paths: MacHelperPaths
	readonly env: NodeJS.ProcessEnv
	/** How long to wait for a started helper to open its socket, ms. Default 15 000. */
	readonly waitMs?: number
	readonly run?: typeof runCommand
	/** Gives up: the helper is not launched, or not waited for. */
	readonly signal?: AbortSignal
}

/** A connection to the running helper, starting it when nothing listens. */
export async function connectMacHelper(options: ConnectMacHelperOptions): Promise<Socket> {
	const first = await tryConnect(options.paths.socket)
	if (first) return first
	// LaunchServices otherwise reactivates the previous build, whose socket
	// belongs to another hash. Serialize cold starts with builds and recheck
	// after acquiring the lock so two clients cannot replace a live socket.
	// A carried helper was never built here, so its folder may not exist yet.
	mkdirSync(options.paths.root, { recursive: true, mode: 0o700 })
	const release = await takeBuildLock(options.paths.root, () => false, options.signal)
	try {
		const existing = await tryConnect(options.paths.socket)
		if (existing) return existing
		const state = readState(options.paths.state)
		if (!release || (state && state.hash !== options.paths.hash))
			throw new A11yError('launch_failed', 'The helper build changed during startup. Try again.')
		options.signal?.throwIfAborted()
		await launchMacHelper(options.paths, options.env, options.run, options.signal)
		const deadline = Date.now() + (options.waitMs ?? 15_000)
		for (;;) {
			const socket = await tryConnect(options.paths.socket)
			if (socket) return socket
			options.signal?.throwIfAborted()
			if (Date.now() > deadline)
				throw new A11yError(
					'helper_not_listening',
					`${MAC_HELPER_NAME} was started but did not open its socket`,
				)
			await new Promise((resolve) => setTimeout(resolve, 150))
		}
	} finally {
		release?.()
	}
}

/** The helper's end of a socket as the client's process interface. Lines written before it is connected wait for it. */
export function socketProcess(open: () => Promise<Socket>): A11yProcess {
	let socket: Socket | undefined
	const queued: string[] = []
	const lineHandlers: ((line: string) => void)[] = []
	const exitHandlers: (() => void)[] = []
	let ended = false
	const end = (): void => {
		if (ended) return
		ended = true
		for (const handler of exitHandlers) handler()
	}
	open().then(
		(connected) => {
			if (ended) {
				connected.destroy()
				return
			}
			socket = connected
			socket.on('error', () => undefined)
			socket.on('close', end)
			createInterface({ input: socket }).on('line', (line) => {
				for (const handler of lineHandlers) handler(line)
			})
			for (const line of queued.splice(0)) socket.write(`${line}\n`)
		},
		() => end(),
	)
	return {
		write: (line) => {
			if (socket) socket.write(`${line}\n`)
			else queued.push(line)
		},
		onLine: (handler) => {
			lineHandlers.push(handler)
		},
		onExit: (handler) => {
			exitHandlers.push(handler)
		},
		kill: () => {
			// Ends this connection; the helper itself stays up for the next session.
			ended = true
			socket?.destroy()
		},
	}
}
