/**
 * Money is stored as an integer number of **paisa** (1 BDT = 100 paisa).
 *
 * Why not just store 1250.50 as a float? Because repeated addition of binary floats
 * drifts, and this system sums money constantly (COGS, margins, pool balances). Integers
 * never drift, so the books always reconcile to the paisa.
 *
 * Postgres note: Payload's `number` field maps to `numeric`, which is exact — so paisa
 * round-trip perfectly. But `SUM()` over `numeric` comes back from `pg` as a *string*,
 * so every raw-SQL aggregate must be coerced with Number().
 */

export const CURRENCY_SYMBOL = '৳'

/**
 * Parse a user-typed major-unit string ("1,250.50") into integer paisa (125050).
 * Returns null if the input isn't a valid amount.
 *
 * Deliberately parses the *string* rather than doing Math.round(Number(s) * 100):
 * Number('1.005') * 100 === 100.49999999999999, which rounds to 100 paisa, not 101.
 * Splitting on the decimal point sidesteps float arithmetic entirely.
 */
export const majorToMinor = (input: string): number | null => {
  const s = input.trim().replace(/,/g, '')
  if (s === '' || s === '-' || s === '.' || s === '-.') return null
  if (!/^-?\d*(\.\d{0,2})?$/.test(s)) return null

  const negative = s.startsWith('-')
  const unsigned = negative ? s.slice(1) : s
  const [whole = '', fraction = ''] = unsigned.split('.')

  const paisa = Number(whole || '0') * 100 + Number((fraction + '00').slice(0, 2))
  if (!Number.isSafeInteger(paisa)) return null

  return negative ? -paisa : paisa
}

/** 125050 -> "1250.50". The value an <input> shows while editing. */
export const minorToMajor = (paisa: number): string => {
  const negative = paisa < 0
  const abs = Math.abs(Math.trunc(paisa))
  const whole = Math.floor(abs / 100)
  const fraction = String(abs % 100).padStart(2, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}

/** 125050 -> "৳1,250.50". Display only — never round-trip this back into a field. */
export const formatBDT = (paisa: number | null | undefined): string => {
  if (typeof paisa !== 'number' || !Number.isFinite(paisa)) return '—'
  const negative = paisa < 0
  const abs = Math.abs(Math.trunc(paisa))
  const whole = Math.floor(abs / 100).toLocaleString('en-US')
  const fraction = String(abs % 100).padStart(2, '0')
  return `${negative ? '-' : ''}${CURRENCY_SYMBOL}${whole}.${fraction}`
}

/**
 * Coerce a Postgres numeric aggregate (which arrives as a string) to a number.
 * Use on every SUM()/aggregate result in dashboard queries.
 */
export const toPaisa = (value: unknown): number => {
  const n = typeof value === 'string' ? Number(value) : (value as number)
  return Number.isFinite(n) ? n : 0
}
