/**
 * Rejecting or deleting a listing somebody paid for takes an explicit yes.
 * Returns the refusal, or null when the action may go ahead. When the check
 * itself fails it refuses too: better a retry than a paid listing lost.
 */
// deno-lint-ignore no-explicit-any
export async function paidGuard(db: any, id: string, action: 'reject' | 'delete', confirmed: unknown) {
  if (confirmed === true) return null
  const { data, error } = await db.rpc('listing_is_paid', { p_submission: id })
  if (error) {
    console.error(`[admin-submissions] listing_is_paid ${id}: ${error.message}`)
    return { status: 503, body: { error: `Not done: could not check whether this listing is paid. Try again.` } }
  }
  if (!data) return null
  return { status: 409, body: { code: 'paid_listing', error: `This is a paid listing. Confirm to ${action} it.` } }
}
