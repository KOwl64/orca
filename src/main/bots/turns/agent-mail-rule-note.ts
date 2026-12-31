// The agent mail rule for a chat without a bot's opening, which has it: with its first agent mail, and
// again once the agent may no longer hold it.
import type { AgentJournalMessageItem } from '#shared/agent-session/journal/agent-session-journal-types'
import { orchestrationMailNotice } from '#shared/agent-session/journal/agent-session-message-source'
import { BOT_ITEM_MAIL_SENDER } from '#shared/bots/items/bot-item-mail-sender'
import { BoundedMap } from '#shared/collections/bounded-map'
import { AGENT_STATUS_RULE } from '#shared/orchestration/mailbox/agent-status-rule'

export function createAgentMailRuleNotes(hasBotOpening: (sessionId: string) => boolean) {
  // The provider context each chat was last given the rule in.
  const given = new BoundedMap<string, string>({ maxEntries: 2_000 })
  return {
    note: (sessionId: string, message: AgentJournalMessageItem, context: string) => {
      const mail = orchestrationMailNotice(message.from)?.messages ?? []
      if (
        mail.every(({ from }) => from === BOT_ITEM_MAIL_SENDER) ||
        given.get(sessionId) === context ||
        hasBotOpening(sessionId)
      ) {
        return null
      }
      return {
        text: `[Orca: agent mail. ${AGENT_STATUS_RULE}]`,
        given: () => void given.set(sessionId, context)
      }
    },
    forget: (sessionId: string) => void given.delete(sessionId)
  }
}
