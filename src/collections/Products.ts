import type { CollectionConfig } from 'payload'

import { isAdminOrPartner, isLoggedIn } from '@/access'
import { money } from '@/fields/money'
import { estimatedMargin, estimatedMarginPct } from '@/lib/margin'

/**
 * The things you sell. Every product here is sellable goods you hold stock of.
 *
 * Packaging is deliberately NOT a product. Boxes, tape and bubble wrap used to be stocked
 * here under a `kind` discriminator, counted and consumed line-by-line on every order — but
 * a carton is countable and a roll of tape is not, and attributing 0.4 metres of tape to one
 * order is invented precision that drifts from reality and costs more in data entry than the
 * tape is worth.
 *
 * Instead each product carries a PRESET packaging cost per unit (see `packagingCost` below),
 * charged to the order when it ships and drawn out of a single taka-denominated packaging
 * pool. One number, no SKUs, nothing to count. See lib/accounting.ts.
 */
export const Products: CollectionConfig = {
  slug: 'products',
  admin: {
    group: 'Inventory',
    useAsTitle: 'name',
    defaultColumns: ['name', 'sku', 'currentStock', 'avgCost', 'salePrice', 'estMargin'],
    description: 'Everything you hold stock of and sell.',
  },
  access: {
    create: isLoggedIn,
    read: isLoggedIn,
    update: isLoggedIn,
    delete: isAdminOrPartner,
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    {
      type: 'row',
      fields: [
        {
          name: 'sku',
          type: 'text',
          required: true,
          unique: true,
          index: true,
          admin: { width: '50%' },
        },
        { name: 'model', type: 'text', admin: { width: '50%' } },
      ],
    },
    { name: 'description', type: 'textarea' },
    {
      name: 'images',
      type: 'upload',
      relationTo: 'media',
      hasMany: true,
    },
    {
      type: 'collapsible',
      label: 'Pricing',
      fields: [
        {
          type: 'row',
          fields: [
            money({
              name: 'costPrice',
              label: 'Expected cost price',
              admin: {
                width: '50%',
                description:
                  'What you expect to pay a supplier, per unit. Planning only — real cost always comes from what you actually paid on a restock.',
              },
            }),
            money({
              name: 'salePrice',
              label: 'Sale price',
              admin: { width: '50%', description: 'What the customer pays.' },
            }),
          ],
        },
        {
          type: 'row',
          fields: [
            // The one packaging number in the system. Unlike the two estimates around it,
            // this one is REAL: when the order ships, quantity x this is charged to its cost
            // of goods and drawn out of the packaging pool. Set it once per product; you
            // never count a box again.
            money({
              name: 'packagingCost',
              label: 'Packaging cost per unit',
              admin: {
                width: '50%',
                description:
                  'Box, tape, bubble wrap for one unit. CHARGED to the order when it ships, and taken out of the packaging pool — so keep it honest.',
              },
            }),
            money({
              name: 'estTransportCost',
              label: 'Est. transport per unit',
              admin: {
                width: '50%',
                description:
                  'Planning only — never charged. The real transport cost is the courier fee on each order.',
              },
            }),
          ],
        },
        {
          type: 'row',
          fields: [
            // Computed on read, never stored — so it cannot go stale behind the numbers it is
            // derived from. A PLANNING figure: it mixes the real packaging cost with an
            // estimated transport cost, so it answers "should I be selling this at this
            // price?" and not "what did I make on order BUNO-0042?". See lib/margin.ts.
            {
              ...money({
                name: 'estMargin',
                label: 'Est. margin per unit',
                allowFractional: true,
                allowNegative: true,
                virtual: true,
                admin: {
                  width: '50%',
                  description:
                    'Sale price − cost − packaging − transport. Uses real stock cost when you hold stock, expected cost when you do not.',
                },
              }),
              hooks: { afterRead: [({ data }) => estimatedMargin(data ?? {})] },
            },
            {
              name: 'estMarginPct',
              type: 'number',
              virtual: true,
              admin: {
                width: '50%',
                readOnly: true,
                description: 'The same, as a percentage of the sale price.',
              },
              hooks: { afterRead: [({ data }) => estimatedMarginPct(data ?? {})] },
            },
          ],
        },
      ],
    },
    {
      type: 'collapsible',
      label: 'Stock',
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'currentStock',
              type: 'number',
              defaultValue: 0,
              index: true,
              admin: {
                width: '50%',
                readOnly: true,
                description: 'Running sum of all stock movements. Never edit directly.',
              },
            },
            {
              name: 'reorderPoint',
              type: 'number',
              defaultValue: 0,
              min: 0,
              admin: { width: '50%', description: 'Flag on the dashboard when stock drops to this.' },
            },
          ],
        },
        {
          type: 'row',
          fields: [
            money({
              name: 'avgCost',
              label: 'Cost per unit on hand',
              // Fractional paisa allowed on the costing fields. Freight is spread across a
              // restock by value, so a landed cost of 100.25 paisa is genuine — rounding it
              // on every restock would accumulate real drift into COGS.
              allowFractional: true,
              admin: {
                width: '50%',
                readOnly: true,
                description:
                  'Stock value ÷ units on hand. A reading of the FIFO queue, not an input to it — sales are costed from the batches themselves.',
              },
            }),
            money({
              name: 'stockValue',
              label: 'Stock value (FIFO)',
              allowFractional: true,
              admin: {
                width: '50%',
                readOnly: true,
                description:
                  'What the units on hand actually cost you, batch by batch. This is the inventory figure on the balance sheet.',
              },
            }),
          ],
        },
      ],
    },
    {
      name: 'isActive',
      type: 'checkbox',
      defaultValue: true,
      admin: { position: 'sidebar' },
    },
  ],
}
