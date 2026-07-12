/**
 * Rebuild every product's cached stock, cost and value from the stock ledger.
 *
 * This is the FIFO migration. `stockValue` is a new column and products costed under the
 * old weighted average carry an `avgCost` FIFO would not agree with — but the LEDGER never
 * changed, because it only ever recorded what physically moved. So the fix is not to patch
 * the old numbers, it is to replay the movements and let the new engine derive them.
 *
 * Idempotent: run it as often as you like. Equivalent to POST /api/reconcile-stock.
 *
 *   pnpm payload run scripts/backfill-fifo.ts
 */
import { getPayload } from 'payload'

import config from '../src/payload.config.ts'
import { recomputeProduct } from '../src/hooks/products/recompute.ts'
import { formatBDT } from '../src/lib/money.ts'

const payload = await getPayload({ config })
const req = { payload } as never

const { docs } = await payload.find({ collection: 'products', limit: 0, pagination: false })

console.log(`\nReplaying the ledger for ${docs.length} product(s)…\n`)

for (const product of docs) {
  const before = { avgCost: Number(product.avgCost ?? 0), value: Number(product.stockValue ?? 0) }
  const after = await recomputeProduct(product.id, req)

  const changed =
    Math.abs(before.value - after.stockValue) >= 0.01 ||
    Math.abs(before.avgCost - after.avgCost) >= 0.01

  console.log(
    `  ${changed ? '↻' : '·'} ${String(product.name).slice(0, 28).padEnd(30)}` +
      `${String(after.stock).padStart(5)} units   ` +
      `value ${formatBDT(before.value).padStart(13)} -> ${formatBDT(after.stockValue).padStart(13)}` +
      `${after.layers.length > 1 ? `   (${after.layers.length} batches)` : ''}`,
  )
}

console.log('\nDone. The cache now agrees with the ledger.\n')
process.exit(0)
