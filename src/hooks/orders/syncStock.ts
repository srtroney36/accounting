import type { CollectionAfterChangeHook, CollectionAfterDeleteHook } from 'payload'

import { recomputeProducts } from '@/hooks/products/recompute'
import { STOCK_OUT_STATUSES, type OrderStatus } from '@/lib/orderStatus'

type Line = {
  product: number | { id: number }
  quantity: number
  returnedQty?: number
  unitCostSnapshot?: number
}

const idOf = (v: number | { id: number }): number =>
  typeof v === 'object' && v !== null ? Number(v.id) : Number(v)

/**
 * Keep the stock ledger in step with the order — by DELTA, not by rewriting.
 *
 * On every save: work out the net stock effect this order *should* have, compare it to
 * what its movements *already* add up to, and append a single movement for the
 * difference. Never delete, never edit.
 *
 * Why this shape:
 *
 *   • Idempotent by construction. Save the order ten times and the second pass computes
 *     delta = 0 and writes nothing. No dedupe keys, no "did I already do this?" flag.
 *   • Append-only, so a reversal is dated when the reversal actually happened. A return
 *     in July lands in July — it does not reach back and rewrite June's COGS.
 *   • Self-healing. If a bug ever skews the stock, fixing the bug and re-saving the order
 *     converges it back to the truth.
 *   • Partial returns need no special case. `desired = −(qty − returnedQty)` — the
 *     customer keeping 2 of 3 vases just changes the arithmetic.
 *
 * One code path covers confirm, un-confirm, cancel, ship, deliver, partial return and
 * full return.
 *
 * PACKAGING IS NOT HERE, deliberately. It has no stock and no ledger: a product's packaging
 * cost is a preset that the order charges against a single money pool when it ships (see
 * compute.ts). Boxes and tape used to move through this ledger, which meant a returned order
 * credited the box back into stock — as if a taped-up parcel that had been to Chittagong and
 * back were a fresh box again.
 */
export const syncOrderStock: CollectionAfterChangeHook = async ({ doc, req }) => {
  const { payload } = req
  const status = doc.status as OrderStatus

  // --- what SHOULD this order have taken out of stock? ---
  const desired = new Map<number, number>()

  if (STOCK_OUT_STATUSES.includes(status)) {
    for (const line of (doc.items ?? []) as Line[]) {
      const productId = idOf(line.product)
      const net = -(Number(line.quantity ?? 0) - Number(line.returnedQty ?? 0))
      desired.set(productId, (desired.get(productId) ?? 0) + net)
    }
  }
  // preorder | pending | cancelled | returned → desired is 0 for everything: no stock is
  // out, either because it never left or because it all came back.

  // --- what has it ACTUALLY taken out? Ask the ledger, not a cached field. ---
  const existing = await payload.find({
    collection: 'stock-movements',
    where: { sourceType: { equals: 'order' }, sourceId: { equals: doc.id } },
    limit: 0,
    pagination: false,
    req,
  })

  const actual = new Map<number, number>()
  const costByProduct = new Map<number, number>()
  for (const m of existing.docs) {
    const productId = idOf(m.product as number | { id: number })
    actual.set(productId, (actual.get(productId) ?? 0) + Number(m.quantity))
    if (m.unitCost) costByProduct.set(productId, Number(m.unitCost))
  }

  // --- append one movement per product that has drifted ---
  const allLines: Line[] = doc.items ?? []
  const touched = new Set<number>([...desired.keys(), ...actual.keys()])

  for (const productId of touched) {
    const delta = (desired.get(productId) ?? 0) - (actual.get(productId) ?? 0)
    if (delta === 0) continue

    // A reversal must carry the ORIGINAL snapshot cost, not the product's current average.
    // If a restock moved the average between the sale and the return, using today's
    // average would mean the return credits back a different amount than the sale
    // debited, and COGS would not net to zero.
    const line = allLines.find((l) => idOf(l.product) === productId)
    const unitCost = Number(
      line?.unitCostSnapshot ?? costByProduct.get(productId) ?? 0,
    )

    await payload.create({
      collection: 'stock-movements',
      data: {
        date: new Date().toISOString(),
        product: productId,
        type: delta < 0 ? 'sale' : 'return_in',
        quantity: delta, // SIGNED, so SUM(quantity) is always currentStock
        unitCost,
        sourceType: 'order',
        sourceId: doc.id,
        note: `Order ${doc.orderNumber} → ${status}`,
      },
      req,
    })
  }

  return doc
}

export const removeOrderStock: CollectionAfterDeleteHook = async ({ doc, id, req }) => {
  const { payload } = req

  const existing = await payload.find({
    collection: 'stock-movements',
    where: { sourceType: { equals: 'order' }, sourceId: { equals: id } },
    limit: 0,
    pagination: false,
    req,
  })
  const touched = existing.docs.map((m) => idOf(m.product as number | { id: number }))

  await payload.delete({
    collection: 'stock-movements',
    where: { sourceType: { equals: 'order' }, sourceId: { equals: id } },
    req,
  })
  await payload.delete({
    collection: 'transactions',
    where: { sourceType: { equals: 'order' }, sourceId: { equals: id } },
    req,
  })

  await recomputeProducts(touched, req)
  return doc
}
