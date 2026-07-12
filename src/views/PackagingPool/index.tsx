import type { ServerProps } from 'payload'

import React from 'react'

import { formatBDT } from '@/lib/money'
import { getDashboardData } from '@/views/Dashboard/queries'

import './packagingPool.scss'

/**
 * The packaging pool, shown above the list of packaging purchases.
 *
 *     bought  −  used  =  what you are still holding
 *
 * Read from getDashboardData rather than a query of its own, deliberately. There must be
 * exactly ONE definition of what the pool is: if this banner summed the purchases itself and
 * the dashboard tile summed the cash ledger, the two would agree right up until the day they
 * quietly didn't, and the one place you would look to check the number would be the place
 * telling you the lie. One source, both readings.
 */
export const PackagingPool = async ({ payload, user }: ServerProps) => {
  if (!user) return null

  const d = await getDashboardData(payload)
  const overdrawn = d.packagingPool < 0

  return (
    <div className={`buno-pool${overdrawn ? ' buno-pool--warn' : ''}`}>
      <div className="buno-pool__row">
        <div className="buno-pool__item">
          <span className="buno-pool__label">Bought</span>
          <span className="buno-pool__value">{formatBDT(d.packagingBought)}</span>
        </div>
        <div className="buno-pool__op">−</div>
        <div className="buno-pool__item">
          <span className="buno-pool__label">Used on orders</span>
          <span className="buno-pool__value">{formatBDT(d.packagingUsed)}</span>
        </div>
        <div className="buno-pool__op">=</div>
        <div className="buno-pool__item buno-pool__item--total">
          <span className="buno-pool__label">Packaging pool</span>
          <span className="buno-pool__value">{formatBDT(d.packagingPool)}</span>
        </div>
      </div>

      <p className="buno-pool__hint">
        {overdrawn ? (
          <>
            <strong>The pool is overdrawn.</strong> Orders have drawn out more packaging than you
            have recorded buying — so the packaging cost preset on your products is lower than
            what packaging is really costing you. Raise it, or record the purchases you have
            missed.
          </>
        ) : (
          <>
            Each product carries a packaging cost per unit. When an order ships it draws that
            amount out of this pool and into its cost of goods — so nothing here is counted,
            only spent. A box used on a returned parcel does not come back.
          </>
        )}
      </p>
    </div>
  )
}
