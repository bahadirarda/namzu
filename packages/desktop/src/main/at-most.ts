/** Waits for `work`, but no longer than `ms`: its failure is thrown, its result is not read. */
export async function atMost(work: Promise<unknown>, ms: number): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined
	const late = new Promise<void>((resolve) => {
		timer = setTimeout(resolve, ms)
		timer.unref?.()
	})
	try {
		await Promise.race([work, late])
	} finally {
		clearTimeout(timer)
	}
}
