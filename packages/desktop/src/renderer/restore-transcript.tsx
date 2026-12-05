import type { TranscriptSnapshot } from '../shared/transcript-snapshot.js'
import './restore-skeleton.css'

/**
 * Stands in for a conversation that is being brought back after a start when the last messages
 * were kept: they are drawn as saved, read only, and the composer says the engine is connecting.
 * The engine's own history replaces all of it as soon as it is read.
 */
export function RestoreTranscript({ snapshot }: { snapshot: TranscriptSnapshot }) {
	return (
		<div className="restore-transcript" data-skeleton="restore-transcript" aria-live="polite">
			<output className="restore-transcript-note">Saved messages</output>
			<div className="restore-transcript-lane">
				{snapshot.messages.map((message, index) => (
					<p
						// A saved picture never reorders: the position is its identity.
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed list, never reordered
						key={index}
						className="restore-transcript-message"
						data-role={message.role}
					>
						{message.text}
					</p>
				))}
			</div>
			<div className="restore-skeleton-composer restore-transcript-composer" aria-disabled="true">
				<span>Connecting…</span>
			</div>
		</div>
	)
}
