import { run } from './common.js'
import { main } from './slides.js'

await run(() => main(process.argv.slice(2)))
