/**
 * End-to-end proof that FIFO costing actually reaches an order's books.
 *
 * Drives the real collections through the real hooks against the real database:
 * restock twice at different prices, sell across the batch boundary, then return.
 *
 *   pnpm payload run scripts/verify-fifo.ts
 */
import { getPayload } from 'payload'

import config from '../src/payload.config.ts'
import { formatBDT } from '../src/lib/money.ts'

const payload = await getPayload({ config })

let failures = 0
const check = (label: string, actual: number, expected: number) => {
  // Sub-paisa tolerance: FIFO blends costs by division, so 1240/12 does not terminate.
  const ok = Math.abs(actual - expected) < 0.01
  if (!ok) failures++
  console.log(
    `  ${ok ? '✔' : '✖'} ${label.padEnd(42)} ${String(actual).padStart(12)}  ${
      ok ? '' : `EXPECTED ${expected}`
    }`,
  )
}

const stamp = Date.now()

// ---------------------------------------------------------------- setup
const product = await payload.create({
  collection: 'products',
  data: {
    name: `FIFO Vase ${stamp}`,
    sku: `FIFO-${stamp}`,
    costPrice: 9500, // expected ৳95 — planning only, must NEVER reach COGS
    salePrice: 50000, // ৳500
    packagingCost: 1500, // ৳15 per unit — real, charged when it ships
    estTransportCost: 3000, // ৳30 — planning only
  },
})

const supplier = await payload.create({
  collection: 'suppliers',
  data: { name: `FIFO Supplier ${stamp}` },
})

// ---------------------------------------------------------------- 1. two restocks, two prices
console.log('\n1. Restock 10 @ ৳100, then 10 @ ৳120')

await payload.create({
  collection: 'purchases',
  data: {
    date: '2026-06-01T00:00:00.000Z',
    supplier: supplier.id,
    reference: 'BATCH-A',
    lines: [{ product: product.id, quantity: 10, unitCost: 10000 }],
    paymentMethod: 'cash',
  },
})
await payload.create({
  collection: 'purchases',
  data: {
    date: '2026-06-20T00:00:00.000Z',
    supplier: supplier.id,
    reference: 'BATCH-B',
    lines: [{ product: product.id, quantity: 10, unitCost: 12000 }],
    paymentMethod: 'cash',
  },
})
let p = await payload.findByID({ collection: 'products', id: product.id })
check('stock on hand', Number(p.currentStock), 20)
check('stock value (10x৳100 + 10x৳120)', Number(p.stockValue), 220000)
check('cost per unit on hand', Number(p.avgCost), 11000)

// The planning view: sale − real stock cost − real packaging − estimated transport.
check('est. margin  (500 − 110 − 15 − 30)', Number(p.estMargin), 34500)
check('est. margin %', Number(p.estMarginPct), 69)

// ---------------------------------------------------------------- 2. sell across the boundary
console.log('\n2. Sell 12 units @ ৳500 — crosses from batch A into batch B')

const order = await payload.create({
  collection: 'orders',
  data: {
    date: '2026-07-01T00:00:00.000Z',
    status: 'pending',
    customerName: 'FIFO Test',
    customerPhone: '01700000000',
    items: [{ product: product.id, quantity: 12, unitPrice: 50000 }],
    deliveryCharge: 6000,
    discount: 1000,
    payments: [{ date: '2026-07-01T00:00:00.000Z', amount: 200000, type: 'advance', method: 'bkash' }],
  },
})

const confirmed = await payload.update({
  collection: 'orders',
  id: order.id,
  data: { status: 'confirmed' },
})

const item = confirmed.items![0]!
const packaging = 12 * 1500 // 12 units x ৳15 preset

// 10 @ ৳100 + 2 @ ৳120 = ৳1,240 -> ৳103.33 a unit.
// A weighted average would have said 12 @ ৳110 = ৳1,320. That is the whole point.
check('unit cost snapshot (blended FIFO)', Number(item.unitCostSnapshot), 124000 / 12)
check('packaging snapshot (the ৳15 preset)', Number(item.packagingCostSnapshot), 1500)
check('packaging used (12 x ৳15)', Number(confirmed.packagingTotal), packaging)
check('COGS = goods ৳1,240 + packaging ৳180', Number(confirmed.cogsTotal), 124000 + packaging)
check('  (weighted avg would have said)', 132000 + packaging, 132000 + packaging)

console.log('\n   auto-calculated money:')
check('subtotal (12 x ৳500)', Number(confirmed.subtotal), 600000)
check('total (subtotal − ৳10 + ৳60)', Number(confirmed.total), 600000 - 1000 + 6000)
check('paid so far', Number(confirmed.amountPaid), 200000)
check('still due', Number(confirmed.amountDue), 605000 - 200000)
check('net sale value', Number(confirmed.netRevenue), 605000)
check('gross profit (net sale − COGS)', Number(confirmed.grossProfit), 605000 - (124000 + packaging))

p = await payload.findByID({ collection: 'products', id: product.id })
check('stock left', Number(p.currentStock), 8)
check('value left (8 x ৳120, NOT 8 x ৳110)', Number(p.stockValue), 96000)

// ---------------------------------------------------------------- 3. the return nets to zero
console.log('\n3. Customer returns all 12 — the GOODS land exactly where they started')

await payload.update({ collection: 'orders', id: order.id, data: { status: 'packed' } })
await payload.update({ collection: 'orders', id: order.id, data: { status: 'shipped' } })
const returned = await payload.update({
  collection: 'orders',
  id: order.id,
  data: { status: 'returned' },
})

check('net sale value after full return', Number(returned.netRevenue), 0)
// The vases come back. The twelve boxes they travelled in do not.
check('COGS on goods returns to zero', Number(returned.cogsTotal), packaging)
check('packaging stays charged', Number(returned.packagingTotal), packaging)

p = await payload.findByID({ collection: 'products', id: product.id })
check('stock back', Number(p.currentStock), 20)
check('value back to ৳2,200 — no drift', Number(p.stockValue), 220000)

// ---------------------------------------------------------------- 4. planning never touches COGS
console.log('\n4. The expected cost price must never have reached the books')
console.log(
  `   costPrice was ৳95/unit; had it leaked into COGS the goods would have cost ${formatBDT(
    12 * 9500,
  )} instead of ${formatBDT(124000)}.`,
)

// ---------------------------------------------------------------- clean up after ourselves
// Deleting the order and the purchases unwinds their stock movements and cash rows (the
// afterDelete hooks do it), which takes the products back to zero stock so they can be
// removed in turn. The database is left as it was found, so this is safe to re-run.
await payload.delete({ collection: 'orders', id: order.id })
await payload.delete({ collection: 'purchases', where: { supplier: { equals: supplier.id } } })
await payload.delete({ collection: 'products', id: product.id })
await payload.delete({ collection: 'suppliers', id: supplier.id })

console.log(
  failures === 0
    ? '\n[32mALL CHECKS PASSED[0m — FIFO reaches the order, and returns net to zero.\n'
    : `\n[31m${failures} CHECK(S) FAILED[0m\n`,
)

process.exit(failures === 0 ? 0 : 1)
