import type { Endpoint, PayloadRequest } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import { getDb } from '@/db/tx'
import { projectStock, recomputeProduct } from '@/hooks/products/recompute'

/**
 * Assert the invariant this whole system rests on:
 *
 *     product.currentStock === SUM(stockMovements.quantity)
 *     product.stockValue   === value of the FIFO batches the ledger leaves on the shelf
 *     product.avgCost      === stockValue / currentStock
 *
 * Those three columns are a CACHE of the stock ledger. Caches drift; that is what caches
 * do. This endpoint replays every product's movements, compares the answer to what is
 * cached, and reports — or repairs — any that disagree.
 *
 * If it ever reports drift, that is not a data problem to be quietly fixed. It means a
 * hook has a bug. The repair is the fire extinguisher, not the fire safety plan.
 *
 * It is also the FIFO BACKFILL. `stockValue` did not exist before FIFO, and products
 * costed under the old weighted average carry an `avgCost` that FIFO would not agree with.
 * Repairing rebuilds all three from the ledger — which never changed and never needed to,
 * because it only ever recorded what physically moved. Run it once after deploying, or the
 * dashboard will value that stock at zero and report the books as out of balance.
 *
 *   GET  /api/reconcile-stock  -> report drift, change nothing
 *   POST /api/reconcile-stock  -> repair drift
 */
const handler = async (req: PayloadRequest, repair: boolean) => {
  if (req.user?.role !== 'admin') {
    return Response.json({ error: 'Admins only.' }, { status: 403 })
  }

  // getDb falls back to the root client when there is no ambient transaction (as here),
  // and picks up the transactional one if this is ever called from inside a hook.
  const db = (await getDb(req)) as {
    execute: (q: unknown) => Promise<{ rows: Record<string, unknown>[] }>
  }

  const { rows } = await db.execute(sql`
    SELECT id, name, sku, current_stock, avg_cost, stock_value
    FROM products
    ORDER BY id ASC
  `)

  // Money is fractional paisa (freight is spread by value and deliberately not rounded),
  // so an exact !== would report drift on noise from the last bit of a float.
  const differs = (a: number, b: number) => Math.abs(a - b) >= 0.01

  const drifted: {
    id: number
    name: string
    sku: string
    cached: { stock: number; avgCost: number; stockValue: number }
    actual: { stock: number; avgCost: number; stockValue: number }
  }[] = []

  for (const row of rows) {
    const id = Number(row.id)
    const cached = {
      avgCost: Number(row.avg_cost ?? 0),
      stock: Number(row.current_stock ?? 0),
      stockValue: Number(row.stock_value ?? 0),
    }

    const projected = await projectStock(id, req)
    const actual = {
      avgCost: projected.avgCost,
      stock: projected.stock,
      stockValue: projected.stockValue,
    }

    if (
      cached.stock !== actual.stock ||
      differs(cached.avgCost, actual.avgCost) ||
      differs(cached.stockValue, actual.stockValue)
    ) {
      drifted.push({ actual, cached, id, name: String(row.name), sku: String(row.sku) })
    }
  }

  if (repair) {
    // recomputeProduct replays the ledger and writes all three columns back — the same
    // path every hook uses, so there is exactly one definition of "correct" in the system.
    for (const product of drifted) await recomputeProduct(product.id, req)
  }

  return Response.json({
    drifted: drifted.length,
    message:
      drifted.length === 0
        ? 'Every product matches its stock ledger.'
        : repair
          ? `Rebuilt ${drifted.length} product(s) from the ledger.`
          : `${drifted.length} product(s) disagree with the ledger. If this is not a fresh FIFO backfill, a hook has a bug.`,
    ok: drifted.length === 0,
    products: drifted,
    repaired: repair && drifted.length > 0,
  })
}

export const reconcileStockCheck: Endpoint = {
  handler: (req) => handler(req, false),
  method: 'get',
  path: '/reconcile-stock',
}

export const reconcileStockRepair: Endpoint = {
  handler: (req) => handler(req, true),
  method: 'post',
  path: '/reconcile-stock',
}
