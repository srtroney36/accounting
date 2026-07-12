import type { CollectionConfig } from 'payload'

import { isAdmin, isAdminOrPartner, isLoggedIn } from '@/access'
import { money } from '@/fields/money'
import { computeLandedCosts, removePurchase, syncPurchase } from '@/hooks/purchases/sync'
import { PAYMENT_METHODS } from '@/lib/accounting'

/**
 * A restock — one delivery from one supplier, with however many products on it.
 *
 * Saving this does three things at once, atomically: adds the units to stock as a new FIFO
 * cost batch, remembers what that batch cost (landed, freight included), and takes the cash
 * out of the pool.
 *
 * The batch is the unit of costing. Restock the same vase at ৳100 today and ৳120 next
 * month and you are holding two batches, not one blended number — and the ৳100 ones go out
 * of the door first. See lib/fifo.ts.
 */
export const Purchases: CollectionConfig = {
  slug: 'purchases',
  admin: {
    group: 'Inventory',
    useAsTitle: 'reference',
    defaultColumns: ['date', 'supplier', 'reference', 'total'],
    description: 'Restocks. Cash comes out of the pool; units go into stock.',
  },
  versions: { maxPerDoc: 50 },
  access: {
    create: isLoggedIn,
    read: isLoggedIn,
    update: isAdminOrPartner,
    delete: isAdmin,
  },
  hooks: {
    beforeChange: [computeLandedCosts],
    afterChange: [syncPurchase],
    afterDelete: [removePurchase],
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
            width: '34%',
            date: { pickerAppearance: 'dayOnly', displayFormat: 'd MMM yyyy' },
          },
        },
        {
          name: 'supplier',
          type: 'relationship',
          relationTo: 'suppliers',
          admin: { width: '33%' },
        },
        {
          name: 'reference',
          type: 'text',
          admin: { width: '33%', description: 'Supplier invoice / memo no.' },
        },
      ],
    },
    {
      name: 'lines',
      type: 'array',
      required: true,
      minRows: 1,
      labels: { plural: 'Items', singular: 'Item' },
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'product',
              type: 'relationship',
              relationTo: 'products',
              required: true,
              admin: { width: '40%' },
            },
            {
              name: 'quantity',
              type: 'number',
              required: true,
              min: 1,
              defaultValue: 1,
              admin: { width: '20%' },
            },
            money({
              name: 'unitCost',
              label: 'Unit cost',
              required: true,
              admin: { width: '40%', description: 'What the supplier charged, per unit.' },
            }),
          ],
        },
        {
          type: 'row',
          fields: [
            money({
              name: 'landedUnitCost',
              label: 'Landed unit cost',
              allowFractional: true,
              admin: {
                width: '50%',
                readOnly: true,
                description: 'Unit cost + its share of freight. This is what stock is valued at.',
              },
            }),
            money({
              name: 'lineTotal',
              label: 'Line total',
              admin: { width: '50%', readOnly: true },
            }),
          ],
        },
      ],
    },
    {
      type: 'row',
      fields: [
        money({
          name: 'additionalCosts',
          label: 'Freight / transport',
          admin: {
            width: '50%',
            description:
              'Spread across the items above, by value. Leave out and your margins will look better than they are.',
          },
        }),
        {
          name: 'paymentMethod',
          type: 'select',
          defaultValue: 'bkash',
          options: PAYMENT_METHODS.map((v) => ({ label: v.toUpperCase(), value: v })),
          admin: { width: '50%' },
        },
      ],
    },
    money({
      name: 'total',
      label: 'Total paid',
      admin: {
        readOnly: true,
        description: 'Items + freight. This is what leaves the pool.',
      },
    }),
    { name: 'notes', type: 'textarea' },
  ],
}
