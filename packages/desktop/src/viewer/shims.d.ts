declare module 'mammoth/mammoth.browser.js' {
	export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>
}
declare module 'pdfjs-dist/build/pdf.min.mjs' {
	export * from 'pdfjs-dist'
}
declare module 'pdfjs-dist/build/pdf.worker.min.mjs' {
	export const WorkerMessageHandler: unknown
}
