// Command dispatch. `main(argv, io)` returns an exit code and writes only to
// the streams it is given, so the whole CLI runs under test with a fake fetch
// and a scripted prompt.

import { hostname } from 'node:os'
import { readFileSync } from 'node:fs'
import { parseArgs, listFlag } from './args.mjs'
import { createClient, ApiClientError, VERSION } from './client.mjs'
import {
  loadConfig,
  saveConfig,
  clearConfig,
  configPath,
  resolveApiKey,
  resolveApiUrl,
} from './config.mjs'
import { json, table, date, listingSummary } from './format.mjs'
import { ask } from './prompt.mjs'
import { listingBodyFromFlags, LISTING_FLAG_HELP } from './listing-flags.mjs'

const HELP = `saasrow ${VERSION} — the saasrow.com directory from your terminal

Usage: saasrow <command> [options]

Account
  login [--email <e>] [--name <key name>] [--invite <code>]
                                            sign in with an emailed code; creates an API key
  logout [--revoke]                         forget the local key (and revoke it on the server)
  whoami                                    which account the current key belongs to

Listings (require login)
  listings list
  listings get <id>
  listings create --name … --website … --description … [more flags]
  listings update <id> [flags]
  listings images <id> [--logo file] [--cover file]   upload or replace the logo and cover image
  listings delete <id> [--yes]
  badge <id> [--check] [--light]            the badge a free listing needs on its site;
                                            --check re-checks the site now

API keys (require login)
  keys list [--all]                         active keys; --all includes revoked
  keys create <name>                        prints the new key once
  keys rename <id|prefix> <name>
  keys revoke <id|prefix> [--yes]

Karma
  karma                                     your karma, badges and free Featured weeks (login)
  karma redeem <listing id>                 spend a free Featured week on your listing (login)
  karma rules                               how karma is earned
  leaderboard [--period week|month|all] [--limit n]

Webhooks (require login)
  webhooks                                  your endpoints and the events SaaSRow sends
  webhooks add <url> [events…] [--description …]
                                            POST signed events to your URL; prints the secret once
  webhooks get <id>
  webhooks update <id> [--url …] [--events a,b] [--description …] [--enable|--disable]
  webhooks test <id>                        send a webhook.test event now
  webhooks secret <id>                      print the signing secret
  webhooks rotate <id> [--yes]              replace the secret (the old one stops verifying)
  webhooks log [id] [--limit n]             recent deliveries
  webhooks retry <delivery id>              send a delivery again
  webhooks rm <id> [--yes]

Credits and invites (require login)
  redeem <code>                             redeem a credit code for days of Premium
  invites                                   your invites, what is left, your affiliate link
  invites create [note]                     create an invite; prints its link once
  invites revoke <id>                       withdraw an unused invite
  invites accept <code>                     accept an invite on a new account

Directory (no login needed)
  search <query> [--category …] [--use-case …] [--audience …] [--platform …]
                 [--pricing-model …] [--alternative-to …] [--sort recent|popular|views] [--limit n]
  categories
  vocabulary

Listing fields for create/update
${LISTING_FLAG_HELP}

Global options
  --json           print the raw API response
  --api-url <url>  talk to a different server (or SAASROW_API_URL)
  -h, --help       this text
  -v, --version    print the version

Credentials are stored in ${configPath()} (override with SAASROW_HOME).
SAASROW_API_KEY in the environment wins over the stored key.
`

class UsageError extends Error {}

function needKey(client) {
  if (!client.hasKey) {
    throw new UsageError('Not logged in. Run `saasrow login`, or set SAASROW_API_KEY.')
  }
}

async function confirm(io, question, flags) {
  if (flags.yes) return true
  const answer = await io.prompt(`${question} [y/N] `)
  return /^y(es)?$/i.test(answer)
}

// ---------------------------------------------------------------------------

async function login({ client, flags, io, env }) {
  const email = flags.email || (await io.prompt('Email: '))
  if (!email || !email.includes('@')) throw new UsageError('An email address is required.')

  const invite = flags.invite ? String(flags.invite) : undefined
  await client.post('/api/v1/auth/cli', { email, ...(invite ? { invite } : {}) }, { auth: false })
  io.err(`We emailed a login code to ${email}. It expires in 15 minutes.\n`)

  const code = flags.code || (await io.prompt('Code: '))
  if (!code) throw new UsageError('No code entered.')

  const keyName = flags.name || `${hostname()} CLI`
  const result = await client.post(
    '/api/v1/auth/cli/verify',
    { email, code, key_name: keyName, ...(invite ? { invite } : {}) },
    { auth: false },
  )
  if (result.invite) io.err(`${result.invite.message}\n`)

  const config = loadConfig(env)
  const next = {
    ...config,
    apiKey: result.api_key,
    email: result.user.email,
    keyId: result.key.id,
    keyPrefix: result.key.prefix,
  }
  if (flags['api-url']) next.apiUrl = String(flags['api-url']).replace(/\/+$/, '')
  const path = saveConfig(next, env)

  if (flags.json) {
    io.out(json({ email: result.user.email, key: result.key, config: path }))
  } else {
    io.out(`Logged in as ${result.user.email}. Key "${result.key.name}" (${result.key.prefix}…) saved to ${path}.\n`)
  }
  return 0
}

async function logout({ client, flags, io, env }) {
  const config = loadConfig(env)
  if (flags.revoke && config.keyId && client.hasKey) {
    try {
      await client.delete(`/api/v1/keys/${config.keyId}`)
      io.err(`Revoked key ${config.keyPrefix ?? config.keyId}… on the server.\n`)
    } catch (err) {
      io.err(`Could not revoke the key on the server: ${err.message}\n`)
    }
  }
  const path = clearConfig(env)
  io.out(`Logged out. Removed ${path}.\n`)
  if (!flags.revoke) io.err('The key still works elsewhere; use `saasrow logout --revoke` to kill it.\n')
  return 0
}

async function whoami({ client, flags, io }) {
  needKey(client)
  const me = await client.get('/api/v1/me')
  if (flags.json) io.out(json(me))
  else io.out(`${me.user.email} (via ${me.authenticated_via}${me.key_id ? `, key ${me.key_id}` : ''})\n`)
  return 0
}

// ---------------------------------------------------------------------------

async function resolveKeyId(client, idOrPrefix) {
  if (/^[0-9a-f-]{36}$/i.test(idOrPrefix)) return idOrPrefix
  const { data } = await client.get('/api/v1/keys')
  const matches = data.filter((k) => k.active && (k.prefix === idOrPrefix || k.id.startsWith(idOrPrefix)))
  if (matches.length === 1) return matches[0].id
  if (matches.length > 1) throw new UsageError(`"${idOrPrefix}" matches more than one key; use the full id.`)
  throw new UsageError(`No active key matches "${idOrPrefix}".`)
}

async function keys({ client, positionals, flags, io }) {
  needKey(client)
  const [sub, ...rest] = positionals
  switch (sub ?? 'list') {
    case 'list':
    case 'ls': {
      const { data } = await client.get('/api/v1/keys')
      const rows = flags.all ? data : data.filter((k) => k.active)
      if (flags.json) return io.out(json(rows)), 0
      if (rows.length === 0) return io.out('No active API keys.\n'), 0
      io.out(
        table(rows, [
          { key: 'prefix', label: 'PREFIX' },
          { key: 'name', label: 'NAME', max: 40 },
          { key: (k) => date(k.created_at), label: 'CREATED' },
          { key: (k) => date(k.last_used_at), label: 'LAST USED' },
          { key: (k) => (k.active ? 'active' : 'revoked'), label: 'STATUS' },
          { key: 'id', label: 'ID' },
        ]),
      )
      return 0
    }
    case 'create': {
      const name = rest.join(' ').trim()
      if (!name) throw new UsageError('Usage: saasrow keys create <name>')
      const created = await client.post('/api/v1/keys', { name })
      if (flags.json) return io.out(json(created)), 0
      io.out(`${created.api_key}\n`)
      io.err(`Created key "${created.key.name}" (${created.key.prefix}…). This is the only time it is shown.\n`)
      return 0
    }
    case 'rename': {
      const [id, ...nameParts] = rest
      const name = nameParts.join(' ').trim()
      if (!id || !name) throw new UsageError('Usage: saasrow keys rename <id|prefix> <name>')
      const keyId = await resolveKeyId(client, id)
      const { data } = await client.patch(`/api/v1/keys/${keyId}`, { name })
      if (flags.json) return io.out(json(data)), 0
      io.out(`Renamed ${data.prefix}… to "${data.name}".\n`)
      return 0
    }
    case 'revoke':
    case 'delete':
    case 'rm': {
      const [id] = rest
      if (!id) throw new UsageError('Usage: saasrow keys revoke <id|prefix>')
      const keyId = await resolveKeyId(client, id)
      if (!(await confirm(io, `Revoke key ${keyId}? Anything using it stops working immediately.`, flags))) {
        return io.err('Cancelled.\n'), 1
      }
      const result = await client.delete(`/api/v1/keys/${keyId}`)
      if (flags.json) return io.out(json(result)), 0
      io.out(`Revoked ${result.data.prefix}… ("${result.data.name}").\n`)
      if (result.revoked_current_key) io.err('That was the key this CLI is using; run `saasrow login` again.\n')
      return 0
    }
    default:
      throw new UsageError(`Unknown keys command "${sub}". Try: list, create, rename, revoke.`)
  }
}

// ---------------------------------------------------------------------------

/** The badge a free listing must carry on its site to be live, and whether we have seen it. */
async function badge({ client, positionals, flags, io }) {
  needKey(client)
  const [id] = positionals
  if (!id) throw new UsageError('Usage: saasrow badge <id> [--check] [--light]')
  const { data } = flags.check
    ? await client.post(`/api/v1/listings/${id}/badge/check`, {})
    : await client.get(`/api/v1/listings/${id}/badge`)
  if (flags.json) return io.out(json(data)), 0
  const state = !data.required
    ? 'not required'
    : data.verified
      ? 'verified'
      : data.hidden
        ? 'missing (listing hidden)'
        : 'not found yet'
  io.out(`Badge: ${state}\n`)
  if (flags.check) {
    const pages = data.looked.join(' or ')
    if (data.found_on) io.out(`Found on ${data.found_on}\n`)
    else if (data.reachable) io.out(`No link to ${data.page} on ${pages}\n`)
    else io.out(`Could not read ${pages}\n`)
  }
  if (data.required && !data.verified) io.out(`\n${flags.light ? data.html_light : data.html}\n\n`)
  io.out(`${data.how}\n`)
  return data.required && !data.verified && flags.check ? 1 : 0
}

async function listings({ client, positionals, flags, io }) {
  needKey(client)
  const [sub, ...rest] = positionals
  switch (sub ?? 'list') {
    case 'list':
    case 'ls': {
      const { data } = await client.get('/api/v1/listings')
      if (flags.json) return io.out(json(data)), 0
      if (data.length === 0) return io.out('No listings yet. Create one with `saasrow listings create`.\n'), 0
      io.out(
        table(data, [
          { key: 'status', label: 'STATUS' },
          { key: 'name', label: 'NAME', max: 32 },
          { key: 'website', label: 'WEBSITE', max: 40 },
          { key: 'category', label: 'CATEGORY', max: 20 },
          { key: (l) => date(l.created_at), label: 'CREATED' },
          { key: 'id', label: 'ID' },
        ]),
      )
      return 0
    }
    case 'get':
    case 'show': {
      const [id] = rest
      if (!id) throw new UsageError('Usage: saasrow listings get <id>')
      const { data } = await client.get(`/api/v1/listings/${id}`)
      io.out(flags.json ? json(data) : listingSummary(data))
      return 0
    }
    case 'create':
    case 'add': {
      const body = listingBodyFromFlags(flags, { readStdin: io.readStdin })
      if (Object.keys(body).length === 0) {
        throw new UsageError(`Usage: saasrow listings create --name … --website … --description …\n${LISTING_FLAG_HELP}`)
      }
      const result = await client.post('/api/v1/listings', body)
      if (flags.json) return io.out(json(result.data)), 0
      io.out(listingSummary(result.data))
      io.err(`${result.message}\n`)
      return 0
    }
    case 'update':
    case 'edit': {
      const [id] = rest
      if (!id) throw new UsageError('Usage: saasrow listings update <id> [flags]')
      const body = listingBodyFromFlags(flags, { readStdin: io.readStdin })
      if (Object.keys(body).length === 0) throw new UsageError(`Nothing to update. Fields:\n${LISTING_FLAG_HELP}`)
      const { data } = await client.patch(`/api/v1/listings/${id}`, body)
      io.out(flags.json ? json(data) : listingSummary(data))
      return 0
    }
    case 'images':
    case 'image': {
      const [id] = rest
      const logo = typeof flags.logo === 'string' ? flags.logo : null
      const cover = [flags.cover, flags.image].find((v) => typeof v === 'string') ?? null
      if (!id || (!logo && !cover)) {
        throw new UsageError('Usage: saasrow listings images <id> [--logo file] [--cover file]\nPNG, JPEG, WebP or GIF. Logo up to 2 MB, cover image up to 5 MB.')
      }
      const read = (file) => {
        try {
          return readFileSync(file).toString('base64')
        } catch (e) {
          throw new UsageError(`Could not read ${file}: ${e.code ?? e.message}`)
        }
      }
      const body = {}
      if (logo) body.logo_base64 = read(logo)
      if (cover) body.image_base64 = read(cover)
      const { data } = await client.post(`/api/v1/listings/${id}/images`, body)
      if (flags.json) return io.out(json(data)), 0
      if (logo) io.out(`Logo:  ${data.logo_url}\n`)
      if (cover) io.out(`Cover: ${data.image_url}\n`)
      return 0
    }
    case 'delete':
    case 'rm': {
      const [id] = rest
      if (!id) throw new UsageError('Usage: saasrow listings delete <id>')
      if (!(await confirm(io, `Permanently delete listing ${id}?`, flags))) return io.err('Cancelled.\n'), 1
      const result = await client.delete(`/api/v1/listings/${id}`)
      if (flags.json) return io.out(json(result)), 0
      io.out(`Deleted ${id}.\n`)
      return 0
    }
    default:
      throw new UsageError(`Unknown listings command "${sub}". Try: list, get, create, update, images, delete.`)
  }
}

// ---------------------------------------------------------------------------

async function search({ client, positionals, flags, io }) {
  const query = {
    q: positionals.join(' ') || undefined,
    category: flags.category,
    use_case: flags['use-case'],
    audience: flags.audience,
    platform: flags.platform,
    pricing_model: flags['pricing-model'],
    alternative_to: flags['alternative-to'],
    tag: flags.tag,
    sort: flags.sort,
    limit: flags.limit,
    offset: flags.offset,
  }
  const result = await client.get('/api/v1/products', { query, auth: false })
  if (flags.json) return io.out(json(result)), 0
  if (result.data.length === 0) return io.out('No products matched.\n'), 0
  io.out(
    table(result.data, [
      { key: 'name', label: 'NAME', max: 32 },
      { key: 'category', label: 'CATEGORY', max: 20 },
      { key: 'pricing_model', label: 'PRICING' },
      { key: 'website', label: 'WEBSITE', max: 44 },
      { key: 'id', label: 'ID' },
    ]),
  )
  const { total, offset, limit } = result.pagination
  if (total > offset + limit) io.err(`Showing ${offset + 1}-${offset + result.data.length} of ${total}; use --offset ${offset + limit} for more.\n`)
  return 0
}

async function categories({ client, flags, io }) {
  const result = await client.get('/api/v1/categories', { auth: false })
  const rows = result.data ?? result.categories ?? result
  if (flags.json) return io.out(json(result)), 0
  io.out(table(rows, [{ key: 'name', label: 'CATEGORY' }, { key: 'count', label: 'PRODUCTS' }]))
  return 0
}

async function vocabulary({ client, flags, io }) {
  const result = await client.get('/api/v1/vocabulary', { auth: false })
  if (flags.json) return io.out(json(result)), 0
  const vocab = result.data ?? result
  for (const [group, terms] of Object.entries(vocab)) {
    if (!Array.isArray(terms)) continue
    io.out(`${group}\n  ${terms.join(', ')}\n\n`)
  }
  return 0
}

// ---------------------------------------------------------------------------

async function karma({ client, positionals, flags, io }) {
  const [sub, ...rest] = positionals
  if (sub === 'rules') {
    const result = await client.get('/api/v1/karma', { auth: false })
    if (flags.json) return io.out(json(result)), 0
    io.out(table(result.how_to_earn.map((r) => ({ ...r, points: `+${r.points}` })), [
      { key: 'points', label: 'POINTS' },
      { key: 'label', label: 'ACTION', max: 28 },
      { key: 'rule', label: 'RULE', max: 70 },
    ]))
    io.out(`\nEvery ${result.per_credit} karma is a free Featured week.\n`)
    return 0
  }
  needKey(client)
  if (sub === 'redeem') {
    const [id] = rest
    if (!id) throw new UsageError('Usage: saasrow karma redeem <listing id>')
    const result = await client.post('/api/v1/me/karma/redeem', { listing_id: id })
    if (flags.json) return io.out(json(result)), 0
    io.out(`Featured until ${date(result.featured_until)}. ${result.credits_left} free week(s) left.\n`)
    return 0
  }
  if (sub) throw new UsageError(`Unknown karma command "${sub}". Try: karma, karma redeem <id>, karma rules.`)
  const me = await client.get('/api/v1/me/karma')
  if (flags.json) return io.out(json(me)), 0
  io.out(`${me.total} karma (${me.week} in the last 7 days)${me.staff ? ' — staff account, earns nothing' : ''}\n`)
  if (me.badges.length) io.out(`${me.badges.map((b) => `${b.emoji} ${b.label}`).join('  ')}\n`)
  io.out(`Free Featured weeks: ${me.credits.available}. Next one at ${me.next_credit.at} (${me.next_credit.remaining} to go).\n`)
  if (me.events.length) {
    io.out('\n')
    io.out(table(me.events.slice(0, 15).map((e) => ({
      points: e.points >= 0 ? `+${e.points}` : String(e.points),
      what: e.reversal ? `${e.label} (taken back)` : e.label,
      product: e.product?.title ?? '',
      at: date(e.at),
    })), [
      { key: 'points', label: 'POINTS' },
      { key: 'what', label: 'FOR', max: 34 },
      { key: 'product', label: 'PRODUCT', max: 30 },
      { key: 'at', label: 'WHEN' },
    ]))
  }
  return 0
}

async function leaderboard({ client, flags, io }) {
  const result = await client.get('/api/v1/karma/leaderboard', {
    query: { period: flags.period, limit: flags.limit },
    auth: false,
  })
  if (flags.json) return io.out(json(result)), 0
  if (result.rows.length === 0) return io.out(`Nobody has karma for ${result.period} yet.\n`), 0
  io.out(table(result.rows, [
    { key: 'rank', label: '#' },
    { key: 'name', label: 'MEMBER', max: 32 },
    { key: 'karma', label: 'KARMA' },
  ]))
  return 0
}

async function redeem({ client, positionals, flags, io }) {
  needKey(client)
  const [code] = positionals
  if (!code) throw new UsageError('Usage: saasrow redeem <code>')
  const result = await client.post('/api/v1/me/credits/redeem', { code })
  if (flags.json) return io.out(json(result)), 0
  const p = result.premium
  const tail = p.lifetime ? ' You already have lifetime Premium.' : p.premium_until ? ` Premium until ${date(p.premium_until)}.` : ''
  io.out(`Redeemed: ${result.days} days of Premium.${tail}\n`)
  return 0
}

async function invites({ client, positionals, flags, io }) {
  needKey(client)
  const [sub, ...rest] = positionals
  if (sub === 'create') {
    const result = await client.post('/api/v1/me/invites', { note: rest.join(' ') })
    if (flags.json) return io.out(json(result)), 0
    io.out(`${result.url}\n`)
    io.err(`Shown once. It works once and expires ${result.expires_at ? date(result.expires_at) : 'never'}. ${result.quota.left} invite(s) left.\n`)
    return 0
  }
  if (sub === 'revoke') {
    const [id] = rest
    if (!id) throw new UsageError('Usage: saasrow invites revoke <id>')
    const result = await client.delete(`/api/v1/me/invites/${encodeURIComponent(id)}`)
    if (flags.json) return io.out(json(result)), 0
    io.out(`Withdrawn. ${result.quota.left} invite(s) left.\n`)
    return 0
  }
  if (sub === 'accept') {
    const [code] = rest
    if (!code) throw new UsageError('Usage: saasrow invites accept <code>')
    const result = await client.post('/api/v1/me/invites/accept', { code })
    if (flags.json) return io.out(json(result)), 0
    io.out(`${result.message}\n`)
    return 0
  }
  if (sub) throw new UsageError(`Unknown invites command "${sub}". Try: invites, invites create, invites revoke <id>, invites accept <code>.`)
  const me = await client.get('/api/v1/me/invites')
  if (flags.json) return io.out(json(me)), 0
  io.out(`${me.quota.left} of ${me.quota.total} invites left. Each accepted invite gives you both ${me.bonus_days} days of Premium.\n`)
  if (!me.can_send) io.out(`${me.can_send_reason}\n`)
  if (me.invites.length) {
    io.out('\n')
    io.out(table(me.invites.map((i) => ({ ...i, bonus: i.bonus ?? '', created: date(i.created_at) })), [
      { key: 'id', label: 'ID' },
      { key: 'note', label: 'NOTE', max: 30 },
      { key: 'status', label: 'STATUS' },
      { key: 'bonus', label: 'BONUS' },
      { key: 'created', label: 'CREATED' },
    ]))
  }
  io.out(`\nYour link: ${me.affiliate_link}\n`)
  return 0
}

// ---------------------------------------------------------------------------

const enc = encodeURIComponent

function deliveryTable(rows) {
  return table(rows, [
    { key: (d) => date(d.created_at), label: 'DATE' },
    { key: 'event_type', label: 'EVENT' },
    { key: (d) => `${d.status}${d.last_status ? ` ${d.last_status}` : ''}`, label: 'STATUS' },
    { key: 'attempts', label: 'TRIES' },
    { key: (d) => d.last_error ?? '', label: 'ERROR', max: 40 },
    { key: 'id', label: 'ID' },
  ])
}

function endpointSummary(e) {
  const lines = [
    `${e.url}  [${e.enabled ? 'on' : `off${e.disabled_reason ? `: ${e.disabled_reason}` : ''}`}]`,
    `  id:       ${e.id}`,
    `  events:   ${e.events.join(', ')}`,
  ]
  if (e.description) lines.push(`  note:     ${e.description}`)
  if (e.failures) lines.push(`  failures: ${e.failures} in a row`)
  lines.push(`  created:  ${date(e.created_at)}`)
  return `${lines.join('\n')}\n`
}

async function webhooks({ client, positionals, flags, io }) {
  needKey(client)
  const [sub, ...rest] = positionals
  const need = (v, what) => {
    if (!v) throw new UsageError(`Usage: saasrow webhooks ${sub} <${what}>`)
    return v
  }
  const print = (result, human) => (flags.json ? io.out(json(result)) : io.out(human), 0)
  switch (sub ?? 'list') {
    case 'list':
    case 'ls': {
      const r = await client.get('/api/v1/webhooks')
      if (flags.json) return io.out(json(r)), 0
      if (r.endpoints.length === 0) io.out('No webhooks yet. Add one: saasrow webhooks add <https url> [events…]\n')
      else {
        io.out(
          table(r.endpoints, [
            { key: 'id', label: 'ID' },
            { key: 'url', label: 'URL', max: 50 },
            { key: 'events', label: 'EVENTS', max: 40 },
            { key: (e) => (e.enabled ? 'on' : 'off'), label: 'STATUS' },
          ]),
        )
      }
      io.out(`\nEvents: ${r.event_types.join(', ')}\n`)
      return 0
    }
    case 'add':
    case 'create': {
      const [url, ...events] = rest
      need(url, 'https url')
      const list = events.length ? events.flatMap((e) => e.split(',')).filter(Boolean) : listFlag(flags.events)
      const body = { url }
      if (list?.length) body.events = list
      if (typeof flags.description === 'string') body.description = flags.description
      const r = await client.post('/api/v1/webhooks', body)
      if (flags.json) return io.out(json(r)), 0
      io.out(`${r.secret}\n`)
      io.err(`Added ${r.endpoint.id} -> ${r.endpoint.url} (${r.endpoint.events.join(', ')}). That is its signing secret; verify the webhook-signature header with it.\n`)
      return 0
    }
    case 'get':
    case 'show': {
      const r = await client.get(`/api/v1/webhooks/${enc(need(rest[0], 'id'))}`)
      return print(r, endpointSummary(r))
    }
    case 'update':
    case 'edit': {
      const id = need(rest[0], 'id')
      const patch = {}
      if (typeof flags.url === 'string') patch.url = flags.url
      const events = listFlag(flags.events)
      if (events) patch.events = events
      if (typeof flags.description === 'string') patch.description = flags.description
      if (flags.enable) patch.enabled = true
      if (flags.disable) patch.enabled = false
      if (!Object.keys(patch).length) throw new UsageError('Nothing to change. Pass --url, --events, --description, --enable or --disable.')
      const r = await client.patch(`/api/v1/webhooks/${enc(id)}`, patch)
      return print(r, endpointSummary(r))
    }
    case 'test': {
      const r = await client.post(`/api/v1/webhooks/${enc(need(rest[0], 'id'))}/test`)
      if (flags.json) return io.out(json(r)), 0
      io.out(r.ok ? `Delivered (HTTP ${r.status}).\n` : `Failed: ${r.error ?? `HTTP ${r.status}`}.\n`)
      return r.ok ? 0 : 1
    }
    case 'secret': {
      const r = await client.get(`/api/v1/webhooks/${enc(need(rest[0], 'id'))}/secret`)
      return print(r, `${r.secret}\n`)
    }
    case 'rotate': {
      const id = need(rest[0], 'id')
      if (!(await confirm(io, `Replace the signing secret of ${id}? The old one stops verifying immediately.`, flags))) {
        return io.err('Cancelled.\n'), 1
      }
      const r = await client.post(`/api/v1/webhooks/${enc(id)}/rotate`)
      return print(r, `${r.secret}\n`)
    }
    case 'log':
    case 'deliveries': {
      const query = flags.limit ? { limit: flags.limit } : undefined
      const path = rest[0] ? `/api/v1/webhooks/${enc(rest[0])}/deliveries` : '/api/v1/webhooks/deliveries'
      const r = await client.get(path, { query })
      if (flags.json) return io.out(json(r)), 0
      io.out(r.deliveries.length ? deliveryTable(r.deliveries) : 'No deliveries yet.\n')
      return 0
    }
    case 'retry': {
      const r = await client.post(`/api/v1/webhooks/deliveries/${enc(need(rest[0], 'delivery id'))}/retry`)
      return print(r, `Queued ${r.id} (${r.event_type}) to send again.\n`)
    }
    case 'rm':
    case 'remove':
    case 'delete': {
      const id = need(rest[0], 'id')
      if (!(await confirm(io, `Remove webhook ${id} and its delivery log?`, flags))) return io.err('Cancelled.\n'), 1
      const r = await client.delete(`/api/v1/webhooks/${enc(id)}`)
      return print(r, `Removed ${id}.\n`)
    }
    default:
      throw new UsageError(`Unknown webhooks command "${sub}". Try: list, add, get, update, test, secret, rotate, log, retry, rm.`)
  }
}

const COMMANDS = { login, logout, whoami, keys, listings, badge, karma, leaderboard, redeem, invites, webhooks, search, categories, vocabulary }

/**
 * @param {string[]} argv
 * @param {object} io  { out, err, prompt, readStdin, env, fetch }
 */
export async function main(argv, io = {}) {
  const env = io.env ?? process.env
  const out = io.out ?? ((s) => process.stdout.write(s))
  const err = io.err ?? ((s) => process.stderr.write(s))
  const prompt = io.prompt ?? ask
  const { positionals, flags } = parseArgs(argv)
  const [command, ...rest] = positionals

  if (flags.version) return out(`${VERSION}\n`), 0
  if (flags.help) return out(HELP), 0
  if (!command) return out(HELP), 2

  const handler = COMMANDS[command]
  if (!handler) {
    err(`Unknown command "${command}".\n\n${HELP}`)
    return 2
  }

  const config = loadConfig(env)
  const client = createClient({
    baseUrl: resolveApiUrl(flags, env, config),
    apiKey: resolveApiKey(env, config),
    fetch: io.fetch ?? globalThis.fetch,
  })

  try {
    return await handler({ client, positionals: rest, flags, io: { out, err, prompt, readStdin: io.readStdin }, env })
  } catch (error) {
    if (error instanceof UsageError) {
      err(`${error.message}\n`)
      return 2
    }
    if (error instanceof ApiClientError) {
      err(`Error${error.status ? ` (${error.status})` : ''}: ${error.message}\n`)
      if (error.status === 401) err('Run `saasrow login` to get a fresh key.\n')
      return 1
    }
    err(`Error: ${error.message}\n`)
    return 1
  }
}
