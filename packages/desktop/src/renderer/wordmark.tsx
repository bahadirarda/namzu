import { truncateBrandName } from '@namzu/sdk/brand/text'
import { readBrand } from './brand.js'

/** Same two-row lettering as the operator CLI; no renderer dependency on the CLI. */
const lettering = '█▄ █ ▄▀█ █▀▄▀█ ▀█ █ █\n█ ▀█ █▀█ █ ▀ █ █▄ █▄█'
const initial = lettering
	.split('\n')
	.map((row) => row.slice(0, 4))
	.join('\n')

/** The first letter of the canonical wordmark, for compact identity slots. */
export function WordmarkInitial() {
	const brand = readBrand()
	if (brand?.logo)
		return <img className="brand-mark-image" src={brand.logo.dataUrl} alt={brand.productName} />
	if (brand)
		return (
			<span className="brand-mark-initial" role="img" aria-label={brand.productName}>
				{(Array.from(brand.productName)[0] ?? '').toUpperCase()}
			</span>
		)
	return (
		<pre className="namzu-wordmark initial" role="img" aria-label="Namzu">
			{initial}
		</pre>
	)
}

export function Wordmark({ hero = false }: { hero?: boolean }) {
	const brand = readBrand()
	if (brand?.wordmark || brand?.logo) {
		const image = brand.wordmark ?? brand.logo
		return (
			<img
				className={`brand-wordmark-image${hero ? ' hero' : ''}`}
				src={image?.dataUrl}
				alt={brand.productName}
				title={brand.productName}
			/>
		)
	}
	if (brand)
		return (
			<span
				className={`brand-wordmark-text${hero ? ' hero' : ''}`}
				role="img"
				aria-label={brand.productName}
				title={brand.productName}
			>
				{truncateBrandName(brand.productName, hero ? 24 : 16)}
			</span>
		)
	return (
		<pre className={`namzu-wordmark${hero ? ' hero' : ''}`} role="img" aria-label="Namzu">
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
