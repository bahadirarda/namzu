/** Another program's tool servers, as Namzu writes them; what holds a secret is named and left out. */

import type { McpServerSpec } from '../mcp/servers.js'
import {
	MCP_HEADER_REFERENCE,
	MCP_NAME_RULE,
	addressWithoutSecrets,
	checkUserMcpServerInput,
	isUserMcpName,
} from '../mcp/user-config.js'
import {
	ENV_REFERENCE,
	VALUE_IN_FILE,
	argumentHoldsSecret,
	holdsSecret,
	plainSettingValue,
} from './secrets.js'
import type { SetupLeftOut } from './types.js'

export type ServerDialect = 'claude' | 'codex'

export type ConvertedServer =
	| { readonly spec: McpServerSpec; readonly leftOut: readonly SetupLeftOut[] }
	| { readonly leftOut: readonly SetupLeftOut[]; readonly spec?: undefined }

const isMapping = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)

const words = (value: unknown): string[] | undefined =>
	Array.isArray(value) && value.every((item) => typeof item === 'string')
		? (value as string[])
		: undefined

export function convertServer(name: string, raw: unknown, dialect: ServerDialect): ConvertedServer {
	const whole = (reason: string): ConvertedServer => ({ leftOut: [{ name, reason }] })
	if (!isUserMcpName(name)) return whole(MCP_NAME_RULE)
	if (!isMapping(raw)) return whole('its entry cannot be read')
	if (raw.enabled === false || raw.disabled === true) return whole('it is turned off there')
	const leftOut: SetupLeftOut[] = []
	const omit = (setting: string, reason = VALUE_IN_FILE) =>
		leftOut.push({ name: `${name}: ${setting}`, reason })

	const env: Record<string, string> = {}
	const inherit = new Set<string>(words(raw.env_vars) ?? [])
	if (isMapping(raw.env))
		for (const [key, value] of Object.entries(raw.env)) {
			const text = typeof value === 'string' ? value : String(value)
			const reference = ENV_REFERENCE.exec(text)?.[1]
			if (reference === key) inherit.add(key)
			else if (reference !== undefined) env[key] = text
			else if (plainSettingValue(key, text)) env[key] = text
			else omit(key)
		}

	if (typeof raw.url === 'string' && raw.url.trim() !== '') {
		const url = raw.url.trim()
		if (raw.type === 'sse') return whole('it uses the older event stream transport')
		if (url.includes('${')) return whole('its address uses a variable Namzu does not fill in')
		if (addressWithoutSecrets(url) !== url || holdsSecret(url))
			return whole('its address holds a key or token')
		const headers: Record<string, string> = {}
		const written = dialect === 'codex' ? raw.http_headers : raw.headers
		if (isMapping(written))
			for (const [header, value] of Object.entries(written)) {
				if (typeof value === 'string' && MCP_HEADER_REFERENCE.test(value)) headers[header] = value
				else omit(header)
			}
		if (isMapping(raw.env_http_headers))
			for (const [header, variable] of Object.entries(raw.env_http_headers))
				if (typeof variable === 'string') headers[header] = `\${${variable}}`
		if (typeof raw.bearer_token_env_var === 'string')
			headers.Authorization = `Bearer \${${raw.bearer_token_env_var}}`
		if (raw.bearer_token !== undefined) omit('bearer_token')
		try {
			checkUserMcpServerInput({ url, ...(Object.keys(headers).length > 0 ? { headers } : {}) })
		} catch (error) {
			return whole(error instanceof Error ? error.message : 'it cannot be used')
		}
		return {
			spec: { url, ...(Object.keys(headers).length > 0 ? { headers } : {}), ...limits(raw) },
			leftOut,
		}
	}

	if (typeof raw.command !== 'string' || raw.command.trim() === '')
		return whole('it names neither a command nor an address')
	const command = raw.command.trim()
	const args = raw.args === undefined ? [] : words(raw.args)
	if (!args) return whole('its arguments cannot be read')
	if (command.includes('${') || args.some((arg) => arg.includes('${')))
		return whole('its command uses a variable Namzu does not fill in')
	if (argumentHoldsSecret([command, ...args])) return whole('its command holds a key or token')
	return {
		spec: {
			command,
			...(args.length > 0 ? { args } : {}),
			...(Object.keys(env).length > 0 ? { env } : {}),
			...(inherit.size > 0 ? { inheritEnv: [...inherit] } : {}),
			...(typeof raw.cwd === 'string' ? { cwd: raw.cwd } : {}),
			...limits(raw),
		},
		leftOut,
	}
}

/** The tools a server may offer and how long it gets, where the entry says. */
function limits(raw: Record<string, unknown>): Partial<McpServerSpec> {
	const allow = words(raw.enabled_tools)
	const deny = words(raw.disabled_tools)
	const startup =
		typeof raw.startup_timeout_ms === 'number'
			? raw.startup_timeout_ms
			: typeof raw.startup_timeout_sec === 'number'
				? raw.startup_timeout_sec * 1000
				: undefined
	return {
		...(allow ? { allow } : {}),
		...(deny ? { deny } : {}),
		...(startup !== undefined && startup > 0 ? { connectTimeoutMs: startup } : {}),
	}
}
