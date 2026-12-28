import { truncateBrandName } from '@namzu/sdk/brand/text'
import { readBrand } from './brand.js'

/** Same two-row lettering as the operator CLI; no renderer dependency on the CLI. */
const lettering = '█▄ █ ▄▀█ █▀▄▀█ ▀█ █ █\n█ ▀█ █▀█ █ ▀ █ █▄ █▄█'
const initial = lettering
	.split('\n')
	.map((row) => row.slice(0, 4))
	.join('\n')

/** The first letter of the canonical wordmark, for compact identity slots. A pack's small logo takes its place. */
export function WordmarkInitial({
	brand = readBrand(),
}: { brand?: ReturnType<typeof readBrand> } = {}) {
	if (brand?.logo)
		return <img className="brand-mark-image" src={brand.logo.dataUrl} alt={brand.productName} />
	if (brand)
		return (
			<pre
				className="namzu-wordmark initial"
				role="img"
				aria-label={brand.productName}
				tabIndex={-1}
			>
				{(Array.from(brand.productName)[0] ?? '').toUpperCase()}
			</pre>
		)
	return (
		<pre className="namzu-wordmark initial" role="img" aria-label="Namzu" tabIndex={-1}>
			{initial}
		</pre>
	)
}

/**
 * The product name where the app writes it large. A brand pack changes only the words: its name is set in
 * the same class as the Namzu lettering, so size, weight and colour are Namzu's. A pack's own image is used
 * only when the pack marks it as the full wordmark.
 */
export function Wordmark({ hero = false }: { hero?: boolean }) {
	const brand = readBrand()
	if (brand?.wordmark)
		return (
			<img
				className={`brand-wordmark-image${hero ? ' hero' : ''}`}
				src={brand.wordmark.dataUrl}
				alt={brand.productName}
				title={brand.productName}
			/>
		)
	if (brand)
		return (
			<pre
				className={`namzu-wordmark${hero ? ' hero' : ''}`}
				role="img"
				aria-label={brand.productName}
				title={brand.productName}
				tabIndex={-1}
			>
				{truncateBrandName(brand.productName, hero ? 24 : 16)}
			</pre>
		)
	return (
		<pre
			className={`namzu-wordmark${hero ? ' hero' : ''}`}
			role="img"
			aria-label="Namzu"
			tabIndex={-1}
		>
			{lettering}
		</pre>
	)
}

/** The name in the sidebar's top-left: the brand's image or text, cut to fit, the full name in a tooltip. */
export function SidebarWordmark() {
	const brand = readBrand()
	const name = brand?.productName ?? 'Namzu'
	if (brand?.wordmark)
		return (
			<img
				className="sidebar-wordmark-image"
				src={brand.wordmark.dataUrl}
				alt={name}
				title={name}
				data-sidebar-wordmark
			/>
		)
	return (
		<span
			className={`sidebar-wordmark${brand ? ' sidebar-wordmark-branded' : ''}`}
			data-sidebar-wordmark
			title={brand ? name : undefined}
		>
			{brand ? truncateBrandName(name, 18) : 'Namzu'}
		</span>
	)
}
