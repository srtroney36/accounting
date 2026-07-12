import type { NumberField } from 'payload'

type MoneyFieldArgs = {
  name: string
  label?: string
  required?: boolean
  /** Allow negative amounts (e.g. an adjustment). Defaults to false. */
  allowNegative?: boolean
  /**
   * Allow fractional paisa. Costing fields set this: FIFO spreads freight across a restock
   * by value, so a landed unit cost of 100.25 paisa is genuine, and rounding it to a whole
   * paisa on every restock accumulates real drift into COGS. The Postgres column is
   * `numeric`, so fractions are stored exactly.
   */
  allowFractional?: boolean
  /**
   * Computed on read, never stored — no database column, no validation, nothing to keep in
   * step. Use for figures derived from other fields (an estimated margin), so they cannot
   * go stale the way a cached copy would. Pair with a `hooks.afterRead` that returns the
   * value.
   */
  virtual?: boolean
  admin?: NumberField['admin']
  defaultValue?: number
}

/**
 * A BDT money field. Stores **integer paisa** in a Postgres `numeric` column; the
 * admin UI shows and accepts major units ("1,250.50") via the custom components.
 *
 * `numeric` has no integer constraint of its own, so the `validate` below is what
 * actually stops a stray API write from storing 1250.5 paisa.
 */
export const money = ({
  name,
  label,
  required = false,
  allowNegative = false,
  allowFractional = false,
  virtual = false,
  admin,
  defaultValue = 0,
}: MoneyFieldArgs): NumberField => ({
  name,
  type: 'number',
  label,
  // A virtual field is never written, so there is nothing to require, default or validate.
  ...(virtual
    ? { virtual: true }
    : {
        required,
        defaultValue,
        ...(allowNegative ? {} : { min: 0 }),
        validate: (value: number | null | undefined) => {
          if (value === null || value === undefined) {
            return required ? 'Required' : true
          }
          if (typeof value !== 'number' || !Number.isFinite(value)) return 'Must be an amount'
          if (!allowNegative && value < 0) return 'Cannot be negative'
          if (!allowFractional && !Number.isInteger(value)) {
            return 'Must be a whole number of paisa'
          }
          if (!Number.isSafeInteger(Math.trunc(value))) return 'Amount is too large'
          return true
        },
      }),
  admin: {
    step: 1,
    ...(virtual ? { readOnly: true } : {}),
    ...admin,
    components: {
      Field: '@/components/money/MoneyField#MoneyField',
      Cell: '@/components/money/MoneyCell#MoneyCell',
      ...admin?.components,
    },
  },
})
