import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withMockAm } from '@am/sdk/testing';
import { RUNTIME_SIGNAL_CONTINUE } from '../src/contract.ts';
import { googlePasswordChanged } from '../src/nodes/change_password.ts';
import {
  GOOGLE_GCP_VERIFY_MAX_DURATION_MS,
  GOOGLE_GCP_VERIFY_MAX_LOADING_MS,
  GOOGLE_GCP_VERIFY_MAX_SELECTION_ATTEMPTS,
  advanceGcpVerifyLoopGuard,
} from '../src/nodes/check_gcp.ts';
import { isSignedInPage } from '../src/nodes/googleauth_compat.ts';
import {
  GOOGLE_LOGIN_PAGE,
  emptyGoogleLoginPageProbe,
  type GoogleLoginPageProbe,
} from '../src/nodes/login_page_probe.ts';
import { waitGoogleManualContinue } from '../src/nodes/login_challenge_actions.ts';
import { openGoogleURLWithNetworkProtocolRetry } from '../src/nodes/navigation_error.ts';
import {
  MAX_GOOGLE_SMS_PHONE_ATTEMPTS,
  checkGoogleNewPhoneLoopGuard,
  googlePhoneResultPageReady,
  isGooglePhoneLandingFailurePage,
} from '../src/nodes/phone_verification.ts';
import { classifyAntigravityDeleteButtonTransition } from '../src/nodes/revoke_antigravity.ts';
import {
  parentTaskId,
  parseGoogleFamilyJoinedAt,
  taskExecutionId,
  taskLeaseId,
  taskWorkerId,
  type RuntimeTask,
} from '../src/runtime.ts';

const node = { id: 'google-test-node' };

describe('google cleanup pure logic', () => {
  it('retries openURLNoWait once for transient network protocol errors', async () => {
    let attempts = 0;
    await withMockAm(
      {
        'browser.openURLNoWait': () => {
          attempts += 1;
          if (attempts === 1) throw new Error('NS_ERROR_NET_RESET');
          return { accepted: true };
        },
      },
      (mock) => {
        const result = openGoogleURLWithNetworkProtocolRetry(node, 'https://example.test');
        assert.deepEqual(result, { accepted: true });
        const browserCalls = mock.calls.filter((call) => call.cap === 'browser.openURLNoWait');
        assert.equal(browserCalls.length, 2);
        assert.deepEqual(browserCalls.map((call) => call.cap), [
          'browser.openURLNoWait',
          'browser.openURLNoWait',
        ]);
      },
    );
  });

  it('does not retry or fall back for non-network navigation errors', async () => {
    await withMockAm(
      {
        'browser.openURLNoWait': () => {
          throw new Error('navigation failed');
        },
        'browser.openURL': () => ({ accepted: true }),
      },
      (mock) => {
        assert.throws(
          () => openGoogleURLWithNetworkProtocolRetry(node, 'https://example.test'),
          /navigation failed/,
        );
        assert.deepEqual(mock.calls.map((call) => call.cap), ['browser.openURLNoWait']);
      },
    );
  });

  it('waitGoogleManualContinue requests an unconstrained signal and returns continue payload', async () => {
    await withMockAm(
      {
        'runtime.waitSignal': (params) => {
          assert.deepEqual(params, {});
          return {
            actionId: 'action-1',
            signal: RUNTIME_SIGNAL_CONTINUE,
            value: 'resume-value',
            nodeId: 'node-1',
            submittedAt: 123,
          };
        },
      },
      (mock) => {
        assert.deepEqual(waitGoogleManualContinue(), {
          actionId: 'action-1',
          signal: RUNTIME_SIGNAL_CONTINUE,
          value: 'resume-value',
          nodeId: 'node-1',
          submittedAt: 123,
        });
        assert.deepEqual(mock.calls[0]?.params, {});
      },
    );
  });

  it('waitGoogleManualContinue rejects an unexpected signal', async () => {
    await withMockAm(
      { 'runtime.waitSignal': () => ({ signal: 'stop' }) },
      () => assert.throws(() => waitGoogleManualContinue(), /unexpected signal: stop/),
    );
  });

  it('waitGoogleManualContinue rejects a missing submittedAt', async () => {
    await withMockAm(
      { 'runtime.waitSignal': () => ({ signal: RUNTIME_SIGNAL_CONTINUE }) },
      () => assert.throws(() => waitGoogleManualContinue(), /invalid submittedAt/),
    );
  });

  it('strictly rejects missing task identity fields without task.id fallback', () => {
    const task = { id: 'legacy-task-id' } as RuntimeTask;
    assert.throws(() => taskExecutionId(task), /missing required task identity: executionId/);
    assert.throws(() => parentTaskId(task), /missing required task identity: parentTaskId/);
    assert.throws(() => taskWorkerId(task), /missing required task identity: workerId/);
    assert.throws(() => taskLeaseId(task), /missing required task identity: workerId/);
  });

  it('googlePasswordChanged requires explicit confirmation and rejects errors or broad fallback', () => {
    const makeProbe = (overrides: Partial<GoogleLoginPageProbe> = {}): GoogleLoginPageProbe => ({
      ...emptyGoogleLoginPageProbe(),
      url: 'https://myaccount.google.com/security',
      title: 'Security',
      text: 'Security settings',
      readyState: 'complete',
      ...overrides,
    });

    assert.equal(googlePasswordChanged(makeProbe()), false);
    assert.equal(
      googlePasswordChanged(
        makeProbe({
          url: 'https://myaccount.google.com/security-checkup-welcome',
          lastNavigationError: 'ERR_CONNECTION_RESET',
        }),
      ),
      false,
    );
    assert.equal(
      googlePasswordChanged(
        makeProbe({ url: 'https://myaccount.google.com/intro/security', text: 'Password changed' }),
      ),
      false,
    );
    assert.equal(
      googlePasswordChanged(
        makeProbe({
          url: 'https://myaccount.google.com/signinoptions/password',
          text: 'Your password was changed',
        }),
      ),
      true,
    );
    assert.equal(
      googlePasswordChanged(
        makeProbe({ url: 'https://myaccount.google.com/security-checkup-welcome' }),
      ),
      true,
    );
  });

  it('bounds phone replacement loop and classifies phone landing failure pages', () => {
    assert.equal(checkGoogleNewPhoneLoopGuard(0, 1000, 1000).stop, false);
    assert.equal(checkGoogleNewPhoneLoopGuard(MAX_GOOGLE_SMS_PHONE_ATTEMPTS, 1000, 2000).stop, true);
    assert.equal(checkGoogleNewPhoneLoopGuard(1, 1000, 1000 + 5 * 60_000).stop, true);

    assert.equal(isGooglePhoneLandingFailurePage(GOOGLE_LOGIN_PAGE.NAVIGATION_ERROR), true);
    assert.equal(isGooglePhoneLandingFailurePage(GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG), true);
    assert.equal(isGooglePhoneLandingFailurePage(GOOGLE_LOGIN_PAGE.COMPLETE), false);

    assert.equal(
      googlePhoneResultPageReady({
        ...emptyGoogleLoginPageProbe(),
        url: 'https://accounts.google.com/signin',
        readyState: 'complete',
        lastNavigationError: 'ERR_FAILED',
      }),
      false,
    );
  });

  it('isSignedInPage enforces myaccount host, signed-out prompt check, and expectedEmail', () => {
    assert.equal(isSignedInPage('https://accounts.google.com/', 'Welcome to Google'), false);
    assert.equal(isSignedInPage('https://myaccount.google.com/intro', 'Welcome'), false);
    assert.equal(
      isSignedInPage('https://myaccount.google.com/', 'Sign in to continue'),
      false,
    );
    assert.equal(
      isSignedInPage('https://myaccount.google.com/', 'Account: other@gmail.com', 'target@gmail.com'),
      false,
    );
    assert.equal(
      isSignedInPage('https://myaccount.google.com/', 'Account: target@gmail.com', 'target@gmail.com'),
      true,
    );
  });

  it('advanceGcpVerifyLoopGuard enforces loading, selection, unrecognized, and total budgets', () => {
    let state = { startedAtMs: 0, loadingSinceMs: 0, selectionAttempts: 0, unrecognizedSinceMs: 0 };
    state = advanceGcpVerifyLoopGuard(state, 'loading', 1_000, 'https://accounts.google.com/a');
    assert.throws(
      () =>
        advanceGcpVerifyLoopGuard(
          state,
          'loading',
          1_000 + GOOGLE_GCP_VERIFY_MAX_LOADING_MS,
          'https://accounts.google.com/a',
        ),
      /连续加载超时/,
    );

    state = { startedAtMs: 0, loadingSinceMs: 0, selectionAttempts: 0, unrecognizedSinceMs: 0 };
    for (let i = 0; i < GOOGLE_GCP_VERIFY_MAX_SELECTION_ATTEMPTS; i++) {
      state = advanceGcpVerifyLoopGuard(state, 'selection', i * 1_000, 'https://accounts.google.com/sel');
    }
    const afterProgress = advanceGcpVerifyLoopGuard(state, 'progress', 6_000, 'https://accounts.google.com/ok');
    assert.equal(afterProgress.selectionAttempts, 0);
    assert.throws(
      () => advanceGcpVerifyLoopGuard(state, 'selection', 6_000, 'https://accounts.google.com/sel'),
      /选择页连续点击超过上限/,
    );

    assert.throws(
      () =>
        advanceGcpVerifyLoopGuard(
          afterProgress,
          'progress',
          GOOGLE_GCP_VERIFY_MAX_DURATION_MS,
          'https://accounts.google.com/end',
        ),
      /总时长上限/,
    );
  });

  it('classifyAntigravityDeleteButtonTransition handles ready, challenge, and missing probe', () => {
    assert.deepEqual(
      classifyAntigravityDeleteButtonTransition({
        matched: true,
        observation: { ready: true, challenge: false },
      }),
      { action: 'ready' },
    );
    assert.throws(
      () =>
        classifyAntigravityDeleteButtonTransition({
          matched: false,
          observation: {
            ready: false,
            challenge: false,
            probe: { url: 'https://myaccount.google.com/connections' } as GoogleLoginPageProbe,
          },
        }),
      /connections/,
    );
  });

  it('parseGoogleFamilyJoinedAt strictly validates calendar dates', () => {
    assert.ok(parseGoogleFamilyJoinedAt('2024-02-29 12:30:00') instanceof Date);
    assert.equal(parseGoogleFamilyJoinedAt('2026-02-31'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2025-02-29'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2026-13-01'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2026-01-01 25:00'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2026-02-31T10:00:00Z'), null);
  });
});
