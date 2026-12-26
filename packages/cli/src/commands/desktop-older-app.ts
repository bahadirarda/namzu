import { SCHEDULE_CARD_CAPABILITY } from '../schedule/review-card.js'
import { TOOL_SERVERS_CAPABILITY } from './desktop-tool-servers.js'

/**
 * Whether the connected app is a Desktop from before it named `namzu/tool-servers`: it names the
 * schedule card and not that. Such an app can still be given a newer engine, and it cannot show or
 * answer what was added with that capability's generation. A client that names neither is not one.
 */
export function isOlderDesktop(offers: (capability: string) => boolean): boolean {
	return offers(SCHEDULE_CARD_CAPABILITY) && !offers(TOOL_SERVERS_CAPABILITY)
}
