import { useEffect } from 'react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { runtimeEnvironment } from '@/runtime/workspace-layout/server/testing/server-layout-frames.test-fixture'
import { signInClaudeAccountOnHost } from '@/runtime/provider-accounts/sign-in/runtime-host-account-sign-in-client'
import { KeptAccountWords } from '../../native-chat/host-access/NativeChatKeptAccountDock'
const target = { kind: 'environment' as const, environmentId: 'ubuntu' }
const store = { runtimeEnvironments: [{ ...runtimeEnvironment('ubuntu', 'r1', 1), name: 'Ubuntu-24.04' }], runtimeStatusByEnvironmentId: new Map([['ubuntu', { status: createCompatibleRuntimeStatusResponse('r1').result, checkedAt: Date.now() }]]) } as never
const answer = (result: unknown) => ({ id: 'x', ok: true, result, _meta: { runtimeId: 'r1' } })
function setup() {
  const call = async ({ method }: { method: string }) => {
    if (method === 'status.get') return createCompatibleRuntimeStatusResponse('r1')
    const status = { flowId: 'f', provider: 'claude', revision: 1, phase: 'waiting', prompt: { url: 'https://claude.ai/oauth/authorize?code=true&client_id=made-up', userCode: null, needsCode: true } }
    if (method === 'accounts.hostSignInStart') return answer(status)
    return new Promise(() => {})
  }
  Reflect.set(window.api, 'runtimeEnvironments', new Proxy(window.api.runtimeEnvironments, { get: (o, k) => (k === 'call' ? call : Reflect.get(o, k)) }))
}
function Words({ place }: { place: 'chat' | 'terminal' }) {
  return <KeptAccountWords account={{ state: 'signed_out', accountId: 'a', label: 'work@example.com' }} target={target} place={place} busy={false} onUse={() => {}} />
}
function Stage({ signing, place }: { signing: boolean; place: 'chat' | 'terminal' }) {
  useEffect(() => { if (signing) void signInClaudeAccountOnHost(target, 'a').catch((e) => console.log('ERR ' + e)) }, [signing])
  return place === 'chat' ? (
    <div className="rounded-lg border border-border"><div className="flex min-h-8 min-w-0 items-center gap-2 py-[3px] pr-2.5 pl-3.5"><Words place="chat" /></div><div className="h-16 border-t border-border p-2 text-sm text-muted-foreground">Message box</div></div>
  ) : (
    <div className="xterm-container relative overflow-hidden" style={{ height: 420, background: '#1e1e1e', ['--orca-pane-title-height' as string]: '28px' }}>
      <div className="pane-title-overlay-layer" data-pane-title-surface="dark" style={{ ['--orca-pane-title-bg' as string]: '#1e1e1e', ['--orca-pane-title-height' as string]: '28px' }}>
        <div className="pane-title-bar" data-pane-header="" data-active-pane="">
          <div className="pane-title-main flex min-w-0 flex-1 self-stretch"><button type="button" className="pane-title-text">my-project</button></div>
          <div data-kept-account="" className="flex items-center gap-1.5 font-normal whitespace-nowrap"><Words place="terminal" /></div>
        </div>
      </div>
    </div>
  )
}
export const titleRest = defineFixture({ width: 375, store, setup, render: () => <Stage signing={false} place="terminal" /> })
export const titleSigning = defineFixture({ width: 375, store, setup, render: () => <Stage signing place="terminal" /> })
export const chatRest = defineFixture({ width: 640, store, setup, render: () => <Stage signing={false} place="chat" /> })
export const chatSigning = defineFixture({ width: 640, store, setup, render: () => <Stage signing place="chat" /> })
