// What a chat's mail shows of a payload. The saved message, `check` and `worker-show` keep all of it.
import { BOT_ITEM_MAIL_SENDER } from '#shared/bots/items/bot-item-mail-sender'
import { isOrcasOwnPayload } from '#shared/agent-session/view/messages/mail-payload-display-text'
import { isPlainRecord } from '#shared/validation/plain-record'
import type { MessageRow } from '../../db/orchestration-records'

type PayloadMail = Pick<MessageRow, 'from_handle' | 'type' | 'payload'>

/** The payload without what Orca writes for itself; null when nothing is left. `namedDispatch`: the
 *  Dispatch the mail's follow-up line names, so the payload need not. */
export function chatMailPayload(message: PayloadMail, namedDispatch?: string): string | null {
  const { payload } = message
  if (!payload) {
    return null
  }
  if (message.from_handle === BOT_ITEM_MAIL_SENDER) {
    return isOrcasOwnPayload(payload) ? null : payload
  }
  if (message.type !== 'worker_done') {
    return payload
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return payload
  }
  if (!isPlainRecord(parsed)) {
    return payload
  }
  const all = Object.entries(parsed)
  const kept = all.filter(
    ([key, value]) =>
      key !== 'workerSettings' &&
      key !== 'taskId' &&
      !(key === 'dispatchId' && value === namedDispatch) &&
      !(key === 'outcome' && value === 'succeeded')
  )
  return kept.length === all.length
    ? payload
    : kept.length > 0
      ? JSON.stringify(Object.fromEntries(kept))
      : null
}

/** Every payload text a chat's card may hold for `message`, an older build's whole one included. */
export function chatMailPayloadForms(message: PayloadMail): (string | null)[] {
  let named: string | undefined
  try {
    named = JSON.parse(message.payload ?? '')?.dispatchId
  } catch {
    // Not JSON, so it is shown as it is.
  }
  return [message.payload, chatMailPayload(message), chatMailPayload(message, named)]
}
