import path from 'path'
import { fileURLToPath } from 'url'

import { postgresAdapter } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres/drizzle'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import sharp from 'sharp'

import { FixedAssets } from '@/collections/FixedAssets'
import { Media } from '@/collections/Media'
import { Orders } from '@/collections/Orders'
import { PackagingPurchases } from '@/collections/PackagingPurchases'
import { Partners } from '@/collections/Partners'
import { Products } from '@/collections/Products'
import { Purchases } from '@/collections/Purchases'
import { StockMovements } from '@/collections/StockMovements'
import { Suppliers } from '@/collections/Suppliers'
import { Transactions } from '@/collections/Transactions'
import { Users } from '@/collections/Users'
import { reconcileStockCheck, reconcileStockRepair } from '@/endpoints/reconcileStock'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
    meta: {
      titleSuffix: '— Buno Home Decor',
    },
    components: {
      views: {
        // Replaces Payload's default "collection cards" home with the accounting dashboard.
        dashboard: { Component: '@/views/Dashboard#Dashboard' },
      },
    },
  },

  collections: [
    Users,
    Partners,
    Transactions,
    FixedAssets,
    Orders,
    Suppliers,
    Products,
    Purchases,
    StockMovements,
    PackagingPurchases,
    Media,
  ],

  endpoints: [reconcileStockCheck, reconcileStockRepair],

  editor: lexicalEditor(),

  db: postgresAdapter({
    pool: {
      connectionString: process.env.DATABASE_URI || '',
    },
    // Explicit > implicit. Local dev auto-syncs the schema; production runs
    // `payload migrate`. Never mix the two against the same database.
    push: process.env.NODE_ENV === 'development',
    migrationDir: path.resolve(dirname, 'migrations'),
  }),

  /**
   * Payload's schema generator won't emit CHECK constraints, so add it here (and repeat
   * it in the first migration for production).
   *
   * This is what makes overselling *impossible* rather than merely unlikely. Application
   * code can be raced: two orders confirming at once can both read "10 in stock" and both
   * commit, leaving −2. The database cannot be raced. It rejects the write, the whole
   * transaction rolls back, and the stock check becomes correct under concurrency for
   * free — without a single line of locking logic in the hooks.
   */
  onInit: async (payload) => {
    await payload.db.drizzle.execute(sql`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'products_current_stock_non_negative'
        ) THEN
          ALTER TABLE products
            ADD CONSTRAINT products_current_stock_non_negative CHECK (current_stock >= 0);
        END IF;
      END
      $$;
    `)

    // Order numbers come from a real sequence (BUNO-0001, BUNO-0002, ...). Payload's
    // schema generator won't create one, so it goes here.
    await payload.db.drizzle.execute(sql`CREATE SEQUENCE IF NOT EXISTS buno_order_seq START 1`)
  },

  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  sharp,
})
