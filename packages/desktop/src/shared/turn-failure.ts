import type { AcpTurnFailure } from '@namzu/sdk'

/**
 * The typed cause of a reply a model provider stopped, as the engine sends it with the ended turn
 * and as saved history carries it. An older engine sends none; the card then reads the sentence.
 */
export type TurnFailure = AcpTurnFailure

const TOKEN = /^[a-z0-9][a-z0-9_.-]{0,63}$/i

const token = (value: unknown): string | undefined =>
	typeof value === 'string' && TOKEN.test(value) ? value : undefined

const whole = (value: unknown, max: number): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max
		? value
		: undefined

/** Read across a process boundary: only the named fields, each in bounds. */
export function readTurnFailure(value: unknown): TurnFailure | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const source = value as Record<string, unknown>
	const code = token(source.code) as TurnFailure['code']
	const kind = token(source.kind) as TurnFailure['kind']
	const providerId = token(source.providerId)
	if (!code && !kind) return undefined
	const status = whole(source.status, 599)
	const retryAfterMs = whole(source.retryAfterMs, 32 * 24 * 60 * 60_000)
	return {
		...(code ? { code } : {}),
		...(kind ? { kind } : {}),
		...(providerId ? { providerId } : {}),
		...(status ? { status } : {}),
		...(source.cutOff === true ? { cutOff: true as const } : {}),
		retryable: source.retryable === true,
		...(retryAfterMs ? { retryAfterMs } : {}),
	}
}
