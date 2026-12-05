import { type SessionId, isEntityId } from '@namzu/sdk'

/** The shape of a whole conversation id, in either case. */
export const FULL_CONVERSATION_ID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const NIL_UUID = '00000000-0000-0000-0000-000000000000'

/** Parse an explicit conversation address before looking up its files. */
export function parseConversationId(value: string): SessionId {
	const id = value.toLowerCase()
	if (isEntityId(id, 'session')) return id
	if (id === NIL_UUID) throw new Error(`Conversation not found: ${id}.`)
	throw new Error(`${JSON.stringify(value)} is not a conversation ID. Use the full UUID.`)
}
