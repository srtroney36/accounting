import type { AdminViewServerProps } from 'payload'

import { Gutter } from '@payloadcms/ui'
import React from 'react'

import { formatBDT } from '@/lib/money'

import { getDashboardData } from './queries'

import './dashboard.scss'

const Stat = ({
  hint,
  label,
  tone,
  value,
}: {
  hint?: string
  label: string
  tone?: 'good' | 'warn' | 'muted'
  value: string
}) => (
  <div className={['buno-stat', tone ? `buno-stat--${tone}` : ''].filter(Boolean).join(' ')}>
    <div className="buno-stat__label">{label}</div>
    <div className="buno-stat__value">{value}</div>
    {hint && <div className="buno-stat__hint">{hint}</div>}
  </div>
)

/**
 * NOTE: no <DefaultTemplate> wrapper here.
 *
 * The `dashboard` view override renders INSIDE the admin shell, which already supplies
 * the sidebar nav and header. Wrapping it in DefaultTemplate (as a custom *root* view
 * would) renders a second nav column beside the first. DefaultTemplate is only for views
 * mounted at their own `path`, outside the shell.
 */
export async function Dashboard({ initPageResult }: AdminViewServerProps) {
  const { req } = initPageResult
  const { user } = req

  // Custom admin views are UNSECURED by default — Payload does not apply collection
  // access control to them. The gate has to be here, explicitly.
  if (!user) return null

  const d = await getDashboardData(req.payload)

  const capitalNet = d.totalInvested - d.totalDrawings

  return (
    <Gutter>
        <div className="buno-head">
          <h1>Buno Home Decor</h1>
          <p>Where the money is, right now.</p>
        </div>

        <h2 className="buno-section">The pool</h2>
        <div className="buno-grid">
          <Stat
            hint="What you and your partner have put in"
            label="Total invested"
            value={formatBDT(d.totalInvested)}
          />
          <Stat
            hint="Cash in − cash out, across everything"
            label="Cash on hand"
            tone={d.cashOnHand < 0 ? 'warn' : 'good'}
            value={formatBDT(d.cashOnHand)}
          />
          <Stat
            hint="Cash + stock + goods in transit + packaging + assets"
            label="Business net worth"
            value={formatBDT(d.netWorth)}
          />
          <Stat
            hint="Money partners have taken back out"
            label="Drawings"
            tone="muted"
            value={formatBDT(d.totalDrawings)}
          />
        </div>

        <h2 className="buno-section">What the cash turned into</h2>
        <div className="buno-grid">
          <Stat
            hint={`${d.productCount} active product${d.productCount === 1 ? '' : 's'}, valued at cost`}
            label="Inventory at cost"
            value={formatBDT(d.inventoryAtCost)}
          />
          <Stat
            hint={`${d.inFlight} order${d.inFlight === 1 ? '' : 's'} shipped but not delivered — still yours`}
            label="Goods in transit"
            value={formatBDT(d.goodsInTransit)}
          />
          {/* A negative pool is not an error — it means the per-product packaging presets are
              lower than what packaging is actually costing. That is the signal this whole
              design exists to give, so say it out loud rather than showing a red number. */}
          <Stat
            hint={
              d.packagingPool < 0
                ? `Overdrawn — your per-product packaging presets are too low`
                : `${formatBDT(d.packagingBought)} bought, ${formatBDT(d.packagingUsed)} used`
            }
            label="Packaging pool"
            tone={d.packagingPool < 0 ? 'warn' : undefined}
            value={formatBDT(d.packagingPool)}
          />
          <Stat
            hint="Owned outright, at what you paid"
            label="Fixed assets"
            value={formatBDT(d.fixedAssetsValue)}
          />
          <Stat
            hint="Courier fees, refunds, returned packaging, running costs"
            label="Expenses to date"
            tone="muted"
            value={formatBDT(d.pnlExpenses)}
          />
        </div>

        <h2 className="buno-section">Trading</h2>
        <div className="buno-grid">
          <Stat
            hint={`${d.ordersDelivered} order${d.ordersDelivered === 1 ? '' : 's'} delivered, ${d.unitsSold} units`}
            label="Revenue"
            value={formatBDT(d.revenue)}
          />
          <Stat hint="What those goods cost you" label="Cost of goods sold" value={formatBDT(d.cogs)} />
          <Stat
            hint={d.revenue > 0 ? `${d.margin.toFixed(1)}% margin` : 'no sales yet'}
            label="Gross profit"
            tone={d.grossProfit < 0 ? 'warn' : 'good'}
            value={formatBDT(d.grossProfit)}
          />
          <Stat
            hint="Gross profit − courier fees, refunds, running costs"
            label="Net profit"
            tone={d.netProfit < 0 ? 'warn' : 'good'}
            value={formatBDT(d.netProfit)}
          />
        </div>

        <h2 className="buno-section">Owed to you, and owed by you</h2>
        <div className="buno-grid">
          <Stat
            hint="Delivered, but the courier hasn't settled yet"
            label="Receivables"
            value={formatBDT(d.receivables)}
          />
          <Stat
            hint="Advances taken on orders you haven't delivered. You owe goods."
            label="Customer advances held"
            tone="muted"
            value={formatBDT(d.advancesHeld)}
          />
          <Stat
            hint="Customers who returned goods they had already paid for"
            label="Refunds you owe"
            tone={d.refundsOwed > 0 ? 'warn' : 'muted'}
            value={formatBDT(d.refundsOwed)}
          />
          <Stat
            hint={`${d.inFlight} in flight · ${d.returned} returned`}
            label="Return rate"
            tone={d.returnRate > 15 ? 'warn' : 'muted'}
            value={`${d.returnRate.toFixed(1)}%`}
          />
        </div>

        <div className={`buno-balance ${d.balanced ? 'is-ok' : 'is-off'}`}>
          {d.balanced ? (
            <>
              <strong>The books balance.</strong> What you hold ({formatBDT(d.netWorth)}) equals
              what you owe ({formatBDT(d.advancesHeld + d.refundsOwed)}) plus what the business
              is worth to you and your partner ({formatBDT(d.equity)}). These two sides are
              worked out from separate ledgers, so agreeing is a real check, not a tautology.
            </>
          ) : (
            <>
              <strong>The books do not balance — off by {formatBDT(Math.abs(d.imbalance))}.</strong>{' '}
              Assets ({formatBDT(d.netWorth)}) should equal liabilities (
              {formatBDT(d.advancesHeld + d.refundsOwed)}) plus equity ({formatBDT(d.equity)}).
              Something is wrong. Do not trust the numbers above until this is resolved.
            </>
          )}
        </div>

        <div className="buno-note">
          Two things worth remembering. A <strong>restock is not an expense</strong> — it is
          cash turning into inventory, which still belongs to you; it only becomes a cost
          when the item sells. And an <strong>advance is not revenue</strong> — the money is
          genuinely in your hand, so it counts as cash, but you owe goods for it until the
          order is delivered.
        </div>

        {d.partners.length > 0 && (
          <>
            <h2 className="buno-section">Per partner</h2>
            <table className="buno-table">
              <thead>
                <tr>
                  <th>Partner</th>
                  <th className="num">Invested</th>
                  <th className="num">Drawn out</th>
                  <th className="num">Net contribution</th>
                  <th className="num">Share</th>
                </tr>
              </thead>
              <tbody>
                {d.partners.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}</td>
                    <td className="num">{formatBDT(p.invested)}</td>
                    <td className="num">{formatBDT(p.drawn)}</td>
                    <td className="num">{formatBDT(p.net)}</td>
                    <td className="num">
                      {capitalNet > 0 ? `${Math.round((p.net / capitalNet) * 100)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {d.lowStock.length > 0 && (
          <>
            <h2 className="buno-section">Running low</h2>
            <table className="buno-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU</th>
                  <th className="num">In stock</th>
                  <th className="num">Reorder at</th>
                </tr>
              </thead>
              <tbody>
                {d.lowStock.map((p) => (
                  <tr key={p.sku}>
                    <td>{p.name}</td>
                    <td>{p.sku}</td>
                    <td className="num buno-warn">{p.currentStock}</td>
                    <td className="num">{p.reorderPoint}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
    </Gutter>
  )
}

export default Dashboard
