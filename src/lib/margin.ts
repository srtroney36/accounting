/**
 * The estimated margin on a product — a PLANNING figure, and nothing more.
 *
 * It answers "should I be selling this at all, at this price?" — not "what did I make on
 * order BUNO-0042?". Those are different questions with different sources, and this one is
 * deliberately the softer of the two: it blends a real cost (packaging), a real-if-you-have-
 * stock cost (FIFO), and a guess (transport).
 *
 * Nothing here is ever read back into an order. An order's cost of goods is built from what
 * actually happened — the FIFO layers the sale consumed, plus the packaging preset snapshotted
 * onto it when it shipped. If this function's output were added on top, the packaging would be
 * counted twice and gross profit would be understated by an amount nobody could trace.
 */

export type MarginInput = {
  salePrice?: number | null
  /** What you EXPECT to pay a supplier. Typed by hand, never derived. */
  costPrice?: number | null
  /** What a unit on hand actually costs, from the FIFO queue. Derived, never typed. */
  avgCost?: number | null
  /** Real, and really charged — see Products.packagingCost. */
  packagingCost?: number | null
  /** A guess. The real transport cost is the courier fee on each order. */
  estTransportCost?: number | null
}

const num = (v: number | null | undefined): number => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

/**
 * The cost to plan against. Prefer what stock ACTUALLY cost — the real FIFO value of what is
 * on hand beats anybody's estimate of it. Fall back to the typed expected cost only when there
 * is no stock to measure, which is the one case where the estimate is all there is: a product
 * you have not restocked yet.
 */
export const effectiveUnitCost = (p: MarginInput): number => {
  const actual = num(p.avgCost)
  return actual > 0 ? actual : num(p.costPrice)
}

/** Sale price less what the unit, its box and its trip cost. In paisa. */
export const estimatedMargin = (p: MarginInput): number =>
  num(p.salePrice) - effectiveUnitCost(p) - num(p.packagingCost) - num(p.estTransportCost)

/** The same, as a percentage of the sale price, to one decimal place. */
export const estimatedMarginPct = (p: MarginInput): number => {
  const salePrice = num(p.salePrice)
  if (salePrice <= 0) return 0
  return Math.round((estimatedMargin(p) / salePrice) * 1000) / 10
}
