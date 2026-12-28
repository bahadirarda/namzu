/** Where a space goes between two stretches of spoken or typed words. */

/** Scripts that put no space between words, with their punctuation. */
const UNSPACED =
	/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\uff00-\uff60]/u

/** Whether a space goes between two stretches, judged by the characters that meet. */
export function spaced(before: string, after: string): boolean {
	const left = [...before.slice(-2)].at(-1)
	const right = [...after.slice(0, 2)][0]
	if (!left || !right || /\s/u.test(left) || /\s/u.test(right)) return false
	// An opening mark keeps what follows it, a closing one what precedes it.
	if (/[\p{Ps}\p{Pi}]/u.test(left) || /(?:^|\s)["']$/u.test(before)) return false
	if (/^(?:[\p{Pe}\p{Pf}.,;:!?…。、，！？：；]|["'](?:$|[\s\p{P}]))/u.test(after)) return false
	return !(UNSPACED.test(left) && UNSPACED.test(right))
}
