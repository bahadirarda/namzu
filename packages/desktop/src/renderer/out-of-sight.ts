import { createContext } from 'react'

/**
 * Whether what is inside was drawn out of sight, in a turn the browser has set aside: its texts are
 * measured when the turn is laid out, since measuring one sooner would lay the whole turn out.
 */
export const OutOfSightContext = createContext(false)
