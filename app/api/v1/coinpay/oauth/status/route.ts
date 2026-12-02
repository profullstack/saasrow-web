import { jsonResponse } from '@/lib/publicApi'
import { coinpayConfig } from '@/lib/coinpaySignin'

export const dynamic = 'force-dynamic'

/** Whether "Sign in with CoinPay" is set up on this deploy (the sign-in dialog shows the button only then). */
export function GET() {
  return jsonResponse({ enabled: !!coinpayConfig() })
}
