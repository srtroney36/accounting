/**
 * Prove the books balance, whatever state they happen to be in right now:
 *
 *     assets = liabilities + equity
 *
 * Assets are cash, stock on the shelf, stock on a courier van, the packaging pool, and kit.
 *
 *   pnpm payload run scripts/verify-dashboard.ts
 */
import { getPayload } from 'payload'

import config from '../src/payload.config.ts'
import { formatBDT } from '../src/lib/money.ts'
import { getDashboardData } from '../src/views/Dashboard/queries.ts'

const payload = await getPayload({ config })
const d = await getDashboardData(payload)

const row = (label: string, value: number) =>
  console.log(`  ${label.padEnd(28)} ${formatBDT(value).padStart(16)}`)

console.log('\nASSETS')
row('cash on hand', d.cashOnHand)
row('inventory at cost (FIFO)', d.inventoryAtCost)
row('goods in transit', d.goodsInTransit)
row('packaging pool', d.packagingPool)
row('fixed assets', d.fixedAssetsValue)
row('= net worth', d.netWorth)

console.log('\nLIABILITIES + EQUITY')
row('advances held', d.advancesHeld)
row('refunds owed', d.refundsOwed)
row('equity', d.equity)
row('= total', d.advancesHeld + d.refundsOwed + d.equity)

console.log('\nTRADING')
row('revenue', d.revenue)
row('cost of goods', d.cogs)
row('gross profit', d.grossProfit)

console.log(
  d.balanced
    ? `\n[32mBOOKS BALANCE[0m (imbalance ${formatBDT(d.imbalance)})\n`
    : `\n[31mOUT OF BALANCE by ${formatBDT(d.imbalance)}[0m\n`,
)

process.exit(d.balanced ? 0 : 1)
