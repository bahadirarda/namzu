/** The fold's chevron: a thin glyph 6 wide and 8 high that points right when closed and down when open. */
export function FoldChevron() {
	return (
		<svg
			className="fold-chevron"
			viewBox="0 0 6 8"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.25"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M1.25 1 4.75 4 1.25 7" />
		</svg>
	)
}
