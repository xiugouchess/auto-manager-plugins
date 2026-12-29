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
import { parseAntigravityAppealEligibility } from '../src/nodes/protocol_antigravity_appeal.ts';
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
    'documents.deleteWithTask': (params) => {
      const p = params as {
        collection: string;
        key: string;
        expected: Record<string, unknown> | null;
        taskId: string;
        expectedTaskSyncUid: string;
      };
      const fullKey = docMapKey(p.collection ?? 'default', p.key);
      const raw = docs.get(fullKey);
      if (p.expected === null) {
        assert.equal(p.taskId, '');
        assert.equal(p.expectedTaskSyncUid, '');
        if (raw !== undefined) {
          throw new Error(`document ${fullKey} still exists`);
        }
        return { deleted: false };
      }
      if (raw === undefined) {
        throw new Error(`document ${fullKey} not found`);
      }
      assert.deepEqual(JSON.parse(raw), p.expected);
      if (p.taskId || p.expectedTaskSyncUid) {
        const idx = tasks.findIndex((t) => t.id === p.taskId && t.syncUid === p.expectedTaskSyncUid);
        if (idx < 0) {
          throw new Error(`task binding mismatch: id=${p.taskId} syncUid=${p.expectedTaskSyncUid}`);
        }
        tasks.splice(idx, 1);
      }
      docs.delete(fullKey);
      return { deleted: true };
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
    'tasks.forceStopTask': (params) => {
      const id = (params as { id: string }).id;
      const hit = tasks.find((t) => t.id === id);
      if (!hit) throw new Error(`task ${id} not found`);
      hit.status = 'stopped';
      return hit;
    },
    'tasks.deleteTask': (params) => {
      const id = (params as { id: string }).id;
      const idx = tasks.findIndex((t) => t.id === id);
      if (idx < 0) return { deleted: false };
      tasks.splice(idx, 1);
      return { deleted: true };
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
      assert.ok(protocolRequests.length >= 2);
      assert.ok(protocolRequests[1]?.url?.includes('_reqid='));
      assert.ok(
        protocolRequests.slice(2).some((r) => String(r.url ?? '').includes('/family/')),
        'expected post-removal family cooldown probe requests for removed member',
      );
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

  it('G13 + B2-WB-1: emits structured AUTH_REQUIRED/CREDENTIALS_REQUIRED with details and ADMIN_AUTH_REQUIRED for teams', async () => {
    const savedSnap = {
      identity: { seed: 's', deviceId: 'd', createdAt: 1, generatorVersion: 1, hardware: {} },
      cookies: { 'https://myaccount.google.com': [{ name: 'SID', value: 'sid' }] },
      complete: true,
    };
    const handlers: MockHandlers = {
      ...createStatefulMockHandlers(),
      'accountPool.findGoogleByEmail': (params) => {
        const email = String((params as { email?: string }).email ?? '').toLowerCase();
        if (email === 'mgr@gmail.com' || email === 'admin@example.com') {
          return {
            found: true,
            account: { id: `acc-${email}`, pool: 'google', email, status: 'normal', password: 'pw', pluginData: {} },
          };
        }
        return { found: false, account: { id: '', pool: 'google', email: '', status: '' } };
      },
      'webSession.tryAcquire': () => ({ acquired: true, leaseId: 'l1' }),
      'webSession.load': () => ({ found: false, snapshot: {} }),
      'webSession.save': () => ({}),
    };

    await withMockAm(handlers, () => {
      const fg = googlePlugin.action?.({
        action: 'family-groups/create',
        payload: { managerLine: 'mgr@gmail.com', membersText: 'sub1@gmail.com', proxyMode: 'none' },
      }) as { group: { id: string } };

      // protocol-invite missing cookie -> AUTH_REQUIRED with email + memberEmails
      assert.throws(
        () =>
          googlePlugin.action?.({
            action: 'family-groups/protocol-invite',
            payload: { groupId: fg.group.id, memberEmails: ['sub1@gmail.com'] },
          }),
        (err: unknown) => {
          const e = err as { code?: string; details?: { email?: string; memberEmails?: string[] } };
          assert.equal(e.code, 'AUTH_REQUIRED');
          assert.equal(e.details?.email, 'mgr@gmail.com');
          assert.deepEqual(e.details?.memberEmails, ['sub1@gmail.com']);
          return true;
        },
      );

      // Update member to invited (non-staged synthetic fm_* id)
      googlePlugin.action?.({
        action: 'family-groups/update-member-status',
        payload: { groupId: fg.group.id, email: 'sub1@gmail.com', status: 'invited' },
      });

      // protocol-remove on invited member without cookie -> AUTH_REQUIRED with email + memberEmails
      assert.throws(
        () =>
          googlePlugin.action?.({
            action: 'family-groups/protocol-remove',
            payload: { groupId: fg.group.id, memberEmail: 'sub1@gmail.com' },
          }),
        (err: unknown) => {
          const e = err as { code?: string; details?: { email?: string; memberEmails?: string[] } };
          assert.equal(e.code, 'AUTH_REQUIRED');
          assert.equal(e.details?.email, 'mgr@gmail.com');
          assert.deepEqual(e.details?.memberEmails, ['sub1@gmail.com']);
          return true;
        },
      );

      // Missing credentials in pool -> CREDENTIALS_REQUIRED with email
      const fgNoCred = googlePlugin.action?.({
        action: 'family-groups/create',
        payload: { managerLine: 'missing@gmail.com', proxyMode: 'none' },
      }) as { group: { id: string } };
      assert.throws(
        () => googlePlugin.action?.({ action: 'family-groups/dissolve', payload: { groupId: fgNoCred.group.id } }),
        (err: unknown) => {
          const e = err as { code?: string; details?: { email?: string } };
          assert.equal(e.code, 'CREDENTIALS_REQUIRED');
          assert.equal(e.details?.email, 'missing@gmail.com');
          return true;
        },
      );

      // teams refresh/create-users/delete-users missing cookie -> ADMIN_AUTH_REQUIRED (never UNAUTHORIZED)
      const teamRes = googlePlugin.action?.({
        action: 'teams/create',
        payload: { adminEmail: 'admin@example.com', name: 'T1' },
      }) as { team: { id: string } };

      for (const [action, payload] of [
        ['teams/refresh', { teamId: teamRes.team.id }],
        ['teams/create-users', { teamId: teamRes.team.id, count: 1 }],
        ['teams/delete-users', { teamId: teamRes.team.id, emails: ['u1@example.com'] }],
      ] as const) {
        assert.throws(
          () => googlePlugin.action?.({ action, payload }),
          (err: unknown) => {
            const e = err as { code?: string; details?: { email?: string } };
            assert.equal(e.code, 'ADMIN_AUTH_REQUIRED');
            assert.equal(e.details?.email, 'admin@example.com');
            return true;
          },
        );
      }

      const listed = googlePlugin.action?.({ action: 'teams/list', payload: {} }) as {
        teams: Array<{ id: string; adminCookieExpired?: boolean }>;
      };
      assert.equal(listed.teams[0]?.adminCookieExpired, true);
    });

    // Also test acquireProtocolClientWithProxy CREDENTIALS_REQUIRED directly
    const { acquireProtocolClientWithProxy } = await import('../src/workbench/helpers.ts');
    await withMockAm({ ...handlers, 'webSession.load': () => ({ found: true, snapshot: savedSnap }) }, () => {
      assert.throws(
        () => acquireProtocolClientWithProxy('nobody@gmail.com', { mode: 'none', manualProxy: '' }),
        (err: unknown) => {
          const e = err as { code?: string; details?: { email?: string } };
          assert.equal(e.code, 'CREDENTIALS_REQUIRED');
          assert.equal(e.details?.email, 'nobody@gmail.com');
          return true;
        },
      );
    });
  });

  it('G03 + B2-WB-5: missing-record deletes return ok:true, deleted:false, log warn, and keep proxy bindings', async () => {
    const handlers = createStatefulMockHandlers();
    await withMockAm(handlers, () => {
      const site = googlePlugin.action?.({
        action: 'account-intake/sites/save',
        payload: { name: 'S1', username: 'u1', password: 'p1', enabled: false },
      }) as { item: { id: string } };
      const proxy = googlePlugin.action?.({
        action: 'account-intake/proxies/save',
        payload: { line: 'socks5://u:p@1.2.3.4:1080' },
      }) as { item: { id: string } };
      googlePlugin.action?.({
        action: 'account-intake/assignments/save',
        payload: { groupId: 'fg_1', email: 'sub@gmail.com', siteAccountId: site.item.id, proxyId: proxy.item.id },
      });

      const dFamily = googlePlugin.action?.({ action: 'family-groups/delete', payload: { groupId: 'nope' } }) as { ok: boolean; deleted: boolean };
      const dTeam = googlePlugin.action?.({ action: 'teams/delete', payload: { teamId: 'nope' } }) as { ok: boolean; deleted: boolean };
      const dSite = googlePlugin.action?.({ action: 'account-intake/sites/delete', payload: { id: 'nope' } }) as { ok: boolean; deleted: boolean };
      const dProxy = googlePlugin.action?.({ action: 'account-intake/proxies/delete', payload: { id: 'nope' } }) as { ok: boolean; deleted: boolean };
      const dAssign = googlePlugin.action?.({ action: 'account-intake/assignments/delete', payload: { groupId: 'g', email: 'x@y.com' } }) as { ok: boolean; deleted: boolean };
      const dPush = googlePlugin.action?.({ action: 'account-intake/pushes/update', payload: { siteAccountId: site.item.id, email: 'x@y.com', status: 'reset' } }) as { ok: boolean; deleted: boolean };

      for (const r of [dFamily, dTeam, dSite, dProxy, dAssign, dPush]) {
        assert.deepEqual(r, { ok: true, deleted: false });
      }

      const assigns = googlePlugin.action?.({ action: 'account-intake/assignments/list', payload: {} }) as {
        items: Array<{ proxyId: string }>;
      };
      assert.equal(assigns.items[0]?.proxyId, proxy.item.id);

      const logs = googlePlugin.action?.({ action: 'operation-logs/list', payload: { page: 1, pageSize: 50 } }) as {
        items: Array<{ action: string; status: string }>;
      };
      for (const act of [
        'family-groups/delete',
        'teams.delete',
        'account-intake/sites/delete',
        'account-intake/proxies/delete',
        'account-intake/assignments/delete',
        'account-intake/pushes/update',
      ]) {
        const entry = logs.items.find((i) => i.action === act);
        assert.equal(entry?.status, 'warn', `expected warn log for ${act}`);
      }
    });
  });

  it('G08 + G11: operation-logs/list clamps page and pageSize and returns full sorted actions list', async () => {
    const handlers = createStatefulMockHandlers();
    await withMockAm(handlers, async () => {
      const { recordOperationLog, handleOperationLogsList } = await import('../src/workbench/helpers.ts');
      recordOperationLog('zeta/action', 't1', 's1', 'ok', '', '');
      recordOperationLog('alpha/action', 't2', 's2', 'ok', '', '');
      recordOperationLog('alpha/action', 't3', 's3', 'ok', '', '');

      const res = handleOperationLogsList({ page: 99, pageSize: 999, action: 'alpha/action' });
      assert.equal(res.pageSize, 200);
      assert.equal(res.totalPages, 1);
      assert.equal(res.page, 1);
      assert.equal(res.total, 2);
      assert.deepEqual(res.actions, ['alpha/action', 'zeta/action']);
    });
  });

  it('DS-GA-01 + DS-GA-07: acquireAccounts uses undefined expected on missing key and token-scoped release', async () => {
    const casExpected: unknown[] = [];
    const base = createStatefulMockHandlers();
    const handlers: MockHandlers = {
      ...base,
      'state.cas': (params, cap) => {
        const p = params as { expected?: unknown };
        casExpected.push(p.expected);
        return base['state.cas']!(params, cap);
      },
    };
    await withMockAm(handlers, async () => {
      const { acquireAccounts, listBusyAccountsFromState, STATE_KEY_BUSY_ACCOUNTS } = await import('../src/workbench/helpers.ts');
      const releaseA = acquireAccounts('alice@gmail.com');
      assert.equal(casExpected[0], undefined);
      assert.deepEqual(listBusyAccountsFromState(), ['alice@gmail.com']);

      // Simulate another owner overwriting the lock entry with a new token
      am.state.set({
        key: STATE_KEY_BUSY_ACCOUNTS,
        value: { 'alice@gmail.com': { expiresAt: Date.now() + 60_000, token: 'other-token' } },
      });
      releaseA();
      // Stale holder must not delete the new holder's entry
      assert.deepEqual(listBusyAccountsFromState(), ['alice@gmail.com']);
    });
  });

  it('DS-GA-02: protocol-remove blocks manager, allows pure staged offline, requires remote check for invited synthetic id', async () => {
    const handlers: MockHandlers = {
      ...createStatefulMockHandlers(),
      'accountPool.findGoogleByEmail': (params) => {
        const email = String((params as { email?: string }).email ?? '').toLowerCase();
        return { found: true, account: { id: `acc-${email}`, pool: 'google', email, status: 'normal', pluginData: {} } };
      },
      'webSession.tryAcquire': () => ({ acquired: true, leaseId: 'l1' }),
      'webSession.load': () => ({ found: false, snapshot: {} }),
    };
    await withMockAm(handlers, () => {
      const fg = googlePlugin.action?.({
        action: 'family-groups/create',
        payload: { managerLine: 'mgr@gmail.com', membersText: 'staged@gmail.com\ninvited@gmail.com', proxyMode: 'none' },
      }) as { group: { id: string } };

      assert.throws(
        () =>
          googlePlugin.action?.({
            action: 'family-groups/protocol-remove',
            payload: { groupId: fg.group.id, memberEmail: 'mgr@gmail.com' },
          }),
        (err: unknown) => (err as { code?: string }).code === 'INVALID_ARGUMENT',
      );

      // Pure staged local entry removes offline without cookie
      const remStaged = googlePlugin.action?.({
        action: 'family-groups/protocol-remove',
        payload: { groupId: fg.group.id, memberEmail: 'staged@gmail.com' },
      }) as { removedLocally?: boolean; group: { members: Array<{ email: string }> } };
      assert.equal(remStaged.removedLocally, true);
      assert.equal(remStaged.group.members.some((m) => m.email === 'staged@gmail.com'), false);

      // Invited synthetic member must NOT be removed offline when cookie is invalid
      googlePlugin.action?.({
        action: 'family-groups/update-member-status',
        payload: { groupId: fg.group.id, email: 'invited@gmail.com', status: 'invited' },
      });
      assert.throws(
        () =>
          googlePlugin.action?.({
            action: 'family-groups/protocol-remove',
            payload: { groupId: fg.group.id, memberEmail: 'invited@gmail.com' },
          }),
        (err: unknown) => (err as { code?: string }).code === 'AUTH_REQUIRED',
      );
      const detail = googlePlugin.action?.({
        action: 'family-groups/detail',
        payload: { groupId: fg.group.id },
      }) as { group: { members: Array<{ email: string }> } };
      assert.equal(detail.group.members.some((m) => m.email === 'invited@gmail.com'), true);
    });
  });

  it('DS-GA-03: teams create-users rejects missing password when syncToPool is false and surfaces poolSyncError', async () => {
    const savedSnap = {
      identity: { seed: 's', deviceId: 'd', createdAt: 1, generatorVersion: 1, hardware: {} },
      cookies: { 'https://admin.google.com': [{ name: 'SID', value: 'sid' }] },
      complete: true,
    };
    const handlers: MockHandlers = {
      ...createStatefulMockHandlers(),
      'accountPool.findGoogleByEmail': () => ({
        found: true,
        account: { id: 'acc-admin', pool: 'google', email: 'admin@example.com', status: 'normal', pluginData: {} },
      }),
      'accountPool.upsertGoogle': () => {
        throw new Error('pool write denied');
      },
      'webSession.tryAcquire': () => ({ acquired: true, leaseId: 'l1' }),
      'webSession.load': () => ({ found: true, snapshot: savedSnap }),
      'webSession.save': () => ({}),
      'protocol.open': () => ({ handle: 'proto_admin' }),
      'protocol.snapshot': () => savedSnap,
      'protocol.close': () => ({ closed: true }),
      'protocol.request': (params) => {
        const p = params as { method?: string; url?: string };
        const url = p.url ?? '';
        if (url.includes('batchexecute')) {
          const batchResp = ')]}\'\n[["wrb.fr","B4oHCe","[\\"uid_new_1\\"]",null,null,null,"generic"]]\n';
          return { status: 200, finalUrl: url, headers: {}, bodyBase64: Buffer.from(batchResp, 'utf8').toString('base64'), cookies: [] };
        }
        const html = '<html><script>window.WIZ_global_data={"SNlM0e":"xsrf-1","FdrFJe":"f1","cfb2h":"b1","cf2O6c":"C0cust1"};AF_initDataCallback({key: \'ds:11\', hash: \'1\', data:[[[[["01org1"]]]]], sideChannel: {}});</script></html>';
        return { status: 200, finalUrl: url, headers: {}, bodyBase64: Buffer.from(html, 'utf8').toString('base64'), cookies: [] };
      },
    };
    await withMockAm(handlers, () => {
      const teamRes = googlePlugin.action?.({
        action: 'teams/create',
        payload: { adminEmail: 'admin@example.com', name: 'T1' },
      }) as { team: { id: string } };

      assert.throws(
        () =>
          googlePlugin.action?.({
            action: 'teams/create-users',
            payload: { teamId: teamRes.team.id, count: 1, syncToPool: false },
          }),
        (err: unknown) => (err as { code?: string }).code === 'INVALID_ARGUMENT',
      );
      assert.throws(
        () =>
          googlePlugin.action?.({
            action: 'teams/create-users',
            payload: { teamId: teamRes.team.id, users: [{ email: 'u1@example.com' }], syncToPool: false },
          }),
        (err: unknown) => (err as { code?: string }).code === 'INVALID_ARGUMENT',
      );
    });
  });

  it('DS-GA-04 + B2-WB-4: buildIntakePushPlan retries orphan PENDING and authRetryable FAILED with original requestId', async () => {
    const { buildIntakePushPlan } = await import('../src/workbench/intake.ts');
    const assigns = [
      { groupId: 'g1', email: 'orphan@gmail.com', siteAccountId: 's1', proxyId: 'p1', enabled: true, updatedAt: 1 },
      { groupId: 'g1', email: 'withjob@gmail.com', siteAccountId: 's1', proxyId: 'p1', enabled: true, updatedAt: 1 },
      { groupId: 'g1', email: 'authfail@gmail.com', siteAccountId: 's1', proxyId: 'p1', enabled: true, updatedAt: 1 },
      { groupId: 'g1', email: 'hardfail@gmail.com', siteAccountId: 's1', proxyId: 'p1', enabled: true, updatedAt: 1 },
    ];
    const pushes = new Map([
      ['s1|orphan@gmail.com', { key: 's1|orphan@gmail.com', siteAccountId: 's1', email: 'orphan@gmail.com', status: 'pending', requestId: 'req-orphan', updatedAt: 1 }],
      ['s1|withjob@gmail.com', { key: 's1|withjob@gmail.com', siteAccountId: 's1', email: 'withjob@gmail.com', status: 'pending', requestId: 'req-job', jobId: 'job-1', updatedAt: 1 }],
      ['s1|authfail@gmail.com', { key: 's1|authfail@gmail.com', siteAccountId: 's1', email: 'authfail@gmail.com', status: 'failed', authRetryable: true, requestId: 'req-auth', proxyId: 'p1', lastError: 'HTTP 401', updatedAt: 1 }],
      ['s1|hardfail@gmail.com', { key: 's1|hardfail@gmail.com', siteAccountId: 's1', email: 'hardfail@gmail.com', status: 'failed', requestId: 'req-hard', proxyId: 'p1', lastError: 'bad rt', updatedAt: 1 }],
    ]);
    const proxies = new Map([
      ['p1', { id: 'p1', protocol: 'socks5', host: '1.2.3.4', port: 1080, enabled: true, status: 'available', createdAt: 1, updatedAt: 1 }],
    ]);
    const plan = buildIntakePushPlan(assigns, 's1', pushes, proxies, (email) => ({
      id: `id-${email}`,
      pool: 'google',
      email,
      status: 'normal',
      pluginData: { google: { antigravity_rt: 'rt-1' } },
    }));
    assert.deepEqual(
      plan.selected.map((x) => ({ email: x.email, requestId: x.requestId })),
      [
        { email: 'orphan@gmail.com', requestId: 'req-orphan' },
        { email: 'authfail@gmail.com', requestId: 'req-auth' },
      ],
    );
  });

  it('DS-GA-05 + B2-WB-2: handleWorkbenchTaskFinished checks taskCompletedCleanly and never fabricates joined', async () => {
    const handlers: MockHandlers = {
      ...createStatefulMockHandlers(),
      'webSession.load': () => ({ found: false, snapshot: {} }),
    };
    await withMockAm(handlers, async () => {
      const { handleWorkbenchTaskFinished } = await import('../src/workbench/engine.ts');
      const fg = googlePlugin.action?.({
        action: 'family-groups/create',
        payload: { managerLine: 'mgr@gmail.com', membersText: 'sub1@gmail.com', proxyMode: 'none' },
      }) as { group: { id: string } };

      // Failed node / counter must NOT clear managerCookieExpired
      googlePlugin.action?.({
        action: 'family-groups/update-group-state',
        payload: { groupId: fg.group.id, status: 'created' },
      });
      const { setManagerCookieExpired } = await import('../src/workbench/families.ts');
      setManagerCookieExpired(fg.group.id, true);

      handleWorkbenchTaskFinished({
        action: 'onTaskFinished',
        task: {
          id: 't-fail-1',
          moduleId: 'google',
          status: 'completed',
          config: { runtime: { workflow: 'protocol_login' }, account: { manualAccounts: ['mgr@gmail.com'] } },
          runStats: { failure: 1 },
        },
      } as never);
      let detail = googlePlugin.action?.({ action: 'family-groups/detail', payload: { groupId: fg.group.id } }) as {
        group: { managerCookieExpired?: boolean; members: Array<{ email: string; status: string }> };
      };
      assert.equal(detail.group.managerCookieExpired, true);

      handleWorkbenchTaskFinished({
        action: 'onTaskFinished',
        task: {
          id: 't-fail-2',
          moduleId: 'google',
          status: 'completed',
          config: { runtime: { workflow: 'protocol_login' }, account: { manualAccounts: ['mgr@gmail.com'] } },
          nodes: [{ id: 'n1', status: 'failed', resultCode: 'failure' }],
        },
      } as never);
      detail = googlePlugin.action?.({ action: 'family-groups/detail', payload: { groupId: fg.group.id } }) as {
        group: { managerCookieExpired?: boolean; members: Array<{ email: string; status: string }> };
      };
      assert.equal(detail.group.managerCookieExpired, true);

      // Family member task with refresh failure must NOT fabricate 'joined'
      handleWorkbenchTaskFinished({
        action: 'onTaskFinished',
        task: {
          id: 't-mem-1',
          moduleId: 'google',
          status: 'completed',
          config: {
            runtime: { workflow: 'family_protocol', executionRange: 'member' },
            account: { manualAccounts: ['mgr@gmail.com'] },
            module: { familyMemberAccounts: ['sub1@gmail.com'] },
          },
        },
      } as never);
      detail = googlePlugin.action?.({ action: 'family-groups/detail', payload: { groupId: fg.group.id } }) as {
        group: { members: Array<{ email: string; status: string }> };
      };
      const sub = detail.group.members.find((m) => m.email === 'sub1@gmail.com');
      assert.equal(sub?.status, 'staged');
    });
  });

  it('DS-GA-06: redactProxyLineForError strips userinfo/query/hash and masks 4-part credentials', async () => {
    const { redactProxyLineForError, validateProxyAddress } = await import('../src/workbench/helpers.ts');
    const { parseIntakeProxyLine } = await import('../src/workbench/intake_proxies.ts');

    assert.equal(redactProxyLineForError('socks5://secretUser:secretPass@1.2.3.4:1080?tok=abc#frag'), 'socks5://***@1.2.3.4:1080');
    assert.equal(redactProxyLineForError('1.2.3.4:99999:secretUser:secretPass'), '1.2.3.4:99999:***');
    assert.equal(redactProxyLineForError('1.2.3.4/99999/secretUser/secretPass'), '1.2.3.4/99999/***');
    assert.equal(redactProxyLineForError('1.2.3.4:1080:secretUser'), '1.2.3.4:1080:***');
    assert.equal(redactProxyLineForError('1.2.3.4:1080:secretUser:pass:extra'), '1.2.3.4:1080:***');
    assert.equal(redactProxyLineForError('1.2.3.4:1080:secretUser:my@secretPass'), '1.2.3.4:1080:***');
    assert.equal(redactProxyLineForError('1.2.3.4/1080/secretUser'), '1.2.3.4/1080/***');
    assert.equal(redactProxyLineForError('bareSecretToken'), '<redacted>');

    assert.throws(
      () => validateProxyAddress('1.2.3.4:99999:secretUser:secretPass'),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.ok(!msg.includes('secretUser') && !msg.includes('secretPass'));
        return true;
      },
    );
    assert.throws(
      () => parseIntakeProxyLine('socks5://secretUser:secretPass@1.2.3.4:99999', 'socks5'),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.ok(!msg.includes('secretUser') && !msg.includes('secretPass'));
        return true;
      },
    );
  });

  it('DS-GA-08 + B2-WB-5: jobs/submit antigravity_rt validates before upserting and rolls back on create/start failures', async () => {
    const upsertCalls: string[] = [];
    const deletedTaskIds: string[] = [];
    const forceStoppedIds: string[] = [];
    let failStartSeq = 0;

    const base = createStatefulMockHandlers();
    const handlers: MockHandlers = {
      ...base,
      'accountPool.upsertGoogle': (params) => {
        const acct = (params as { account?: { email?: string } }).account;
        upsertCalls.push(String(acct?.email ?? ''));
        return { email: acct?.email ?? '', id: 'acc-new' };
      },
      'tasks.startTask': (params, cap) => {
        failStartSeq += 1;
        if (failStartSeq === 2) {
          throw new Error('boom on start 2');
        }
        return base['tasks.startTask']!(params, cap);
      },
      'tasks.forceStopTask': (params, cap) => {
        forceStoppedIds.push(String((params as { id: string }).id));
        return base['tasks.forceStopTask']!(params, cap);
      },
      'tasks.deleteTask': (params, cap) => {
        deletedTaskIds.push(String((params as { id: string }).id));
        return base['tasks.deleteTask']!(params, cap);
      },
    };

    await withMockAm(handlers, () => {
      // Phase 1 pure validation: second line invalid -> zero upserts!
      assert.throws(() =>
        googlePlugin.action?.({
          action: 'jobs/submit',
          payload: {
            mode: 'antigravity_rt',
            accountsText: 'new1@gmail.com----pw1\nnot-in-pool@gmail.com',
            proxyMode: 'none',
          },
        }),
      );
      assert.equal(upsertCalls.length, 0);

      // Phase 2B startTask failure: task-1 was started -> forceStop + delete; task-2 was not started -> delete
      assert.throws(
        () =>
          googlePlugin.action?.({
            action: 'jobs/submit',
            payload: {
              mode: 'antigravity_rt',
              accountsText: 'rt@gmail.com\nmgr@gmail.com',
              proxyMode: 'none',
            },
          }),
        /boom on start 2/,
      );
      assert.deepEqual(forceStoppedIds, ['task-1']);
      assert.deepEqual(deletedTaskIds.sort(), ['task-1', 'task-2']);
    });
  });

  it('DS-GA-09 + B2-WB-3: waitStateLock throws on timeout/error and acquireRenewableStateLock supports renew/skip', async () => {
    const handlers: MockHandlers = {
      ...createStatefulMockHandlers(),
      'state.lock': () => ({ token: '', acquired: false }),
    };
    await withMockAm(handlers, async () => {
      const { waitStateLock, acquireRenewableStateLock } = await import('../src/workbench/helpers.ts');
      assert.throws(
        () => waitStateLock('doc:fg_1', 1000, 0),
        (err: unknown) => (err as { code?: string }).code === 'CONFLICT',
      );

      const lock1 = acquireRenewableStateLock('intake:site:s1', 5_000, 0);
      assert.equal(lock1.acquired, true);
      const lock2 = acquireRenewableStateLock('intake:site:s1', 5_000, 0);
      assert.equal(lock2.acquired, false);
      lock1.assertHeld();
      lock1.renew(10_000);
      lock1.release();

      const lock3 = acquireRenewableStateLock('intake:site:s1', 5_000, 0);
      assert.equal(lock3.acquired, true);
      lock3.release();
    });
  });

  it('R7-05 + R7-06: normalizeFamilyGroupForView deep-clones and keeps displayStatus failed while save strips it', async () => {
    const handlers = createStatefulMockHandlers();
    await withMockAm(handlers, async () => {
      const { normalizeFamilyGroupForView, saveFamilyGroupDoc, loadFamilyGroupDoc } = await import('../src/workbench/families.ts');
      const doc = {
        id: 'fg_r7',
        name: 'G',
        managerEmail: 'mgr@gmail.com',
        status: 'created',
        familyPlan: 'unknown',
        usedSlots: 1,
        remainingSlots: 5,
        members: [
          { id: 'fm_1', email: 'f@gmail.com', kind: 'invitation', status: 'failed', updatedAt: 1 },
        ],
        removedMembers: [{ id: 'fh_1', email: 'old@gmail.com', kind: 'member', reason: '踢出', removedAt: 1 }],
        createdAt: 1,
        updatedAt: 1,
      };
      const view = normalizeFamilyGroupForView(doc, {});
      assert.notEqual(view.members, doc.members);
      assert.notEqual(view.removedMembers, doc.removedMembers);
      const failedMember = view.members.find((m) => m.email === 'f@gmail.com');
      assert.equal(failedMember?.status, 'invited');
      assert.equal(failedMember?.displayStatus, 'failed');

      saveFamilyGroupDoc(view);
      const persisted = loadFamilyGroupDoc('fg_r7');
      const persistedMember = persisted.members.find((m) => m.email === 'f@gmail.com');
      assert.equal(persistedMember?.displayStatus, undefined);
    });
  });

  it('R6-07 + G0-5: docGet/docList and loadFamilyJoinSettingsConfig throw explicit error on corrupted JSON', async () => {
    const handlers = createStatefulMockHandlers();
    handlers['documents.get'] = (params) => {
      const p = params as { collection?: string; key: string };
      if (p.key === 'corrupt_key') {
        return { value: '{broken-json', exists: true };
      }
      if (p.key === 'family_join_settings') {
        return { value: '{bad-join-settings', exists: true };
      }
      return { value: null, exists: false };
    };
    handlers['documents.list'] = (params) => {
      const col = (params as { collection?: string }).collection ?? 'default';
      return [
        {
          moduleId: 'google',
          collection: col,
          docKey: 'op_corrupt_1',
          valueJson: '{not-valid-json',
          updatedAt: Date.now(),
        },
      ];
    };

    await withMockAm(handlers, async () => {
      const { docGet, docList, handleOperationLogsList } = await import('../src/workbench/helpers.ts');
      const { handleFamilyJoinSettingsGet } = await import('../src/workbench/families.ts');

      assert.throws(
        () => docGet('corrupt_key', 'workbench_settings'),
        (err: unknown) => err instanceof Error && err.message.includes('workbench_settings/corrupt_key'),
      );
      assert.throws(
        () => docList('operation_logs'),
        (err: unknown) => err instanceof Error && err.message.includes('op_corrupt_1'),
      );
      assert.throws(
        () => handleOperationLogsList({}),
        (err: unknown) => err instanceof Error && err.message.includes('op_corrupt_1'),
      );
      assert.throws(
        () => handleFamilyJoinSettingsGet(),
        (err: unknown) => err instanceof Error && err.message.includes('workbench_settings/family_join_settings'),
      );
    });
  });

  it('F-P1 strict manual proxy rejects empty manual lines and allows none mode', async () => {
    const handlers = createStatefulMockHandlers();
    handlers['accountPool.findGoogleByEmail'] = (params) => {
      const email = String((params as { email?: string }).email ?? '').trim().toLowerCase();
      return {
        found: true,
        account: { id: `acc-${email}`, email, password: 'pw', status: 'normal', pluginData: {} },
      };
    };

    await withMockAm(handlers, async () => {
      const { resolveWorkbenchProtocolProxy, checkWorkbenchProxySelection } = await import('../src/workbench/helpers.ts');
      const { handleFamilyGroupCreate } = await import('../src/workbench/families.ts');
      const { handleTeamCreate } = await import('../src/workbench/teams.ts');
      const { handleJobsSubmit } = await import('../src/workbench/jobs.ts');

      assert.throws(
        () => checkWorkbenchProxySelection('manual', ''),
        /手动代理模式下请填写/,
      );
      assert.doesNotThrow(() => checkWorkbenchProxySelection('none', ''));

      assert.throws(
        () => resolveWorkbenchProtocolProxy('u@gmail.com', { mode: 'manual', manualProxy: '' }),
        /手动代理模式下请填写/,
      );
      assert.deepEqual(
        resolveWorkbenchProtocolProxy('u@gmail.com', { mode: 'none', manualProxy: '' }),
        { binding: null, leaseId: '' },
      );

      assert.throws(
        () => handleFamilyGroupCreate({ managerLine: 'mgr@gmail.com', proxyMode: 'manual', proxyLine: '' }),
        /手动代理模式下请填写/,
      );
      const fg = handleFamilyGroupCreate({
        managerLine: 'mgr@gmail.com',
        proxyMode: 'none',
        proxyLine: 'http://203.0.113.10:8080',
      }) as { group: { proxyMode?: string; proxyLine?: string } };
      assert.equal(fg.group.proxyMode, 'none');
      assert.equal(fg.group.proxyLine, '');

      assert.throws(
        () => handleTeamCreate({ adminEmail: 'admin@example.com', proxyMode: 'manual', proxyLine: '' }),
        /手动代理模式下请填写/,
      );
      const teamRes = handleTeamCreate({ adminEmail: 'admin@example.com', proxyMode: 'none', proxyLine: '' }) as {
        team: { proxyMode?: string; proxyLine?: string };
      };
      assert.equal(teamRes.team.proxyMode, 'none');

      assert.throws(
        () =>
          handleJobsSubmit({
            mode: 'antigravity_rt',
            accountsText: 'u1@gmail.com',
            proxyMode: 'manual',
            proxyLinesText: '',
          }),
        /手动代理模式下请填写至少一条代理地址/,
      );
      assert.throws(
        () =>
          handleJobsSubmit({
            mode: 'family',
            managerLine: 'mgr@gmail.com',
            proxyMode: 'manual',
            proxyLinesText: '',
          }),
        /手动代理模式下请填写/,
      );

      const rtJob = handleJobsSubmit({
        mode: 'antigravity_rt',
        accountsText: 'u1@gmail.com',
        proxyMode: 'none',
        proxyLinesText: '',
      }) as { tasks: Array<{ config?: { proxy?: { source?: string } } }> };
      assert.equal(rtJob.tasks[0]?.config?.proxy?.source, 'none');

      const famJob = handleJobsSubmit({
        mode: 'family',
        managerLine: 'mgr@gmail.com',
        proxyMode: 'none',
        proxyLinesText: '',
      }) as { tasks: Array<{ config?: { proxy?: { source?: string } } }> };
      assert.equal(famJob.tasks[0]?.config?.proxy?.source, 'none');
    });
  });

  it('S4-GoogleIntake: skips redundant intake_site_accounts writes on unchanged ready ticks and advances lastCheckAt', async () => {
    let nowMs = 1_700_000_000_000;
    let sitePutCount = 0;
    let gap = 2;
    let inflightUsed = 1;
    let inflightLimit = 5;
    const savedSnap = {
      identity: { seed: 's', deviceId: 'd', createdAt: 1, generatorVersion: 1, hardware: {} },
      cookies: { 'https://agy.bykey.ai': [{ name: 'sid', value: 'cookie-1' }] },
      complete: true,
    };

    const base = createStatefulMockHandlers();
    const handlers: MockHandlers = {
      ...base,
      'runtime.now': () => ({ unixMs: nowMs }),
      'documents.put': (params, cap) => {
        const p = params as { collection?: string };
        if (p.collection === 'intake_site_accounts') sitePutCount += 1;
        return base['documents.put']!(params, cap);
      },
      'webSession.acquire': () => ({ acquired: true, leaseId: 'l-intake', released: true }),
      'webSession.tryAcquire': () => ({ acquired: true, leaseId: 'l-intake' }),
      'webSession.load': () => ({ found: true, snapshot: savedSnap }),
      'webSession.save': () => ({}),
      'webSession.delete': () => ({ deleted: true }),
      'protocol.open': () => ({ handle: 'proto_intake' }),
      'protocol.snapshot': () => savedSnap,
      'protocol.close': () => ({ closed: true }),
      'protocol.request': (params) => {
        const p = params as { url?: string };
        const body = JSON.stringify({
          channels: [
            {
              channelKey: 'ch-1',
              channelName: '量序·氢',
              accepting: true,
              canCreate: true,
              gap,
              pauseReason: '',
              gapNote: '',
              credentialFormat: 'refresh_token',
              methods: ['json'],
              batch: { maxRows: 10, methods: ['json'] },
              inflight: { limit: inflightLimit, used: inflightUsed, remaining: inflightLimit - inflightUsed },
              plans: [{ key: 'p1', label: 'P1', available: true, methods: ['json'] }],
              fields: [],
            },
          ],
          selectedChannelKey: 'ch-1',
        });
        return {
          status: 200,
          finalUrl: p.url,
          headers: { 'content-type': ['application/json'] },
          bodyBase64: Buffer.from(body, 'utf8').toString('base64'),
          cookies: [],
        };
      },
    };

    await withMockAm(handlers, () => {
      const saved = googlePlugin.action?.({
        action: 'account-intake/sites/save',
        payload: { name: 'SiteA', username: 'u1', password: 'p1', enabled: false },
      }) as { item: { id: string } };
      const siteId = saved.item.id;
      googlePlugin.action?.({ action: 'account-intake/auto-poll/save', payload: { enabled: true } });

      // Enable site directly in doc store so we test onTick transition without browser login.
      const docRes = am.documents.get({ collection: 'intake_site_accounts', key: siteId }) as { value: Record<string, unknown> };
      am.documents.put({ collection: 'intake_site_accounts', key: siteId, value: { ...docRes.value, enabled: true } });
      sitePutCount = 0;

      // First tick transitions unchecked -> ready: writes exactly once.
      nowMs = 1_700_000_010_000;
      googlePlugin.onTick?.({ action: 'onTick' });
      assert.equal(sitePutCount, 1);

      let list = googlePlugin.action?.({ action: 'account-intake/sites/list', payload: {} }) as {
        items: Array<{ id: string; status: string; lastCheckAt: number; lastGap: number; lastInflightUsed: number; lastInflightLimit: number }>;
      };
      let item = list.items.find((x) => x.id === siteId)!;
      assert.equal(item.status, 'ready');
      assert.equal(item.lastCheckAt, 1_700_000_010_000);
      assert.equal(item.lastGap, 2);
      assert.equal(item.lastInflightUsed, 1);
      assert.equal(item.lastInflightLimit, 5);

      // Subsequent ticks with unchanged options: 0 writes, lastCheckAt advances.
      nowMs = 1_700_000_015_000;
      googlePlugin.onTick?.({ action: 'onTick' });
      nowMs = 1_700_000_020_000;
      googlePlugin.onTick?.({ action: 'onTick' });
      assert.equal(sitePutCount, 1);

      list = googlePlugin.action?.({ action: 'account-intake/sites/list', payload: {} }) as typeof list;
      item = list.items.find((x) => x.id === siteId)!;
      assert.equal(item.lastCheckAt, 1_700_000_020_000);

      // Real gap/inflight change triggers an immediate write with the new values.
      gap = 3;
      inflightUsed = 2;
      nowMs = 1_700_000_025_000;
      googlePlugin.onTick?.({ action: 'onTick' });
      assert.equal(sitePutCount, 2);

      list = googlePlugin.action?.({ action: 'account-intake/sites/list', payload: {} }) as typeof list;
      item = list.items.find((x) => x.id === siteId)!;
      assert.equal(item.lastGap, 3);
      assert.equal(item.lastInflightUsed, 2);
      assert.equal(item.lastCheckAt, 1_700_000_025_000);
    });
  });

  it('S4-GoogleIntake: persists stable cooldown lastError once, projects live countdown in view, and cleans state on delete', async () => {
    let nowMs = 1_700_000_100_000;
    let sitePutCount = 0;
    const savedSnap = {
      identity: { seed: 's', deviceId: 'd', createdAt: 1, generatorVersion: 1, hardware: {} },
      cookies: { 'https://agy.bykey.ai': [{ name: 'sid', value: 'cookie-expired' }] },
      complete: true,
    };

    const base = createStatefulMockHandlers();
    const handlers: MockHandlers = {
      ...base,
      'runtime.now': () => ({ unixMs: nowMs }),
      'documents.put': (params, cap) => {
        const p = params as { collection?: string };
        if (p.collection === 'intake_site_accounts') sitePutCount += 1;
        return base['documents.put']!(params, cap);
      },
      'webSession.acquire': () => ({ acquired: true, leaseId: 'l-intake', released: true }),
      'webSession.tryAcquire': () => ({ acquired: true, leaseId: 'l-intake' }),
      'webSession.load': () => ({ found: true, snapshot: savedSnap }),
      'webSession.save': () => ({}),
      'webSession.delete': () => ({ deleted: true }),
      'protocol.open': () => ({ handle: 'proto_intake' }),
      'protocol.snapshot': () => savedSnap,
      'protocol.close': () => ({ closed: true }),
      'protocol.request': (params) => ({
        status: 401,
        finalUrl: (params as { url?: string }).url,
        headers: { 'content-type': ['application/json'] },
        bodyBase64: Buffer.from('{}', 'utf8').toString('base64'),
        cookies: [],
      }),
    };

    await withMockAm(handlers, () => {
      const saved = googlePlugin.action?.({
        action: 'account-intake/sites/save',
        payload: { name: 'SiteCool', username: 'u2', password: 'p2', enabled: false },
      }) as { item: { id: string } };
      const siteId = saved.item.id;
      googlePlugin.action?.({ action: 'account-intake/auto-poll/save', payload: { enabled: true } });

      const docRes = am.documents.get({ collection: 'intake_site_accounts', key: siteId }) as { value: Record<string, unknown> };
      am.documents.put({ collection: 'intake_site_accounts', key: siteId, value: { ...docRes.value, enabled: true } });

      // Pre-seed active cooldown window (60s remaining) so onTick throws IntakeCooldownError.
      am.state.set({ key: `intake:cooldown:${siteId}`, value: nowMs + 60_000, ttlMs: 60_000 });
      am.state.set({ key: 'intake:cooldown_keys', value: [siteId], ttlMs: 0 });
      sitePutCount = 0;

      // First cooldown tick writes stable error (without 剩余 Ns).
      nowMs = 1_700_000_105_000;
      googlePlugin.onTick?.({ action: 'onTick' });
      assert.equal(sitePutCount, 1);

      const persistedAfterFirst = am.documents.get({ collection: 'intake_site_accounts', key: siteId }) as {
        value: { status: string; lastError: string };
      };
      assert.equal(persistedAfterFirst.value.status, 'error');
      assert.ok(persistedAfterFirst.value.lastError.includes('（自动弹窗刷新冷却中）'));
      assert.ok(!persistedAfterFirst.value.lastError.includes('剩余'));

      // Next cooldown ticks do 0 writes, while view still projects live countdown and latest lastCheckAt.
      nowMs = 1_700_000_115_000;
      googlePlugin.onTick?.({ action: 'onTick' });
      nowMs = 1_700_000_125_000;
      googlePlugin.onTick?.({ action: 'onTick' });
      assert.equal(sitePutCount, 1);

      let list = googlePlugin.action?.({ action: 'account-intake/sites/list', payload: {} }) as {
        items: Array<{ id: string; lastError: string; lastCheckAt: number }>;
      };
      let item = list.items.find((x) => x.id === siteId)!;
      assert.equal(item.lastCheckAt, 1_700_000_125_000);
      assert.ok(item.lastError.includes('（自动弹窗刷新冷却中，剩余 36s）'), `unexpected lastError: ${item.lastError}`);

      // Error message containing "剩余" without cooldown marker still gets countdown suffix appended.
      const docForAppend = am.documents.get({ collection: 'intake_site_accounts', key: siteId }) as { value: Record<string, unknown> };
      am.documents.put({
        collection: 'intake_site_accounts',
        key: siteId,
        value: { ...docForAppend.value, status: 'error', lastError: '剩余配额不足' },
      });
      list = googlePlugin.action?.({ action: 'account-intake/sites/list', payload: {} }) as typeof list;
      item = list.items.find((x) => x.id === siteId)!;
      assert.equal(item.lastError, '剩余配额不足（自动弹窗刷新冷却中，剩余 36s）');

      // Deleting the site clears both intake:site_check_at:<id> and cooldown state.
      assert.equal((am.state.get({ key: `intake:site_check_at:${siteId}` }) as { exists: boolean }).exists, true);
      assert.equal((am.state.get({ key: `intake:cooldown:${siteId}` }) as { exists: boolean }).exists, true);

      googlePlugin.action?.({ action: 'account-intake/sites/delete', payload: { id: siteId } });

      assert.equal((am.state.get({ key: `intake:site_check_at:${siteId}` }) as { exists: boolean }).exists, false);
      assert.equal((am.state.get({ key: `intake:cooldown:${siteId}` }) as { exists: boolean }).exists, false);
      const keysState = am.state.get({ key: 'intake:cooldown_keys' }) as { exists: boolean; value: string[] | null };
      assert.ok(!keysState.exists || !keysState.value?.includes(siteId));
    });
  });

  it('parseAntigravityAppealEligibility treats only state=1 as not banned and state=3 as family manager restricted', () => {
    assert.deepEqual(parseAntigravityAppealEligibility('[1]'), {
      state: 1,
      banned: false,
      familyManagerRestricted: false,
      displayText: '',
    });
    assert.deepEqual(parseAntigravityAppealEligibility('[2, "Account suspended"]'), {
      state: 2,
      banned: true,
      familyManagerRestricted: false,
      displayText: 'Account suspended',
    });
    assert.deepEqual(parseAntigravityAppealEligibility('[3, "Plan manager suspended"]'), {
      state: 3,
      banned: false,
      familyManagerRestricted: true,
      displayText: 'Plan manager suspended',
    });
    assert.deepEqual(parseAntigravityAppealEligibility('[4, "Appeal under review"]'), {
      state: 4,
      banned: true,
      familyManagerRestricted: false,
      displayText: 'Appeal under review',
    });
    assert.deepEqual(parseAntigravityAppealEligibility('[5]'), {
      state: 5,
      banned: true,
      familyManagerRestricted: false,
      displayText: '',
    });
    assert.throws(() => parseAntigravityAppealEligibility('[0]'), /未知状态/);
    assert.throws(() => parseAntigravityAppealEligibility('null'));
  });

  it('family join settings save/load validates autoProxy, regionMismatchMode, regionChangeProxy, and precheckAntigravity', async () => {
    const handlers = createStatefulMockHandlers();
    await withMockAm(handlers, async () => {
      const { handleFamilyJoinSettingsGet, handleFamilyJoinSettingsSave, handleFamilyGroupsList } = await import(
        '../src/workbench/families.ts'
      );
      const initial = handleFamilyJoinSettingsGet().config as {
        autoProxy: { mode: string };
        regionMismatchMode: string;
        regionChangeProxy: { mode: string };
        precheckAntigravity: boolean;
      };
      assert.equal(initial.autoProxy.mode, 'off');
      assert.equal(initial.regionMismatchMode, 'off');
      assert.equal(initial.regionChangeProxy.mode, 'off');
      assert.equal(initial.precheckAntigravity, false);

      assert.throws(
        () =>
          handleFamilyJoinSettingsSave({
            autoProxy: { mode: 'manual', resinResidentialOnly: false, manualProxy: '' },
          }),
        /手动模式/,
      );
      assert.throws(
        () =>
          handleFamilyJoinSettingsSave({
            regionMismatchMode: 'delete_payments',
            regionChangeProxy: { mode: 'manual', resinResidentialOnly: false, manualProxy: '' },
          }),
        /手动模式/,
      );

      const saved = handleFamilyJoinSettingsSave({
        autoProxy: { mode: 'resin', resinResidentialOnly: true, manualProxy: '' },
        regionMismatchMode: 'delete_payments',
        regionChangeProxy: { mode: 'manual', resinResidentialOnly: false, manualProxy: 'http://127.0.0.1:7890' },
        precheckAntigravity: true,
      }).config as {
        autoProxy: { mode: string; resinResidentialOnly: boolean };
        regionMismatchMode: string;
        regionChangeProxy: { mode: string; manualProxy: string };
        precheckAntigravity: boolean;
      };
      assert.equal(saved.autoProxy.mode, 'resin');
      assert.equal(saved.autoProxy.resinResidentialOnly, true);
      assert.equal(saved.regionMismatchMode, 'delete_payments');
      assert.equal(saved.regionChangeProxy.mode, 'manual');
      assert.equal(saved.regionChangeProxy.manualProxy, 'http://127.0.0.1:7890');
      assert.equal(saved.precheckAntigravity, true);

      const listed = handleFamilyGroupsList();
      assert.deepEqual(listed.joinSettings, saved);
    });
  });

  it('computeNextGoogleFamilyPluginValues clears stale family_joined_at when cooldownChecked confirms no cooldown', async () => {
    const { computeNextGoogleFamilyPluginValues } = await import('../src/runtime.ts');
    const nowMs = Date.UTC(2026, 11, 29, 10, 0, 0);
    const prev = {
      family_role: 'member',
      family_group: 'mgr@gmail.com',
      family_joined_at: '2026-12-20 10:00',
      family_plan: 'ai_pro',
    };
    const cleared = computeNextGoogleFamilyPluginValues(
      prev,
      { role: 'unjoined', cooldownChecked: true, cooldownDetected: false, fallbackExitGroup: 'mgr@gmail.com' },
      nowMs,
    );
    assert.equal(cleared.family_role, 'unjoined');
    assert.equal(cleared.family_group, '');
    assert.equal(cleared.family_history, 'mgr@gmail.com');
    assert.equal(cleared.family_joined_at, '');

    const inCooldown = computeNextGoogleFamilyPluginValues(
      { family_role: 'unjoined', family_joined_at: '' },
      { role: 'unjoined', cooldownChecked: true, cooldownDetected: true },
      nowMs,
    );
    assert.notEqual(inCooldown.family_joined_at, '');

    const unchecked = computeNextGoogleFamilyPluginValues(
      prev,
      { role: 'unjoined', cooldownDetected: false },
      nowMs,
    );
    assert.equal(unchecked.family_joined_at, '2026-12-20 10:00');
  });

  it('protocol-invite blocks banned accounts upfront when precheckAntigravity is enabled', async () => {
    const handlers = createStatefulMockHandlers();
    handlers['accountPool.findGoogleByEmail'] = (params) => {
      const email = String((params as { email?: string }).email ?? '').trim().toLowerCase();
      if (email === 'banned@gmail.com') {
        return {
          found: true,
          account: {
            id: 'acc-banned',
            email,
            password: 'pw',
            status: 'normal',
            pluginData: { google: { antigravity_status: 'banned' } },
          },
        };
      }
      return {
        found: true,
        account: { id: `acc-${email}`, email, password: 'pw', status: 'normal', pluginData: {} },
      };
    };

    await withMockAm(handlers, async () => {
      const { handleFamilyGroupCreate, handleFamilyGroupProtocolInvite, handleFamilyJoinSettingsSave } = await import(
        '../src/workbench/families.ts'
      );
      handleFamilyJoinSettingsSave({ precheckAntigravity: true });
      const created = handleFamilyGroupCreate({
        managerLine: 'mgr@gmail.com',
        region: 'JP',
        proxyMode: 'none',
      }).group as { id: string; region?: string; regionLabel?: string };
      assert.equal(created.region, 'JP');
      assert.equal(created.regionLabel, '日本');

      const res = handleFamilyGroupProtocolInvite({
        groupId: created.id,
        memberEmails: ['banned@gmail.com'],
      }) as { sent: string[]; rejected: Record<string, string> };
      assert.deepEqual(res.sent, []);
      assert.match(res.rejected['banned@gmail.com'] ?? '', /反重力预检未通过/);
    });
  });
});
