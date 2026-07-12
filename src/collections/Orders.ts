import type { CollectionConfig } from 'payload'

import { isAdmin, isLoggedIn } from '@/access'
import { money } from '@/fields/money'
import { computeOrder } from '@/hooks/orders/compute'
import { syncOrderCash } from '@/hooks/orders/syncCash'
import { removeOrderStock, syncOrderStock } from '@/hooks/orders/syncStock'
import { PAYMENT_METHODS } from '@/lib/accounting'
import {
  COURIERS,
  ORDER_CHANNELS,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  PAYMENT_TYPE_LABELS,
  PAYMENT_TYPES,
} from '@/lib/orderStatus'

export const Orders: CollectionConfig = {
  slug: 'orders',
  admin: {
    group: 'Orders',
    useAsTitle: 'orderNumber',
    defaultColumns: ['orderNumber', 'date', 'customerName', 'status', 'total', 'amountDue'],
    listSearchableFields: ['orderNumber', 'customerName', 'customerPhone', 'trackingId'],
    description:
      'Stock leaves at Confirmed. Revenue counts at Delivered. Advances are cash the day they arrive.',
  },
  versions: { maxPerDoc: 50 },
  access: {
    create: isLoggedIn,
    read: isLoggedIn,
    update: isLoggedIn,
    delete: isAdmin,
  },
  hooks: {
    beforeChange: [computeOrder],
    afterChange: [syncOrderStock, syncOrderCash],
    afterDelete: [removeOrderStock],
  },
  fields: [
    {
      type: 'row',
      fields: [
        {
          name: 'orderNumber',
          type: 'text',
          unique: true,
          index: true,
          admin: { width: '34%', readOnly: true, description: 'Assigned automatically.' },
        },
        {
          name: 'date',
          type: 'date',
          required: true,
          defaultValue: () => new Date(),
          index: true,
          admin: {
            width: '33%',
            date: { pickerAppearance: 'dayOnly', displayFormat: 'd MMM yyyy' },
          },
        },
        {
          name: 'status',
          type: 'select',
          required: true,
          defaultValue: 'pending',
          index: true,
          options: ORDER_STATUSES.map((v) => ({ label: ORDER_STATUS_LABELS[v], value: v })),
          admin: { width: '33%' },
        },
      ],
    },

    {
      type: 'tabs',
      tabs: [
        // ---------------------------------------------------------------- customer
        {
          label: 'Customer',
          fields: [
            {
              type: 'row',
              fields: [
                { name: 'customerName', type: 'text', required: true, admin: { width: '50%' } },
                { name: 'customerPhone', type: 'text', required: true, admin: { width: '50%' } },
              ],
            },
            { name: 'customerAddress', type: 'textarea' },
            {
              type: 'row',
              fields: [
                { name: 'city', type: 'text', admin: { width: '50%' } },
                {
                  name: 'channel',
                  type: 'select',
                  defaultValue: 'facebook',
                  options: ORDER_CHANNELS.map((v) => ({
                    label: v.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
                    value: v,
                  })),
                  admin: { width: '50%' },
                },
              ],
            },
          ],
        },

        // ---------------------------------------------------------------- items
        {
          label: 'Items',
          fields: [
            {
              name: 'items',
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
                      name: 'unitPrice',
                      label: 'Sold at',
                      required: true,
                      admin: { width: '40%' },
                    }),
                  ],
                },
                {
                  type: 'row',
                  fields: [
                    {
                      name: 'returnedQty',
                      type: 'number',
                      defaultValue: 0,
                      min: 0,
                      admin: {
                        width: '25%',
                        description: 'Customer kept 2 of 3? Put 1 here.',
                      },
                    },
                    money({
                      name: 'unitCostSnapshot',
                      label: 'Cost at sale',
                      allowFractional: true,
                      admin: {
                        width: '25%',
                        readOnly: true,
                        description: 'Frozen when confirmed. Never changes.',
                      },
                    }),
                    money({
                      name: 'packagingCostSnapshot',
                      label: 'Packaging at sale',
                      allowFractional: true,
                      admin: {
                        width: '25%',
                        readOnly: true,
                        description: "The product's packaging preset, frozen when confirmed.",
                      },
                    }),
                    money({
                      name: 'lineTotal',
                      label: 'Line total',
                      admin: { width: '25%', readOnly: true },
                    }),
                  ],
                },
              ],
            },
          ],
        },

        // ---------------------------------------------------------------- money
        {
          label: 'Money',
          fields: [
            {
              type: 'row',
              fields: [
                money({
                  name: 'deliveryCharge',
                  label: 'Delivery charged to customer',
                  admin: { width: '50%' },
                }),
                money({ name: 'discount', admin: { width: '50%' } }),
              ],
            },
            {
              type: 'row',
              fields: [
                money({
                  name: 'courierFee',
                  label: 'Courier fee we pay',
                  admin: {
                    width: '50%',
                    description: 'Our cost. Stays spent even if the order is returned.',
                  },
                }),
                money({
                  name: 'returnShippingFee',
                  label: 'Return shipping we pay',
                  admin: { width: '50%', description: 'On an RTO you often pay both ways.' },
                }),
              ],
            },
            {
              name: 'payments',
              type: 'array',
              labels: { plural: 'Payments', singular: 'Payment' },
              admin: {
                description:
                  'Money actually received. An advance is cash on hand the day it lands — but it is not revenue until the order is delivered.',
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
                      admin: {
                        width: '25%',
                        date: { pickerAppearance: 'dayOnly', displayFormat: 'd MMM yyyy' },
                      },
                    },
                    money({ name: 'amount', required: true, admin: { width: '25%' } }),
                    {
                      name: 'type',
                      type: 'select',
                      required: true,
                      defaultValue: 'cod_collection',
                      options: PAYMENT_TYPES.map((v) => ({
                        label: PAYMENT_TYPE_LABELS[v],
                        value: v,
                      })),
                      admin: { width: '30%' },
                    },
                    {
                      name: 'method',
                      type: 'select',
                      defaultValue: 'bkash',
                      options: PAYMENT_METHODS.map((v) => ({ label: v.toUpperCase(), value: v })),
                      admin: { width: '20%' },
                    },
                  ],
                },
              ],
            },
          ],
        },

        // ---------------------------------------------------------------- shipping
        {
          label: 'Shipping',
          fields: [
            {
              type: 'row',
              fields: [
                {
                  name: 'courier',
                  type: 'select',
                  options: COURIERS.map((v) => ({ label: v.toUpperCase(), value: v })),
                  admin: { width: '50%' },
                },
                { name: 'trackingId', type: 'text', admin: { width: '50%' } },
              ],
            },
            {
              name: 'paymentMethod',
              type: 'select',
              defaultValue: 'cash',
              options: PAYMENT_METHODS.map((v) => ({ label: v.toUpperCase(), value: v })),
              admin: { description: 'How we pay the courier.' },
            },
            { name: 'notes', type: 'textarea' },
          ],
        },
      ],
    },

    // ------------------------------------------------------------------ sidebar totals
    money({
      name: 'subtotal',
      admin: { position: 'sidebar', readOnly: true },
    }),
    money({
      name: 'total',
      label: 'Total billed',
      admin: { position: 'sidebar', readOnly: true },
    }),
    money({
      name: 'amountPaid',
      label: 'Paid so far',
      allowNegative: true,
      admin: { position: 'sidebar', readOnly: true },
    }),
    money({
      name: 'amountDue',
      label: 'Still due',
      allowNegative: true,
      admin: { position: 'sidebar', readOnly: true },
    }),
    money({
      name: 'netRevenue',
      label: 'Net sale value',
      allowNegative: true,
      admin: {
        position: 'sidebar',
        readOnly: true,
        description: 'After returns. Counts as revenue only once delivered.',
      },
    }),
    money({
      name: 'packagingTotal',
      label: 'Packaging used',
      allowFractional: true,
      admin: {
        position: 'sidebar',
        readOnly: true,
        description:
          "Each product's packaging preset x how many shipped. Drawn from the packaging pool. Spent for good — an RTO does not give the box back.",
      },
    }),
    money({
      name: 'cogsTotal',
      label: 'Cost of goods',
      allowFractional: true,
      allowNegative: true,
      admin: {
        position: 'sidebar',
        readOnly: true,
        description: 'Goods kept, at what they cost you, plus the packaging above.',
      },
    }),
    money({
      name: 'grossProfit',
      label: 'Gross profit',
      allowFractional: true,
      allowNegative: true,
      admin: {
        position: 'sidebar',
        readOnly: true,
        description:
          'Net sale − cost of goods (which includes packaging). Courier fees are counted separately, as expenses.',
      },
    }),

    // ------------------------------------------------------------------ timestamps
    {
      type: 'collapsible',
      label: 'History',
      admin: { initCollapsed: true },
      fields: [
        {
          type: 'row',
          fields: [
            { name: 'confirmedAt', type: 'date', index: true, admin: { width: '20%', readOnly: true } },
            { name: 'shippedAt', type: 'date', admin: { width: '20%', readOnly: true } },
            // deliveredAt is what revenue reporting keys off — indexed, and immutable
            // once set, so a later return cannot rewrite a closed month.
            { name: 'deliveredAt', type: 'date', index: true, admin: { width: '20%', readOnly: true } },
            { name: 'returnedAt', type: 'date', index: true, admin: { width: '20%', readOnly: true } },
            { name: 'cancelledAt', type: 'date', admin: { width: '20%', readOnly: true } },
          ],
        },
      ],
    },
  ],
}
