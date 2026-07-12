import type { CollectionBeforeChangeHook } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'
import { APIError } from 'payload'

import { getDb } from '@/db/tx'
import { loadStockLayers } from '@/hooks/products/recompute'
import { consumeLayers } from '@/lib/fifo'
import {
  canTransition,
  LOCKED_STATUSES,
  ORDER_STATUS_LABELS,
  PACKAGING_CONSUMED_STATUSES,
  STOCK_OUT_STATUSES,
  type OrderStatus,
} from '@/lib/orderStatus'

type Item = {
  product: number | { id: number }
  quantity: number
  unitPrice: number
  returnedQty?: number
  unitCostSnapshot?: number
  packagingCostSnapshot?: number
  lineTotal?: number
}

type Payment = {
  amount: number
  type: 'advance' | 'shipping_advance' | 'cod_collection' | 'settlement' | 'refund'
}

const idOf = (v: number | { id: number }): number =>
  typeof v === 'object' && v !== null ? Number(v.id) : Number(v)

/** Compare the parts of a line that are frozen once confirmed. `returnedQty` is not one. */
const lineFingerprint = (items: Item[]) =>
  JSON.stringify(
    items.map((i) => [idOf(i.product), Number(i.quantity), Number(i.unitPrice)]),
  )

export const computeOrder: CollectionBeforeChangeHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  const previousStatus = originalDoc?.status as OrderStatus | undefined
  const status = (data.status ?? previousStatus ?? 'pending') as OrderStatus

  // --- 1. Order number, from a real Postgres sequence ---------------------------------
  // Not count()+1 and not MAX()+1 — both race, and two orders sharing a number is a
  // nightmare. nextval() is deliberately non-transactional, so a failed create burns a
  // number and you get gaps (BUNO-0007 then BUNO-0009). Gaps are harmless; duplicates
  // are not.
  if (operation === 'create' && !data.orderNumber) {
    const db = (await getDb(req)) as {
      execute: (q: unknown) => Promise<{ rows: Record<string, unknown>[] }>
    }
    const { rows } = await db.execute(sql`SELECT nextval('buno_order_seq')::int AS n`)
    data.orderNumber = `BUNO-${String(rows[0].n).padStart(4, '0')}`
  }

  // --- 2. Only legal moves --------------------------------------------------------------
  if (previousStatus && !canTransition(previousStatus, status)) {
    throw new APIError(
      `Cannot go from "${ORDER_STATUS_LABELS[previousStatus]}" to "${ORDER_STATUS_LABELS[status]}".`,
      400,
    )
  }

  // --- 3. Freeze the line items once stock has moved -------------------------------------
  // Editing items under a live stock reservation is how quantities and ledgers drift
  // apart. Revert the order to Pending (which puts the stock back) and then edit.
  if (previousStatus && LOCKED_STATUSES.includes(previousStatus) && data.items) {
    if (lineFingerprint(data.items) !== lineFingerprint(originalDoc.items ?? [])) {
      throw new APIError(
        'This order has already had stock deducted. Set it back to Pending before changing the items.',
        400,
      )
    }
  }

  const items: Item[] = data.items ?? []

  // --- 4. A full return means everything came back ---------------------------------------
  // The GOODS, that is. Not the packaging — see PACKAGING_CONSUMED_STATUSES.
  if (status === 'returned' && previousStatus !== 'returned') {
    for (const item of items) {
      if (!item.returnedQty) item.returnedQty = item.quantity
    }
  }

  // --- 5. Snapshot cost at CONFIRMED, not at creation --------------------------------------
  // This is the moment the units physically leave, so it is the moment their cost is fixed.
  //
  // The cost is taken by CONSUMING the product's FIFO queue: the units going out are the
  // oldest ones you still hold, and they cost what you actually paid for them. A sale that
  // spans two batches gets the blended figure (10 @ ৳100 + 2 @ ৳120 -> ৳103.33 a unit), so
  // one number per line still tells the truth about a multi-batch sale.
  //
  // Snapshotting at creation instead would go stale the moment a restock landed in
  // between. And because it IS a snapshot, restocking later at a different price never
  // rewrites the profit on orders you have already shipped — your history stays true.
  const enteringStockOut =
    STOCK_OUT_STATUSES.includes(status) &&
    (!previousStatus || !STOCK_OUT_STATUSES.includes(previousStatus))

  if (enteringStockOut) {
    // Group by product first. Two lines of the same product draw from ONE queue, and the
    // second must not re-consume the batches the first already took — otherwise both lines
    // would be costed at the oldest, cheapest price and COGS would come out too low.
    const linesByProduct = new Map<number, Item[]>()
    for (const line of items) {
      const productId = idOf(line.product)
      const group = linesByProduct.get(productId) ?? []
      group.push(line)
      linesByProduct.set(productId, group)
    }

    for (const [productId, lines] of linesByProduct) {
      const layers = await loadStockLayers(productId, req)
      const totalQty = lines.reduce((sum, l) => sum + Number(l.quantity ?? 0), 0)

      // Consumes the loaded copy, not the ledger — the real units leave in syncOrderStock,
      // which appends the movement that makes this permanent.
      const { unitCost } = consumeLayers(layers, totalQty)

      // The packaging preset is frozen at the same moment and for the same reason: raising a
      // product's packaging cost next month must not rewrite the profit on a parcel that has
      // already gone out of the door.
      const product = await req.payload.findByID({ collection: 'products', id: productId, req })
      const packagingCost = Number(product.packagingCost ?? 0)

      for (const line of lines) {
        line.unitCostSnapshot = unitCost
        line.packagingCostSnapshot = packagingCost
      }
    }
  } else if (originalDoc) {
    // Once taken, the snapshots are IMMUTABLE — carry them across every later save.
    //
    // Without this, any edit that rewrites the items array (recording a returnedQty, say)
    // arrives without the snapshots, silently nulls them, and COGS collapses to zero —
    // which inflates gross profit. Profit overstatement is the worst way to be wrong, and
    // it is completely invisible: the numbers still look plausible.
    //
    // Rows are matched by their array-row id where present (the admin UI preserves it),
    // falling back to product, each previous line consumed at most once.
    const carryOver = (current: Item[], previous: Item[]) => {
      const unused = [...previous]
      for (const line of current) {
        // A packaging cost of 0 is a real answer (some products ship in nothing), so the
        // test is "is it absent", not "is it falsy" — otherwise those lines would be
        // re-matched on every save.
        const needsCost = !line.unitCostSnapshot
        const needsPackaging = line.packagingCostSnapshot == null
        if (!needsCost && !needsPackaging) continue

        const rowId = (line as { id?: string }).id
        let matchIndex = rowId
          ? unused.findIndex((p) => (p as { id?: string }).id === rowId)
          : -1
        if (matchIndex === -1) {
          matchIndex = unused.findIndex((p) => idOf(p.product) === idOf(line.product))
        }
        if (matchIndex === -1) continue

        const [match] = unused.splice(matchIndex, 1)
        if (needsCost && match?.unitCostSnapshot != null) {
          line.unitCostSnapshot = match.unitCostSnapshot
        }
        if (needsPackaging && match?.packagingCostSnapshot != null) {
          line.packagingCostSnapshot = match.packagingCostSnapshot
        }
      }
    }

    carryOver(items, originalDoc.items ?? [])
  }

  // --- 6. Derived money. Recomputed from scratch every save, so it cannot drift. ----------
  let subtotal = 0
  let returnedValue = 0
  let goodsCost = 0
  let packagingTotal = 0

  for (const item of items) {
    const quantity = Number(item.quantity ?? 0)
    const returnedQty = Number(item.returnedQty ?? 0)
    const unitPrice = Number(item.unitPrice ?? 0)
    const unitCost = Number(item.unitCostSnapshot ?? 0)
    const packagingCost = Number(item.packagingCostSnapshot ?? 0)

    item.lineTotal = quantity * unitPrice
    subtotal += item.lineTotal
    returnedValue += returnedQty * unitPrice

    // Only the units the customer actually kept cost us anything — returned goods come
    // back into stock and are worth their cost again.
    goodsCost += (quantity - returnedQty) * unitCost

    // Packaging is charged on what SHIPPED, not on what was kept. You boxed three vases; one
    // coming back does not un-box the other two, and the box it came back in is ruined.
    packagingTotal += quantity * packagingCost
  }

  // Reverting a confirmed order to Pending puts the stock back on the shelf — so it puts the
  // packaging back in the pool too. Cancelled likewise: nothing was ever boxed.
  data.packagingTotal = PACKAGING_CONSUMED_STATUSES.includes(status) ? packagingTotal : 0

  const discount = Number(data.discount ?? 0)
  const deliveryCharge = Number(data.deliveryCharge ?? 0)

  // What the customer was billed.
  data.subtotal = subtotal
  data.total = subtotal - discount + deliveryCharge

  // What the sale actually came to, after anything sent back. A full return sold nothing,
  // so it is worth nothing — not even the delivery charge, which on an RTO the customer
  // never pays.
  data.netRevenue =
    status === 'returned' ? 0 : subtotal - returnedValue - discount + deliveryCharge

  // Goods kept, at what they really cost, plus every box that went out.
  //
  // NOT rounded. It used to be, and that was a slow leak: inventory is valued in exact
  // fractional paisa (FIFO spreads freight by value, so a landed cost of 100.25 is genuine),
  // while COGS was rounded to the whole paisa. The difference is the balance sheet's problem —
  // stock leaves inventory at the exact figure and arrives in COGS at the rounded one, so
  // every order left up to half a paisa unaccounted for. One order is invisible; a few hundred
  // in flight would push past the 1-paisa tolerance and the dashboard would start insisting the
  // books were broken when the only broken thing was the rounding.
  data.cogsTotal = goodsCost + data.packagingTotal
  data.grossProfit = data.netRevenue - data.cogsTotal

  // --- 7. Payments. A refund SUBTRACTS. ----------------------------------------------------
  // Summing refunds naively would *reduce* what the customer owes — backwards.
  const payments: Payment[] = data.payments ?? []
  data.amountPaid = payments.reduce(
    (sum, p) => sum + (p.type === 'refund' ? -Number(p.amount ?? 0) : Number(p.amount ?? 0)),
    0,
  )

  // What the customer owes is based on what they are actually KEEPING, not on what was
  // originally billed. If they paid for three vases and sent one back, they no longer owe
  // the full three — you owe them the difference.
  //
  // So this is measured against netRevenue, not total. A NEGATIVE amountDue means the
  // money is flowing the other way: it is a refund you owe. Measuring against `total`
  // would report "due: ৳0" on an over-paid order and hide the refund liability entirely,
  // which quietly overstates what the business is worth.
  data.amountDue = data.netRevenue - data.amountPaid

  // --- 8. Stamp the moment each state was reached ------------------------------------------
  // Real columns, because reporting keys off them. If revenue were "WHERE status =
  // 'delivered'", an order delivered in June and returned in July would retroactively
  // erase June's revenue — a closed month would change under you. Instead June revenue is
  // "deliveredAt in June" (immutable), and the return is a July event.
  const now = new Date().toISOString()
  const stamp = (field: string, when: OrderStatus) => {
    if (status === when && previousStatus !== when && !data[field]) data[field] = now
  }
  stamp('confirmedAt', 'confirmed')
  stamp('shippedAt', 'shipped')
  stamp('deliveredAt', 'delivered')
  stamp('returnedAt', 'returned')
  stamp('cancelledAt', 'cancelled')

  return data
}
