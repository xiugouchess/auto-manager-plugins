import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withMockAm } from '@am/sdk/testing';
import { RUNTIME_SIGNAL_CONTINUE } from '../src/contract.ts';
import { waitGoogleManualContinue } from '../src/nodes/login_challenge_actions.ts';
import { openGoogleURLWithNetworkProtocolRetry } from '../src/nodes/navigation_error.ts';
import {
  parentTaskId,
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
});
