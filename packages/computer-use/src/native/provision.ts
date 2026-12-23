import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The native helper (`namzu-native.exe`) as Namzu fetches it for the CLI on
 * Windows, so a person who installed only the command line gets the helper
 * (and with it the screen signal and the Escape stop) without setting a
 * variable. PowerShell stays only as the fallback.
 *
 * A build is named here by version, by the SHA-256 of the executable and by
 * the Authenticode signer it must carry. Nothing is downloaded for an
 * architecture with no entry: until a signed build is published and its
 * entry is filled in, {@link nativeHelperAsset} answers undefined and the
 * Windows adapter keeps the path it had.
 */
export interface NativeHelperAssetPin {
	/** The file name in the release, for example `namzu-native-x86_64-pc-windows-msvc.exe`. */
	readonly file: string
	readonly size: number
	readonly sha256: string
	/** The certificate subject the signature must carry, compared exactly. */
	readonly signer: string
}

export interface NativeHelperRelease {
	readonly version: string
	readonly tag: string
	readonly baseUrl: string
	readonly windows: { readonly x64?: NativeHelperAssetPin; readonly arm64?: NativeHelperAssetPin }
}

/** No signed build is published yet, so both architectures are empty. */
export const NATIVE_HELPER_RELEASE: NativeHelperRelease = {
	version: '0.0.0',
	tag: 'namzu-native-v0.0.0',
	baseUrl: 'https://github.com/bahadirarda/namzu/releases/download',
	windows: {},
}

const EXE_NAME = 'namzu-native.exe'

/** The pinned build for an architecture, or undefined when none is published. */
export function nativeHelperAsset(
	arch: string,
	release: NativeHelperRelease = NATIVE_HELPER_RELEASE,
): NativeHelperAssetPin | undefined {
	if (arch === 'x64' || arch === 'arm64') return release.windows[arch]
	return undefined
}

/** `<NAMZU_HOME>/computer-use/native-helper/<version>`, `NAMZU_HOME` defaulting to `~/.namzu`. */
export function defaultNativeHelperCacheDir(
	env: NodeJS.ProcessEnv = process.env,
	release: NativeHelperRelease = NATIVE_HELPER_RELEASE,
): string {
	const home =
		env.NAMZU_HOME && env.NAMZU_HOME.length > 0 ? env.NAMZU_HOME : join(homedir(), '.namzu')
	return join(home, 'computer-use', 'native-helper', release.version)
}

/** What the signature check reports for one file. */
export interface SignatureReport {
	/** `Valid` is the only status that passes. */
	readonly status: string
	readonly subject: string
}

export type VerifySignature = (path: string) => Promise<SignatureReport>

/** Asks Windows (`Get-AuthenticodeSignature`) for the file's signature; the path travels in the environment, never in script text. */
export const windowsSignatureCheck: VerifySignature = (path) =>
	new Promise((resolve, reject) => {
		const script =
			'$s = Get-AuthenticodeSignature -LiteralPath $env:NAMZU_CHECK_FILE; ' +
			"$subject = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '' }; " +
			'ConvertTo-Json -Compress @{ status = [string]$s.Status; subject = $subject }'
		execFile(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-Command', script],
			{
				env: { ...process.env, NAMZU_CHECK_FILE: path },
				timeout: 30_000,
				windowsHide: true,
			},
			(error, stdout) => {
				if (error) return reject(error)
				try {
					const parsed = JSON.parse(String(stdout)) as { status?: unknown; subject?: unknown }
					resolve({ status: String(parsed.status ?? ''), subject: String(parsed.subject ?? '') })
				} catch (parseError) {
					reject(parseError)
				}
			},
		)
	})

export interface ResolveNativeHelperOptions {
	readonly arch?: string
	readonly env?: NodeJS.ProcessEnv
	readonly cacheDir?: string
	/** Download the pinned build when it is not cached. Default true. */
	readonly download?: boolean
	readonly downloadTimeoutMs?: number
	/** Told once, in plain words, before the download. */
	readonly onDownload?: (notice: string) => void
	/** Stops the download when whoever asked for the helper gives up; the answer is then `none`. */
	readonly signal?: AbortSignal
	/** For tests. */
	readonly fetch?: typeof fetch
	/** For tests: another release than the shipped one. */
	readonly release?: NativeHelperRelease
	/** For tests; default {@link windowsSignatureCheck}. */
	readonly verifySignature?: VerifySignature
}

export type ResolvedNativeHelper =
	| { readonly kind: 'ready'; readonly path: string; readonly source: 'cache' | 'download' }
	| { readonly kind: 'none'; readonly reason: string }

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

/**
 * The managed helper: the pinned build from the cache, else downloaded, hash-
 * and signature-checked, and written. It never throws; `none` carries the
 * reason, and the caller keeps its PowerShell path. A file that fails a check
 * is not kept.
 */
export async function resolveManagedNativeHelper(
	options: ResolveNativeHelperOptions = {},
): Promise<ResolvedNativeHelper> {
	const release = options.release ?? NATIVE_HELPER_RELEASE
	const arch = options.arch ?? process.arch
	const asset = nativeHelperAsset(arch, release)
	if (!asset) {
		return { kind: 'none', reason: `no signed native helper is published for ${arch} yet` }
	}
	const verify = options.verifySignature ?? windowsSignatureCheck
	const dir = options.cacheDir ?? defaultNativeHelperCacheDir(options.env, release)
	const exe = join(dir, EXE_NAME)

	const cached = await readFile(exe).catch(() => undefined)
	if (cached && cached.length === asset.size && sha256(cached) === asset.sha256) {
		if (await signedAs(exe, asset, verify)) return { kind: 'ready', path: exe, source: 'cache' }
	}
	if (options.download === false) {
		return { kind: 'none', reason: `the native helper is not in ${dir} and downloading is off` }
	}

	if (options.signal?.aborted) return { kind: 'none', reason: 'the download was given up' }
	const url = `${release.baseUrl}/${release.tag}/${asset.file}`
	options.onDownload?.(
		`Namzu is downloading its Windows helper (${release.version}, about ${Math.max(1, Math.round(asset.size / 1_000_000))} MB) once. It is checked before it is used.`,
	)
	let content: Buffer
	try {
		const timeout = AbortSignal.timeout(options.downloadTimeoutMs ?? 120_000)
		const response = await (options.fetch ?? fetch)(url, {
			redirect: 'follow',
			signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
		})
		if (!response.ok) return { kind: 'none', reason: `${url} answered HTTP ${response.status}` }
		const announced = Number(response.headers.get('content-length'))
		if (Number.isFinite(announced) && announced > asset.size) {
			return {
				kind: 'none',
				reason: `${url} is larger than its pinned size; nothing was installed`,
			}
		}
		content = Buffer.from(await response.arrayBuffer())
	} catch (error) {
		return {
			kind: 'none',
			reason: `could not download ${url}: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
	if (content.length !== asset.size || sha256(content) !== asset.sha256) {
		return {
			kind: 'none',
			reason: `${url} did not match its pinned SHA-256; nothing was installed`,
		}
	}
	// Given up meanwhile: the signature check below starts a program.
	if (options.signal?.aborted) return { kind: 'none', reason: 'the start was given up' }
	await mkdir(dir, { recursive: true, mode: 0o700 })
	const temporary = join(dir, `${EXE_NAME}.${process.pid}.${Date.now()}.partial`)
	try {
		await writeFile(temporary, content, { mode: 0o755 })
		await chmod(temporary, 0o755)
		// The signature is read from the file as it will run, before it takes the final name.
		if (!(await signedAs(temporary, asset, verify))) {
			await rm(temporary, { force: true })
			return {
				kind: 'none',
				reason:
					'the downloaded helper is not signed by the expected publisher; nothing was installed',
			}
		}
		await rename(temporary, exe)
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => undefined)
		// Another Namzu process may have put the same build there first (a running exe cannot be replaced).
		const raced = await readFile(exe).catch(() => undefined)
		if (
			raced &&
			raced.length === asset.size &&
			sha256(raced) === asset.sha256 &&
			(await signedAs(exe, asset, verify))
		) {
			return { kind: 'ready', path: exe, source: 'cache' }
		}
		return {
			kind: 'none',
			reason: `the helper could not be written to ${dir}: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
	await stat(exe)
	return { kind: 'ready', path: exe, source: 'download' }
}

async function signedAs(
	path: string,
	asset: NativeHelperAssetPin,
	verify: VerifySignature,
): Promise<boolean> {
	try {
		const report = await verify(path)
		return report.status === 'Valid' && report.subject === asset.signer
	} catch {
		return false
	}
}
