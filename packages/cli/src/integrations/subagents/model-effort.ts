import type { LLMProvider } from '@namzu/sdk'

/**
 * Some drivers populate exact model reasoning profiles from their catalogue. The effort was
 * already chosen, so a listing that does not answer does not stop the run; only the caller's
 * own abort does.
 */
export async function prepareDelegatedEffort(
	provider: LLMProvider,
	model: string,
	signal?: AbortSignal,
): Promise<void> {
	if (
		(provider.reasoningEffortLevelsFor?.(model) ?? provider.effortLevelsFor?.(model)) !== undefined
	)
		return
	if (!provider.listModels) return
	const deadline = AbortSignal.timeout(3000)
	const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline
	try {
		await provider.listModels(bounded)
	} catch {
		// Late, refused or offline: the driver sends the effort as it was chosen.
	}
	signal?.throwIfAborted()
}
