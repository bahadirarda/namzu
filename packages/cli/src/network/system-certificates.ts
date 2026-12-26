/**
 * Trust the certificate authorities this computer trusts, beside Node's own.
 *
 * A company network that inspects encrypted traffic signs it with an authority
 * of its own and installs that authority in the operating system's store, so
 * the browser connects and a Node process does not: it reads only the store it
 * ships with. Where the running Node can read the system store and change its
 * default list (22.19 and 24.5 on), this adds the system's authorities for
 * every connection this process makes afterwards. Where it cannot, nothing
 * changes.
 *
 * Node's own certificate options stay in force: `NODE_EXTRA_CA_CERTS` is part
 * of the default list and is kept, and a flag or variable that chooses a store
 * is left to say what it says. An authority passed to one connection still
 * replaces the default for that connection.
 *
 * This is per thread and per process: programs this one starts, and its worker
 * threads, keep their own defaults.
 */

import * as tls from 'node:tls'

export type SystemCertificates =
	/** This process added the system's authorities to its default list. */
	| 'added'
	/** Node was started with `--use-system-ca`, so it reads them itself. */
	| 'node-option'
	/** A Node certificate option chose another source; nothing was added. */
	| 'left-out'
	/** This Node cannot change its default list after it has started. */
	| 'unsupported'
	/** The system store could not be read; Node's own list is in use. */
	| 'unreadable'

export interface CertificateRuntime {
	readonly env: Readonly<Record<string, string | undefined>>
	readonly execArgv: readonly string[]
	readonly getCACertificates?: (type: 'default' | 'system') => string[]
	readonly setDefaultCACertificates?: (certificates: readonly string[]) => void
}

const thisProcess = (): CertificateRuntime => {
	// Absent before 22.15 and 22.19, whatever the type declarations say.
	const optional = tls as Partial<
		Pick<CertificateRuntime, 'getCACertificates' | 'setDefaultCACertificates'>
	>
	return {
		env: process.env,
		execArgv: process.execArgv,
		...(typeof optional.getCACertificates === 'function'
			? { getCACertificates: optional.getCACertificates }
			: {}),
		...(typeof optional.setDefaultCACertificates === 'function'
			? { setDefaultCACertificates: optional.setDefaultCACertificates }
			: {}),
	}
}

const OTHER_SOURCE = new Set([
	'--no-use-system-ca',
	'--use-bundled-ca',
	'--no-use-bundled-ca',
	'--use-openssl-ca',
	'--no-use-openssl-ca',
])

/** What the options and variables Node itself reads say about the system store. */
function chosenByNode(runtime: CertificateRuntime): 'node-option' | 'left-out' | undefined {
	const flags = [
		...(runtime.env.NODE_OPTIONS ?? '').split(/\s+/),
		// The command line is read after `NODE_OPTIONS`, so it wins.
		...runtime.execArgv,
	].map((flag) => flag.replaceAll('"', '').replaceAll('_', '-').split('=', 1)[0] ?? '')
	if (flags.some((flag) => flag !== '--no-use-system-ca' && OTHER_SOURCE.has(flag))) {
		return 'left-out'
	}
	const system = flags.filter((flag) => /^--(no-)?use-system-ca$/.test(flag)).at(-1)
	if (system !== undefined) return system === '--use-system-ca' ? 'node-option' : 'left-out'
	return runtime.env.NODE_USE_SYSTEM_CA === '0' ? 'left-out' : undefined
}

export function addSystemCertificates(runtime: CertificateRuntime): SystemCertificates {
	const chosen = chosenByNode(runtime)
	if (chosen) return chosen
	const { getCACertificates, setDefaultCACertificates } = runtime
	if (!getCACertificates || !setDefaultCACertificates) return 'unsupported'
	try {
		setDefaultCACertificates([...getCACertificates('default'), ...getCACertificates('system')])
		return 'added'
	} catch {
		return 'unreadable'
	}
}

let outcome: SystemCertificates | undefined

/** Once per process, before its first connection. */
export function trustSystemCertificates(): SystemCertificates {
	outcome ??= addSystemCertificates(thisProcess())
	return outcome
}

/** What `trustSystemCertificates` did in this process; undefined when it has not run. */
export function systemCertificates(): SystemCertificates | undefined {
	return outcome
}
