import js from '@eslint/js'
import tseslint from 'typescript-eslint'

/**
 * The rules below are the load-bearing ones. Everything else is stylistic.
 *
 * Payload runs collection hooks INSIDE a database transaction and commits only after
 * they all succeed. A nested write that is passed `req` joins that same transaction, so
 * if anything later throws, the parent document and every ledger row it spawned roll
 * back together. A nested write WITHOUT `req` opens its own connection and commits
 * independently — so a failed order leaves behind orphaned stock movements and cash
 * rows, and the books silently stop reconciling.
 *
 * That bug is invisible in testing (the happy path looks identical) and corrupts data
 * in production. It is not something to rely on remembering, so it is a lint error.
 */
export default tseslint.config(
  {
    ignores: ['.next/**', 'node_modules/**', 'src/app/(payload)/admin/importMap.js', 'src/payload-types.ts'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Anywhere a hook can live.
    files: ['src/hooks/**/*.ts', 'src/collections/**/*.ts', 'src/endpoints/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.object.name='payload'][callee.property.name=/^(create|update|delete|updateByID|deleteByID)$/]:not(:has(ObjectExpression > Property[key.name='req']))",
          message:
            'Pass `req` to this Local API call so it joins the enclosing transaction. Without it, this write commits separately and will NOT roll back if the operation fails — leaving orphaned ledger rows. e.g. payload.create({ collection, data, req })',
        },
        {
          selector:
            "CallExpression[callee.object.property.name='payload'][callee.property.name=/^(create|update|delete|updateByID|deleteByID)$/]:not(:has(ObjectExpression > Property[key.name='req']))",
          message:
            'Pass `req` to this Local API call so it joins the enclosing transaction. Without it, this write commits separately and will NOT roll back if the operation fails — leaving orphaned ledger rows. e.g. req.payload.create({ collection, data, req })',
        },
        {
          selector: "MemberExpression[object.property.name='db'][property.name='drizzle']",
          message:
            '`payload.db.drizzle` is the NON-transactional root client. Inside a hook it writes outside the transaction and will not roll back. Use `await getDb(req)` from @/db/tx instead.',
        },
      ],
    },
  },
)
