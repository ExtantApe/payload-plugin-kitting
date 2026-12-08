import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { buildConfig, getPayload, type CollectionBeforeChangeHook, type CollectionConfig, type Payload, type PayloadRequest } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { kittingPlugin } from '../src/index.js'
import { asInternal, INTERNAL } from '../src/stock.js'

// Payload runs a bulk operation's documents in parallel on one request. These tests hold one sibling open at a gate
// and check that the other can't see or clear its internal mark, and that the caller's request.context is left alone.
// Made-up supplies, their own database, transactions off so two writes can share one request.

type Doc = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))
  let reach!: () => void
  const reached = new Promise<void>((resolve) => (reach = resolve))
  return { open, opened, reach, reached }
}

/** Gates keyed by item name, waited on inside the item's beforeChange, before or after Kitting's own hook. */
const before = new Map<string, ReturnType<typeof gate>>()
const after = new Map<string, ReturnType<typeof gate>>()
/** What each item write saw as its internal mark, by item name. */
const seen: { name: string; operation: string; internal: boolean }[] = []

const hold =
  (gates: Map<string, ReturnType<typeof gate>>): CollectionBeforeChangeHook =>
  async ({ data, originalDoc, operation, req }) => {
    const name = String(data.name ?? originalDoc?.name)
    if (gates === before) seen.push({ name, operation, internal: Boolean(req.context?.[INTERNAL]) })
    const g = gates.get(name)
    if (g) {
      gates.delete(name)
      g.reach()
      await g.opened
    }
    return data
  }

const withGates = (c: CollectionConfig): CollectionConfig => ({
  ...c,
  hooks: { ...c.hooks, beforeChange: [hold(before), ...(c.hooks?.beforeChange ?? []), hold(after)] },
})

let payload: Payload
let mongo: MongoMemoryReplSet

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
  payload = await getPayload({
    key: 'child-req',
    config: await buildConfig({
      secret: 'test-secret-not-for-production',
      telemetry: false,
      typescript: { autoGenerate: false },
      db: mongooseAdapter({ url: mongo.getUri('child-req'), transactionOptions: false }),
      collections: [{ slug: 'users', auth: true, fields: [] }],
      admin: { user: 'users' },
      plugins: [kittingPlugin({ overrides: { items: withGates } })],
    }),
  })
}, 180_000)

afterAll(async () => {
  await payload?.destroy()
  await mongo?.stop()
})

const sharedReq = () => ({ context: { host: 'kept' } }) as unknown as PayloadRequest
const item = (name: string, extra: Doc = {}) => payload.create({ collection: 'supply-items' as never, data: { name, unit: 'each', ...extra } as never, depth: 0 }) as Promise<Doc>
const onHand = async (doc: Doc) => ((await payload.findByID({ collection: 'supply-items' as never, id: doc.id, depth: 0 })) as Doc).onHand

describe('asInternal', () => {
  it('marks only its own request, so a sibling can neither see nor clear the mark', async () => {
    const req = { context: { host: 'kept' } } as Doc
    const g = gate()
    const order: string[] = []
    const a = asInternal(req, { by: 'a' }, async (r) => {
      order.push(`a sees ${r.context[INTERNAL].by}`)
      g.reach()
      await g.opened
      order.push(`a still sees ${r.context?.[INTERNAL]?.by}`)
    })
    await g.reached
    expect(req.context[INTERNAL]).toBeUndefined()
    await asInternal(req, { by: 'b' }, async (r) => void order.push(`b sees ${r.context[INTERNAL].by}`))
    expect(req.context[INTERNAL]).toBeUndefined()
    g.open()
    await a
    expect(order).toEqual(['a sees a', 'b sees b', 'a still sees a'])
    expect(req.context).toEqual({ host: 'kept' })
  })

  it('keeps the caller’s user and transaction, and leaves the caller’s context object as it was', async () => {
    const context = { host: 'kept' }
    const req = { context, transactionID: 'tx-1', user: { id: 'u1' } } as Doc
    await asInternal(req, {}, async (r) => {
      expect(r.transactionID).toBe('tx-1')
      expect(r.user).toEqual({ id: 'u1' })
      expect(r.context.host).toBe('kept')
      r.context.extra = 'nested call'
    })
    expect(req.context).toBe(context)
    expect(context).toEqual({ host: 'kept' })
  })
})

describe('two writes running in parallel on one request', () => {
  it('each movement updates its own item as the plugin, while the other is held open', async () => {
    const [a, b] = [await item('Gate swab A'), await item('Gate swab B')]
    seen.length = 0
    const req = sharedReq()
    // A is the first to enter its internal write; B enters next and is held until A has finished.
    const ga = gate()
    const gb = gate()
    before.set('Gate swab A', ga)
    before.set('Gate swab B', gb)
    const moveA = payload.create({ collection: 'supply-movements' as never, data: { item: a.id, kind: 'received', quantity: 5 } as never, req })
    await ga.reached
    const moveB = payload.create({ collection: 'supply-movements' as never, data: { item: b.id, kind: 'received', quantity: 3 } as never, req })
    await gb.reached
    expect(req.context[INTERNAL]).toBeUndefined()
    ga.open()
    await moveA
    expect(req.context[INTERNAL]).toBeUndefined()
    gb.open()
    await moveB
    expect(await onHand(a)).toBe(5)
    expect(await onHand(b)).toBe(3)
    expect(seen.filter((s) => s.operation === 'update')).toEqual([
      { name: 'Gate swab A', operation: 'update', internal: true },
      { name: 'Gate swab B', operation: 'update', internal: true },
    ])
    expect(req.context).toEqual({ host: 'kept' })
  })

  it('gives each new item its own opening lot when two creates share a request', async () => {
    const req = sharedReq()
    const g = gate()
    after.set('Gate gloves A', g)
    const createA = payload.create({ collection: 'supply-items' as never, data: { name: 'Gate gloves A', unit: 'each', trackLots: true, openingStock: 4, openingLotNumber: 'LOT-A' } as never, req, depth: 0 }) as Promise<Doc>
    await g.reached
    const b = (await payload.create({ collection: 'supply-items' as never, data: { name: 'Gate gloves B', unit: 'each', trackLots: true, openingStock: 2, openingLotNumber: 'LOT-B' } as never, req, depth: 0 })) as Doc
    g.open()
    const a = await createA
    const lotsOf = async (doc: Doc) =>
      ((await payload.find({ collection: 'supply-lots' as never, where: { item: { equals: doc.id } }, pagination: false, depth: 0 })).docs as Doc[]).map((l) => [l.lotNumber, l.onHand])
    expect(await lotsOf(a)).toEqual([['LOT-A', 4]])
    expect(await lotsOf(b)).toEqual([['LOT-B', 2]])
    expect(req.context).toEqual({ host: 'kept' })
    const raw = await payload.db.collections['supply-items']!.findOne({ _id: a.id }).lean()
    expect(raw).not.toHaveProperty('openingLotNumber')
  })
})
