/** Four square dots in two rows of two, lit in turn; still while the turn waits on the person. */
export function WorkMark({ state, className }: { state?: string; className?: string }) {
	return (
		<span
			className={className ? `working-mark ${className}` : 'working-mark'}
			data-state={state}
			aria-hidden="true"
		>
			<i />
			<i />
			<i />
			<i />
		</span>
	)
}
