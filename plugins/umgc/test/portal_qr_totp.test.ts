import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import {
  HANDLER_SELECT_COURSE_COMPLETE,
  HANDLER_SELECT_COURSE_INITIALIZE,
  HANDLER_SETUP_AUTHENTICATOR,
  HANDLER_SIGN_IN,
  MODULE_SETTING_APPLY_STATUS_FILTERS,
  MODULE_SETTING_CLASS_FORMAT,
  MODULE_SETTING_COURSE_KEYWORD,
  MODULE_SETTING_STATUS_FILTER_MODE,
  MODULE_UMGC,
  NODE_COMPLETE,
  SIGNAL_PORTAL_READY,
  WORKFLOW_UMGC_SELECT_COURSE,
  umgcPlugin,
} from '../src/index.ts';
import {
  courseLabelFromPlannerAria,
  extractAndPersistLocalTotpSecret,
  extractAuthenticatorQRCodeBytes,
  portalPageForProbe,
  umgcCartItemCount,
  umgcClassNumberFromAddToCartLabel,
} from '../src/nodes/portal.ts';
import {
  forwardingTargetFromRecord,
  outlookDialogButton,
} from '../src/nodes/forwarding.ts';

// --- Minimal standard QR (Version 5-L) BMP/PNG generator for end-to-end local QR decode tests ---

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsComputeEcc(data: Uint8Array, eccLen: number): Uint8Array {
  let poly: number[] = [1];
  for (let i = 0; i < eccLen; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  const res = new Uint8Array(data.length + eccLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < poly.length; j++) {
        res[i + j] ^= gfMul(poly[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

function encodeQrV5L(text: string): { size: number; modules: Uint8Array } {
  const payload = Buffer.from(text, 'utf8');
  const dataCapacity = 108;
  assert.ok(payload.length <= 106);
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  pushBits(0, Math.min(4, dataCapacity * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(dataCapacity);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    data[byteIdx++] = b;
  }
  const padBytes = [0xec, 0x11];
  for (let p = 0; byteIdx < dataCapacity; p++) data[byteIdx++] = padBytes[p % 2];

  const ecc = rsComputeEcc(data, 26);
  const allCodewords = new Uint8Array(data.length + ecc.length);
  allCodewords.set(data);
  allCodewords.set(ecc, data.length);

  const size = 37;
  const modules = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);
  const setFunc = (x: number, y: number, dark: boolean) => {
    modules[y * size + x] = dark ? 1 : 0;
    isFunc[y * size + x] = 1;
  };
  const drawFinder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      setFunc(30 + dx, 30 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  for (let i = 8; i < size - 8; i++) {
    setFunc(i, 6, i % 2 === 0);
    setFunc(6, i, i % 2 === 0);
  }
  setFunc(8, size - 8, true);
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8 * size + i] = 1;
      isFunc[i * size + 8] = 1;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8 * size + i] = 1;
    isFunc[i * size + 8] = 1;
  }
  let bitCursor = 0;
  const totalBits = allCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunc[y * size + x]) {
          let dark = false;
          if (bitCursor < totalBits) {
            const cw = allCodewords[bitCursor >> 3];
            dark = ((cw >> (7 - (bitCursor & 7))) & 1) === 1;
          }
          bitCursor++;
          if ((x + y) % 2 === 0) dark = !dark;
          modules[y * size + x] = dark ? 1 : 0;
        }
      }
    }
  }
  const formatBits = 0x77c4;
  for (let i = 0; i <= 5; i++) setFunc(8, i, ((formatBits >> i) & 1) === 1);
  setFunc(8, 7, ((formatBits >> 6) & 1) === 1);
  setFunc(8, 8, ((formatBits >> 7) & 1) === 1);
  setFunc(7, 8, ((formatBits >> 8) & 1) === 1);
  for (let i = 9; i < 15; i++) setFunc(14 - i, 8, ((formatBits >> i) & 1) === 1);
  for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, ((formatBits >> i) & 1) === 1);
  for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, ((formatBits >> i) & 1) === 1);
  return { size, modules };
}

function renderQrRgba(text: string, scale = 4, quietZone = 4) {
  const qr = encodeQrV5L(text);
  const dim = (qr.size + quietZone * 2) * scale;
  const rgba = new Uint8Array(dim * dim * 4);
  for (let y = 0; y < dim; y++) {
    const my = Math.floor(y / scale) - quietZone;
    for (let x = 0; x < dim; x++) {
      const mx = Math.floor(x / scale) - quietZone;
      const dark = mx >= 0 && mx < qr.size && my >= 0 && my < qr.size && qr.modules[my * qr.size + mx] === 1;
      const val = dark ? 0 : 255;
      const idx = (y * dim + x) * 4;
      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = val;
      rgba[idx + 3] = 255;
    }
  }
  return { width: dim, height: dim, rgba };
}

function encodeQrAsBmp24(text: string): Buffer {
  const { width, height, rgba } = renderQrRgba(text, 4, 4);
  const rowStride = Math.floor((24 * width + 31) / 32) * 4;
  const pixelBytes = rowStride * height;
  const fileSize = 54 + pixelBytes;
  const buf = Buffer.alloc(fileSize);
  buf.write('BM', 0, 2, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(pixelBytes, 34);
  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    const rowOff = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const idx = (srcY * width + x) * 4;
      buf[rowOff + x * 3] = rgba[idx + 2];
      buf[rowOff + x * 3 + 1] = rgba[idx + 1];
      buf[rowOff + x * 3 + 2] = rgba[idx];
    }
  }
  return buf;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeQrAsPng(text: string): Buffer {
  const { width, height, rgba } = renderQrRgba(text, 4, 4);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rowBytes = width * 4;
  const raw = Buffer.alloc(height * (1 + rowBytes));
  for (let y = 0; y < height; y++) {
    const outStart = y * (1 + rowBytes);
    raw[outStart] = 0;
    raw.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), outStart + 1);
  }
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', zlib.deflateSync(raw)),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('umgc portal classifier, outlook helpers & local QR TOTP flow', () => {
  it('classifies Entra ID, Authenticator wizard, Portal and Outlook pages accurately', () => {
    assert.equal(
      portalPageForProbe({
        url: 'https://login.microsoftonline.com/common/oauth2/authorize?redirect_uri=https%3A%2F%2Fstudents.umgc.edu',
        title: 'Sign in',
        text: 'Sign in Can’t access your account?',
      }),
      'signin_email',
    );
    assert.equal(
      portalPageForProbe({
        url: 'https://login.microsoftonline.com/',
        title: 'Blocked',
        text: 'Your sign-in was blocked. Your UMGC email address is your username',
      }),
      'signin_blocked',
    );
    assert.equal(
      portalPageForProbe({
        url: 'https://mysignins.microsoft.com/register',
        title: 'Scan QR',
        text: 'Scan the QR code with Microsoft Authenticator',
      }),
      'auth_qrcode',
    );
    assert.equal(
      portalPageForProbe({
        url: 'https://mysignins.microsoft.com/register',
        title: 'Verify',
        text: 'Enter the 6-digit code from your authenticator app',
      }),
      'auth_enter_otp',
    );
    assert.equal(
      portalPageForProbe({
        url: 'https://login.microsoftonline.com/',
        title: 'Enter code',
        text: 'Enter code displayed in authenticator app',
      }),
      'signin_otc',
    );
    // Requires Student ID shell before trusting students.umgc.edu path
    assert.equal(
      portalPageForProbe({
        url: 'https://students.umgc.edu/class/myNextCourse',
        title: 'Loading',
        text: 'MyUMGC Loading, please wait...',
      }),
      'unknown',
    );
    assert.equal(
      portalPageForProbe({
        url: 'https://students.umgc.edu/class/myNextCourse',
        title: 'Classes',
        text: 'Student ID: 3496483 Search classes',
      }),
      'class_search',
    );
    assert.equal(
      portalPageForProbe({
        url: 'https://outlook.cloud.microsoft/mail/inbox',
        title: 'Mail',
        text: 'Inbox Favorites Sign in',
      }),
      'outlook_mailbox',
    );
    assert.equal(
      portalPageForProbe({
        url: 'https://outlook.office.com/mail/',
        title: 'Error',
        text: 'Something went wrong OwaUserHasNoMailboxAndNoLicenseAssignedException',
      }),
      'outlook_error',
    );

    assert.equal(umgcCartItemCount('Cart items 0'), 0);
    assert.equal(umgcCartItemCount('Cart item 1'), 1);
    assert.equal(courseLabelFromPlannerAria('Add to Planner Fall 2026 CMIT 265'), 'Fall 2026 CMIT 265');
    assert.equal(umgcClassNumberFromAddToCartLabel('Add to Cart Class number 88422'), '88422');
    assert.equal(forwardingTargetFromRecord('apply@outlook.com'), 'apply@outlook.com');
    assert.throws(() => forwardingTargetFromRecord(''));
    assert.equal(outlookDialogButton('Your privacy matters to Microsoft').label, 'Continue');
    assert.equal(outlookDialogButton("You've made changes to this option").label, 'Discard');
  });

  it('extracts QR bytes cleanly regardless of attribute order and runs full QR bind + TOTP persistence + subsequent OTC sign-in', async () => {
    const otpUri = 'otpauth://totp/UMGC:student@student.umgc.edu?secret=JBSWY3DPEHPK3PXP&issuer=UMGC';
    const bmpBytes = encodeQrAsBmp24(otpUri);
    const pngBytes = encodeQrAsPng(otpUri);

    // Works with reversed src/data-testid attributes & multiline base64
    const reversedHtml = `<div><img src="data:image/png;base64,${bmpBytes.toString('base64').replace(/(.{40})/g, '$1\n')}" data-testid="reskin-step-image" /></div>`;
    assert.deepEqual(extractAuthenticatorQRCodeBytes(reversedHtml), new Uint8Array(bmpBytes));

    // Full setupAuthenticator flow using PNG QR + subsequent signIn OTC using core twoFactorSecret via findUMGC
    type MockPage = 'auth_qrcode' | 'auth_enter_otp' | 'auth_done' | 'home' | 'signin_otc';
    const state = new Map<string, string>();
    const pluginDataUpdates: Array<Record<string, string>> = [];
    const savedUMGCInputs: Array<Record<string, unknown>> = [];
    const findUMGCIds: string[] = [];
    const filledValues: Array<{ selector: string; value: string }> = [];
    let currentPage: MockPage = 'auth_qrcode';

    const pageTexts: Record<MockPage, { url: string; text: string }> = {
      auth_qrcode: { url: 'https://mysignins.microsoft.com/qr', text: 'Scan the QR code' },
      auth_enter_otp: {
        url: 'https://mysignins.microsoft.com/otp',
        text: 'Enter the 6-digit code from your authenticator app',
      },
      auth_done: {
        url: 'https://mysignins.microsoft.com/done',
        text: 'Authenticator app added successfully',
      },
      home: {
        url: 'https://students.umgc.edu/',
        text: 'Student ID: 3496483 Home',
      },
      signin_otc: {
        url: 'https://login.microsoftonline.com/otc',
        text: 'Enter code displayed in authenticator app',
      },
    };

    let storedSecret = '';

    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'runtime.sleep': () => ({ sleptMs: 0 }),
        'runtime.log': () => ({}),
        'runtime.logEvent': () => ({}),
        'runtime.reportIssue': () => ({}),
        'runtime.setRunAccount': () => ({}),
        'runtime.stateGet': (p) => {
          const k = (p as { key: string }).key;
          return { value: state.get(k) ?? '', exists: state.has(k) };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state.set(key, value);
          return {};
        },
        'compress.decompress': (p) => {
          const inflated = zlib.inflateSync(Buffer.from((p as { dataBase64: string }).dataBase64, 'base64'));
          return {
            dataBase64: inflated.toString('base64'),
            totalSize: inflated.length,
            rawSize: inflated.length,
            offset: 0,
            length: inflated.length,
            eof: true,
          };
        },
        'totp.generate': (p) => {
          assert.equal((p as { secret?: string }).secret, 'JBSWY3DPEHPK3PXP');
          return { password: '654321', generatedAt: 1_700_000_000, period: 30, remainingSeconds: 20 };
        },
        'accountPool.resolvePool': () => ({
          account: {
            id: 'umgc-acc-1',
            pool: 'umgc',
            email: 'student@student.umgc.edu',
            password: 'SecretPassword!',
            pluginData: {},
          },
        }),
        'accountPool.saveUMGC': (p) => {
          const inp = (p as { input?: Record<string, unknown> }).input ?? {};
          savedUMGCInputs.push(inp);
          if (typeof inp.twoFactorSecret === 'string') {
            storedSecret = inp.twoFactorSecret;
          }
          return {
            id: 'umgc-acc-1',
            pool: 'umgc',
            email: String(inp.email ?? 'student@student.umgc.edu'),
            twoFactorSecret: storedSecret,
          };
        },
        'accountPool.findUMGC': (p) => {
          const id = String((p as { id?: string }).id ?? '');
          findUMGCIds.push(id);
          if (id === 'umgc-acc-1') {
            return {
              found: true,
              account: {
                id: 'umgc-acc-1',
                pool: 'umgc',
                email: 'student@student.umgc.edu',
                twoFactorSecret: storedSecret,
              },
            };
          }
          return { found: false, account: {} };
        },
        'accountPool.setPluginData': (p) => {
          const values = (p as { values?: Record<string, string> }).values ?? {};
          pluginDataUpdates.push(values);
          return {};
        },
        'accountPool.releaseTaskAccounts': () => ({}),
        'controlNodes.initBrowser': () => ({ node: { id: 'node-1' } }),
        'controlNodes.releaseBrowser': () => ({ released: true }),
        'browser.getState': () => ({
          url: pageTexts[currentPage].url,
          title: 'UMGC',
          text: pageTexts[currentPage].text,
        }),
        'browser.getHTML': () => ({
          html: `<html><body><img src="data:image/png;base64,${pngBytes.toString('base64')}" data-testid="reskin-step-image"></body></html>`,
          truncated: false,
        }),
        'browser.queryElements': (p) => {
          const selector = String((p as { query?: { selector?: string } }).query?.selector ?? '');
          if (selector === '[data-testid^="profileValidation-"]') return { elements: [] };
          if (selector.includes('link-homepage-')) return { elements: [{ id: 'home-link', selector }] };
          return { elements: [] };
        },
        'browser.fill': (p) => {
          const { selector, value } = p as { selector: string; value: string };
          filledValues.push({ selector, value });
          return { success: true };
        },
        'browser.click': () => {
          if (currentPage === 'auth_qrcode') currentPage = 'auth_enter_otp';
          else if (currentPage === 'auth_enter_otp') currentPage = 'auth_done';
          else if (currentPage === 'auth_done') currentPage = 'home';
          else if (currentPage === 'signin_otc') currentPage = 'home';
          return { success: true };
        },
      },
      () => {
        const task = {
          id: 't-course',
          executionId: 'e-course',
          workerId: 'w-course',
          parentTaskId: 't-course',
          moduleId: MODULE_UMGC,
          config: {
            runtime: { workflow: WORKFLOW_UMGC_SELECT_COURSE },
            account: { source: 'umgc' },
            proxy: { source: 'none' },
            module: {
              [MODULE_SETTING_CLASS_FORMAT]: 'online',
              [MODULE_SETTING_COURSE_KEYWORD]: 'cyber',
              [MODULE_SETTING_STATUS_FILTER_MODE]: 'include',
              [MODULE_SETTING_APPLY_STATUS_FILTERS]: [],
            },
          },
        };
        const request = { task, workerId: 'w-course', executionId: 'e-course', parentTaskId: 't-course' };

        // 1. Initialize & bind local QR -> saveUMGC core twoFactorSecret (no pluginData sideload write)
        const initOut = umgcPlugin.executeNode?.({ ...request, handler: HANDLER_SELECT_COURSE_INITIALIZE });
        assert.equal(initOut?.status, 'complete', initOut?.resultMessage);

        const bindOut = umgcPlugin.executeNode?.({ ...request, handler: HANDLER_SETUP_AUTHENTICATOR });
        assert.equal(bindOut?.status, 'complete', bindOut?.resultMessage);
        assert.equal(bindOut?.signal, SIGNAL_PORTAL_READY);
        assert.equal(storedSecret, 'JBSWY3DPEHPK3PXP');
        assert.deepEqual(savedUMGCInputs, [
          {
            email: 'student@student.umgc.edu',
            twoFactorSecret: 'JBSWY3DPEHPK3PXP',
          },
        ]);
        assert.ok(pluginDataUpdates.every((u) => !('totp_secret' in u)));
        assert.ok(filledValues.some((f) => f.value === '654321'));

        const completeOut = umgcPlugin.executeNode?.({
          handler: HANDLER_SELECT_COURSE_COMPLETE,
          nodeId: NODE_COMPLETE,
          ...request,
        });
        assert.equal(completeOut?.resultCode, 'success');

        // 2. Subsequent run signs in on signin_otc reading persisted twoFactorSecret via findUMGC
        state.clear();
        findUMGCIds.length = 0;
        filledValues.length = 0;
        currentPage = 'signin_otc';
        assert.equal(umgcPlugin.executeNode?.({ ...request, handler: HANDLER_SELECT_COURSE_INITIALIZE })?.status, 'complete');
        const signOut = umgcPlugin.executeNode?.({ ...request, handler: HANDLER_SIGN_IN });
        assert.equal(signOut?.status, 'complete');
        assert.equal(signOut?.signal, SIGNAL_PORTAL_READY);
        assert.ok(findUMGCIds.includes('umgc-acc-1'));
        assert.ok(filledValues.some((f) => f.selector === '#idTxtBx_SAOTCC_OTC' && f.value === '654321'));

        // 3. Missing twoFactorSecret yields a clear localized error
        storedSecret = '';
        state.clear();
        currentPage = 'signin_otc';
        assert.equal(umgcPlugin.executeNode?.({ ...request, handler: HANDLER_SELECT_COURSE_INITIALIZE })?.status, 'complete');
        const missingOut = umgcPlugin.executeNode?.({ ...request, handler: HANDLER_SIGN_IN });
        assert.equal(missingOut?.status, 'failed');
        assert.match(String(missingOut?.resultMessage ?? ''), /twoFactorSecret/);

        // 4. Invalid binding (non-umgc pool or empty email) throws explicitly instead of skipping persistence
        const fakeRt = {
          getHTML: () => ({
            html: `<html><body><img src="data:image/png;base64,${pngBytes.toString('base64')}" data-testid="reskin-step-image"></body></html>`,
            truncated: false,
          }),
        };
        assert.throws(
          () =>
            extractAndPersistLocalTotpSecret(
              fakeRt as never,
              {
                setStateValue() {},
                data: {
                  account: {
                    pool: 'outlook',
                    account: { id: 'ol-1', pool: 'outlook', email: 'a@outlook.com' },
                  },
                },
              } as never,
            ),
          /当前绑定账号无效/,
        );
        assert.throws(
          () =>
            extractAndPersistLocalTotpSecret(
              fakeRt as never,
              {
                setStateValue() {},
                data: {
                  account: {
                    pool: 'umgc',
                    account: { id: 'umgc-1', pool: 'umgc', email: '  ' },
                  },
                },
              } as never,
            ),
          /当前绑定账号无效/,
        );
      },
    );
  });
});
