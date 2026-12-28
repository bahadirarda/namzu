/** Why a conversation asks for the person: an answer it waits on, or a reply not yet read. */
export type Attention = 'waiting' | 'unread'

/**
 * The conversation the attention key opens next: those waiting for an answer before those with an
 * unread reply, the newest first in each, going on from the one in front and round again. None when
 * nothing asks, or only the one in front does.
 */
export function nextNeedingAttention(
	rows: readonly { id: string; updatedAt: string }[],
	why: (id: string) => Attention | undefined,
	current: string,
): string | undefined {
	const asking = rows
		.flatMap((row) => {
			const reason = why(row.id)
			return reason ? [{ ...row, reason }] : []
		})
		.sort(
			(a, b) =>
				Number(a.reason === 'unread') - Number(b.reason === 'unread') ||
				b.updatedAt.localeCompare(a.updatedAt),
		)
	const next = asking[asking.findIndex((row) => row.id === current) + 1] ?? asking[0]
	return next && next.id !== current ? next.id : undefined
}
