/** A connector's tools on its page, and what the person chose for each. */

/** Always allow, ask before it, or blocked: a blocked tool is not offered to the model. */
export type ConnectorToolEffect = 'allow' | 'ask' | 'deny'

export interface ConnectorToolView {
	/** The server's own name for the tool. */
	name: string
	/** The server's title for it, or the name. */
	title: string
	/** From the server's own annotations; `other` when it gave none. */
	group: 'read' | 'write' | 'other'
	effect: ConnectorToolEffect
	/** It was always allowed and has changed since, so it is asked about. */
	changed?: true
	/** What an always allow is held to; sent back with the choice. */
	hash: string
}

export type ConnectorToolsView =
	| {
			state: 'ok'
			tools: ConnectorToolView[]
			/** Present when the server offers skills: whether the person has them on. */
			skills?: { on: boolean }
			/** Set when the saved choices could not be read. */
			problem?: string
			/** The connector is asked about before every use, so there is no always allow. */
			asksAlways?: true
	  }
	| { state: 'failed'; reason?: string }

/** The tools a choice is about, as the person saw them. */
export type ConnectorToolChoice = { name: string; hash: string }
