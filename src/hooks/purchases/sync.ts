import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeChangeHook,
} from 'payload'

import { recomputeProducts } from '@/hooks/products/recompute'

type Line = {
  product: number | { id: number }
  quantity: number
  unitCost: number
  landedUnitCost?: number
  lineTotal?: number
}

const idOf = (v: number | { id: number }): number =>
  typeof v === 'object' && v !== null ? Number(v.id) : Number(v)

/**
 * Spread freight/transport across the lines, by value, into a LANDED unit cost.
 *
 * If you pay ৳10,000 for vases and ৳1,000 to truck them from the supplier, those vases
 * cost you ৳11,000 — not ৳10,000. This landed figure is the price the FIFO batch carries,
 * so it is what a later sale of these units gets costed at. Recording the freight only as
 * a separate expense would leave the batch understating what the stock really cost, which
 * then overstates margin on every single sale of it. And because cost is snapshotted onto
 * the order at sale time, that error is permanent: it never washes out.
 *
 * Allocated by line value (not by unit count) so a ৳5,000 lamp absorbs more freight than
 * a ৳50 candle. Kept as fractional paisa — the costing fields tolerate fractions precisely
 * so this allocation doesn't have to round, and rounding here would leak paisa on every
 * restock.
 */
export const computeLandedCosts: CollectionBeforeChangeHook = ({ data }) => {
  const lines: Line[] = data.lines ?? []
  const additional = Number(data.additionalCosts ?? 0)

  const totalLineValue = lines.reduce(
    (sum, l) => sum + Number(l.quantity ?? 0) * Number(l.unitCost ?? 0),
    0,
  )

  data.lines = lines.map((line) => {
    const quantity = Number(line.quantity ?? 0)
    const unitCost = Number(line.unitCost ?? 0)
    const lineValue = quantity * unitCost

    const share = totalLineValue > 0 ? (additional * lineValue) / totalLineValue : 0
    const landedUnitCost = quantity > 0 ? unitCost + share / quantity : unitCost

    return { ...line, landedUnitCost, lineTotal: lineValue }
  })

  data.total = totalLineValue + additional
  return data
}

/**
 * Mirror the purchase into the two ledgers: units into `stock-movements`, cash into
 * `transactions`.
 *
 * Movements for a purchase are deleted and rebuilt on every save rather than
 * delta-adjusted. That is safe here — and only here — because the FIFO batches, stock and
 * value are all REPLAYED from the full movement history (see recomputeProduct) rather than
 * incrementally patched. Nothing is lost by rewriting rows whose date does not change. A
 * purchase is a document, not an event stream: it describes one delivery that either
 * happened as recorded, or was recorded wrong and needs correcting.
 *
 * Every write passes `req`, so all of it — purchase, movements, cash row — commits or
 * rolls back as one.
 */
export const syncPurchase: CollectionAfterChangeHook = async ({ doc, req }) => {
  const { payload } = req
  const lines: Line[] = doc.lines ?? []

  // Products whose stock is affected: the ones on the bill now, plus any that were on it
  // before and have since been removed (their movements are about to disappear).
  const previous = await payload.find({
    collection: 'stock-movements',
    where: { sourceType: { equals: 'purchase' }, sourceId: { equals: doc.id } },
    limit: 0,
    pagination: false,
    req,
  })

  const touched = new Set<number>()
  for (const m of previous.docs) touched.add(idOf(m.product as number | { id: number }))
  for (const l of lines) touched.add(idOf(l.product))

  await payload.delete({
    collection: 'stock-movements',
    where: { sourceType: { equals: 'purchase' }, sourceId: { equals: doc.id } },
    req,
  })

  for (const line of lines) {
    const quantity = Number(line.quantity ?? 0)
    if (quantity <= 0) continue

    await payload.create({
      collection: 'stock-movements',
      data: {
        date: doc.date,
        product: idOf(line.product),
        type: 'purchase',
        quantity,
        // Landed, not invoiced — see computeLandedCosts.
        unitCost: Number(line.landedUnitCost ?? line.unitCost ?? 0),
        sourceType: 'purchase',
        sourceId: doc.id,
        note: `Restock from purchase #${doc.id}`,
      },
      req,
    })
  }

  // The movement hooks already recomputed each product, but do it once more for any
  // product that lost its last line (it has no movements left to trigger a recompute).
  await recomputeProducts(touched, req)

  // --- cash ---
  // A restock is NOT an expense. It is cash turning into inventory you still own — the
  // category keeps it out of the P&L while still reducing cash on hand.
  //
  // Packaging never comes through here: it is not stocked, and buying it is a single
  // `packaging_purchase` transaction that tops up the pool (see lib/accounting.ts).
  const key = `purchase:${doc.id}`
  const existing = await payload.find({
    collection: 'transactions',
    where: { idempotencyKey: { equals: key } },
    limit: 1,
    req,
  })

  const cash = {
    date: doc.date,
    direction: 'out' as const,
    amount: Math.round(Number(doc.total ?? 0)),
    category: 'inventory_purchase' as const,
    paymentMethod: doc.paymentMethod,
    description: `Purchase #${doc.id}`,
    sourceType: 'purchase',
    sourceId: doc.id,
    idempotencyKey: key,
    autoGenerated: true,
  }

  const current = existing.docs[0]
  if (!current) {
    if (cash.amount > 0) await payload.create({ collection: 'transactions', data: cash, req })
  } else if (
    current.amount !== cash.amount ||
    current.category !== cash.category ||
    current.date !== cash.date
  ) {
    await payload.update({ collection: 'transactions', id: current.id, data: cash, req })
  }

  return doc
}

export const removePurchase: CollectionAfterDeleteHook = async ({ doc, id, req }) => {
  const { payload } = req

  const touched = new Set<number>(
    ((doc.lines ?? []) as Line[]).map((l) => idOf(l.product)),
  )

  await payload.delete({
    collection: 'stock-movements',
    where: { sourceType: { equals: 'purchase' }, sourceId: { equals: id } },
    req,
  })
  await payload.delete({
    collection: 'transactions',
    where: { idempotencyKey: { equals: `purchase:${id}` } },
    req,
  })

  await recomputeProducts(touched, req)
  return doc
}
