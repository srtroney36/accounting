import type { PayloadRequest } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'
import { APIError } from 'payload'

import { getDb } from '@/db/tx'
import { layersValue, replayLayers, type Layer, type Movement } from '@/lib/fifo'

type Db = { execute: (q: unknown) => Promise<{ rows: Record<string, unknown>[] }> }

/**
 * Read one product's stock ledger, oldest first. This ORDER BY *is* the F in FIFO — it is
 * what decides which batch goes out of the door next, so it is not incidental.
 *
 * `id` breaks ties within a day: two movements dated the same day replay in the order they
 * were recorded, which keeps the replay deterministic.
 */
const readMovements = async (db: Db, productId: number): Promise<Movement[]> => {
  const { rows } = await db.execute(sql`
    SELECT type, quantity, unit_cost
    FROM stock_movements
    WHERE product_id = ${productId}
    ORDER BY date ASC, id ASC
  `)

  return rows.map((r) => ({
    quantity: Number(r.quantity),
    type: String(r.type),
    unitCost: Number(r.unit_cost ?? 0),
  }))
}

export type ProductStock = {
  /** Cost of a unit on hand: stockValue / stock. Derived — nothing is costed from it. */
  avgCost: number
  /** The FIFO queue: the batches still on the shelf, oldest first. */
  layers: Layer[]
  stock: number
  /** What those batches are actually worth. The inventory line on the balance sheet. */
  stockValue: number
}

/**
 * What the ledger SAYS a product's stock is — read-only, writes nothing.
 *
 * This is the truth that `products.currentStock` / `avgCost` / `stockValue` are merely a
 * cache of. Split out from the write path so it can be used to *check* the cache without
 * touching it (see /reconcile-stock) as well as to rebuild it.
 */
export const projectStock = async (
  productId: number,
  req: PayloadRequest,
): Promise<ProductStock> => {
  const db = (await getDb(req)) as Db
  const { layers, stock } = replayLayers(await readMovements(db, productId))
  const stockValue = layersValue(layers)

  return { avgCost: stock > 0 ? stockValue / stock : 0, layers, stock, stockValue }
}

/**
 * The FIFO cost layers a product is holding right now.
 *
 * Used to cost a sale that has NOT happened yet: the order hook consumes a copy of this
 * queue to work out what the units about to leave will actually cost (see computeOrder).
 */
export const loadStockLayers = async (
  productId: number,
  req: PayloadRequest,
): Promise<Layer[]> => (await projectStock(productId, req)).layers

/**
 * Rebuild a product's cached `currentStock`, `stockValue` and `avgCost` by REPLAYING its
 * stock movements through the FIFO engine.
 *
 * The movements ledger is the truth; these three columns are a cache of it. Replaying
 * rather than incrementally patching buys three things worth far more than the cost of
 * re-reading a few hundred rows:
 *
 *   1. It is idempotent. Run it ten times, get the same answer.
 *   2. It is self-healing. If a hook bug ever corrupts the cache, fixing the bug and
 *      re-saving converges it back to the truth. No manual repair.
 *   3. It makes edits and deletes trivially correct. You cannot un-consume a FIFO layer
 *      incrementally — the queue is lossy, and a batch that got emptied is simply gone,
 *      with nothing in the remaining state recording what it held. Replaying sidesteps
 *      the whole problem.
 *
 * `stockValue` is stored EXACTLY rather than left to be recovered as stock x avgCost.
 * avgCost is a division, and a queue of 3 units worth ৳1,000 has no exact per-unit cost —
 * multiplying the rounded average back out would not return ৳1,000. Inventory is a line on
 * the balance sheet, and the balance sheet has to add up, so the value is the stored figure
 * and the average is the derived one, not the other way round.
 */
export const recomputeProduct = async (
  productId: number,
  req: PayloadRequest,
): Promise<ProductStock> => {
  const db = (await getDb(req)) as Db

  // Serialise concurrent movements against the same product. Without this, two
  // simultaneous restocks could both read stock=0 and both write stock=10.
  await db.execute(sql`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`)

  const projected = await projectStock(productId, req)
  const { avgCost, stock, stockValue } = projected

  if (stock < 0) {
    // Also enforced by a CHECK constraint on the column — belt and braces. This throw
    // gives a readable message instead of a raw Postgres constraint violation, and
    // rolls the whole transaction back so nothing partially commits.
    throw new APIError(
      `Not enough stock. This change would leave product #${productId} at ${stock} units.`,
      400,
    )
  }

  await db.execute(sql`
    UPDATE products
    SET current_stock = ${stock}, avg_cost = ${avgCost}, stock_value = ${stockValue}
    WHERE id = ${productId}
  `)

  return projected
}

/** Products touched by a movement, before and after an edit. */
export const recomputeProducts = async (productIds: Iterable<number>, req: PayloadRequest) => {
  for (const id of new Set(productIds)) {
    if (Number.isFinite(id)) await recomputeProduct(id, req)
  }
}
