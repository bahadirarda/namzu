/**
 * The desktop application's hidden box for a command's password.
 *
 * The application names the capability below at `initialize`. It is asked with
 * `namzu/secret/ask` `{ sessionId, requestId, prompt, program, command }` and answers
 * `{ answer }`, or nothing when the person declined; `namzu/secret/cancel`
 * `{ sessionId, requestId }` takes the box down when the program that asked has gone. The answer
 * is handed to the waiting program and to nothing else.
 */
import { randomUUID } from 'node:crypto'
import type { SecretRequest } from '../context/askpass.js'

export const SECRET_PROMPT_CAPABILITY = 'namzu/secret-prompt'
export const SECRET_ASK_METHOD = 'namzu/secret/ask'
export const SECRET_CANCEL_METHOD = 'namzu/secret/cancel'

export async function askSecretOfApp(
	askClient: (
		method: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
	) => Promise<unknown>,
	sessionId: string,
	request: SecretRequest,
	signal: AbortSignal,
): Promise<string | undefined> {
	if (signal.aborted) return undefined
	const requestId = randomUUID()
	const gone = () => {
		void askClient(SECRET_CANCEL_METHOD, { sessionId, requestId }).catch(() => {})
	}
	signal.addEventListener('abort', gone, { once: true })
	try {
		// The application never answers a box it was told to take down, so the wait ends here.
		const reply = await askClient(SECRET_ASK_METHOD, { sessionId, requestId, ...request }, signal)
		const answer = (reply as { answer?: unknown } | null)?.answer
		return typeof answer === 'string' ? answer : undefined
	} catch {
		return undefined
	} finally {
		signal.removeEventListener('abort', gone)
	}
}
