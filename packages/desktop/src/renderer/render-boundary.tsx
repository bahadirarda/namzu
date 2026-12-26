import { Component, type ReactNode } from 'react'
import { Button } from './ui/button.js'

interface RenderBoundaryProps {
	children: ReactNode
	/** What could not be shown, in one line. */
	title: string
	/** Names what the children show: another value draws them again. */
	resetKey?: string
}

/** A part that cannot be drawn says so in its own place; the rest of the window goes on. */
export class RenderBoundary extends Component<
	RenderBoundaryProps,
	{ failed: boolean; resetKey: string | undefined }
> {
	override state = { failed: false, resetKey: this.props.resetKey }

	static getDerivedStateFromError() {
		return { failed: true }
	}

	static getDerivedStateFromProps(
		props: RenderBoundaryProps,
		state: { resetKey: string | undefined },
	) {
		return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey }
	}

	override render() {
		if (!this.state.failed) return this.props.children
		return (
			<div className="render-failed" role="alert">
				<p>{this.props.title}</p>
				<Button variant="outline" size="sm" onClick={() => this.setState({ failed: false })}>
					Try again
				</Button>
			</div>
		)
	}
}
