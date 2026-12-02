import 'server-only'
import { mcpTools, callTool } from '@profullstack/bulk-submit/mcp'
import type { Who } from '@profullstack/bulk-submit'
import { getBulk, identifyBulk } from './bulk'
import type { McpContext } from './mcpServer'

/**
 * submit_domains and batch_status on saasrow's own MCP server, backed by the
 * engine in this process. Same caps as the HTTP API: an API key counts
 * against the account, no key against the caller's address.
 */
async function who(ctx: McpContext): Promise<Who | null> {
  if (ctx.principal) return { account: `user:${ctx.principal.userId}`, ip: null }
  if (ctx.request) return identifyBulk(ctx.request)
  return { account: null, ip: 'unknown' }
}

let tools: ReturnType<typeof mcpTools> | null = null

export async function callBulkTool(name: string, args: Record<string, unknown>, ctx: McpContext) {
  tools ??= mcpTools(getBulk(), { identify: who, site: 'SaaSRow' })
  return callTool(tools, name, args, ctx)
}
