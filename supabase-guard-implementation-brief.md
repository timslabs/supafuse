# Supabase Guard — Product & Technical Implementation Brief

## 1. Project Summary

**Working name:** `supaguard`

`supaguard` is an open-source protection and optimization layer for Supabase applications.

The goal is **not** to build another BaaS and **not** to replace Supabase.

Instead, the package should make existing Supabase applications safer and cheaper by reducing unnecessary database requests, avoiding duplicate traffic, providing optional caching, preventing common stale-cache mistakes, and eventually helping developers protect themselves from excessive egress and abusive request patterns.

The core product philosophy is:

> Developers should not need to understand caching architecture, request deduplication, Redis key design, Realtime invalidation, or egress protection just to use Supabase safely.

The package should preserve the normal Supabase developer experience as much as possible.

Ideally, developers replace:

```ts
import { createClient } from "@supabase/supabase-js"

const supabase = createClient(url, key)
```

with something close to:

```ts
import { createGuardedClient } from "@supabase-guard/core"

const supabase = createGuardedClient(url, key)
```

Their existing query code should continue to look like normal Supabase:

```ts
const { data, error } = await supabase
  .from("products")
  .select("*")
  .eq("category", "mobile")
```

Protection should happen underneath the normal SDK flow.

---

# 2. Problem Being Solved

Supabase makes it very easy for client applications to query PostgreSQL through PostgREST.

However, several application-level problems can cause unnecessary database traffic and egress:

- multiple components can execute the same query at the same time;
- React rerenders or repeated hooks can accidentally generate duplicate requests;
- developers may repeatedly request data that changes infrequently;
- caching is often implemented manually and incorrectly;
- shared caching can accidentally violate RLS or expose one user's data to another;
- developers frequently do not implement cache invalidation;
- database changes can make cached results stale;
- rate limiting and cost protection are usually considered only after an incident;
- repeated reads can consume database resources and egress even when the response is identical;
- users may not understand the architecture necessary to safely combine Redis, Supabase, Realtime, caching, and invalidation.

A typical problem:

```ts
supabase
  .from("products")
  .select("*")
```

If five components execute the exact same request simultaneously, five requests may reach Supabase.

Another problem:

```text
First query:
products = 10 rows

Cache stores 10 rows.

Later:
one product is deleted.

Next request:
cache still returns 10 rows.
```

The library must reduce unnecessary requests **without introducing unsafe stale-data or cross-user data leaks**.

---

# 3. Main Goals

The package should eventually provide:

1. **In-flight request deduplication**
2. **Optional query caching**
3. **Safe request-key generation**
4. **RLS/user-aware cache isolation**
5. **Automatic mutation-aware cache invalidation**
6. **Optional Supabase Realtime-based invalidation**
7. **Configurable cache adapters**
8. **Memory cache with zero configuration**
9. **Redis / Upstash support for distributed environments**
10. **Cache statistics and request observability**
11. **Optional rate limiting**
12. **Response-size / egress monitoring**
13. **Request budgets**
14. **Large-query warnings**
15. **Framework-safe behavior**
16. **Minimal configuration**
17. **No required architectural knowledge for beginner users**

---

# 4. Non-Goals

The first versions should NOT attempt to:

- replace Supabase;
- proxy every Supabase feature;
- build a new database;
- implement a custom PostgREST parser;
- understand every fluent Supabase query method individually;
- implement advanced SQL query-cost estimation immediately;
- guarantee perfect cache freshness for changes that occur outside the current client unless Realtime/server invalidation is enabled;
- cache mutations;
- cache sensitive data indiscriminately;
- require Redis for basic usage;
- require developers to manually create cache keys.

---

# 5. Core Architectural Idea

The preferred extension point is the HTTP/fetch layer used by `supabase-js`.

Instead of modifying Supabase's query builder, the package should intercept the **final request** after Supabase has already translated fluent calls such as:

```ts
.eq()
.in()
.order()
.limit()
.range()
.select()
.single()
```

into a PostgREST request.

High-level flow:

```text
Application
    |
    v
supabase-js query builder
    |
    v
Supabase Guard Fetch Layer
    |
    +--> normalize request
    |
    +--> generate request identity
    |
    +--> check in-flight request map
    |
    +--> check cache (when eligible)
    |
    +--> request Supabase if necessary
    |
    +--> cache safe response
    |
    v
Supabase REST/PostgREST
    |
    v
PostgreSQL
```

This makes the system less coupled to Supabase's fluent API internals.

---

# 6. Developer Experience

## 6.1 Zero-configuration usage

The simplest usage should be:

```ts
import { createGuardedClient } from "@supabase-guard/core"

export const supabase = createGuardedClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)
```

Safe defaults should activate automatically.

Suggested default behavior:

```text
In-flight deduplication    enabled
GET caching               conservative / configurable
Memory adapter             default
Mutation caching           disabled
Private-cache isolation    enabled
TTL                        short
Realtime invalidation      disabled unless configured/setup
Rate limiting              disabled initially
Observability              basic counters enabled
```

The package should work without:

- Redis;
- Upstash;
- another SaaS account;
- custom cache keys;
- manual Promise management;
- manual invalidation functions.

---

# 7. Request Deduplication

## 7.1 Definition

In-flight request deduplication means:

If multiple callers execute the **same effective request while the first request is still pending**, only one actual network request should reach Supabase.

Example:

```text
Navbar --------\
Sidebar --------+--> same user query --> ONE Supabase request
Profile Menu ---/
```

All callers receive the same result.

---

## 7.2 Important Rule

**Same table does not mean same query.**

These requests are different:

```ts
supabase
  .from("users")
  .select("*")
  .eq("country", "IN")
```

```ts
supabase
  .from("users")
  .select("*")
  .eq("country", "US")
```

```ts
supabase
  .from("users")
  .select("*")
  .eq("role", "admin")
```

The final request URLs differ, so they must not be deduplicated.

Example final representations:

```text
/rest/v1/users?select=*&country=eq.IN

/rest/v1/users?select=*&country=eq.US

/rest/v1/users?select=*&role=eq.admin
```

---

## 7.3 Deduplication Key

A request identity should include relevant elements such as:

```text
project identity
HTTP method
normalized URL/path
normalized query parameters
relevant headers
authenticated user identity / authorization context
body when relevant
```

Conceptually:

```ts
key = hash(
  project +
  method +
  normalizedUrl +
  authContext +
  relevantHeaders
)
```

Do not deduplicate simply using:

```text
table name
```

or:

```text
raw pathname
```

---

## 7.4 Query Normalization

These two queries may be logically equivalent:

```text
?country=eq.IN&role=eq.admin
```

```text
?role=eq.admin&country=eq.IN
```

The package should normalize query parameter ordering before generating the key.

Possible normalization process:

1. parse URL;
2. sort query parameters;
3. preserve repeated parameters correctly;
4. reconstruct deterministic URL;
5. combine with method and auth identity;
6. hash the result.

Do not make transformations that could change query semantics.

---

## 7.5 In-flight Implementation

Conceptual structure:

```ts
const pendingRequests = new Map<string, Promise<Response>>()
```

Flow:

```ts
async function guardedFetch(input, init) {
  const request = normalizeRequest(input, init)
  const key = createRequestKey(request)

  if (isDedupable(request) && pendingRequests.has(key)) {
    return cloneResponseFromExistingPromise(
      pendingRequests.get(key)!
    )
  }

  const promise = executeRequest(request)

  if (isDedupable(request)) {
    pendingRequests.set(key, promise)
  }

  try {
    return await promise
  } finally {
    pendingRequests.delete(key)
  }
}
```

Important implementation detail:

A `Response` body normally cannot be consumed multiple times without cloning/buffering.

The implementation must correctly support multiple consumers.

Potential approaches:

- clone `Response` per caller where possible;
- buffer body once and construct separate Response objects;
- carefully preserve headers/status/statusText.

---

# 8. Caching

Deduplication and caching are different.

```text
Deduplication:
same request while first request is still running

Caching:
reuse a completed result for a defined period
```

Example:

```text
10:00:00 Component A requests products
10:00:00 Component B requests products
```

Deduplication may reduce these to one request.

Then:

```text
10:00:30 Component C requests products
```

The original request is already complete.

Only caching can avoid the new network request.

---

# 9. Cache Safety

Caching must be conservative.

The library must **never assume that two users can share the same response merely because the URL is the same**.

Supabase RLS can return different rows for different users.

Example:

```text
GET /rest/v1/orders
Authorization: User-A-JWT
```

and:

```text
GET /rest/v1/orders
Authorization: User-B-JWT
```

can return completely different results.

Therefore this cache key would be unsafe:

```text
GET:/rest/v1/orders
```

The cache must include a safe representation of the authorization boundary.

Possible design:

```text
project
+
method
+
normalized query
+
auth identity fingerprint
```

Never store raw secrets/JWTs directly in cache keys or logs.

Use an irreversible fingerprint where appropriate.

---

# 10. Default Cache Eligibility

Suggested initial rules:

```text
SELECT / GET            potentially cacheable
INSERT                  never cache
UPDATE                  never cache
DELETE                  never cache
RPC                     disabled by default
Storage operations      separate future policy
Auth operations         do not cache by generic DB cache
Realtime operations     separate
```

Potentially sensitive tables should be easy to exclude.

Example:

```ts
createGuardedClient(url, key, {
  cache: {
    excludeTables: [
      "balances",
      "payments",
      "permissions",
      "sessions"
    ]
  }
})
```

---

# 11. Cache Adapters

The library should define an adapter interface.

Example:

```ts
interface CacheAdapter {
  get(key: string): Promise<CacheEntry | null>
  set(
    key: string,
    value: CacheEntry,
    ttlSeconds?: number
  ): Promise<void>

  delete(key: string): Promise<void>

  deleteByTags?(tags: string[]): Promise<void>

  clear?(): Promise<void>
}
```

Potential adapters:

```text
Memory
Redis
Upstash Redis
Cloudflare KV
Vercel-supported adapters
Custom adapter
```

---

# 12. Default Memory Cache

Redis should **not** be required.

Default:

```ts
createGuardedClient(url, key)
```

should use an in-memory cache where caching is enabled.

Advantages:

- zero setup;
- good local development experience;
- useful in long-running Node servers;
- useful for request deduplication;
- demonstrates package value immediately.

Limitations should be documented:

- not shared between processes;
- reset on restart;
- serverless instances may each have separate memory;
- browser cache is local to one browser;
- memory growth needs a bounded cache/LRU policy.

Use a bounded LRU/TTL implementation rather than an unbounded Map.

---

# 13. Redis Configuration

For distributed production caching:

```ts
import {
  createGuardedClient,
  RedisCacheAdapter
} from "@supabase-guard/core"

const supabase = createGuardedClient(url, key, {
  cache: {
    adapter: new RedisCacheAdapter({
      url: process.env.REDIS_URL!,
      token: process.env.REDIS_TOKEN
    }),
    ttl: 60
  }
})
```

The user provides their own Redis/Upstash credentials.

The package:

- does not own infrastructure;
- does not proxy credentials through our service;
- should never log credentials;
- should support dependency-light adapters.

---

# 14. Stale Cache Problem

Example:

```text
First request:
products = 10

Cache:
10 products

Database mutation:
one product deleted

Database:
9 products

Cache:
still 10 products
```

This is expected cache behavior unless invalidation or expiration occurs.

The package must provide freshness mechanisms.

---

# 15. Freshness Strategies

The package should eventually support:

```text
1. TTL expiration
2. mutation-aware invalidation
3. Realtime invalidation
4. stale-while-revalidate
5. manual invalidation escape hatch
```

---

# 16. Mutation-Aware Invalidation

This should be automatic for writes executed through the guarded client.

Example:

```ts
await supabase
  .from("products")
  .delete()
  .eq("id", 4)
```

Flow:

```text
DELETE request
    |
    v
Supabase
    |
success
    |
    v
Guard detects affected table = products
    |
    v
invalidate cached queries tagged "table:products"
```

The developer should NOT need to write:

```ts
cache.delete(...)
invalidateProducts(...)
refreshProducts(...)
```

---

# 17. Cache Tagging

Every cached database response should include metadata/tags.

Example:

```text
cache key:
sg:v1:<hash>

tags:
project:xyz
table:products
user:abc
operation:select
```

Initial invalidation can be coarse:

```text
DELETE/UPDATE/INSERT products
    =>
invalidate all table:products cache entries
```

This is safer and simpler than trying to determine exactly which filters are affected.

---

# 18. Why Coarse Invalidation First

Suppose the cache contains:

```text
products?category=mobile
products?category=laptop
products?price=lt.5000
products?id=eq.123
```

A sophisticated system might determine exactly which cached query is affected.

But that becomes difficult with:

- compound filters;
- OR expressions;
- relationships;
- nested selects;
- pagination;
- ordering;
- RPCs;
- joins;
- row-level security;
- generated columns.

Therefore V1 should use:

```text
table mutation
    =>
invalidate cached SELECT queries associated with that table
```

This trades cache efficiency for correctness.

Correctness should win.

---

# 19. External Database Changes

Mutation-aware invalidation only catches writes made through the guarded client.

The database could also change through:

- Supabase Dashboard;
- another browser;
- admin tools;
- backend service;
- Edge Function;
- Laravel service;
- Go service;
- SQL migration;
- another SDK instance;
- webhook consumer.

The local client cannot know about these changes automatically.

This is where optional Supabase Realtime invalidation becomes useful.

---

# 20. Realtime Invalidation

Developers should not be required to manually create Realtime subscriptions.

Desired configuration:

```ts
const supabase = createGuardedClient(url, key, {
  cache: {
    realtimeInvalidation: true
  }
})
```

Internally, the package can subscribe to relevant database-change events.

Conceptual behavior:

```text
Supabase Realtime
       |
INSERT / UPDATE / DELETE
       |
       v
Supabase Guard
       |
detect table
       |
       v
invalidate table cache
```

Example:

```text
products DELETE event
    =>
invalidate table:products
```

---

# 21. Realtime Setup Challenge

Supabase Realtime database-change subscriptions require the relevant tables/publications to be configured appropriately.

A browser package using only the anonymous key cannot necessarily perform privileged database configuration automatically.

Therefore developer setup should be automated through tooling rather than documentation-heavy manual steps.

Potential CLI:

```bash
npx supabase-guard init
```

Possible behavior:

```text
✓ project detected
✓ Supabase configuration found
✓ tables discovered
✓ migration generated
✓ guard config generated
```

Generated migration could configure required Realtime publications.

The CLI should:

- explain what it changes;
- never apply destructive SQL silently;
- generate migrations where possible;
- integrate naturally with Supabase CLI workflows.

---

# 22. Stale-While-Revalidate

Optional advanced caching mode:

```text
request
  |
  v
cached response exists but is stale
  |
  +--> return stale response immediately
  |
  +--> trigger refresh
          |
          v
       Supabase
          |
          v
      update cache
```

This is suitable for:

- public product catalogs;
- blog content;
- categories;
- profiles;
- dashboards where a few seconds of staleness are acceptable.

Avoid by default for:

- balances;
- payments;
- inventory reservation;
- permissions;
- authentication state;
- authorization-critical information.

---

# 23. Configuration Model

Simple:

```ts
createGuardedClient(url, key, {
  cache: true
})
```

Advanced:

```ts
createGuardedClient(url, key, {
  dedupe: {
    enabled: true
  },

  cache: {
    enabled: true,
    ttl: 30,
    staleWhileRevalidate: 120,

    adapter: redisAdapter,

    realtimeInvalidation: true,

    includeTables: [
      "products",
      "categories"
    ],

    excludeTables: [
      "balances",
      "payments"
    ]
  }
})
```

Eventually:

```ts
createGuardedClient(url, key, {
  protection: {
    requestsPerSecond: 20,
    maxConcurrentRequests: 10,
    warnOnLargeResponses: true,
    responseWarningBytes: 2_000_000
  }
})
```

---

# 24. Safe Defaults

A major product requirement:

**A beginner should be able to enable the package without understanding the entire caching architecture.**

Suggested behavior:

```text
dedupe                   ON
dedupe GET/HEAD only     ON
cache writes             OFF
cache RPC                OFF
memory bounded           YES
auth isolation           REQUIRED
short TTL                YES
mutation invalidation    ON for guarded writes
realtime                 opt-in
Redis                    optional
rate limiting            opt-in initially
```

If there is uncertainty about whether a request is safe to cache:

```text
do not cache
```

---

# 25. Rate Limiting

Caching alone does not solve abusive traffic.

An attacker can bypass cache hit rates by varying queries:

```text
/products?id=1
/products?id=2
/products?id=3
/products?id=4
...
```

Therefore a later protection layer should support rate limiting.

Possible dimensions:

```text
per IP
per authenticated user
per API key
per project
per table
per route
per browser/session
```

Example:

```ts
protection: {
  rateLimit: {
    requests: 100,
    window: "1m"
  }
}
```

Important limitation:

A client-side/browser-only rate limiter cannot provide serious DDoS protection because an attacker can bypass local JavaScript.

Meaningful global abuse protection requires a server/edge/proxy component.

Document this clearly.

---

# 26. Egress Protection

The original motivation includes excessive egress caused by repeated large database responses.

Future features could track:

```text
number of Supabase requests
number of dedupe hits
number of cache hits
estimated bytes avoided
response bytes
large response warnings
per-table response volume
per-user request volume
```

Potential output:

```text
Supabase Guard Stats

Requests intercepted:       4,328
Supabase requests avoided:  2,941
Dedupe hits:                  488
Cache hits:                 2,453
Estimated egress avoided:   612 MB
Largest response:           8.4 MB
```

Do not claim exact cost savings unless pricing inputs are known.

---

# 27. Request Budget

Future functionality:

```ts
protection: {
  budget: {
    maxRequestsPerMinute: 500,
    maxBytesPerHour: 100_000_000
  }
}
```

Possible actions:

```text
warn
log
emit callback
return 429
temporarily block
fallback to stale cache
```

This should likely be most useful in a server/edge deployment.

---

# 28. Large Query Warnings

The library can detect response size even without understanding SQL complexity.

Example:

```text
GET products
response: 11.8 MB
```

Possible warning:

```text
[supabase-guard]
Large Supabase response detected.

Table: products
Size: 11.8 MB
Rows: 5,000

Consider:
- selecting fewer columns
- adding pagination
- reducing nested relationships
- enabling caching
```

This is highly useful for developer education without requiring them to design protection themselves.

---

# 29. Observability

Provide optional hooks:

```ts
createGuardedClient(url, key, {
  hooks: {
    onCacheHit(event) {},
    onCacheMiss(event) {},
    onDedupHit(event) {},
    onInvalidation(event) {},
    onLargeResponse(event) {},
    onError(event) {}
  }
})
```

Potential event structure:

```ts
type GuardEvent = {
  requestId: string
  table?: string
  operation?: string
  durationMs?: number
  responseBytes?: number
  cacheKey?: string
  cacheHit?: boolean
}
```

Never emit:

- raw JWTs;
- service-role keys;
- secrets;
- private request headers by default.

---

# 30. Cache Statistics

Expose lightweight metrics:

```ts
const stats = supabase.guard.stats()
```

Potential result:

```ts
{
  interceptedRequests: 1000,
  networkRequests: 410,
  cacheHits: 430,
  dedupeHits: 160,
  cacheMisses: 410,
  invalidations: 28,
  estimatedBytesAvoided: 52428800
}
```

Do not require telemetry or send developer data to an external service.

Local-first/open-source behavior is preferred.

---

# 31. Package Structure

Potential monorepo:

```text
packages/

  core/
    guarded-client
    guarded-fetch
    normalization
    dedupe
    cache
    invalidation
    metrics

  cache-memory/
    LRU memory adapter

  cache-redis/
    Redis adapter

  cache-upstash/
    Upstash adapter

  realtime/
    automatic invalidation

  cli/
    setup
    Supabase migrations
    diagnostics

  nextjs/
    Next.js-specific helpers

  node/
    Node integration

  docs/
```

Alternative: keep V1 as one package until architecture stabilizes.

Avoid premature package fragmentation.

---

# 32. Proposed Internal Modules

```text
src/
  client/
    createGuardedClient.ts

  fetch/
    createGuardedFetch.ts
    requestClassifier.ts

  request/
    normalizeUrl.ts
    normalizeHeaders.ts
    createRequestFingerprint.ts
    identifyTable.ts

  dedupe/
    PendingRequestStore.ts

  cache/
    CacheAdapter.ts
    MemoryCacheAdapter.ts
    CacheManager.ts
    CacheEntry.ts

  invalidation/
    MutationInvalidator.ts
    CacheTagger.ts

  realtime/
    RealtimeInvalidator.ts

  metrics/
    GuardMetrics.ts

  config/
    defaults.ts
    schema.ts

  utils/
```

---

# 33. Request Classification

Before applying optimization, classify request type.

Potential classifier output:

```ts
type RequestClassification = {
  service:
    | "postgrest"
    | "auth"
    | "storage"
    | "realtime"
    | "functions"
    | "unknown"

  method: string

  table?: string

  operation?:
    | "select"
    | "insert"
    | "update"
    | "delete"
    | "rpc"
    | "unknown"

  cacheable: boolean

  dedupable: boolean
}
```

V1 should focus primarily on PostgREST reads.

---

# 34. Mutation Invalidation Workflow

Example:

```text
PATCH /rest/v1/products?id=eq.123
```

After successful response:

```text
classify request
  =>
service = postgrest
operation = update
table = products
```

Then:

```text
cache.invalidateTag("table:products")
```

Do not invalidate before successful mutation unless intentionally using optimistic behavior.

If the mutation fails:

```text
keep existing cache
```

---

# 35. Browser vs Server Considerations

Behavior differs significantly by runtime.

## Browser

Memory cache:

```text
shared within current JS context
not shared across users
not shared across devices
```

Useful for:

- dedupe;
- short-lived read caching.

But client-side rate limiting is not security.

## Node server

Memory cache can be useful but is process-local.

Multiple replicas require Redis or another shared cache.

## Serverless

Memory may:

- survive some warm invocations;
- disappear unexpectedly;
- differ between instances.

Therefore distributed caching should be recommended for stable cross-instance caching.

---

# 36. Next.js Considerations

Next.js can introduce its own fetch caching and server rendering behavior.

The package should avoid conflicting silently with framework behavior.

Requirements:

- test App Router;
- test Server Components;
- test Route Handlers;
- test browser client;
- document cache interaction;
- avoid assuming that the runtime's global `fetch` has browser-default behavior.

Potential future package:

```text
@supabase-guard/nextjs
```

with explicit integration.

---

# 37. Security Requirements

This is critical.

## Never:

- use raw JWT as a cache key visible to logs;
- share user-specific cached data across auth contexts;
- cache service-role responses into public browser cache;
- cache mutation responses as normal reads;
- cache authorization-sensitive RPC calls by default;
- trust table name alone as request identity;
- log Supabase keys;
- make private cache entries publicly enumerable.

## Prefer:

```text
hash auth identity
namespace keys by project
namespace keys by environment
conservative cache eligibility
bounded TTL
explicit unsafe-mode escape hatches
```

---

# 38. Potential Cache Key Format

Internal human-readable structure before hashing:

```text
version:v1
project:<project-id>
service:postgrest
method:GET
path:/rest/v1/products
query:category=eq.mobile&select=id,name,price
auth:<fingerprint>
accept:<relevant representation>
```

Then:

```text
sg:v1:<sha256>
```

Tags:

```text
table:products
project:<id>
user:<fingerprint>
```

---

# 39. Handling Headers

The library must determine which headers can alter response semantics.

Candidates may include:

- Authorization
- Accept
- Accept-Profile
- Content-Profile
- Prefer
- Range
- Range-Unit

Do not blindly include every header in the cache key, as volatile headers could destroy cache hit rates.

Do not omit headers that change Supabase/PostgREST semantics.

This requires careful tests.

---

# 40. Caching Response Metadata

A cache entry should preserve enough information to reconstruct a valid `Response`.

Example:

```ts
type CacheEntry = {
  status: number
  statusText: string
  headers: Record<string, string>
  body: ArrayBuffer | string

  createdAt: number
  expiresAt: number

  tags: string[]

  metadata?: {
    responseBytes?: number
    table?: string
  }
}
```

Be careful with:

- content-range;
- pagination;
- content-type;
- status codes;
- `.single()` behavior.

---

# 41. Cache Invalidation + Pagination

If `products` changes, cached pages may all become stale:

```text
products?limit=20&offset=0
products?limit=20&offset=20
products?limit=20&offset=40
```

Therefore coarse table invalidation is correct for early versions.

Trying to invalidate only the page containing the modified row is unsafe because insert/delete can shift pagination boundaries.

---

# 42. Configuration Philosophy

There should be two audiences.

## Beginner

```ts
createGuardedClient(url, key)
```

or:

```ts
createGuardedClient(url, key, {
  cache: true
})
```

## Advanced user

```ts
createGuardedClient(url, key, {
  dedupe: {
    enabled: true
  },

  cache: {
    enabled: true,
    ttl: 30,
    adapter,
    realtimeInvalidation: true,
    excludeTables: ["payments"]
  },

  protection: {
    largeResponseWarningBytes: 2_000_000
  },

  hooks: {
    onCacheHit(event) {}
  }
})
```

Defaults must be safe enough that beginners are not required to become infrastructure engineers.

---

# 43. Error Handling

The guard layer must never silently break Supabase semantics.

If cache infrastructure fails:

Recommended default:

```text
cache adapter error
    =>
log/callback
    =>
fall through to Supabase
```

Caching should normally fail open.

Example:

```text
Redis unavailable
    =>
query Supabase directly
```

Do not make application reads fail solely because optional caching failed unless strict mode is explicitly configured.

---

# 44. Cache Stampede Prevention

Caching plus deduplication should prevent a local cache stampede.

Example:

```text
cache expires

100 requests arrive
```

Without dedupe:

```text
100 Supabase requests
```

With in-flight dedupe:

```text
1 Supabase request
99 await same refresh
```

This interaction should be deliberately designed.

Distributed cache stampede prevention across multiple server replicas is a later problem and may require Redis locks.

---

# 45. V1 Recommended Scope

Build the smallest useful, safe product.

## V1

```text
createGuardedClient()
custom fetch interception
PostgREST request classification
normalized query fingerprints
in-flight GET deduplication
bounded memory cache
optional read caching
per-auth cache isolation
automatic table tagging
automatic mutation invalidation
basic statistics
large-response logging
tests
documentation
```

Do NOT make Realtime, Redis, rate limiting, and sophisticated query analysis blockers for V1.

---

# 46. V1.1

```text
Redis adapter
Upstash adapter
custom adapter interface stabilization
stale-while-revalidate
cache hooks
better diagnostics
Next.js compatibility validation
```

---

# 47. V2

```text
automatic Realtime invalidation
CLI setup
Supabase migration generator
cross-instance cache invalidation
cache inspector/dev tools
advanced metrics
```

---

# 48. V3 / Protection Layer

```text
rate limiting
request budgets
response-size budgets
egress estimation
concurrency limiting
abuse detection
optional edge/proxy deployment
distributed locks
query warnings
```

---

# 49. Important Product Distinction

Existing libraries already provide some Supabase caching functionality.

Therefore this project should **not** position itself merely as:

> Supabase caching library

The broader positioning should be:

> Automatic request optimization and cost protection for Supabase.

Potential user-facing promise:

```text
Keep Supabase.
Reduce duplicate requests.
Cache safely.
Avoid stale-cache mistakes.
Understand your egress.
```

or:

> Protect your Supabase app from unnecessary requests and unexpected egress without redesigning your application.

---

# 50. Main Differentiators

The package should eventually differentiate through the combination of:

```text
zero-config request deduplication
safe cache isolation
automatic invalidation
optional Realtime invalidation
easy adapters
request observability
large-response warnings
egress awareness
future rate limiting/cost protection
normal supabase-js developer experience
```

The differentiator is the **automatic architecture**, not just the existence of Redis caching.

---

# 51. Example Ideal Experience

Install:

```bash
npm install @supabase-guard/core
```

Change:

```ts
import { createClient } from "@supabase/supabase-js"
```

to:

```ts
import { createGuardedClient } from "@supabase-guard/core"
```

Use normally:

```ts
const supabase = createGuardedClient(url, key)

const { data } = await supabase
  .from("products")
  .select("*")
```

Developer receives console/dev metrics:

```text
Supabase Guard

GET products
cache MISS
network 183ms
response 184 KB

GET products
cache HIT
response avoided: ~184 KB
```

Concurrent query:

```text
GET profile?id=123
request A -> network
request B -> deduped
request C -> deduped
```

Mutation:

```text
DELETE products?id=4
success

invalidated:
table:products
4 cached queries
```

The developer writes no cache code.

---

# 52. Acceptance Criteria for First Prototype

The initial prototype is successful when all of the following work:

## Client compatibility

Existing code can still do:

```ts
supabase.from("products").select("*")
```

without learning a new query API.

## Deduplication

Two simultaneous identical SELECT requests result in one actual network request.

## Different filters

These produce separate requests:

```ts
.eq("country", "IN")
```

and:

```ts
.eq("country", "US")
```

## Normalization

Equivalent parameter ordering produces the same request fingerprint where semantics are equivalent.

## Auth isolation

Identical query URLs for different authenticated users cannot share unsafe cached responses.

## Cache

A completed eligible query can be returned from memory cache within TTL.

## Mutation invalidation

Successful INSERT/UPDATE/DELETE to a table invalidates cached reads associated with that table.

## Failed mutation

A failed mutation does not unnecessarily invalidate valid cache.

## Response fidelity

Cached/deduped responses preserve:

```text
status
headers
body
Supabase behavior
```

## Failure behavior

If cache adapter fails, the request still reaches Supabase unless strict behavior is explicitly requested.

## Metrics

At minimum track:

```text
network requests
dedupe hits
cache hits
cache misses
invalidations
response bytes observed
```

---

# 53. Testing Requirements

Tests should include:

## Request identity

- query ordering;
- repeated query params;
- filters;
- range;
- ordering;
- pagination;
- select expressions;
- different auth;
- different projects;
- different methods.

## Deduplication

- identical concurrent requests;
- requests after first request completes;
- failed network requests;
- aborted requests;
- multiple consumers of response body.

## Cache

- TTL expiration;
- cache hit;
- cache miss;
- bounded memory;
- header preservation;
- content-range preservation.

## Invalidation

- insert;
- update;
- delete;
- mutation failure;
- multiple cached filters on same table;
- pagination cache invalidation.

## Security

- User A vs User B;
- anonymous vs authenticated;
- service-role usage;
- secrets absent from logs;
- cache namespaces.

---

# 54. Open Technical Questions for the AI Agent

The implementation agent should investigate before locking architecture:

1. What is the most stable supported way to inject/intercept `fetch` in the current `@supabase/supabase-js` version?
2. Can `createGuardedClient()` wrap `createClient()` cleanly without breaking generic TypeScript database types?
3. Which headers materially affect PostgREST response semantics?
4. How should `Response` bodies be duplicated safely for multiple deduped callers?
5. How are abort signals handled when several callers share one in-flight request?
6. If one deduped caller aborts, should the underlying request continue for the remaining callers?
7. How should cache invalidation identify the table reliably from REST paths?
8. How should schema-qualified tables be represented?
9. How should `.schema()` affect cache namespaces?
10. Should authenticated browser queries be cached by default or should V1 cache only anonymous/public reads unless explicitly enabled?
11. How should user identity be fingerprinted without storing JWT content?
12. Which PostgREST response headers must be persisted?
13. How does Next.js custom fetch behavior interact with Supabase global fetch configuration?
14. How should SSR request scopes differ from cross-request server caching?
15. Which existing Supabase cache libraries can be reused or learned from instead of rebuilding solved pieces?

---

# 55. Recommended Conservative Decision for V1

If there is uncertainty around private query caching, prefer:

```text
Deduplication:
enabled for safe GET requests

Caching:
anonymous/public reads by default

Authenticated caching:
opt-in initially
```

Then expand after security tests are strong.

This is preferable to accidentally shipping cross-user cache leakage.

---

# 56. Naming

Working package names:

```text
supabase-guard
supabase-shield
supaguard
supabase-safe
supabase-protect
```

The exact name is not a blocker for architecture.

Use `supaguard` as the product and package name.

Before publishing under a name containing `Supabase`, verify trademark and ecosystem naming guidelines.

---

# 57. README-Level Value Proposition

Possible concise description:

> `supaguard` is a drop-in optimization and protection layer for `supabase-js`. It deduplicates concurrent reads, optionally caches safe queries, automatically invalidates cached table data after mutations, and helps developers reduce unnecessary Supabase requests and egress without redesigning their application.

---

# 58. Guiding Principles

When making implementation decisions, prioritize in this order:

1. **Security**
2. **Correctness**
3. **Compatibility with Supabase**
4. **Easy developer experience**
5. **Predictable behavior**
6. **Performance**
7. **Cache hit rate**
8. **Advanced optimization**

Never sacrifice correctness or user isolation merely to improve cache-hit percentages.

The package is valuable because it allows developers to use good architecture **without needing to know that architecture in advance**.

That should remain the central design principle throughout implementation.
