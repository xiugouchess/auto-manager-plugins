import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import {
  buildAntigravityAuthURL,
  generateOAuthState,
  generatePKCEPair,
} from '../src/antigravity/oauth.ts';
import { isAntigravityCallbackURL, parseAntigravityCallbackCode } from '../src/antigravity/callback.ts';
import { buildColabAuthURL, hasColabScope } from '../src/colabauth/oauth.ts';
import { isColabCallbackURL, parseColabCallbackCode } from '../src/colabauth/callback.ts';
import { googlePlugin } from '../src/index.ts';
import { parseAntigravityAppealSubmitOutcome } from '../src/nodes/protocol_antigravity_appeal.ts';

function createStatefulMockHandlers() {
  const docs = new Map<string, string>();
  const state = new Map<string, unknown>();
  const groups: Array<{ id: number; name: string }> = [];
  const tasks: Array<Record<string, unknown>> = [];
  let nextTaskSeq = 1;

  const docMapKey = (col: string, key: string) => `${col}::${key}`;

  const handlers: MockHandlers = {
    'crypto.randomBytes': (params) => {
      const size = Number((params as { size?: number }).size ?? 8);
      return { data: crypto.randomBytes(size).toString('hex'), encoding: 'hex', size };
    },
    'crypto.hash': (params) => {
      const p = params as { data?: string; outputEncoding?: 'hex' | 'base64' };
      const enc = p.outputEncoding ?? 'hex';
      const digest = crypto.createHash('sha256').update(String(p.data ?? ''), 'utf8').digest(enc);
      return { algorithm: 'sha256', digest, encoding: enc };
    },
    'runtime.now': () => ({ unixMs: Date.now() }),
    'runtime.sleep': () => ({ sleptMs: 0 }),
    'documents.get': (params) => {
      const p = params as { collection?: string; key: string };
      const raw = docs.get(docMapKey(p.collection ?? 'default', p.key));
      if (!raw) return { value: null, exists: false };
      return { value: JSON.parse(raw), exists: true };
    },
    'documents.list': (params) => {
      const col = (params as { collection?: string }).collection ?? 'default';
      const out: Array<Record<string, unknown>> = [];
      for (const [fullKey, valueJson] of docs.entries()) {
        const prefix = `${col}::`;
        if (!fullKey.startsWith(prefix)) continue;
        out.push({
          moduleId: 'google',
          collection: col,
          docKey: fullKey.slice(prefix.length),
          valueJson,
          updatedAt: Date.now(),
        });
      }
      return out;
    },
    'documents.put': (params) => {
      const p = params as { collection?: string; key: string; value: unknown };
      const raw = JSON.stringify(p.value);
      docs.set(docMapKey(p.collection ?? 'default', p.key), raw);
      return { collection: p.collection, docKey: p.key, valueJson: raw };
    },
    'documents.delete': (params) => {
      const p = params as { collection?: string; key: string };
      return { deleted: docs.delete(docMapKey(p.collection ?? 'default', p.key)) };
    },
    'state.get': (params) => {
      const k = (params as { key: string }).key;
      return state.has(k) ? { value: state.get(k), exists: true } : { value: null, exists: false };
    },
    'state.set': (params) => {
      const p = params as { key: string; value: unknown };
      state.set(p.key, p.value);
      return null;
    },
    'state.delete': (params) => {
      const k = (params as { key: string }).key;
      return { deleted: state.delete(k) };
    },
    'state.cas': (params) => {
      const p = params as { key: string; expected: unknown; next: unknown };
      const cur = state.has(p.key) ? JSON.stringify(state.get(p.key)) : null;
      const exp = p.expected === null || p.expected === undefined ? null : JSON.stringify(p.expected);
      if (cur !== exp) return { swapped: false };
      state.set(p.key, p.next);
      return { swapped: true };
    },
    'state.lock': () => ({ token: 'lock-1', acquired: true }),
    'state.unlock': () => null,
    'tasks.listGroups': () => groups,
    'tasks.createGroup': (params) => {
      const g = { id: groups.length + 1, name: String((params as { name?: string }).name ?? '') };
      groups.push(g);
      return g;
    },
    'tasks.createTask': (params) => {
      const t = {
        ...((params as { task?: Record<string, unknown> }).task ?? {}),
        id: `task-${nextTaskSeq}`,
        syncUid: `sync-${nextTaskSeq}`,
        status: 'idle',
      };
      nextTaskSeq += 1;
      tasks.push(t);
      return t;
    },
    'tasks.getTask': (params) => {
      const id = (params as { id: string }).id;
      const hit = tasks.find((t) => t.id === id);
      if (!hit) throw new Error(`task ${id} not found`);
      return hit;
    },
    'tasks.startTask': (params) => {
      const id = (params as { id: string }).id;
      const hit = tasks.find((t) => t.id === id);
      if (!hit) throw new Error(`task ${id} not found`);
      hit.status = 'running';
      return hit;
    },
    'tasks.stopTask': (params) => {
      const id = (params as { id: string }).id;
      const hit = tasks.find((t) => t.id === id);
      if (!hit) throw new Error(`task ${id} not found`);
      hit.status = 'stopped';
      return hit;
    },
    'tasks.snapshot': () => ({ tasks, groups }),
    'tasks.runtimeLogs': () => ({ sessions: [{ id: 'sess-1' }] }),
    'accountPool.findGoogleByEmail': (params) => {
      const email = String((params as { email?: string }).email ?? '').toLowerCase();
      if (email === 'mgr@gmail.com' || email === 'rt@gmail.com') {
        return {
          found: true,
          account: { id: `acc-${email}`, pool: 'google', email, status: 'normal', pluginData: {} },
        };
      }
      return { found: false, account: { id: '', pool: 'google', email: '', status: '' } };
    },
    'webSession.load': () => ({ found: false, snapshot: {} }),
  };

  return handlers;
}

describe('antigravity, colabauth & workbench actions', () => {
  it('builds and parses Antigravity and Colab OAuth PKCE flows cleanly', async () => {
    await withMockAm(createStatefulMockHandlers(), () => {
      const pkce = generatePKCEPair();
      assert.ok(pkce.verifier.length >= 43);
      assert.ok(pkce.challenge.length > 0);
      const st = generateOAuthState();
      assert.equal(st.length, 64);

      const agURL = buildAntigravityAuthURL(st, pkce.challenge);
      assert.ok(agURL.includes('antigravity.google'));
      assert.equal(isAntigravityCallbackURL(`https://antigravity.google/oauth-callback?state=${st}&code=ag_code_1`), true);
      assert.equal(
        parseAntigravityCallbackCode(`https://antigravity.google/oauth-callback?state=${st}&code=ag_code_1`, '', st),
        'ag_code_1',
      );

      const colabURL = buildColabAuthURL(st, pkce.challenge);
      assert.ok(colabURL.includes('colaboratory'));
      assert.equal(hasColabScope('https://www.googleapis.com/auth/colaboratory openid'), true);
      assert.equal(isColabCallbackURL('https://sdk.cloud.google.com/applicationdefaultauthcode.html?code=c1'), true);
      assert.equal(
        parseColabCallbackCode(`https://sdk.cloud.google.com/applicationdefaultauthcode.html?state=${st}&code=c1`, '', st),
        'c1',
      );
    });
  });

  it('executes workbench actions locally without runnerNodeId, ForwardAction, cluster, or twofa', async () => {
    const handlers = createStatefulMockHandlers();
    await withMockAm(handlers, (ctrl) => {
      const sitesRes = googlePlugin.action?.({
        action: 'account-intake/sites/list',
        payload: {},
      }) as { items: unknown[]; state: Record<string, unknown> };
      assert.deepEqual(sitesRes.items, []);
      assert.equal(sitesRes.state.autoPollEnabled, false);
      assert.equal('runnerNodeId' in sitesRes.state, false);
      assert.equal('localNodeId' in sitesRes.state, false);
      assert.equal('nodes' in sitesRes.state, false);

      const pollRes = googlePlugin.action?.({
        action: 'account-intake/auto-poll/save',
        payload: { enabled: true },
      }) as { state: Record<string, unknown> };
      assert.equal(pollRes.state.autoPollEnabled, true);
      assert.equal('runnerNodeId' in pollRes.state, false);

      const tickActive = googlePlugin.onTick?.({ action: 'onTick' }) as { sleep: boolean };
      assert.equal(tickActive.sleep, false);

      googlePlugin.action?.({ action: 'account-intake/auto-poll/save', payload: { enabled: false } });
      const tickSleep = googlePlugin.onTick?.({ action: 'onTick' }) as { sleep: boolean };
      assert.equal(tickSleep.sleep, true);

      const fgRes = googlePlugin.action?.({
        action: 'family-groups/create',
        payload: { managerLine: 'mgr@gmail.com', membersText: 'sub1@gmail.com', proxyMode: 'none' },
      }) as { group: { id: string; managerEmail: string; members: Array<{ email: string }> } };
      assert.equal(fgRes.group.managerEmail, 'mgr@gmail.com');
      assert.equal(fgRes.group.members.length, 2);

      const jobRes = googlePlugin.action?.({
        action: 'jobs/submit',
        payload: { mode: 'antigravity_rt', accountsText: 'rt@gmail.com', proxyMode: 'none' },
      }) as { tasks: Array<{ id: string }> };
      assert.equal(jobRes.tasks.length, 1);

      const stopRes = googlePlugin.action?.({
        action: 'jobs/stop',
        payload: { id: jobRes.tasks[0].id },
      }) as { tasks: Array<{ status: string }> };
      assert.equal(stopRes.tasks[0].status, 'stopped');

      const logsRes = googlePlugin.action?.({
        action: 'operation-logs/list',
        payload: { page: 1, pageSize: 10 },
      }) as { items: unknown[]; total: number };
      assert.ok(logsRes.total >= 3);

      const proxySave = googlePlugin.action?.({
        action: 'account-intake/proxies/save',
        payload: { lines: 'socks5://user:pass@1.2.3.4:1080' },
      }) as { created: number; items: Array<{ protocol: string }> };
      assert.equal(proxySave.created, 1);
      assert.equal(proxySave.items[0].protocol, 'socks5');

      const teamsRes = googlePlugin.action?.({
        action: 'teams/list',
        payload: {},
      }) as { teams: unknown[]; total: number };
      assert.equal(teamsRes.total, 0);

      for (const call of ctrl.calls) {
        assert.ok(!call.cap.startsWith('cluster.'), `unexpected cluster call: ${call.cap}`);
        assert.ok(!call.cap.startsWith('twofa.'), `unexpected twofa call: ${call.cap}`);
      }
    });
  });

  it('passes loaded websession snapshot directly to protocol.open in workbench protocol helper', async () => {
    const { acquireProtocolClientWithProxy } = await import('../src/workbench/helpers.ts');
    const savedSnap = {
      identity: { seed: 'mgr-seed', deviceId: 'mgr-dev', createdAt: 1, generatorVersion: 1, hardware: {} },
      cookies: { 'https://myaccount.google.com': [{ name: 'SID', value: 'mgr-sid' }] },
      complete: true,
    };
    const protocolOpenCalls: Array<Record<string, unknown>> = [];
    const handlers: MockHandlers = {
      ...createStatefulMockHandlers(),
      'accountPool.findGoogleByEmail': (params) => {
        const email = String((params as { email?: string }).email ?? '').trim().toLowerCase();
        return {
          found: true,
          account: { id: email === 'mgr@gmail.com' ? 'acc_mgr' : 'acc_sub1', email, pool: 'google' },
        };
      },
      'webSession.tryAcquire': () => ({ acquired: true, leaseId: 'lease_1' }),
      'webSession.load': () => ({ found: true, snapshot: savedSnap }),
      'protocol.open': (params) => {
        protocolOpenCalls.push(params as Record<string, unknown>);
        return { handle: 'proto_mgr' };
      },
      'protocol.snapshot': () => savedSnap,
      'protocol.close': () => ({ closed: true }),
      'webSession.save': () => ({}),
    };
    await withMockAm(handlers, () => {
      const { client, cleanup } = acquireProtocolClientWithProxy('mgr@gmail.com', { mode: 'none', manualProxy: '' });
      assert.equal(client.handle, 'proto_mgr');
      cleanup();
    });
    assert.equal(protocolOpenCalls.length, 1);
    assert.deepEqual(protocolOpenCalls[0]?.snapshot, savedSnap);
  });

  it('executes family-groups/protocol-remove without calling task-only runtime.stateGet', async () => {
    const savedSnap = {
      identity: { seed: 'mgr-seed', deviceId: 'mgr-dev', createdAt: 1, generatorVersion: 1, hardware: {} },
      cookies: { 'https://myaccount.google.com': [{ name: 'SID', value: 'mgr-sid' }] },
      complete: true,
    };
    const protocolRequests: Array<{ method?: string; url?: string }> = [];
    const handlers: MockHandlers = {
      ...createStatefulMockHandlers(),
      'accountPool.findGoogleByEmail': (params) => {
        const email = String((params as { email?: string }).email ?? '').trim().toLowerCase();
        return {
          found: true,
          account: { id: email === 'mgr@gmail.com' ? 'acc_mgr' : 'acc_sub1', email, pool: 'google' },
        };
      },
      'accountPool.setPluginData': () => ({}),
      'webSession.tryAcquire': () => ({ acquired: true, leaseId: 'lease_1' }),
      'webSession.load': () => ({ found: true, snapshot: savedSnap }),
      'webSession.save': () => ({}),
      'protocol.open': () => ({ handle: 'proto_mgr' }),
      'protocol.request': (params) => {
        const p = params as { method?: string; url?: string };
        protocolRequests.push({ method: p.method, url: p.url });
        if ((p.method ?? 'GET') === 'GET') {
          const html = '<html><script>window.WIZ_global_data={"SNlM0e":"at-token","FdrFJe":"fsid-1","cfb2h":"bl-1","eptZe":"/_/AccountSettingsUi/"};</script></html>';
          return {
            status: 200,
            finalUrl: p.url,
            headers: {},
            bodyBase64: Buffer.from(html, 'utf8').toString('base64'),
            cookies: [],
          };
        }
        const batchResp = ')]}\'\n[["wrb.fr","Csu7b","[]",null,null,null,"generic"]]\n';
        return {
          status: 200,
          finalUrl: p.url,
          headers: {},
          bodyBase64: Buffer.from(batchResp, 'utf8').toString('base64'),
          cookies: [],
        };
      },
      'protocol.snapshot': () => savedSnap,
      'protocol.close': () => ({ closed: true }),
    };
    await withMockAm(handlers, (ctrl) => {
      const created = googlePlugin.action?.({
        action: 'family-groups/create',
        payload: { managerLine: 'mgr@gmail.com', membersText: 'sub1@gmail.com', proxyMode: 'none' },
      }) as { group: { id: string } };
      const removed = googlePlugin.action?.({
        action: 'family-groups/protocol-remove',
        payload: {
          groupId: created.group.id,
          memberEmail: 'sub1@gmail.com',
          memberId: '101234567890123456789',
          memberKind: 'member',
        },
      }) as { group: { members: Array<{ email: string }> } };
      assert.equal(removed.group.members.some((m) => m.email === 'sub1@gmail.com'), false);
      assert.equal(protocolRequests.length, 2);
      assert.ok(protocolRequests[1]?.url?.includes('_reqid='));
      for (const call of ctrl.calls) {
        assert.ok(!call.cap.startsWith('runtime.state'), `unexpected task runtime state call: ${call.cap}`);
      }
    });
  });

  it('rejects missing OAuth state in both Colab and Antigravity callbacks when state is expected', () => {
    assert.throws(
      () =>
        parseColabCallbackCode(
          'https://sdk.cloud.google.com/applicationdefaultauthcode.html?code=4/abc12345678901234567890',
          '',
          'expected-state-1',
        ),
      /缺少 state/,
    );
    assert.throws(
      () =>
        parseAntigravityCallbackCode(
          'http://127.0.0.1:51121/oauth-callback?code=4/abc12345678901234567890',
          '',
          'expected-state-2',
        ),
      /缺少 state/,
    );
  });

  it('parseAntigravityAppealSubmitOutcome strictly allows only known outcome codes', () => {
    assert.equal(parseAntigravityAppealSubmitOutcome('[1]'), 1);
    assert.equal(parseAntigravityAppealSubmitOutcome('[2]'), 2);
    assert.equal(parseAntigravityAppealSubmitOutcome('[3]'), 3);
    assert.throws(() => parseAntigravityAppealSubmitOutcome(''), /响应为空/);
    assert.throws(() => parseAntigravityAppealSubmitOutcome('null'), /非法响应结构/);
    assert.throws(() => parseAntigravityAppealSubmitOutcome('[0]'), /未知或异常 outcome=0/);
    assert.throws(() => parseAntigravityAppealSubmitOutcome('[99]'), /未知或异常 outcome=99/);
  });
});
