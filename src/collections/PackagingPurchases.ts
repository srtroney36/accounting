import type { CollectionConfig } from 'payload'

import { isAdmin, isAdminOrPartner, isLoggedIn } from '@/access'
import { money } from '@/fields/money'
import { removePackagingCash, syncPackagingCash } from '@/hooks/packaging/syncCash'
import { PAYMENT_METHODS } from '@/lib/accounting'

/**
 * Buying packaging. Boxes, tape, bubble wrap, labels — one line, one amount.
 *
 * Deliberately NOT a stock purchase, and deliberately not a product. There is no SKU here, no
 * quantity, no unit cost and nothing to count, because a carton is countable and a roll of
 * tape is not, and pretending otherwise means inventing numbers that drift from reality and
 * cost more in data entry than the tape is worth.
 *
 * Instead: what you spent becomes the PACKAGING POOL — a single taka figure of packaging you
 * are holding. Each product carries a preset packaging cost per unit, and an order draws that
 * preset out of the pool as it ships (see hooks/orders/compute). The pool going negative is
 * not an error; it is this design's one and only signal that your presets are too low.
 *
 * The pool balance is shown above the list — see views/PackagingPool.
 */
export const PackagingPurchases: CollectionConfig = {
  slug: 'packaging-purchases',
  admin: {
    group: 'Packaging',
    useAsTitle: 'description',
    defaultColumns: ['date', 'description', 'amount', 'supplier', 'paymentMethod'],
    description:
      'What you spent on boxes, tape and wrap. Cash comes out of the pool; packaging goes in. Nothing is counted.',
    listSearchableFields: ['description', 'reference'],
    components: {
      beforeListTable: ['@/views/PackagingPool#PackagingPool'],
    },
  },
  versions: { maxPerDoc: 50 },
  access: {
    create: isLoggedIn,
    read: isLoggedIn,
    update: isAdminOrPartner,
    delete: isAdmin,
  },
  hooks: {
    afterChange: [syncPackagingCash],
    afterDelete: [removePackagingCash],
  },
  fields: [
    {
      type: 'row',
      fields: [
        {
          name: 'date',
          type: 'date',
          required: true,
          defaultValue: () => new Date(),
          index: true,
          admin: {
            width: '50%',
            date: { pickerAppearance: 'dayOnly', displayFormat: 'd MMM yyyy' },
          },
        },
        money({
          name: 'amount',
          label: 'Amount spent',
          required: true,
          admin: { width: '50%', description: 'The whole bill. Boxes, tape, wrap — all of it.' },
        }),
      ],
    },
    {
      name: 'description',
      type: 'text',
      required: true,
      defaultValue: 'Boxes, tape, bubble wrap',
      admin: { description: 'What you bought, in your own words. No SKUs, no counting.' },
    },
    {
      type: 'row',
      fields: [
        {
          name: 'supplier',
          type: 'relationship',
          relationTo: 'suppliers',
          admin: { width: '50%' },
        },
        {
          name: 'paymentMethod',
          type: 'select',
          defaultValue: 'cash',
          options: PAYMENT_METHODS.map((v) => ({ label: v.toUpperCase(), value: v })),
          admin: { width: '50%' },
        },
      ],
    },
    {
      name: 'reference',
      type: 'text',
      admin: { description: 'Memo no., bKash trx id — whatever you have.' },
    },
    { name: 'receipt', type: 'upload', relationTo: 'media' },
    { name: 'notes', type: 'textarea' },
  ],
}
