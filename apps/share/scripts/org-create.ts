// Creates an organization and prints its key. The key is shown this once:
// the service keeps only its hash.
//
//   DATABASE_URL=postgres://... npm run org:create -w @yuxi/share -- "Name of the organization"

import { neon } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'
import * as schema from '../src/server/db/schema.ts'
import { newOrganizationKey, sha256 } from '../src/server/security.ts'

const name = process.argv.slice(2).join(' ').trim()
const url = process.env.DATABASE_URL
if (!name || !url) {
  console.error('Usage: DATABASE_URL=postgres://... npm run org:create -w @yuxi/share -- "Name of the organization"')
  process.exit(1)
}

const key = newOrganizationKey()
const db = drizzle(neon(url), { schema })
const [created] = await db
  .insert(schema.organizations)
  .values({ name, keyHash: sha256(key), keyPrefix: key.slice(0, 7) })
  .returning({ id: schema.organizations.id })

console.log(`Organization "${name}" created (${created.id}).`)
console.log('Key (enter it in Yuxi: Settings > Sharing). It will not be shown again:')
console.log(`\n  ${key}\n`)
