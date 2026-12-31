import assert from 'node:assert/strict';
import test from 'node:test';
import { cryptoRandInt } from '../src/nodes/keep_alive.ts';
import { isGoogleNetworkProtocolNavigationError } from '../src/nodes/navigation_error.ts';
import { isGoogleProxySwitchableError } from '../src/nodes/open_login_page.ts';

test('cryptoRandInt stays strictly within unsigned bounds even when top bit is set', () => {
  const prevAm = (globalThis as Record<string, unknown>).am;
  const samples = ['ffffffff', '80000000', 'deadbeef', '00000000', '7fffffff', 'fedcba98'];
  let idx = 0;
  (globalThis as Record<string, unknown>).am = {
    crypto: {
      randomBytes: () => ({ data: samples[idx++ % samples.length] }),
    },
  };
  try {
    for (let i = 0; i < samples.length; i++) {
      const waitSec = cryptoRandInt(20, 60);
      assert.ok(waitSec >= 20 && waitSec <= 60, `waitSec out of range: ${waitSec}`);
      const deltaY = cryptoRandInt(560, 820);
      assert.ok(deltaY >= 560 && deltaY <= 820, `deltaY out of range: ${deltaY}`);
    }
  } finally {
    if (prevAm === undefined) {
      delete (globalThis as Record<string, unknown>).am;
    } else {
      (globalThis as Record<string, unknown>).am = prevAm;
    }
  }
});

test('Chrome navigation errors and proxy health failures are recognized for retry and proxy switch', () => {
  const chromeSocksErr = new Error(
    'Google 页面导航失败: Browser navigation failed: chrome-error://chromewebdata/ (net::ERR_SOCKS_CONNECTION_FAILED)',
  );
  assert.equal(isGoogleNetworkProtocolNavigationError(chromeSocksErr.message), true);
  assert.equal(isGoogleProxySwitchableError(chromeSocksErr), true);

  assert.equal(isGoogleProxySwitchableError(new Error('代理连通性探活失败')), true);
  assert.equal(
    isGoogleProxySwitchableError(
      new Error('Browser navigation failed: chrome-error://chromewebdata/ (net::ERR_PROXY_CONNECTION_FAILED)'),
    ),
    true,
  );
  assert.equal(isGoogleProxySwitchableError(new Error('密码错误')), false);
});
