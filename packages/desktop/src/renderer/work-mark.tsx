/** Four square dots in two rows of two, lit in turn; still while the turn waits on the person. */
export function WorkMark({
	state,
	className,
	onClosed,
}: {
	state?: string
	className?: string
	/** The mark's own animation ended: the closing of its room, on a line that stopped working. */
	onClosed?: () => void
}) {
	return (
		<span
			className={className ? `working-mark ${className}` : 'working-mark'}
			data-state={state}
			aria-hidden="true"
			// The dots' own animations bubble here too, and never end.
			onAnimationEnd={onClosed && ((event) => event.target === event.currentTarget && onClosed())}
		>
			<i />
			<i />
			<i />
			<i />
		</span>
	)
}
