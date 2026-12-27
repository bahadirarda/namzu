/**
 * How the answer to a question that did not stop the work reaches the model: as the person's
 * own message, the question quoted above what they answered. The desktop writes the same shape.
 */
export function asideAnswerMessage(
	answers: readonly { readonly title: string; readonly answer: string }[],
): string {
	return answers
		.map(({ title, answer }) => {
			const quoted = title
				.split('\n')
				.map((line) => `> ${line}`)
				.join('\n')
			return `${quoted}\n${answer}`
		})
		.join('\n\n')
}
