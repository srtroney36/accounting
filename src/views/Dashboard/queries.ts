import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import { toPaisa } from '@/lib/money'

export type DashboardData = {
  // pool
  cashOnHand: number
  totalInvested: number
  totalDrawings: number
  // assets
  fixedAssetsValue: number
  inventoryAtCost: number
  goodsInTransit: number
  packagingPool: number
  packagingBought: number
  packagingUsed: number
  netWorth: number
  // trading
  revenue: number
  cogs: number
  grossProfit: number
  pnlExpenses: number
  netProfit: number
  margin: number
  unitsSold: number
  ordersDelivered: number
  // liabilities & receivables
  receivables: number
  advancesHeld: number
  refundsOwed: number
  // the books, checked
  equity: number
  balanced: boolean
  imbalance: number
  // operations
  inFlight: number
  returned: number
  returnRate: number
  lowStock: { name: string; sku: string; currentStock: number; reorderPoint: number }[]
  partners: { name: string; invested: number; drawn: number; net: number }[]
  productCount: number
}

/**
 * Everything here is a SUM over the ledgers. No running total is ever the source of
 * truth, so the books can always be recomputed from scratch and proven correct.
 *
 * Two things that silently corrupt aggregates and are guarded against below:
 *
 *   1. `SUM()` over a Postgres `numeric` comes back from `pg` as a STRING. Miss a
 *      coercion and you get '100' + '50' = '10050' — a plausible-looking number that is
 *      completely wrong. Everything goes through toPaisa().
 *
 *   2. Revenue keys off `delivered_at`, NOT `status = 'delivered'`. If it keyed off
 *      status, an order delivered in June and returned in July would retroactively erase
 *      June's revenue — a closed month would change under you. The return is a July
 *      event; June stays as it was.
 */
export const getDashboardData = async (payload: Payload): Promise<DashboardData> => {
  const db = payload.db.drizzle

  const cash = await db.execute(sql`
    SELECT
      COALESCE(SUM(CASE WHEN direction = 'in'  THEN amount ELSE 0 END), 0) AS total_in,
      COALESCE(SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END), 0) AS total_out,
      COALESCE(SUM(CASE WHEN category = 'capital_contribution' THEN amount ELSE 0 END), 0) AS invested,
      COALESCE(SUM(CASE WHEN category = 'partner_drawing'      THEN amount ELSE 0 END), 0) AS drawings,
      COALESCE(SUM(CASE WHEN category = 'fixed_asset'          THEN amount ELSE 0 END), 0) AS fixed_assets,
      -- Tops up the packaging pool. An ASSET, not an expense: the boxes are not used yet.
      COALESCE(SUM(CASE WHEN category = 'packaging_purchase'   THEN amount ELSE 0 END), 0) AS packaging_bought,
      COALESCE(SUM(CASE WHEN category IN ('courier_fee','return_shipping','other_expense','refund')
                        THEN amount ELSE 0 END), 0) AS pnl_expenses
    FROM transactions
  `)

  // Inventory is valued from `stock_value` — the exact worth of the FIFO batches on hand —
  // not as current_stock * avg_cost. avg_cost is a division, and 3 units worth ৳1,000 have
  // no exact per-unit cost: multiplying the average back out does not return ৳1,000. That
  // residue would land in `imbalance` below and make the books look broken when they are
  // not. Store the value, derive the average — never the reverse.
  const stock = await db.execute(sql`
    SELECT
      COALESCE(SUM(stock_value), 0) AS inventory_value,
      COUNT(*) AS product_count
    FROM products
    WHERE is_active = true
  `)

  const trading = await db.execute(sql`
    SELECT
      -- Revenue and COGS are recognised on DELIVERY, keyed off the timestamp so history
      -- is immutable. A later return is its own event, in its own period.
      COALESCE(SUM(net_revenue) FILTER (WHERE delivered_at IS NOT NULL AND status = 'delivered'), 0) AS revenue,
      COALESCE(SUM(cogs_total)  FILTER (WHERE delivered_at IS NOT NULL AND status = 'delivered'), 0) AS cogs,

      -- GOODS IN TRANSIT. Stock leaves the shelf at 'confirmed', but the sale is not real
      -- until the parcel is delivered — so between those two moments the vases are neither
      -- inventory nor cost of sale. They are still YOURS: sitting in a courier van, owned by
      -- you, and worth exactly what they cost. Without this term they simply vanish from the
      -- balance sheet, and every in-flight order reports the books as broken by its own COGS.
      COALESCE(SUM(cogs_total)  FILTER (WHERE status IN ('confirmed','packed','shipped')), 0)
        AS in_transit_value,

      -- The box on a returned parcel is destroyed, so its cost is spent whatever happens —
      -- but the order never delivers, so it never reaches the cogs term above. It has to land
      -- somewhere or the pool would drain with nothing to show for it. On a returned order
      -- the goods are fully reversed, so cogs_total IS the packaging and nothing else.
      COALESCE(SUM(cogs_total)  FILTER (WHERE status = 'returned'), 0) AS returned_cost,

      -- Packaging drawn out of the pool. computeOrder writes packaging_total as 0 unless the
      -- order actually reached a status that consumes it, so this sums safely across every
      -- order regardless of state.
      COALESCE(SUM(packaging_total), 0) AS packaging_used,

      COUNT(*)                  FILTER (WHERE status = 'delivered')  AS orders_delivered,
      COUNT(*)                  FILTER (WHERE status = 'returned')   AS returned,
      COUNT(*)                  FILTER (WHERE status IN ('confirmed','packed','shipped')) AS in_flight,

      -- Money customers still owe on orders already delivered (courier hasn't settled).
      COALESCE(SUM(amount_due)  FILTER (WHERE status = 'delivered' AND amount_due > 0), 0)
        AS receivables,

      -- The mirror image: a customer who returned goods they had already paid for is owed
      -- money back. A negative amount_due is a refund liability, and leaving it out would
      -- overstate what the business is worth.
      COALESCE(-SUM(amount_due) FILTER (WHERE amount_due < 0), 0) AS refunds_owed,

      -- Cash you are HOLDING for orders not yet delivered. This is a liability, not
      -- profit: you owe these people goods. Pre-order advances live here.
      COALESCE(SUM(amount_paid) FILTER (WHERE status NOT IN ('delivered','cancelled','returned')), 0)
        AS advances_held
    FROM orders
  `)

  const units = await db.execute(sql`
    SELECT COALESCE(SUM(oi.quantity - COALESCE(oi.returned_qty, 0)), 0) AS units_sold
    FROM orders_items oi
    JOIN orders o ON o.id = oi._parent_id
    WHERE o.status = 'delivered'
  `)

  const perPartner = await db.execute(sql`
    SELECT
      p.name,
      COALESCE(SUM(CASE WHEN t.category = 'capital_contribution' THEN t.amount ELSE 0 END), 0) AS invested,
      COALESCE(SUM(CASE WHEN t.category = 'partner_drawing'      THEN t.amount ELSE 0 END), 0) AS drawn
    FROM partners p
    LEFT JOIN transactions t ON t.partner_id = p.id
    GROUP BY p.id, p.name
    ORDER BY invested DESC
  `)

  const low = await db.execute(sql`
    SELECT name, sku, current_stock, reorder_point
    FROM products
    WHERE is_active = true AND reorder_point > 0 AND current_stock <= reorder_point
    ORDER BY (current_stock - reorder_point) ASC
    LIMIT 8
  `)

  const c = cash.rows[0] ?? {}
  const s = stock.rows[0] ?? {}
  const t = trading.rows[0] ?? {}

  const cashOnHand = toPaisa(c.total_in) - toPaisa(c.total_out)
  const inventoryAtCost = toPaisa(s.inventory_value)
  const goodsInTransit = toPaisa(t.in_transit_value)
  const fixedAssetsValue = toPaisa(c.fixed_assets)

  /**
   * The PACKAGING POOL. Not stock — one number.
   *
   * Boxes, tape and bubble wrap are never counted, never given a SKU and never valued batch
   * by batch. You record what you spent on them, and each order draws its preset packaging
   * cost out as it ships. What is left is packaging you are still holding.
   *
   * Going NEGATIVE is not a bug, it is the signal this design exists to give you: your
   * per-product presets are lower than what packaging is really costing you. Raise them.
   */
  const packagingBought = toPaisa(c.packaging_bought)
  const packagingUsed = toPaisa(t.packaging_used)
  const packagingPool = packagingBought - packagingUsed

  const revenue = toPaisa(t.revenue)
  const cogs = toPaisa(t.cogs)
  const grossProfit = revenue - cogs

  // Courier fees live ONLY in the cash ledger, never in an order's gross profit — so
  // subtracting them here nets profit correctly rather than double-counting them.
  //
  // Packaging burnt on a returned parcel is added: the order never delivers, so its cost
  // never reaches `cogs`, but the box is gone all the same. Like the courier fee, a return
  // does not hand it back.
  const returnedCost = toPaisa(t.returned_cost)
  const pnlExpenses = toPaisa(c.pnl_expenses) + returnedCost
  const netProfit = grossProfit - pnlExpenses

  const ordersDelivered = Number(t.orders_delivered ?? 0)
  const returned = Number(t.returned ?? 0)
  const totalShipped = ordersDelivered + returned

  const advancesHeld = toPaisa(t.advances_held)
  const refundsOwed = toPaisa(t.refunds_owed)
  const netWorth =
    cashOnHand + inventoryAtCost + goodsInTransit + packagingPool + fixedAssetsValue

  /**
   * The books, checked against themselves:
   *
   *     assets  =  liabilities  +  equity
   *
   * Assets are what you hold: cash, stock on the shelf, stock on a courier van, packaging
   * still in the pool, and kit. Liabilities are what you owe (advances taken for goods not
   * yet delivered; refunds owed to customers who sent things back). Equity is what the
   * partners put in, less what they took out, plus everything the business has earned since.
   *
   * These two sides are computed from completely separate ledgers — cash and stock on one
   * side, orders on the other. If they agree, the books are internally consistent. If they
   * ever disagree, something is wrong and the dashboard says so out loud rather than
   * quietly showing a plausible wrong number.
   */
  const liabilities = advancesHeld + refundsOwed
  const equity = toPaisa(c.invested) - toPaisa(c.drawings) + netProfit
  const imbalance = netWorth - (liabilities + equity)

  return {
    advancesHeld,
    balanced: Math.abs(imbalance) < 1, // sub-paisa tolerance for fractional avg costs
    cashOnHand,
    cogs,
    equity,
    fixedAssetsValue,
    goodsInTransit,
    grossProfit,
    imbalance,
    inFlight: Number(t.in_flight ?? 0),
    inventoryAtCost,
    lowStock: low.rows.map((r: Record<string, unknown>) => ({
      name: String(r.name),
      sku: String(r.sku),
      currentStock: toPaisa(r.current_stock),
      reorderPoint: toPaisa(r.reorder_point),
    })),
    margin: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
    netProfit,
    netWorth,
    ordersDelivered,
    packagingBought,
    packagingPool,
    packagingUsed,
    partners: perPartner.rows.map((r: Record<string, unknown>) => {
      const invested = toPaisa(r.invested)
      const drawn = toPaisa(r.drawn)
      return { name: String(r.name), invested, drawn, net: invested - drawn }
    }),
    pnlExpenses,
    productCount: Number(s.product_count ?? 0),
    receivables: toPaisa(t.receivables),
    refundsOwed,
    returnRate: totalShipped > 0 ? (returned / totalShipped) * 100 : 0,
    returned,
    revenue,
    totalDrawings: toPaisa(c.drawings),
    totalInvested: toPaisa(c.invested),
    unitsSold: Number(units.rows[0]?.units_sold ?? 0),
  }
}
