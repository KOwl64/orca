#!/usr/bin/env node
/**
 * Case E (Nothing else broken):
 * - Plain manual switch with "Restart now" for Codex and Claude (stand-ins on PATH, native claude.exe on Windows).
 * - Orca quit and cold start: selection, names and logins preserved as before.
 * - A new terminal AND a new chat per agent (Antigravity, Codex, Claude) start on the chosen account.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  BUILD_LABEL,
  OUT_DIR,
  WORK_DIR,
  OrcaApp,
  initGitRepo,
  log,
  readJsonl,
  seedAntigravityAccounts,
  sleep,
  waitFor
} from './lib-orca.mjs'

async function main() {
  const runDir = path.join(WORK_DIR, 'runs', 'case-e')
  fs.rmSync(runDir, { recursive: true, force: true })
  const repoDir = path.join(runDir, 'repo')
  initGitRepo(repoDir)

  const app = new OrcaApp(runDir, {
    repos: [repoDir],
    nativeChatAll: true,
    settings: {
      claudeAccountSwitchRunningSessions: 'ask',
      codexShareHistoryAcrossAccounts: true
    }
  })

  const results = {}
  try {
    app.prepareDirs()
    app.seedOrcaData({
      repos: [repoDir],
      codexAccounts: [
        { id: 'codex-acct-a', email: 'codex-a@example.invalid', sub: 'sub-codex-a', provId: 'acct_fake_a', name: 'Codex Alpha' },
        { id: 'codex-acct-b', email: 'codex-b@example.invalid', sub: 'sub-codex-b', provId: 'acct_fake_b', name: 'Codex Beta' }
      ],
      activeCodexId: 'codex-acct-a',
      claudeAccounts: [
        { tag: 'a', id: 'claude-acct-a', email: 'claude-a@example.invalid', name: 'Claude Alpha' },
        { tag: 'b', id: 'claude-acct-b', email: 'claude-b@example.invalid', name: 'Claude Beta' }
      ],
      activeClaudeId: 'claude-acct-a'
    })

    await app.start()

    const agyIds = await seedAntigravityAccounts(
      app,
      [
        { tag: 'a', sub: 'sub-a', name: 'Agy Alpha' },
        { tag: 'b', sub: 'sub-b', name: 'Agy Beta' }
      ],
      'a'
    )

    const agyLog = path.join(runDir, 'agy-events.jsonl')
    const codexLog = path.join(runDir, 'codex-events.jsonl')
    const claudeLog = path.join(runDir, 'claude-events.jsonl')

    // 1. Plain manual switch with "Restart now" for Codex
    {
      const term = await app.launchAgent('codex', { worktreeDir: repoDir, surface: 'terminal' })
      const sA = await waitFor(() => readJsonl(codexLog).find((e) => e.event === 'start' && e.account === 'A'), 20_000, 150, 'codex start on A')
      const hostProof = app.verifyTerminalHost()
      await app.writePty(term.ptyId, 'Hello codex turn 1\r')
      await waitFor(() => readJsonl(codexLog).some((e) => e.event === 'prompt' && e.account === 'A'), 15_000, 150, 'codex turn 1')
      await sleep(500)

      await app.page.evaluate(() => window.api.codexAccounts.select({ accountId: 'codex-acct-b', runtime: 'host' }))
      const codexDlg = app.page.locator('[role="dialog"]:visible').filter({ hasText: /Codex account switched|Restart/i }).first()
      await codexDlg.waitFor({ state: 'visible', timeout: 15_000 })
      const btn = codexDlg.locator('button:visible:not([disabled])').filter({ hasText: /^Restart$|Restart all|Restart now/i }).first()
      await btn.click({ force: true })

      const sB = await waitFor(() => readJsonl(codexLog).find((e) => e.event === 'start' && e.account === 'B'), 20_000, 200, 'codex restarted on B').catch(() => null)
      const sameConv = Boolean(sB && sA.conversationId === sB.conversationId)
      results.codexManualRestart = {
        pass: Boolean(sB) && sameConv && hostProof.ok !== false,
        convBefore: sA.conversationId,
        convAfter: sB?.conversationId || null,
        sameConv
      }
      log(`[case-e/codexManualRestart] pass=${results.codexManualRestart.pass} sameConv=${sameConv}`)
    }

    // 2. Plain manual switch with "Restart now" for Claude
    {
      const term = await app.launchAgent('claude', { worktreeDir: repoDir, surface: 'terminal' })
      const sA = await waitFor(() => readJsonl(claudeLog).find((e) => e.event === 'start' && e.account === 'A'), 20_000, 150, 'claude start on A')
      const hostProof = app.verifyTerminalHost()
      await app.writePty(term.ptyId, 'Hello claude turn 1\r')
      await waitFor(() => readJsonl(claudeLog).filter((e) => e.event === 'hook' && e.eventName === 'Stop' && e.account === 'A').length >= 2, 15_000, 150, 'claude turn 1 stop')
      await sleep(300)
      // Enter working state so "Restart now" button is shown on manual switch
      await app.writePty(term.ptyId, 'HOLD_BUSY\r')
      await waitFor(() => readJsonl(claudeLog).some((e) => e.event === 'held_busy' && e.account === 'A'), 15_000, 150, 'claude working state')
      await sleep(600)

      // Switch Claude via Usage menu -> Claude -> Claude Beta (shows "Restart now")
      await app.dismissPopups()
      const usageBtn = app.page
        .locator('button[aria-label="Usage"]:visible, div[data-usage-row]:not([aria-hidden="true"]) button[data-usage-trigger]:visible')
        .first()
      await usageBtn.waitFor({ state: 'visible', timeout: 10_000 })
      await usageBtn.click({ force: true })
      await sleep(500)
      const claudeRow = app.page
        .locator('[role="menu"]:visible [data-slot="dropdown-menu-sub-trigger"]:has-text("Claude"), [role="menu"]:visible :text-is("Claude")')
        .first()
      await claudeRow.waitFor({ state: 'visible', timeout: 8000 })
      await claudeRow.hover({ force: true })
      await sleep(500)
      let optB = app.page
        .locator('[role="menu"]:visible [role="menuitem"]:visible, [role="menu"]:visible [role="menuitemradio"]:visible')
        .filter({ hasText: /Claude Beta|claude-b@example\.invalid/i })
        .last()
      if (!(await optB.isVisible().catch(() => false))) {
        await claudeRow.click({ force: true }).catch(() => {})
        await sleep(500)
        optB = app.page.locator('[role="menu"]:visible').getByText(/Claude Beta|claude-b@example\.invalid/i).first()
      }
      await optB.click({ force: true })

      const claudeRestartBtn = app.page
        .locator('[role="dialog"] button:visible, [data-sonner-toast] button:visible')
        .filter({ hasText: /^Restart/i })
        .first()
      await claudeRestartBtn.waitFor({ state: 'visible', timeout: 12_000 })
      await claudeRestartBtn.click({ force: true })

      const sB = await waitFor(() => readJsonl(claudeLog).find((e) => e.event === 'start' && e.account === 'B'), 20_000, 200, 'claude restarted on B').catch(() => null)
      const sameConv = Boolean(sB && sA.conversationId === sB.conversationId)
      results.claudeManualRestart = {
        pass: Boolean(sB) && sameConv && hostProof.ok !== false,
        convBefore: sA.conversationId,
        convAfter: sB?.conversationId || null,
        sameConv
      }
      log(`[case-e/claudeManualRestart] pass=${results.claudeManualRestart.pass} sameConv=${sameConv}`)
    }

    // Select Antigravity B too so all 3 agents have B chosen before quit & cold start!
    await app.rpc('accounts.antigravitySelect', {
      target: { runtime: 'host' },
      accountId: agyIds.b,
      runningSessions: 'keep'
    })
    await sleep(500)

    // 3. Orca quit and cold start: selection, names, logins preserved
    await app.quitClean()
    await sleep(1000)
    await app.launchElectron()
    const hostProofAfterRestart = app.verifyTerminalHost()

    const agyAfter = await app.rpc('accounts.antigravityList', { runtime: 'host' })
    const codexAfter = await app.page.evaluate(() => window.api.codexAccounts.list({ runtime: 'host' }))
    const claudeAfter = await app.page.evaluate(() => window.api.claudeAccounts.list({ runtime: 'host' }))
    const savedData = JSON.parse(fs.readFileSync(path.join(app.userDataDir, 'orca-data.json'), 'utf8'))

    const agyOk =
      agyAfter?.selectedAccountId === agyIds.b &&
      (agyAfter?.accounts || []).some((a) => (a.displayName || a.label) === 'Agy Beta') &&
      (agyAfter?.accounts || []).some((a) => (a.displayName || a.label) === 'Agy Alpha')
    const codexOk =
      (codexAfter?.activeAccountId || codexAfter?.selectedAccountId) === 'codex-acct-b' &&
      (codexAfter?.accounts || []).some((a) => a.id === 'codex-acct-b' && a.email === 'codex-b@example.invalid') &&
      (savedData?.settings?.codexManagedAccounts || []).some((a) => a.id === 'codex-acct-b' && a.displayName === 'Codex Beta')
    const claudeOk =
      (claudeAfter?.activeAccountId || claudeAfter?.selectedAccountId) === 'claude-acct-b' &&
      (claudeAfter?.accounts || []).some((a) => a.id === 'claude-acct-b' && a.email === 'claude-b@example.invalid') &&
      (savedData?.settings?.claudeManagedAccounts || []).some((a) => a.id === 'claude-acct-b' && a.displayName === 'Claude Beta')

    results.quitAndColdStart = {
      pass: agyOk && codexOk && claudeOk && hostProofAfterRestart.ok !== false,
      agyOk,
      codexOk,
      claudeOk,
      agySelected: agyAfter?.selectedAccountId || null,
      codexSelected: codexAfter?.activeAccountId || codexAfter?.selectedAccountId || null,
      claudeSelected: claudeAfter?.activeAccountId || claudeAfter?.selectedAccountId || null,
      codexAccounts: (codexAfter?.accounts || []).map((a) => ({ id: a.id, displayName: a.displayName, label: a.label, email: a.email })),
      claudeAccounts: (claudeAfter?.accounts || []).map((a) => ({ id: a.id, displayName: a.displayName, label: a.label, email: a.email })),
      hostProofAfterRestart
    }
    log(`[case-e/quitAndColdStart] pass=${results.quitAndColdStart.pass} agy=${agyOk} codex=${codexOk} claude=${claudeOk}`)

    // 4. New terminal AND new chat per agent (Antigravity, Codex, Claude) start on chosen account (B)!
    {
      const beforeTermCount = readJsonl(agyLog).filter((e) => e.event === 'terminal/start' && e.account === 'B').length
      await app.launchAgent('antigravity', { worktreeDir: repoDir, surface: 'terminal' })
      const newTermOk = Boolean(
        await waitFor(() => readJsonl(agyLog).filter((e) => e.event === 'terminal/start' && e.account === 'B').length > beforeTermCount, 20_000, 150, 'new agy terminal on B').catch(() => false)
      )

      const beforeChatCount = readJsonl(agyLog).filter((e) => e.event === 'session/reply' && e.account === 'B').length
      await app.launchAgent('antigravity', { worktreeDir: repoDir, surface: 'chat', prompt: 'Hello new agy chat' })
      const newChatOk = Boolean(
        await waitFor(() => readJsonl(agyLog).filter((e) => e.event === 'session/reply' && e.account === 'B').length > beforeChatCount, 25_000, 150, 'new agy chat on B').catch(() => false)
      )
      results.newAgyOnChosen = { pass: newTermOk && newChatOk, newTermOk, newChatOk }
      log(`[case-e/newAgyOnChosen] pass=${results.newAgyOnChosen.pass} term=${newTermOk} chat=${newChatOk}`)
    }

    {
      const beforeTermCount = readJsonl(codexLog).filter((e) => e.event === 'start' && e.account === 'B').length
      await app.launchAgent('codex', { worktreeDir: repoDir, surface: 'terminal' })
      const newTermOk = Boolean(
        await waitFor(() => readJsonl(codexLog).filter((e) => e.event === 'start' && e.account === 'B').length > beforeTermCount, 20_000, 150, 'new codex terminal on B').catch(() => false)
      )

      const beforeChatCount = readJsonl(codexLog).filter((e) => e.event === 'chat_turn' && e.account === 'B').length
      await app.launchAgent('codex', { worktreeDir: repoDir, surface: 'chat', prompt: 'Hello new codex chat' })
      const newChatOk = Boolean(
        await waitFor(() => readJsonl(codexLog).filter((e) => e.event === 'chat_turn' && e.account === 'B').length > beforeChatCount, 25_000, 150, 'new codex chat on B').catch(() => false)
      )
      results.newCodexOnChosen = { pass: newTermOk && newChatOk, newTermOk, newChatOk }
      log(`[case-e/newCodexOnChosen] pass=${results.newCodexOnChosen.pass} term=${newTermOk} chat=${newChatOk}`)
    }

    {
      const beforeTermCount = readJsonl(claudeLog).filter((e) => e.event === 'start' && e.account === 'B').length
      await app.launchAgent('claude', { worktreeDir: repoDir, surface: 'terminal' })
      const newTermOk = Boolean(
        await waitFor(() => readJsonl(claudeLog).filter((e) => e.event === 'start' && e.account === 'B').length > beforeTermCount, 20_000, 150, 'new claude terminal on B').catch(() => false)
      )

      const beforeChatCount = readJsonl(claudeLog).filter((e) => e.event === 'chat_turn' && e.account === 'B').length
      await app.launchAgent('claude', { worktreeDir: repoDir, surface: 'chat', prompt: 'Hello new claude chat' })
      const newChatOk = Boolean(
        await waitFor(() => readJsonl(claudeLog).filter((e) => e.event === 'chat_turn' && e.account === 'B').length > beforeChatCount, 25_000, 150, 'new claude chat on B').catch(() => false)
      )
      results.newClaudeOnChosen = { pass: newTermOk && newChatOk, newTermOk, newChatOk }
      log(`[case-e/newClaudeOnChosen] pass=${results.newClaudeOnChosen.pass} term=${newTermOk} chat=${newChatOk}`)
    }
  } catch (err) {
    log(`[case-e] ERROR: ${err.stack || err}`)
    results.fatal = { pass: false, error: String(err) }
  } finally {
    await app.stop()
  }

  const entries = Object.entries(results)
  const passed = entries.filter(([, v]) => v && v.pass).length
  const summary = {
    suite: 'case-e',
    build: BUILD_LABEL,
    os: process.platform,
    passed,
    total: entries.length,
    results
  }
  fs.writeFileSync(path.join(OUT_DIR, 'summary-case-e.json'), JSON.stringify(summary, null, 2), 'utf8')
  log(`Case E finished: ${passed}/${entries.length}`)
  process.exit(passed === entries.length && entries.length >= 6 ? 0 : 1)
}

void main()
