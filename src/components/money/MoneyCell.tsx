import type { DefaultServerCellComponentProps } from 'payload'

import React from 'react'

import { formatBDT } from '@/lib/money'

/**
 * Read-only currency cell for list views. Intentionally a *server* component — it has
 * no interactivity, so there's no reason to ship it to the browser.
 *
 * Right-aligned tabular numerals so a column of amounts lines up on the decimal point.
 */
export const MoneyCell = ({ cellData }: DefaultServerCellComponentProps) => (
  <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
    {formatBDT(typeof cellData === 'number' ? cellData : null)}
  </span>
)
