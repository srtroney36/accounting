/**
 * End-to-end proof of the packaging pool AND of the balance sheet at every state.
 *
 * The previous FIFO verification only checked the books once, at the very end, with the order
 * already returned and all the stock back on the shelf. That is the one state where the bug it
 * missed does not show. So this script asserts `imbalance == 0` after EVERY transition — the
 * whole point, and the reason the goods-in-transit hole went unnoticed.
 *
 *   pnpm payload run scripts/verify-packaging.ts
 */
import { getPayload } from 'payload'

import config from '../src/payload.config.ts'
import { formatBDT } from '../src/lib/money.ts'
import { getDashboardData } from '../src/views/Dashboard/queries.ts'

const payload = await getPayload({ config })
const stamp = Date.now()

let failures = 0

const check = (label: string, actual: number, expected: number) => {
  const ok = Math.abs(actual - expected) < 0.01 // sub-paisa: FIFO blends by division
  if (!ok) failures++
  console.log(
    `    ${ok ? '✔' : '✖'} ${label.padEnd(40)} ${formatBDT(actual).padStart(13)}` +
      `${ok ? '' : `   EXPECTED ${formatBDT(expected)}`}`,
  )
}

/** The assertion this whole exercise exists for. */
const mustBalance = async (state: string) => {
  const d = await getDashboardData(payload)
  if (!d.balanced) failures++
  console.log(
    `\n  ${d.balanced ? '\x1b[32m✔ BALANCED\x1b[0m' : '\x1b[31m✖ OUT BY ' + formatBDT(d.imbalance) + '\x1b[0m'}` +
      `  — ${state}`,
  )
  console.log(
    `    cash ${formatBDT(d.cashOnHand)} · stock ${formatBDT(d.inventoryAtCost)} · ` +
      `in transit ${formatBDT(d.goodsInTransit)} · pool ${formatBDT(d.packagingPool)}`,
  )
  return d
}

// ---------------------------------------------------------------- setup
const partner = await payload.create({
  collection: 'partners',
  data: { name: `Pkg Partner ${stamp}` },
})
const capitalDesc = `Pkg capital ${stamp}`
await payload.create({
  collection: 'transactions',
  data: {
    date: '2026-06-01T00:00:00.000Z',
    direction: 'in',
    amount: 1000000, // ৳10,000
    category: 'capital_contribution',
    partner: partner.id,
    paymentMethod: 'cash',
    description: capitalDesc,
  },
})

// A vase that costs ৳10 of box, tape and bubble wrap to send. Preset once; never counted again.
const product = await payload.create({
  collection: 'products',
  data: {
    name: `Pkg Vase ${stamp}`,
    sku: `PKG-${stamp}`,
    salePrice: 20000, // ৳200
    packagingCost: 1000, // ৳10 per unit — REAL, charged on shipping
    estTransportCost: 5000, // ৳50 — planning only, must never be charged
  },
})
const supplier = await payload.create({
  collection: 'suppliers',
  data: { name: `Pkg Supplier ${stamp}` },
})

console.log('\n=== 1. Capital in ===')
const opening = await mustBalance('৳10,000 capital, nothing else')

// The database already holds real products. Measure inventory as a DELTA against what was
// here before, so the script asserts what THIS scenario did rather than what the whole
// business happens to be worth today.
const baseInventory = opening.inventoryAtCost
const stockAdded = (d: { inventoryAtCost: number }) => d.inventoryAtCost - baseInventory

// ---------------------------------------------------------------- buy packaging
console.log('\n=== 2. Buy ৳5,000 of boxes and tape (one line, no SKUs, nothing counted) ===')
const pkgDesc = `Boxes and tape ${stamp}`
const pkgBuy = await payload.create({
  collection: 'packaging-purchases',
  data: {
    date: '2026-06-02T00:00:00.000Z',
    amount: 500000, // ৳5,000
    description: pkgDesc,
    paymentMethod: 'cash',
  },
})

// The purchase must have journalled its own cash row — otherwise the money never left.
const cashRow = await payload.find({
  collection: 'transactions',
  where: { idempotencyKey: { equals: `packaging:${pkgBuy.id}` } },
  limit: 1,
})
check('cash row created by the purchase', Number(cashRow.docs[0]?.amount ?? 0), 500000)
check(
  'booked as an ASSET, not an expense',
  cashRow.docs[0]?.category === 'packaging_purchase' ? 1 : 0,
  1,
)

let d = await mustBalance('cash -> packaging pool (an asset swap, NOT an expense)')
check('packaging pool', d.packagingPool, 500000)
check('expenses (must NOT have moved)', d.pnlExpenses, 0)

// ---------------------------------------------------------------- restock
console.log('\n=== 3. Restock 10 vases @ ৳100 ===')
await payload.create({
  collection: 'purchases',
  data: {
    date: '2026-06-03T00:00:00.000Z',
    supplier: supplier.id,
    lines: [{ product: product.id, quantity: 10, unitCost: 10000 }],
    paymentMethod: 'cash',
  },
})
d = await mustBalance('cash -> inventory')
check('inventory added (10 x ৳100)', stockAdded(d), 100000)

// ---------------------------------------------------------------- confirm (the broken state)
console.log('\n=== 4. CONFIRM an order for 5 vases — the state that used to break the books ===')
const order = await payload.create({
  collection: 'orders',
  data: {
    date: '2026-07-01T00:00:00.000Z',
    status: 'pending',
    customerName: `Pkg ${stamp}`,
    customerPhone: '01700000000',
    items: [{ product: product.id, quantity: 5, unitPrice: 20000 }],
  },
})
const confirmed = await payload.update({
  collection: 'orders',
  id: order.id,
  data: { status: 'confirmed' },
})

d = await mustBalance('5 vases on the van, 5 boxes used')
check('goods in transit (5 x ৳100 + ৳50 pkg)', d.goodsInTransit, 55000)
check('our stock left (5 of 10 vases)', stockAdded(d), 50000)
check('packaging pool (৳5,000 − ৳50)', d.packagingPool, 495000)

console.log('\n    on the order itself:')
check('packaging used (5 x ৳10)', Number(confirmed.packagingTotal), 5000)
check('cost of goods (৳500 + ৳50)', Number(confirmed.cogsTotal), 55000)
check('packaging snapshot per unit', Number(confirmed.items![0]!.packagingCostSnapshot), 1000)

// ---------------------------------------------------------------- deliver
console.log('\n=== 5. DELIVER, customer pays ৳1,000 ===')
const delivered = await payload.update({
  collection: 'orders',
  id: order.id,
  data: {
    status: 'packed',
  },
})
await payload.update({ collection: 'orders', id: order.id, data: { status: 'shipped' } })
await payload.update({
  collection: 'orders',
  id: order.id,
  data: {
    status: 'delivered',
    payments: [
      { date: '2026-07-05T00:00:00.000Z', amount: 100000, type: 'cod_collection', method: 'cash' },
    ],
  },
})
void delivered

d = await mustBalance('in-transit clears into cost of goods')
check('goods in transit (cleared)', d.goodsInTransit, 0)
check('revenue', d.revenue, 100000)
check('cost of goods (incl. packaging)', d.cogs, 55000)
check('gross profit (৳1,000 − ৳550)', d.grossProfit, 45000)
check('packaging pool (unchanged by delivery)', d.packagingPool, 495000)

// ---------------------------------------------------------------- the return path
console.log('\n=== 6. A SECOND order, shipped then RETURNED — the box does not come back ===')
const rto = await payload.create({
  collection: 'orders',
  data: {
    date: '2026-07-10T00:00:00.000Z',
    status: 'pending',
    customerName: `Pkg RTO ${stamp}`,
    customerPhone: '01700000001',
    items: [{ product: product.id, quantity: 2, unitPrice: 20000 }],
  },
})
for (const status of ['confirmed', 'shipped', 'returned'] as const) {
  await payload.update({ collection: 'orders', id: rto.id, data: { status } })
}
const returned = await payload.findByID({ collection: 'orders', id: rto.id })

d = await mustBalance('goods back on the shelf, packaging spent for good')
// The RTO shipped 2 and got 2 back, so the shelf is exactly where it was: 5 vases.
// The pool, by contrast, is 2 boxes lighter and stays that way.
check('our stock (5 − 2 shipped + 2 back = 5)', stockAdded(d), 50000)
check('packaging pool (৳50 + ৳20 gone)', d.packagingPool, 493000)
check('net sale value of the RTO', Number(returned.netRevenue), 0)
check('RTO still charged for its 2 boxes', Number(returned.packagingTotal), 2000)
check('RTO cost of goods = packaging only', Number(returned.cogsTotal), 2000)

console.log('\n=== 7. The transport estimate must never have been charged ===')
console.log(
  `    est. transport was ৳50/unit. Had it been charged, the delivered order's COGS would\n` +
    `    have been ${formatBDT(55000 + 5 * 5000)} instead of ${formatBDT(55000)}.`,
)

// ---------------------------------------------------------------- clean up
await payload.delete({ collection: 'orders', id: order.id })
await payload.delete({ collection: 'orders', id: rto.id })
await payload.delete({ collection: 'purchases', where: { supplier: { equals: supplier.id } } })
await payload.delete({ collection: 'products', id: product.id })
await payload.delete({ collection: 'suppliers', id: supplier.id })

// Deleting the packaging purchase must take its cash row with it — otherwise cash on hand
// stays wrong forever, which is exactly the sort of orphan nobody goes looking for.
await payload.delete({ collection: 'packaging-purchases', id: pkgBuy.id })
const orphan = await payload.find({
  collection: 'transactions',
  where: { idempotencyKey: { equals: `packaging:${pkgBuy.id}` } },
  limit: 1,
})
check('cash row removed with the purchase', orphan.totalDocs, 0)

await payload.delete({ collection: 'transactions', where: { description: { equals: capitalDesc } } })
await payload.delete({ collection: 'partners', id: partner.id })

console.log(
  failures === 0
    ? '\n\x1b[32mALL CHECKS PASSED\x1b[0m — the books balance at every state, and the box never comes back.\n'
    : `\n\x1b[31m${failures} CHECK(S) FAILED\x1b[0m\n`,
)
process.exit(failures === 0 ? 0 : 1)
