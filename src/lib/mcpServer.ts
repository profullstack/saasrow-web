// A minimal Model Context Protocol server.
//
// Implemented directly against the JSON-RPC wire format rather than pulling in
// the MCP SDK: the surface is a handful of tools, and the SDK's transport
// abstractions assume a long-lived process rather than a serverless handler.
//
// Transport is "streamable HTTP": the client POSTs a JSON-RPC request and gets
// a JSON-RPC response back. We are stateless -- no session id, no SSE stream --
// which is a legal subset and means any instance can serve any request.
//
// Reading tools are open. Writing tools (your own listings) need the caller
// to have sent an API key; the route resolves it and passes it in as context.

import {
  queryProducts,
  getProduct,
  listCategories,
  serializeProduct,
  MAX_PAGE_SIZE,
} from './distribution'
import {
  createListing,
  listOwnedListings,
  getOwnedListing,
  updateOwnedListing,
  setOwnedListingImages,
  deleteOwnedListing,
} from './listings'
import { vocabularyManifest } from './vocab'
import { siteUrl } from './structuredData'
import { ApiError } from './publicApi'
import { LISTING_LIMITS } from './listingInput'
import { decodeBase64Image, type ListingImageKind } from './listingImageRules'
import type { ApiPrincipal } from './apiAuth'
import { checkOwnedBadge, getOwnedBadge } from './badge'
import { getAdultListing, isAdultListing, listAdultListings } from './adult'
import { ADULT_SIGN_IN_MESSAGE, isAdultCategory } from './adultShared'
import { karmaRules, karmaSummary, leaderboard, redeemCredit } from './karma'
import { KARMA_PER_CREDIT, parsePeriod } from './karmaRules'
import { createInviteFor, inviteOverview, redeemCreditCode } from './credits'
import { siteOriginFrom } from './inviteRules'
import { WebhookError } from '@profullstack/webhooks'
import { getHooks, WEBHOOK_EVENT_HELP, WEBHOOK_EVENT_TYPES } from './webhooks/hub'
import { TOOL_SCHEMAS } from '@profullstack/bulk-submit/mcp'

const SITE_ORIGIN = 'https://saasrow.pwa.pit.world'
const mcpOrigin = (ctx: McpContext) => (ctx.request ? siteOriginFrom(ctx.request.headers) : SITE_ORIGIN)

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
export const DEFAULT_PROTOCOL_VERSION = '2025-06-18'

export interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

/** Per-request context: who, if anyone, the caller authenticated as. */
export interface McpContext {
  principal?: ApiPrincipal | null
  /** The HTTP request, for links built from its host and the caller's address. */
  request?: Request
}

type JsonRpcResult = { jsonrpc: '2.0'; id: string | number | null; result: unknown }
type JsonRpcError = {
  jsonrpc: '2.0'
  id: string | number | null
  error: { code: number; message: string }
}
export type JsonRpcResponse = JsonRpcResult | JsonRpcError

const ok = (id: string | number | null, result: unknown): JsonRpcResult => ({
  jsonrpc: '2.0',
  id,
  result,
})

const fail = (
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcError => ({ jsonrpc: '2.0', id, error: { code, message } })

const VOCAB_HINT = 'Controlled vocabulary term; call get_vocabulary for the list.'

/** Fields a maker may set on their listing; shared by create and update. */
const LISTING_PROPERTIES = {
  name: { type: 'string', description: `Product name (max ${LISTING_LIMITS.title} characters).` },
  website: { type: 'string', description: 'Product website URL.' },
  description: {
    type: 'string',
    description: `What the product does (max ${LISTING_LIMITS.description} characters).`,
  },
  category: { type: 'string', description: 'Category name; call list_categories for what exists.' },
  tags: {
    type: 'array',
    items: { type: 'string' },
    description: `Free-text tags (max ${LISTING_LIMITS.tags}).`,
  },
  use_cases: { type: 'array', items: { type: 'string' }, description: VOCAB_HINT },
  audiences: { type: 'array', items: { type: 'string' }, description: VOCAB_HINT },
  platforms: { type: 'array', items: { type: 'string' }, description: VOCAB_HINT },
  pricing_model: { type: 'string', description: VOCAB_HINT },
  alternatives: {
    type: 'array',
    items: { type: 'string' },
    description: 'Names of products this one is an alternative to (max 10).',
  },
  badge_url: {
    type: ['string', 'null'],
    description:
      "Optional: the page on the product's own site where the SaaSRow badge is placed (e.g. a \"Featured on\" page), checked besides the homepage. Must be on the same domain as website (apex or a subdomain). null clears it.",
  },
} as const

export const READ_TOOLS = [
  {
    name: 'search_products',
    description:
      'Search the SaaSRow software directory. Combine filters to narrow results, e.g. find free self-hosted analytics tools for developers, or products positioned as an alternative to a named competitor.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free-text search over name and description.' },
        category: {
          type: 'string',
          description:
            'Category name. The Adult (18+) category is returned only for category "adult" on a connection authenticated with an API key.',
        },
        use_case: { type: 'string', description: VOCAB_HINT },
        audience: { type: 'string', description: VOCAB_HINT },
        platform: { type: 'string', description: VOCAB_HINT },
        pricing_model: { type: 'string', description: VOCAB_HINT },
        alternative_to: {
          type: 'string',
          description: 'Find products positioned as an alternative to this product name.',
        },
        sort: { type: 'string', enum: ['recent', 'popular', 'views'] },
        limit: {
          type: 'integer',
          description: `Maximum results to return (1-${MAX_PAGE_SIZE}).`,
          minimum: 1,
          maximum: MAX_PAGE_SIZE,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_product',
    description: 'Fetch one product from the SaaSRow directory by its id.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The product id (uuid).' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_categories',
    description: 'List every category in the directory with the number of products in each.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_vocabulary',
    description:
      'List the controlled vocabulary accepted by the use_case, audience, platform and pricing_model filters.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'karma_rules',
    description: `How SaaSRow karma is earned (the same points as built.indie and pwamart). Every ${KARMA_PER_CREDIT} karma is a free Featured week for one of your listings.`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'karma_leaderboard',
    description: 'The SaaSRow karma leaderboard: top members by karma for a period.',
    inputSchema: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: ['week', 'month', 'all'], description: 'Default week.' },
        limit: { type: 'number', description: 'Rows to return, 1-100 (default 10).' },
      },
      additionalProperties: false,
    },
  },
] as const

const AUTH_NOTE =
  'Requires an API key sent as an Authorization: Bearer header on the MCP connection.'

export const WRITE_TOOLS = [
  {
    name: 'create_listing',
    description: `Submit a free listing for a product you make. A free listing is accepted for review only once the product's website carries the SaaSRow badge (status 'unverified' until then; see get_badge; Featured and Premium listings do not need it). ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: LISTING_PROPERTIES,
      required: ['name', 'website', 'description'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_my_listings',
    description: `List every listing owned by the authenticated account, including ones still pending review. ${AUTH_NOTE}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_my_listing',
    description: `Fetch one of your own listings by id, whatever its review status. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The listing id (uuid).' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_badge',
    description: `The SaaSRow badge for one of your listings: whether it is required and verified, the HTML and Markdown to paste on the product's website, and what to do next. A free listing is live only while its website links back. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The listing id (uuid).' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_badge',
    description: `Fetch the listing's website now and record whether it links back to its SaaSRow page, instead of waiting for the daily check. An approved listing hidden for a missing badge goes live on success. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The listing id (uuid).' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_listing',
    description: `Change fields on one of your own listings. Only the fields supplied are changed. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The listing id (uuid).' }, ...LISTING_PROPERTIES },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_listing_images',
    description: `Upload or replace the logo and/or cover image of one of your own listings. Send each file as base64 (a data URL works too). PNG, JPEG, WebP or GIF; logo up to 2 MB, cover image up to 5 MB. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The listing id (uuid).' },
        logo_base64: { type: 'string', description: 'The logo file, base64 encoded.' },
        image_base64: { type: 'string', description: 'The cover image file, base64 encoded.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_listing',
    description: `Permanently delete one of your own listings. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The listing id (uuid).' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'my_karma',
    description: `Your karma: total, last 7 days, badges, free Featured weeks and recent history. ${AUTH_NOTE}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'redeem_credit_code',
    description: `Redeem a SaaSRow credit code (CR-XXXX-XXXX-XXXX-XXXX) for days of Premium on your account. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { code: { type: 'string', description: 'The credit code.' } },
      required: ['code'],
      additionalProperties: false,
    },
  },
  {
    name: 'my_invites',
    description: `Your invites: how many are left, each one's status and bonus, and your affiliate link. ${AUTH_NOTE}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_invite',
    description: `Create one invite (3 per account). Returns the code and its link once; when the person joins you both get Premium days. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { note: { type: 'string', description: 'Who it is for (only you see this).' } },
      additionalProperties: false,
    },
  },
  {
    name: 'redeem_karma_credit',
    description: `Spend one free Featured week (earned every ${KARMA_PER_CREDIT} karma) on one of your approved listings. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { listing_id: { type: 'string', description: 'The listing id (uuid).' } },
      required: ['listing_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_webhooks',
    description: `Your webhook endpoints, and the events SaaSRow can send to them (${WEBHOOK_EVENT_TYPES.join(', ')}). ${AUTH_NOTE}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_webhook',
    description: `Register an HTTPS URL that SaaSRow POSTs signed events to (Standard Webhooks, CloudEvents JSON) when your listings are approved, featured, upvoted or commented on, or your karma changes. Returns the signing secret once. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public https:// URL that receives the POSTs.' },
        events: {
          type: 'array',
          items: { type: 'string' },
          description: `Event types or patterns (product.*, *). Default all. One of: ${WEBHOOK_EVENT_TYPES.join(', ')}.`,
        },
        description: { type: 'string', description: 'A note for yourself.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_webhook',
    description: `Change a webhook endpoint's URL, events or description, or switch it on or off. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The webhook endpoint id (wh_…).' },
        url: { type: 'string' },
        events: { type: 'array', items: { type: 'string' } },
        description: { type: 'string' },
        enabled: { type: 'boolean' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_webhook',
    description: `Remove a webhook endpoint and its delivery log. ${AUTH_NOTE}`,
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The webhook endpoint id (wh_…).' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'test_webhook',
    description: `Send a webhook.test event to an endpoint now and report the HTTP status it answered. ${AUTH_NOTE}`,
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The webhook endpoint id (wh_…).' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'rotate_webhook_secret',
    description: `Replace an endpoint's signing secret; the old one stops verifying at once. Returns the new secret. ${AUTH_NOTE}`,
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The webhook endpoint id (wh_…).' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'webhook_deliveries',
    description: `Recent webhook deliveries (status, attempts, last HTTP status), for one endpoint or all of them. ${AUTH_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Only this endpoint (optional).' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
  },
] as const

/**
 * Bulk submit (src/lib/bulkMcp.ts). Open to anyone like the paste page: with
 * no API key the caller's address gets the anonymous daily cap, with one the
 * account gets the member cap.
 */
// The package's typings (0.2.0) name only the first two schemas; all five are exported.
const BULK_SCHEMAS = TOOL_SCHEMAS as Record<
  'submit_domains' | 'batch_status' | 'review_listing' | 'verify_badge' | 'share_links',
  object
>

export const BULK_TOOLS = [
  {
    name: 'submit_domains',
    description:
      'Submit many websites to SaaSRow at once. Each domain is validated (resolves, real HTTPS page, not parked, not already listed), scanned (ThreatCrush reputation, adult, noindex), described and categorised by AI, screenshotted and published with no human review. Returns a batchId; follow it with batch_status. 50 domains a day without an API key, 1,000 with one.',
    inputSchema: BULK_SCHEMAS.submit_domains,
  },
  {
    name: 'batch_status',
    description:
      'Progress of a submit_domains batch: per domain, which of validate / scan / enrich / publish passed, the listing URL once published, and why anything was rejected.',
    inputSchema: BULK_SCHEMAS.batch_status,
  },
  {
    name: 'review_listing',
    description:
      'Publish a listing that was submitted with submit_domains and review: true, with optional edits to its name, descriptions, category and tags (plain text, no links). batch_status with full: true shows the generated text first. A held listing publishes itself as written after 30 minutes.',
    inputSchema: BULK_SCHEMAS.review_listing,
  },
  {
    name: 'verify_badge',
    description:
      "Check that a submitted site's homepage carries the SaaSRow badge (a link back to SaaSRow) and record it on the listing. Returns the HTML snippet to add when it is missing. Optional for these listings.",
    inputSchema: BULK_SCHEMAS.verify_badge,
  },
  {
    name: 'share_links',
    description:
      'Links that open a ready-to-post share of a SaaSRow listing on X, Bluesky, W3BS Social, Mastodon, LinkedIn, Reddit, Hacker News, Threads, Facebook, Telegram, WhatsApp and email. Nothing is posted.',
    inputSchema: BULK_SCHEMAS.share_links,
  },
] as const

export const TOOLS = [...READ_TOOLS, ...WRITE_TOOLS, ...BULK_TOOLS] as const

const WRITE_TOOL_NAMES = new Set<string>(WRITE_TOOLS.map((t) => t.name))

/** MCP tool results carry content blocks; we return compact JSON as text. */
function toolResult(payload: unknown) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  }
}

function toolError(message: string) {
  return {
    content: [{ type: 'text', text: message }],
    isError: true,
  }
}

function requireId(args: Record<string, unknown>): string | null {
  return typeof args.id === 'string' && args.id ? args.id : null
}

async function callTool(name: string, args: Record<string, unknown>, ctx: McpContext) {
  if (WRITE_TOOL_NAMES.has(name) && !ctx.principal) {
    return toolError(
      `${name} needs an account. Connect with an API key: ` +
        `claude mcp add --transport http saasrow ${siteUrl()}/mcp --header "Authorization: Bearer sr_…". ` +
        'Create a key with `npx @profullstack/saasrow login` or from your listing management page.',
    )
  }
  const principal = ctx.principal as ApiPrincipal

  switch (name) {
    case 'submit_domains':
    case 'batch_status':
    case 'review_listing':
    case 'verify_badge':
    case 'share_links': {
      const { callBulkTool } = await import('./bulkMcp')
      return callBulkTool(name, args, ctx)
    }
    case 'search_products': {
      // Adult (18+): members-only, and only when asked for by name.
      if (isAdultCategory(args.category)) {
        if (!ctx.principal) return toolError(ADULT_SIGN_IN_MESSAGE)
        const adult = await listAdultListings({
          q: typeof args.query === 'string' ? args.query : undefined,
          sort: args.sort === 'popular' ? 'popular' : 'recent',
          limit: typeof args.limit === 'number' ? args.limit : 10,
        })
        return toolResult({ total: adult.total, returned: adult.items.length, products: adult.items })
      }
      const page = await queryProducts({
        q: typeof args.query === 'string' ? args.query : undefined,
        category: typeof args.category === 'string' ? args.category : undefined,
        useCase: typeof args.use_case === 'string' ? args.use_case : undefined,
        audience: typeof args.audience === 'string' ? args.audience : undefined,
        platform: typeof args.platform === 'string' ? args.platform : undefined,
        pricingModel:
          typeof args.pricing_model === 'string' ? args.pricing_model : undefined,
        alternativeTo:
          typeof args.alternative_to === 'string' ? args.alternative_to : undefined,
        sort: args.sort === 'popular' || args.sort === 'views' ? args.sort : 'recent',
        limit: typeof args.limit === 'number' ? args.limit : 10,
      })
      return toolResult({
        total: page.total,
        returned: page.items.length,
        products: page.items.map(serializeProduct),
      })
    }
    case 'get_product': {
      const id = requireId(args)
      if (!id) return toolError('get_product requires a string "id" argument.')
      const product = await getProduct(id)
      if (!product) {
        if (await isAdultListing(id)) {
          if (!ctx.principal) return toolError(ADULT_SIGN_IN_MESSAGE)
          return toolResult(await getAdultListing(id))
        }
        return toolError(`No approved product found with id ${id}.`)
      }
      return toolResult(serializeProduct(product))
    }
    case 'list_categories':
      return toolResult({ categories: await listCategories() })
    case 'get_vocabulary':
      return toolResult(vocabularyManifest())

    case 'karma_rules':
      return toolResult({ per_credit: KARMA_PER_CREDIT, how_to_earn: await karmaRules() })
    case 'karma_leaderboard': {
      const period = parsePeriod(args.period)
      const limit = typeof args.limit === 'number' ? Math.min(Math.max(Math.floor(args.limit), 1), 100) : 10
      return toolResult({ period, rows: await leaderboard(period, limit) })
    }

    case 'my_karma':
      return toolResult(await karmaSummary(principal, 20))
    case 'redeem_credit_code': {
      const r = await redeemCreditCode(principal, args.code)
      return r.ok ? toolResult(r) : toolError(r.message)
    }
    case 'my_invites':
      return toolResult(await inviteOverview(principal, mcpOrigin(ctx)))
    case 'create_invite':
      return toolResult(await createInviteFor(principal, args.note, ctx.request ?? new Request(SITE_ORIGIN), mcpOrigin(ctx)))
    case 'redeem_karma_credit':
      return toolResult(await redeemCredit(principal, args.listing_id))

    case 'create_listing':
      return toolResult(await createListing(principal, args))
    case 'list_my_listings': {
      const listings = await listOwnedListings(principal)
      return toolResult({ total: listings.length, listings })
    }
    case 'get_my_listing': {
      const id = requireId(args)
      if (!id) return toolError('get_my_listing requires a string "id" argument.')
      return toolResult(await getOwnedListing(principal, id))
    }
    case 'get_badge': {
      const id = requireId(args)
      if (!id) return toolError('get_badge requires a string "id" argument.')
      return toolResult(await getOwnedBadge(principal, id))
    }
    case 'check_badge': {
      const id = requireId(args)
      if (!id) return toolError('check_badge requires a string "id" argument.')
      return toolResult(await checkOwnedBadge(principal, id))
    }
    case 'update_listing': {
      const { id, ...patch } = args
      if (typeof id !== 'string' || !id) return toolError('update_listing requires a string "id" argument.')
      return toolResult(await updateOwnedListing(principal, id, patch))
    }
    case 'set_listing_images': {
      const id = requireId(args)
      if (!id) return toolError('set_listing_images requires a string "id" argument.')
      const files: Partial<Record<ListingImageKind, Uint8Array>> = {}
      for (const kind of ['logo', 'image'] as const) {
        const value = args[`${kind}_base64`]
        if (value === undefined || value === null || value === '') continue
        const bytes = decodeBase64Image(value)
        if (!bytes) return toolError(`${kind}_base64 must be a base64 string.`)
        files[kind] = bytes
      }
      return toolResult(await setOwnedListingImages(principal, id, files))
    }
    case 'delete_listing': {
      const id = requireId(args)
      if (!id) return toolError('delete_listing requires a string "id" argument.')
      await deleteOwnedListing(principal, id)
      return toolResult({ deleted: true, id })
    }
    case 'list_webhooks':
      return toolResult({
        endpoints: await getHooks().listEndpoints(principal.userId),
        event_types: WEBHOOK_EVENT_TYPES.map((type) => ({ type, when: WEBHOOK_EVENT_HELP[type] })),
      })
    case 'create_webhook':
      return toolResult(
        await getHooks().createEndpoint(principal.userId, {
          url: String(args.url ?? ''),
          events: args.events as string[] | string | undefined,
          description: typeof args.description === 'string' ? args.description : undefined,
        }),
      )
    case 'update_webhook': {
      const id = requireId(args)
      if (!id) return toolError('id is required')
      const { id: _id, ...patch } = args
      return toolResult(await getHooks().updateEndpoint(principal.userId, id, patch))
    }
    case 'delete_webhook': {
      const id = requireId(args)
      if (!id) return toolError('id is required')
      return toolResult(await getHooks().deleteEndpoint(principal.userId, id))
    }
    case 'test_webhook': {
      const id = requireId(args)
      if (!id) return toolError('id is required')
      return toolResult(await getHooks().test(principal.userId, id))
    }
    case 'rotate_webhook_secret': {
      const id = requireId(args)
      if (!id) return toolError('id is required')
      return toolResult(await getHooks().rotateSecret(principal.userId, id))
    }
    case 'webhook_deliveries':
      return toolResult({
        deliveries: await getHooks().deliveries(principal.userId, {
          endpointId: requireId(args) ?? undefined,
          limit: typeof args.limit === 'number' ? args.limit : 50,
        }),
      })
    default:
      return toolError(`Unknown tool: ${name}`)
  }
}

/**
 * Handle one JSON-RPC message. Returns null for notifications, which by spec
 * get no response body.
 */
export async function handleMcpMessage(
  message: JsonRpcRequest,
  ctx: McpContext = {},
): Promise<JsonRpcResponse | null> {
  const id = message.id ?? null
  const method = message.method

  if (!method) return fail(id, -32600, 'Invalid Request: missing method')

  // Notifications carry no id and expect no reply.
  if (method.startsWith('notifications/')) return null

  switch (method) {
    case 'initialize': {
      const requested = (message.params?.protocolVersion as string) ?? ''
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : DEFAULT_PROTOCOL_VERSION
      const who = ctx.principal ? ` You are connected as ${ctx.principal.email}.` : ''
      return ok(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'saasrow', version: '1.5.0', websiteUrl: siteUrl() },
        instructions:
          'SaaSRow is a directory of software and SaaS products. Use search_products to find tools by use case, audience, platform, pricing model, or as an alternative to a named competitor. Call get_vocabulary first if you need the exact filter terms. ' +
          'With an API key you can also create_listing for a product you make and manage it with list_my_listings, update_listing, set_listing_images (logo and cover image) and delete_listing, and check my_karma. ' +
          'karma_rules and karma_leaderboard explain and rank SaaSRow karma.' +
          who,
      })
    }
    case 'ping':
      return ok(id, {})
    case 'tools/list':
      return ok(id, { tools: TOOLS })
    case 'tools/call': {
      const name = message.params?.name
      if (typeof name !== 'string') {
        return fail(id, -32602, 'Invalid params: "name" must be a string')
      }
      const args = (message.params?.arguments as Record<string, unknown>) ?? {}
      try {
        return ok(id, await callTool(name, args, ctx))
      } catch (error) {
        // Validation, ownership and conflict errors are the caller's to fix.
        if (error instanceof ApiError || error instanceof WebhookError) return ok(id, toolError(error.message))
        console.error('[mcp] tool call failed', name, error)
        return ok(id, toolError(`Tool "${name}" failed.`))
      }
    }
    // Advertised as unsupported in capabilities, but answer politely rather
    // than erroring, since some clients probe regardless.
    case 'resources/list':
      return ok(id, { resources: [] })
    case 'prompts/list':
      return ok(id, { prompts: [] })
    default:
      return fail(id, -32601, `Method not found: ${method}`)
  }
}
