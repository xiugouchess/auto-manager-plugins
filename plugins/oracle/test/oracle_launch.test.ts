import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import {
  HANDLER_LAUNCH_ACQUIRE_PROXY,
  HANDLER_LAUNCH_COMPLETE,
  HANDLER_LAUNCH_CREATE_INSTANCE,
  HANDLER_LAUNCH_DISCOVER_RESOURCES,
  HANDLER_LAUNCH_INITIALIZE,
  LAUNCH_LOOP_PROGRESS_SLOT,
  LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS,
  LAUNCH_RETRY_BATCH_ROUNDS,
  LAUNCH_OS_UBUNTU_22_04_MINIMAL,
  LAUNCH_OS_UBUNTU_24_04,
  LAUNCH_OS_UBUNTU_24_04_MINIMAL,
  LAUNCH_SHAPE_TYPE_AMD,
  LAUNCH_SHAPE_TYPE_ARM,
  MODULE_ORACLE,
  MODULE_SETTING_LAUNCH_AD,
  MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB,
  MODULE_SETTING_LAUNCH_IMAGE_ID,
  MODULE_SETTING_LAUNCH_MEMORY_GB,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS,
  MODULE_SETTING_LAUNCH_OCPUS,
  MODULE_SETTING_LAUNCH_OS_PRESET,
  MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS,
  MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS,
  MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS,
  MODULE_SETTING_LAUNCH_SHAPE_TYPE,
  MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY,
  MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY,
  MODULE_SETTING_LAUNCH_SUBNET_ID,
  MODULE_SETTING_OCI_COMPARTMENT_ID,
  MODULE_SETTING_OCI_FINGERPRINT,
  MODULE_SETTING_OCI_PRIVATE_KEY,
  MODULE_SETTING_OCI_REGION,
  MODULE_SETTING_OCI_TENANCY,
  MODULE_SETTING_OCI_USER,
  NODE_LAUNCH_ACQUIRE_PROXY,
  NODE_LAUNCH_COMPLETE,
  NODE_LAUNCH_CREATE_INSTANCE,
  NODE_LAUNCH_DISCOVER_RESOURCES,
  NODE_LAUNCH_INITIALIZE,
  OCI_SHAPE_AMD_FREE,
  OCI_SHAPE_ARM_FREE,
  PERSISTENT_KEY_CACHED_RESOURCES,
  PERSISTENT_KEY_LAUNCHED_INSTANCE,
  PERSISTENT_KEY_PENDING_LAUNCH,
  QUICK_FILL_OCI_CONFIG,
  RESULT_CODE_ALREADY_LAUNCHED,
  RUNTIME_STATE_LAUNCH_ATTEMPT_COUNT,
  SIGNAL_ALREADY_LAUNCHED,
  SIGNAL_RETRY_LATER,
  WORKFLOW_LAUNCH_INSTANCE,
  buildOciSignedHeaders,
  convertEd25519PemToOpenSsh,
  normalizeConfig,
  normalizePrivateKeyPem,
  ociConfigToQuickFillValues,
  oraclePlugin,
  parseOciConfigSnippet,
  pickRandomDelayMs,
  redactOracleSecrets,
  resolveOsPreset,
  selectBestImage,
  sleepChunked,
  validateLaunchInput,
} from '../src/index.ts';

function realCryptoHandlers() {
  return {
    'crypto.hash': (params: unknown) => {
      const p = params as { algorithm?: string; data?: string; outputEncoding?: string };
      const alg = (p.algorithm ?? 'sha256').toLowerCase();
      const enc = (p.outputEncoding ?? 'hex') as 'hex' | 'base64';
      const digest = crypto.createHash(alg).update(p.data ?? '', 'utf8').digest(enc);
      return { algorithm: alg, digest, encoding: enc };
    },
    'crypto.sign': (params: unknown) => {
      const p = params as { algorithm?: string; privateKeyPem: string; data?: string; outputEncoding?: string };
      const enc = (p.outputEncoding ?? 'base64') as 'base64' | 'hex';
      const sig = crypto
        .sign('sha256', Buffer.from(p.data ?? '', 'utf8'), p.privateKeyPem)
        .toString(enc);
      return { signature: sig, encoding: enc, algorithm: p.algorithm ?? 'rsa-sha256' };
    },
    'crypto.generateKeyPair': (params: unknown) => {
      const p = params as { algorithm?: string };
      if ((p.algorithm ?? 'ed25519') === 'ed25519') {
        const pair = crypto.generateKeyPairSync('ed25519');
        return {
          algorithm: 'ed25519',
          publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
          privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        };
      }
      const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      return {
        algorithm: 'rsa',
        publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      };
    },
    'crypto.randomBytes': (params: unknown) => {
      const p = params as { size: number; encoding?: string };
      const enc = (p.encoding ?? 'base64') as 'base64' | 'hex';
      return { data: crypto.randomBytes(p.size).toString(enc), encoding: enc, size: p.size };
    },
  };
}

function makeTestRsaPem(): { publicKeyPem: string; privateKeyPem: string } {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

test('quickFill parses standard OCI [DEFAULT] config snippet and rejects invalid text', () => {
  const snippet = [
    '[DEFAULT]',
    'user=ocid1.user.oc1..exampleuser001',
    'fingerprint=11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00',
    'tenancy=ocid1.tenancy.oc1..exampletenancy001',
    'region=US-SanJose-1 # comment',
    'key_file=<path to your private keyfile> # TODO',
  ].join('\n');

  const parsed = parseOciConfigSnippet(snippet);
  assert.deepEqual(parsed, {
    user: 'ocid1.user.oc1..exampleuser001',
    fingerprint: '11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00',
    tenancy: 'ocid1.tenancy.oc1..exampletenancy001',
    region: 'us-sanjose-1',
  });

  const resp = oraclePlugin.quickFill?.({
    module: MODULE_ORACLE,
    workflow: WORKFLOW_LAUNCH_INSTANCE,
    quickFillId: QUICK_FILL_OCI_CONFIG,
    text: snippet,
    config: {},
  });
  assert.deepEqual(resp, {
    handled: true,
    values: {
      [`module.${MODULE_SETTING_OCI_USER}`]: 'ocid1.user.oc1..exampleuser001',
      [`module.${MODULE_SETTING_OCI_FINGERPRINT}`]: '11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00',
      [`module.${MODULE_SETTING_OCI_TENANCY}`]: 'ocid1.tenancy.oc1..exampletenancy001',
      [`module.${MODULE_SETTING_OCI_REGION}`]: 'us-sanjose-1',
    },
  });

  const withComp = ociConfigToQuickFillValues('compartment_id=ocid1.compartment.oc1..c1');
  assert.equal(withComp[`module.${MODULE_SETTING_OCI_COMPARTMENT_ID}`], 'ocid1.compartment.oc1..c1');

  assert.throws(() => parseOciConfigSnippet('random text without keys'), /未识别到有效/);
  assert.deepEqual(
    oraclePlugin.quickFill?.({
      module: MODULE_ORACLE,
      workflow: WORKFLOW_LAUNCH_INSTANCE,
      quickFillId: 'unknown',
      text: snippet,
      config: {},
    }),
    { handled: false, values: {} },
  );
});

test('launch_instance workflow schema, defaults, normalization, validation, and runtimeRequirements', async () => {
  const described = oraclePlugin.describe();
  const wf = described.workflows?.find((w) => w.id === WORKFLOW_LAUNCH_INSTANCE);
  assert.ok(wf);
  assert.equal(wf.executionKind, 'api');
  assert.deepEqual(wf.runtimeRequirements, { proxy: true });
  assert.equal(wf.nodes?.length, 5);

  // Confirm runtimeRequirements returns proxy-only (no accountPool, no browser, no webSession)
  assert.deepEqual(
    oraclePlugin.runtimeRequirements?.({
      config: { runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE } },
    }),
    {
      handled: true,
      requirements: { proxy: true },
    },
  );

  // Confirm quickFill and multiline secret declarations exist in settingsSchema
  const sections = wf.settingsSchema as Array<{
    id: string;
    quickFills?: Array<{ id: string }>;
    items?: Array<{ key: string; controlType: string; meta?: Record<string, unknown> }>;
  }>;
  const credsSection = sections.find((s) => s.id === 'oracle_oci_credentials');
  assert.equal(credsSection?.quickFills?.[0]?.id, QUICK_FILL_OCI_CONFIG);
  const keyItem = credsSection?.items?.find((i) => i.key === `module.${MODULE_SETTING_OCI_PRIVATE_KEY}`);
  assert.equal(keyItem?.controlType, 'textarea');
  assert.equal(keyItem?.meta?.splitMode, 'raw');
  const advSection = sections.find((s) => s.id === 'oracle_instance_advanced');
  const sshPrivItem = advSection?.items?.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY}`);
  assert.equal(sshPrivItem?.controlType, 'textarea');
  assert.equal(sshPrivItem?.meta?.splitMode, 'raw');
  const specSection = sections.find((s) => s.id === 'oracle_instance_spec') as
    | { items?: Array<{ key: string; width?: string }> }
    | undefined;
  assert.equal(specSection?.items?.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_SHAPE_TYPE}`)?.width, undefined);
  assert.equal(specSection?.items?.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_OS_PRESET}`)?.width, undefined);

  // Normalization defaults ARM 2C12G + 50GB + Ubuntu 24.04 Minimal and strips account/webSession
  const normalized = normalizeConfig({
    runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
    account: { source: 'outlook' },
    webSession: { persistenceMode: 'task' },
    module: {
      ociRegion: ' US-SANJOSE-1 ',
      ociPrivateKey: '-----BEGIN PRIVATE KEY-----\r\nLINE1\r\nLINE2\r\n-----END PRIVATE KEY-----\r\n',
      launchSshPrivateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\r\nSSH1\r\nSSH2\r\n-----END OPENSSH PRIVATE KEY-----\r\n',
    },
  });
  assert.equal(normalized.account, undefined);
  assert.equal(normalized.webSession, undefined);
  const mod = normalized.module as Record<string, unknown>;
  assert.equal(mod[MODULE_SETTING_OCI_REGION], 'us-sanjose-1');
  assert.equal(mod[MODULE_SETTING_LAUNCH_SHAPE_TYPE], LAUNCH_SHAPE_TYPE_ARM);
  assert.equal(mod[MODULE_SETTING_LAUNCH_OCPUS], 2);
  assert.equal(mod[MODULE_SETTING_LAUNCH_MEMORY_GB], 12);
  assert.equal(mod[MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB], 50);
  assert.equal(mod[MODULE_SETTING_LAUNCH_OS_PRESET], LAUNCH_OS_UBUNTU_24_04_MINIMAL);
  assert.equal(
    mod[MODULE_SETTING_OCI_PRIVATE_KEY],
    '-----BEGIN PRIVATE KEY-----\nLINE1\nLINE2\n-----END PRIVATE KEY-----',
  );
  assert.equal(
    mod[MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY],
    '-----BEGIN OPENSSH PRIVATE KEY-----\nSSH1\nSSH2\n-----END OPENSSH PRIVATE KEY-----',
  );

  // Explicit invalid values must NOT be coerced into valid values
  const invalidNormalized = normalizeConfig({
    runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
    module: {
      launchOcpus: 8,
      launchBootVolumeGBs: 30,
    },
  });
  assert.equal((invalidNormalized.module as Record<string, unknown>)[MODULE_SETTING_LAUNCH_OCPUS], 8);
  assert.equal((invalidNormalized.module as Record<string, unknown>)[MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB], 30);

  // Input validation catches bounds & encrypted PEM & collapsed single-line PEM restoration
  const { privateKeyPem } = makeTestRsaPem();
  const collapsed = privateKeyPem.replace(/\n/g, ' ');
  assert.match(normalizePrivateKeyPem(collapsed), /^-----BEGIN PRIVATE KEY-----\n/);
  assert.throws(
    () => normalizePrivateKeyPem('-----BEGIN ENCRYPTED PRIVATE KEY-----\nabc\n-----END ENCRYPTED PRIVATE KEY-----'),
    /暂不支持带密码加密/,
  );

  const baseModule = {
    [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
    [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
    [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
    [MODULE_SETTING_OCI_REGION]: 'us-sanjose-1',
    [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
    [MODULE_SETTING_LAUNCH_SHAPE_TYPE]: LAUNCH_SHAPE_TYPE_ARM,
    [MODULE_SETTING_LAUNCH_OCPUS]: 2,
    [MODULE_SETTING_LAUNCH_MEMORY_GB]: 12,
    [MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB]: 50,
    [MODULE_SETTING_LAUNCH_OS_PRESET]: LAUNCH_OS_UBUNTU_24_04,
  };
  assert.throws(
    () => validateLaunchInput({ config: { module: { ...baseModule, [MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB]: 49 } } }),
    /50–200/,
  );
  assert.throws(
    () => validateLaunchInput({ config: { module: { ...baseModule, [MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB]: 201 } } }),
    /50–200/,
  );
  assert.throws(
    () => validateLaunchInput({ config: { module: { ...baseModule, [MODULE_SETTING_LAUNCH_OCPUS]: 5 } } }),
    /1–4/,
  );
  assert.throws(
    () => validateLaunchInput({ config: { module: { ...baseModule, [MODULE_SETTING_LAUNCH_MEMORY_GB]: 25 } } }),
    /6–24/,
  );

  // Secret redaction covers ociPrivateKey and launchSshPrivateKey
  await withMockAm({ 'runtime.stateGet': () => ({ exists: false, value: '' }) }, () => {
    const redacted = redactOracleSecrets(
      {
        config: {
          module: {
            [MODULE_SETTING_OCI_PRIVATE_KEY]: 'SECRET-PEM-BODY',
            [MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY]: 'SECRET-SSH-KEY',
          },
        },
      },
      'error near SECRET-PEM-BODY and SECRET-SSH-KEY failed',
    );
    assert.equal(redacted, 'error near [敏感资料] and [敏感资料] failed');
  });

  // selectBestImage strictly separates Minimal vs standard Ubuntu images (including ARM aarch64 Minimal)
  const sampleImages = [
    {
      id: 'ocid1.image.2404.std',
      displayName: 'Canonical-Ubuntu-24.04-aarch64-2026.12.01-0',
      operatingSystem: 'Canonical Ubuntu',
      operatingSystemVersion: '24.04',
      lifecycleState: 'AVAILABLE',
    },
    {
      id: 'ocid1.image.2404.min',
      displayName: 'Canonical-Ubuntu-24.04-Minimal-aarch64-2026.12.01-0',
      operatingSystem: 'Canonical Ubuntu',
      operatingSystemVersion: '24.04 Minimal aarch64',
      lifecycleState: 'AVAILABLE',
    },
    {
      id: 'ocid1.image.2204.min',
      displayName: 'Canonical-Ubuntu-22.04-Minimal-2026.12.01-0',
      operatingSystem: 'Canonical Ubuntu',
      operatingSystemVersion: '22.04 Minimal',
      lifecycleState: 'AVAILABLE',
    },
  ];
  assert.equal(selectBestImage(sampleImages, resolveOsPreset(LAUNCH_OS_UBUNTU_24_04_MINIMAL)!)?.id, 'ocid1.image.2404.min');
  assert.equal(selectBestImage(sampleImages, resolveOsPreset(LAUNCH_OS_UBUNTU_24_04)!)?.id, 'ocid1.image.2404.std');
  assert.equal(selectBestImage(sampleImages, resolveOsPreset(LAUNCH_OS_UBUNTU_22_04_MINIMAL)!)?.id, 'ocid1.image.2204.min');
  // Never silently falls back to standard image when Minimal is requested
  assert.equal(
    selectBestImage([sampleImages[0]], resolveOsPreset(LAUNCH_OS_UBUNTU_24_04_MINIMAL)!),
    undefined,
  );
});

test('OCI RSA-SHA256 HTTP signature verifies cryptographically for GET and POST (UTF-8 body)', async () => {
  const { publicKeyPem, privateKeyPem } = makeTestRsaPem();
  const credentials = {
    user: 'ocid1.user.oc1..u1',
    fingerprint: 'aa:bb:cc:dd',
    tenancy: 'ocid1.tenancy.oc1..t1',
    region: 'us-sanjose-1',
    privateKeyPem,
    compartmentId: 'ocid1.tenancy.oc1..t1',
  };

  await withMockAm(
    {
      ...realCryptoHandlers(),
      'runtime.now': () => ({ unixMs: Date.UTC(2026, 11, 25, 18, 0, 0) }),
    },
    () => {
      const getUrl = 'https://identity.us-sanjose-1.oraclecloud.com/20160918/availabilityDomains?compartmentId=ocid1.tenancy.oc1..t1';
      const getHeaders = buildOciSignedHeaders({ credentials, method: 'GET', url: getUrl });
      assert.equal(getHeaders.date, 'Fri, 25 Dec 2026 18:00:00 GMT');
      const getSigMatch = /signature="([^"]+)"/.exec(getHeaders.authorization);
      assert.ok(getSigMatch);
      const getSigningString = [
        '(request-target): get /20160918/availabilityDomains?compartmentId=ocid1.tenancy.oc1..t1',
        `date: ${getHeaders.date}`,
        'host: identity.us-sanjose-1.oraclecloud.com',
      ].join('\n');
      assert.equal(
        crypto.verify('sha256', Buffer.from(getSigningString, 'utf8'), publicKeyPem, Buffer.from(getSigMatch[1], 'base64')),
        true,
      );

      const postUrl = 'https://iaas.us-sanjose-1.oraclecloud.com/20160918/instances';
      const postBody = JSON.stringify({ displayName: '甲骨文-ARM' });
      const postHeaders = buildOciSignedHeaders({ credentials, method: 'POST', url: postUrl, body: postBody });
      assert.equal(postHeaders['content-length'], String(Buffer.byteLength(postBody, 'utf8')));
      assert.equal(postHeaders['x-content-sha256'], crypto.createHash('sha256').update(postBody, 'utf8').digest('base64'));
      const postSigMatch = /signature="([^"]+)"/.exec(postHeaders.authorization);
      assert.ok(postSigMatch);
      const postSigningString = [
        '(request-target): post /20160918/instances',
        `date: ${postHeaders.date}`,
        'host: iaas.us-sanjose-1.oraclecloud.com',
        `content-length: ${postHeaders['content-length']}`,
        'content-type: application/json',
        `x-content-sha256: ${postHeaders['x-content-sha256']}`,
      ].join('\n');
      assert.equal(
        crypto.verify('sha256', Buffer.from(postSigningString, 'utf8'), publicKeyPem, Buffer.from(postSigMatch[1], 'base64')),
        true,
      );
    },
  );
});

test('convertEd25519PemToOpenSsh generates valid OpenSSH Ed25519 keypair accepted by ssh-keygen', async () => {
  const pair = crypto.generateKeyPairSync('ed25519');
  const pubPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  await withMockAm(realCryptoHandlers(), () => {
    const ssh = convertEd25519PemToOpenSsh(pubPem, privPem, 'oracle-auto');
    assert.match(ssh.publicKey, /^ssh-ed25519 AAAA[A-Za-z0-9+/=]+ oracle-auto$/);
    assert.match(ssh.privateKey, /^-----BEGIN OPENSSH PRIVATE KEY-----\n[\s\S]+\n-----END OPENSSH PRIVATE KEY-----$/);

    // Cross-verify with real ssh-keygen if available on the host
    let sshKeygenAvailable = true;
    try {
      execFileSync('which', ['ssh-keygen'], { stdio: 'ignore' });
    } catch {
      sshKeygenAvailable = false;
    }
    if (sshKeygenAvailable) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-ssh-test-'));
      try {
        const privPath = path.join(tmpDir, 'id_ed25519');
        fs.writeFileSync(privPath, ssh.privateKey + '\n', { mode: 0o600 });
        const derivedPub = execFileSync('ssh-keygen', ['-y', '-f', privPath], { encoding: 'utf8' }).trim();
        assert.equal(derivedPub.split(/\s+/).slice(0, 2).join(' '), ssh.publicKey.split(/\s+/).slice(0, 2).join(' '));
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });
});

test('end-to-end launch workflow: fail + cache resources -> retry reusing cache + succeed -> short-circuit skip -> resetTaskState clears', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const runtimeState = new Map<string, string>();
  let persistentData: Record<string, unknown> = {};
  const exportedLines: string[] = [];
  const patchedSettingsCalls: Array<{ set?: Record<string, unknown>; delete?: string[]; fillIfEmpty?: Array<Record<string, unknown>> }> = [];
  const httpCalls: Array<{ method: string; url: string; proxy?: string; body?: string }> = [];
  let proxyResolveCalls = 0;
  let proxyReleaseLeaseCalls = 0;
  let proxyReportCalls = 0;
  let launchAttempt = 0;

  const taskPayload = {
    id: 'task_1',
    parentTaskId: 'task_1',
    executionId: 'task_1/run/1',
    runWorkerId: 'task_1/run/1',
    moduleId: MODULE_ORACLE,
    config: normalizeConfig({
      runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
      proxy: { source: 'resin', rotationInterval: 1 },
      module: {
        [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
        [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
        [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
        [MODULE_SETTING_OCI_REGION]: 'us-sanjose-1',
        [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
        [MODULE_SETTING_LAUNCH_SHAPE_TYPE]: LAUNCH_SHAPE_TYPE_ARM,
        [MODULE_SETTING_LAUNCH_OCPUS]: 2,
        [MODULE_SETTING_LAUNCH_MEMORY_GB]: 12,
        [MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB]: 60,
        [MODULE_SETTING_LAUNCH_OS_PRESET]: LAUNCH_OS_UBUNTU_24_04_MINIMAL,
      },
    }),
  };

  const makeMockHandlers = () => ({
    ...realCryptoHandlers(),
    'runtime.now': () => ({ unixMs: Date.UTC(2026, 11, 25, 18, 0, 0) }),
    'runtime.sleep': () => ({ sleptMs: 0 }),
    'runtime.log': () => null,
    'runtime.exportLine': (params: unknown) => {
      exportedLines.push(String((params as { line?: string }).line ?? ''));
      return null;
    },
    'runtime.patchModuleSettings': (params: unknown) => {
      const p = params as { set?: Record<string, unknown>; delete?: string[]; fillIfEmpty?: Array<Record<string, unknown>> };
      patchedSettingsCalls.push(JSON.parse(JSON.stringify(p)));
      const merged: Record<string, unknown> = {};
      for (const group of p.fillIfEmpty ?? []) {
        Object.assign(merged, group);
      }
      Object.assign(merged, p.set ?? {});
      return JSON.parse(JSON.stringify(merged));
    },
    'runtime.stateGet': (params: unknown) => {
      const key = String((params as { key?: string }).key ?? '');
      return runtimeState.has(key) ? { exists: true, value: runtimeState.get(key)! } : { exists: false, value: '' };
    },
    'runtime.stateSet': (params: unknown) => {
      const p = params as { key: string; value: string };
      runtimeState.set(p.key, p.value);
      return null;
    },
    'runtime.setRunProxy': () => null,
    'runtime.setLastProxy': () => null,
    'persistentData.get': () => JSON.parse(JSON.stringify(persistentData)),
    'persistentData.update': (params: unknown) => {
      const p = params as { set?: Record<string, unknown>; delete?: string[] };
      for (const [k, v] of Object.entries(p.set ?? {})) {
        persistentData[k] = JSON.parse(JSON.stringify(v));
      }
      for (const k of p.delete ?? []) {
        delete persistentData[k];
      }
      return JSON.parse(JSON.stringify(persistentData));
    },
    'proxy.resolveBrowser': () => {
      proxyResolveCalls += 1;
      return {
        enabled: true,
        source: 'resin',
        key: 'am-proxy-ref:sealed123',
        trustedProxy: true,
        hideGatewayDetail: true,
      };
    },
    'proxy.reportResult': () => {
      proxyReportCalls += 1;
      return null;
    },
    'proxy.releaseLease': () => {
      proxyReleaseLeaseCalls += 1;
      return null;
    },
    'proxy.releaseTask': () => null,
    'http.request': (params: unknown) => {
      const req = params as { method: string; url: string; proxy?: string; body?: string };
      httpCalls.push({ method: req.method, url: req.url, proxy: req.proxy, body: req.body });
      const u = new URL(req.url);
      if (u.pathname === '/20160918/availabilityDomains') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify([{ name: 'AD-1' }, { name: 'AD-2' }])).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (u.pathname === '/20160918/subnets') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(
            JSON.stringify([
              { id: 'ocid1.subnet.private', displayName: 'private-subnet', lifecycleState: 'AVAILABLE', prohibitPublicIpOnVnic: true },
              { id: 'ocid1.subnet.public', displayName: 'public-subnet', lifecycleState: 'AVAILABLE', prohibitPublicIpOnVnic: false },
            ]),
          ).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (u.pathname === '/20160918/images') {
        // Simulate ARM OCI behavior: exact operatingSystemVersion="24.04 Minimal" returns empty,
        // relaxed query returns aarch64 Minimal + standard images.
        if (u.searchParams.get('operatingSystemVersion') === '24.04 Minimal') {
          return {
            status: 200,
            headers: {},
            bodyBase64: Buffer.from('[]').toString('base64'),
            finalUrl: req.url,
          };
        }
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(
            JSON.stringify([
              { id: 'ocid1.image.std', displayName: 'Canonical-Ubuntu-24.04-aarch64-2026', operatingSystem: 'Canonical Ubuntu', operatingSystemVersion: '24.04', lifecycleState: 'AVAILABLE' },
              { id: 'ocid1.image.min', displayName: 'Canonical-Ubuntu-24.04-Minimal-aarch64-2026', operatingSystem: 'Canonical Ubuntu', operatingSystemVersion: '24.04 Minimal aarch64', lifecycleState: 'AVAILABLE' },
            ]),
          ).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (u.pathname === '/20160918/instances' && req.method === 'POST') {
        launchAttempt += 1;
        if (launchAttempt <= 2) {
          return {
            status: 500,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity.' })).toString('base64'),
            finalUrl: req.url,
          };
        }
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(
            JSON.stringify({
              id: 'ocid1.instance.oc1..inst001',
              displayName: 'oracle-arm-2c12g',
              availabilityDomain: 'AD-1',
              shape: OCI_SHAPE_ARM_FREE,
              lifecycleState: 'PROVISIONING',
            }),
          ).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (u.pathname === '/20160918/vnicAttachments') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify([{ vnicId: 'ocid1.vnic.1', lifecycleState: 'ATTACHED' }])).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (u.pathname === '/20160918/vnics/ocid1.vnic.1') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify({ publicIp: '129.146.10.20' })).toString('base64'),
          finalUrl: req.url,
        };
      }
      throw new Error(`unexpected http request: ${req.method} ${req.url}`);
    },
  });

  await withMockAm(makeMockHandlers(), () => {
    // --- Run 1: Discover & cache resources, fail on Out of host capacity across both ADs ---
    const r1Init = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
    assert.equal(r1Init?.status, 'complete');

    const r1Proxy = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
    assert.equal(r1Proxy?.status, 'complete');
    assert.equal(proxyResolveCalls, 1);

    const r1Discover = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
    assert.equal(r1Discover?.status, 'complete');
    assert.ok(persistentData[PERSISTENT_KEY_CACHED_RESOURCES]);
    const cached = persistentData[PERSISTENT_KEY_CACHED_RESOURCES] as { subnetId: string; imageId: string; availabilityDomains: string[] };
    assert.equal(cached.subnetId, 'ocid1.subnet.public');
    assert.equal(cached.imageId, 'ocid1.image.min');
    assert.deepEqual(cached.availabilityDomains, ['AD-1', 'AD-2']);
    assert.equal(patchedSettingsCalls.length, 0, 'discovery alone must NOT backfill task settings');

    const r1Create = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(r1Create?.status, 'failed');
    assert.equal(r1Create?.resultCode, 'failure');
    assert.match(r1Create?.resultMessage ?? '', /Out of host capacity/);
    assert.equal(httpCalls.every((c) => c.proxy === 'am-proxy-ref:sealed123'), true);
    assert.equal(patchedSettingsCalls.length, 0, 'failed launch must NOT backfill task settings');

    const r1Complete = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE });
    assert.equal(r1Complete?.resultCode, 'failure');
    assert.equal(proxyReleaseLeaseCalls, 1);
    assert.equal(proxyReportCalls, 1);
    assert.equal(persistentData[PERSISTENT_KEY_LAUNCHED_INSTANCE], undefined);

    // --- Run 2: Reuse cached resources (zero AD/Subnet/Image requests!) and launch successfully ---
    httpCalls.length = 0;
    const r2Init = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
    assert.equal(r2Init?.status, 'complete');
    oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
    const r2Discover = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
    assert.equal(r2Discover?.status, 'complete');
    assert.equal(httpCalls.length, 0, 'cached resources must avoid any discovery HTTP calls');

    const r2Create = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(r2Create?.status, 'complete');
    assert.equal(r2Create?.resultCode, 'success');
    const postCall = httpCalls.find((c) => c.method === 'POST' && c.url.endsWith('/20160918/instances'));
    assert.ok(postCall?.body);
    const launchBody = JSON.parse(postCall.body) as Record<string, unknown>;
    assert.equal(launchBody.shape, OCI_SHAPE_ARM_FREE);
    assert.deepEqual(launchBody.shapeConfig, { ocpus: 2, memoryInGBs: 12 });
    assert.equal((launchBody.sourceDetails as Record<string, unknown>).bootVolumeSizeInGBs, 60);
    assert.match(String((launchBody.metadata as Record<string, unknown>).ssh_authorized_keys), /^ssh-ed25519 /);

    const launchedRecord = (persistentData as Record<string, unknown>)[
      PERSISTENT_KEY_LAUNCHED_INSTANCE
    ] as Record<string, unknown>;
    assert.equal(launchedRecord.launched, true);
    assert.equal(launchedRecord.instanceId, 'ocid1.instance.oc1..inst001');
    assert.equal(launchedRecord.publicIp, '129.146.10.20');
    assert.match(String(launchedRecord.sshPrivateKey), /^-----BEGIN OPENSSH PRIVATE KEY-----/);
    assert.ok(exportedLines.some((line) => line.includes('ocid1.instance.oc1..inst001') && line.includes('129.146.10.20')));
    assert.ok(exportedLines.some((line) => line.includes('BEGIN OPENSSH PRIVATE KEY')));
    // Launch success MUST backfill auto-discovered resources + auto-generated SSH keypair via fillIfEmpty groups
    assert.equal(patchedSettingsCalls.length, 1);
    const groups = patchedSettingsCalls[0].fillIfEmpty ?? [];
    assert.equal(groups.length, 4);
    assert.deepEqual(groups[0], { [MODULE_SETTING_LAUNCH_AD]: 'AD-1' });
    assert.deepEqual(groups[1], { [MODULE_SETTING_LAUNCH_SUBNET_ID]: 'ocid1.subnet.public' });
    assert.deepEqual(groups[2], { [MODULE_SETTING_LAUNCH_IMAGE_ID]: 'ocid1.image.min' });
    assert.deepEqual(groups[3], {
      [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: launchedRecord.sshPublicKey,
      [MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY]: launchedRecord.sshPrivateKey,
    });
    assert.equal(launchedRecord.pendingPublicIpLookup, undefined);
    assert.equal(launchedRecord.pendingPatchSources, undefined);
    assert.equal(launchedRecord.tenancy, undefined);
    assert.equal(launchedRecord.compartmentId, undefined);

    const r2Complete = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE });
    assert.equal(r2Complete?.resultCode, 'success');

    // --- Run 3: Local persistent record short-circuits with ZERO proxy & ZERO remote HTTP calls,
    // and re-exports launched instance summary + auto-generated SSH private key ---
    httpCalls.length = 0;
    exportedLines.length = 0;
    const prevProxyCalls = proxyResolveCalls;
    const r3Init = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
    assert.equal(r3Init?.status, 'complete');
    assert.equal(r3Init?.signal, SIGNAL_ALREADY_LAUNCHED);
    assert.equal(r3Init?.resultCode, RESULT_CODE_ALREADY_LAUNCHED);
    assert.ok(exportedLines.some((line) => line.includes('ocid1.instance.oc1..inst001') && line.includes('129.146.10.20')));
    assert.ok(exportedLines.some((line) => line.includes('BEGIN OPENSSH PRIVATE KEY')));
    assert.equal(patchedSettingsCalls.length, 1, 'already_launched skip must not re-patch settings');
    const r3Complete = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE });
    assert.equal(r3Complete?.resultCode, RESULT_CODE_ALREADY_LAUNCHED);
    assert.equal(proxyResolveCalls, prevProxyCalls);
    assert.equal(httpCalls.length, 0);

    // --- Reset task state clears both launched record and resource cache ---
    oraclePlugin.resetTaskState?.({ task: taskPayload });
    assert.equal(persistentData[PERSISTENT_KEY_LAUNCHED_INSTANCE], undefined);
    assert.equal(persistentData[PERSISTENT_KEY_CACHED_RESOURCES], undefined);
  });
});

test('AMD free shape omits shapeConfig, stale cached subnet 404 refreshes once in-place, and unchanged 404 respects anti-loop cooldown', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const runtimeState = new Map<string, string>();
  let persistentData: Record<string, unknown> = {};
  let capturedLaunchBody: Record<string, unknown> | null = null;
  let currentSubnet = 'ocid1.subnet.old';
  let subnetQueryCalls = 0;
  let launchPostCalls = 0;
  let nowMs = Date.UTC(2026, 11, 25, 18, 0, 0);
  const amdPatches: Array<Record<string, unknown>> = [];

  const taskPayload = {
    id: 'task_amd',
    parentTaskId: 'task_amd',
    executionId: 'task_amd/run/1',
    runWorkerId: 'task_amd/run/1',
    moduleId: MODULE_ORACLE,
    config: normalizeConfig({
      runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
      proxy: { source: 'none', rotationInterval: 1 },
      module: {
        [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
        [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
        [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
        [MODULE_SETTING_OCI_REGION]: 'us-phoenix-1',
        [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
        [MODULE_SETTING_LAUNCH_SHAPE_TYPE]: LAUNCH_SHAPE_TYPE_AMD,
        [MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB]: 100,
        [MODULE_SETTING_LAUNCH_OS_PRESET]: LAUNCH_OS_UBUNTU_24_04,
      },
    }),
  };

  await withMockAm(
    {
      ...realCryptoHandlers(),
      'runtime.now': () => ({ unixMs: nowMs }),
      'runtime.sleep': () => ({ sleptMs: 0 }),
      'runtime.log': () => null,
      'runtime.exportLine': () => null,
      'runtime.patchModuleSettings': (params: unknown) => {
        const p = params as { set?: Record<string, unknown>; fillIfEmpty?: Array<Record<string, unknown>> };
        const merged: Record<string, unknown> = {};
        for (const group of p.fillIfEmpty ?? []) {
          Object.assign(merged, group);
        }
        Object.assign(merged, p.set ?? {});
        amdPatches.push(JSON.parse(JSON.stringify(merged)));
        return merged;
      },
      'runtime.stateGet': (params: unknown) => {
        const key = String((params as { key?: string }).key ?? '');
        return runtimeState.has(key) ? { exists: true, value: runtimeState.get(key)! } : { exists: false, value: '' };
      },
      'runtime.stateSet': (params: unknown) => {
        const p = params as { key: string; value: string };
        runtimeState.set(p.key, p.value);
        return null;
      },
      'persistentData.get': () => JSON.parse(JSON.stringify(persistentData)),
      'persistentData.update': (params: unknown) => {
        const p = params as { set?: Record<string, unknown>; delete?: string[] };
        for (const [k, v] of Object.entries(p.set ?? {})) persistentData[k] = JSON.parse(JSON.stringify(v));
        for (const k of p.delete ?? []) delete persistentData[k];
        return JSON.parse(JSON.stringify(persistentData));
      },
      'http.request': (params: unknown) => {
        const req = params as { method: string; url: string; body?: string };
        const u = new URL(req.url);
        if (u.pathname === '/20160918/availabilityDomains') {
          return { status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify([{ name: 'PHX-AD-1' }])).toString('base64'), finalUrl: req.url };
        }
        if (u.pathname === '/20160918/subnets') {
          subnetQueryCalls += 1;
          return { status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify([{ id: currentSubnet, lifecycleState: 'AVAILABLE', prohibitPublicIpOnVnic: false }])).toString('base64'), finalUrl: req.url };
        }
        if (u.pathname === '/20160918/images') {
          return { status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify([{ id: 'ocid1.image.x86', displayName: 'Ubuntu-24.04-x86_64', operatingSystem: 'Canonical Ubuntu', operatingSystemVersion: '24.04', lifecycleState: 'AVAILABLE' }])).toString('base64'), finalUrl: req.url };
        }
        if (u.pathname === '/20160918/instances') {
          launchPostCalls += 1;
          capturedLaunchBody = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
          const usedSubnet = (capturedLaunchBody.createVnicDetails as Record<string, unknown>)?.subnetId;
          if (usedSubnet === 'ocid1.subnet.old') {
            return { status: 404, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'NotAuthorizedOrNotFound', message: 'Subnet not found' })).toString('base64'), finalUrl: req.url };
          }
          if (usedSubnet === 'ocid1.subnet.broken') {
            return { status: 400, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'InvalidParameter', message: 'Subnet is invalid' })).toString('base64'), finalUrl: req.url };
          }
          return { status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ id: 'ocid1.instance.amd1', availabilityDomain: 'PHX-AD-1', shape: OCI_SHAPE_AMD_FREE })).toString('base64'), finalUrl: req.url };
        }
        if (u.pathname === '/20160918/vnicAttachments') {
          return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
        }
        throw new Error(`unexpected: ${req.url}`);
      },
    },
    () => {
      // Run 1: Discover and cache ocid1.subnet.broken -> fails with 400 InvalidParameter (freshly discovered -> records cooldown, does NOT re-query in-place)
      currentSubnet = 'ocid1.subnet.broken';
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
      assert.equal(subnetQueryCalls, 1);
      const run1Fail = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(run1Fail?.status, 'failed');
      assert.equal(subnetQueryCalls, 1, 'fresh discovery must not immediately re-query in a loop');
      assert.equal(amdPatches.length, 0);

      // Run 2 (1 minute later, still inside 10-minute cooldown): reuses cache and refuses to spam discovery APIs
      nowMs += 60 * 1000;
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
      const run2Fail = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(run2Fail?.status, 'failed');
      assert.match(run2Fail?.resultMessage ?? '', /冷却期内跳过重复探测/);
      assert.equal(subnetQueryCalls, 1, 'cooldown must block repeated discovery spam');
      assert.equal(amdPatches.length, 0);

      // Run 3 (after cooldown expires, but resource is STILL unchanged): re-discovers ONCE, sees unchanged, stops without duplicate POST
      nowMs += 11 * 60 * 1000;
      const postsBeforeRun3 = launchPostCalls;
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
      const run3Fail = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(run3Fail?.status, 'failed');
      assert.match(run3Fail?.resultMessage ?? '', /结果与缓存一致/);
      assert.equal(subnetQueryCalls, 2);
      assert.equal(launchPostCalls, postsBeforeRun3 + 1, 'unchanged resource must not issue a second POST /instances');

      // Run 4 (after cooldown expires, stale cached ocid1.subnet.old was replaced by ocid1.subnet.new):
      // hits 404 -> refreshes ONCE in-place -> detects new subnet -> retries ONCE -> succeeds & backfills NEW subnet!
      (persistentData[PERSISTENT_KEY_CACHED_RESOURCES] as Record<string, unknown>).subnetId = 'ocid1.subnet.old';
      currentSubnet = 'ocid1.subnet.new';
      nowMs += 11 * 60 * 1000;
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
      const ok = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(ok?.status, 'complete');
      assert.equal(subnetQueryCalls, 3);
      assert.equal(capturedLaunchBody?.shape, OCI_SHAPE_AMD_FREE);
      assert.equal(capturedLaunchBody?.shapeConfig, undefined);
      assert.equal((capturedLaunchBody?.sourceDetails as Record<string, unknown>)?.bootVolumeSizeInGBs, 100);
      assert.ok(persistentData[PERSISTENT_KEY_LAUNCHED_INSTANCE]);
      assert.equal(amdPatches.length, 1);
      assert.equal(amdPatches[0][MODULE_SETTING_LAUNCH_AD], 'PHX-AD-1');
      assert.equal(amdPatches[0][MODULE_SETTING_LAUNCH_SUBNET_ID], 'ocid1.subnet.new');
    },
  );
});

test('launch success skips patchModuleSettings when all resource overrides and SSH public key were manually provided', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const runtimeState = new Map<string, string>();
  let persistentData: Record<string, unknown> = {};
  let patchCalls = 0;

  const taskPayload = {
    id: 'task_manual',
    parentTaskId: 'task_manual',
    executionId: 'task_manual/run/1',
    runWorkerId: 'task_manual/run/1',
    moduleId: MODULE_ORACLE,
    config: normalizeConfig({
      runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
      proxy: { source: 'none', rotationInterval: 1 },
      module: {
        [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
        [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
        [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
        [MODULE_SETTING_OCI_REGION]: 'us-sanjose-1',
        [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
        [MODULE_SETTING_LAUNCH_SHAPE_TYPE]: LAUNCH_SHAPE_TYPE_ARM,
        [MODULE_SETTING_LAUNCH_AD]: 'MANUAL-AD-1',
        [MODULE_SETTING_LAUNCH_SUBNET_ID]: 'ocid1.subnet.manual',
        [MODULE_SETTING_LAUNCH_IMAGE_ID]: 'ocid1.image.manual',
        [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIManualTestKey user@host',
      },
    }),
  };

  await withMockAm(
    {
      ...realCryptoHandlers(),
      'runtime.now': () => ({ unixMs: Date.UTC(2026, 11, 25, 18, 0, 0) }),
      'runtime.sleep': () => ({ sleptMs: 0 }),
      'runtime.log': () => null,
      'runtime.exportLine': () => null,
      'runtime.patchModuleSettings': () => {
        patchCalls += 1;
        return {};
      },
      'runtime.stateGet': (params: unknown) => {
        const key = String((params as { key?: string }).key ?? '');
        return runtimeState.has(key) ? { exists: true, value: runtimeState.get(key)! } : { exists: false, value: '' };
      },
      'runtime.stateSet': (params: unknown) => {
        const p = params as { key: string; value: string };
        runtimeState.set(p.key, p.value);
        return null;
      },
      'persistentData.get': () => JSON.parse(JSON.stringify(persistentData)),
      'persistentData.update': (params: unknown) => {
        const p = params as { set?: Record<string, unknown>; delete?: string[] };
        for (const [k, v] of Object.entries(p.set ?? {})) persistentData[k] = JSON.parse(JSON.stringify(v));
        for (const k of p.delete ?? []) delete persistentData[k];
        return JSON.parse(JSON.stringify(persistentData));
      },
      'http.request': (params: unknown) => {
        const req = params as { method: string; url: string };
        const u = new URL(req.url);
        if (u.pathname === '/20160918/instances') {
          return {
            status: 200,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify({ id: 'ocid1.instance.manual', availabilityDomain: 'MANUAL-AD-1', shape: OCI_SHAPE_ARM_FREE })).toString('base64'),
            finalUrl: req.url,
          };
        }
        if (u.pathname === '/20160918/vnicAttachments') {
          return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
        }
        throw new Error(`unexpected: ${req.url}`);
      },
    },
    () => {
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
      oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
      const ok = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(ok?.status, 'complete');
      assert.equal(patchCalls, 0, 'manual overrides must not trigger patchModuleSettings');
    },
  );
});

test('multi-AD anti-burst settings schema, defaults, normalization, and validation', () => {
  const { privateKeyPem } = makeTestRsaPem();
  const described = oraclePlugin.describe();
  const launchWf = (described.workflows ?? []).find((w) => w.id === WORKFLOW_LAUNCH_INSTANCE);
  assert.ok(launchWf);
  const sections = (launchWf.settingsSchema ?? []) as Array<{
    id: string;
    items: Array<{ key: string; controlType: string; visibility?: unknown }>;
  }>;
  const specSection = sections.find((s) => s.id === 'oracle_instance_spec');
  assert.ok(specSection);

  const toggleItem = specSection.items.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED}`);
  const minItem = specSection.items.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS}`);
  const maxItem = specSection.items.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS}`);
  assert.equal(toggleItem?.controlType, 'switch');
  assert.equal(minItem?.controlType, 'number');
  assert.equal(maxItem?.controlType, 'number');
  assert.deepEqual(minItem?.visibility, {
    all: [{ key: `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED}`, op: 'in', values: ['true'] }],
  });
  assert.deepEqual(maxItem?.visibility, minItem?.visibility);

  const defaults = normalizeConfig({ runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE } });
  assert.equal(defaults.module[MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED], false);
  assert.equal(defaults.module[MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS], 3);
  assert.equal(defaults.module[MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS], 5);

  const normalizedOn = normalizeConfig({
    runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
    module: {
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: 'true',
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: '2.5',
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: '6',
    },
  });
  assert.equal(normalizedOn.module[MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED], true);
  assert.equal(normalizedOn.module[MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS], 2.5);
  assert.equal(normalizedOn.module[MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS], 6);

  const makeTask = (modOverrides: Record<string, unknown>) => ({
    config: {
      runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
      module: {
        ...defaults.module,
        [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
        [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
        [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
        [MODULE_SETTING_OCI_REGION]: 'us-phoenix-1',
        [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
        ...modOverrides,
      },
    },
  });

  // Valid when enabled (including min === max and decimals)
  const okInput = validateLaunchInput(
    makeTask({
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: true,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: 3,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 5,
    }),
  );
  assert.equal(okInput.multiAdDelayEnabled, true);
  assert.equal(okInput.multiAdDelayMinSeconds, 3);
  assert.equal(okInput.multiAdDelayMaxSeconds, 5);

  const fixedInput = validateLaunchInput(
    makeTask({
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: true,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: 4,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 4,
    }),
  );
  assert.equal(fixedInput.multiAdDelayMinSeconds, 4);

  // Invalid bounds rejected when enabled
  assert.throws(
    () =>
      validateLaunchInput(
        makeTask({
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: true,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: -1,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 5,
        }),
      ),
    /最小间隔秒数/,
  );
  assert.throws(
    () =>
      validateLaunchInput(
        makeTask({
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: true,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: 0,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 0,
        }),
      ),
    /最大间隔秒数/,
  );
  assert.throws(
    () =>
      validateLaunchInput(
        makeTask({
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: true,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: 6,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 3,
        }),
      ),
    /不能小于最小间隔秒数/,
  );
  assert.throws(
    () =>
      validateLaunchInput(
        makeTask({
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: true,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: 1,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 301,
        }),
      ),
    /不超过 300/,
  );

  // Disabled switch skips min/max range errors
  const disabledInput = validateLaunchInput(
    makeTask({
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: false,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: 10,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 2,
    }),
  );
  assert.equal(disabledInput.multiAdDelayEnabled, false);
});

test('multi-AD anti-burst auto-detects multi-AD regions and sleeps random [min, max] seconds between ADs', async () => {
  const { privateKeyPem } = makeTestRsaPem();

  async function runScenario(opts: {
    ads: string[];
    enabled: boolean;
    minSeconds?: number;
    maxSeconds?: number;
    succeedOnAdIndex?: number; // -1 = all fail with Out of host capacity
    abort401OnFirst?: boolean;
  }) {
    const runtimeState = new Map<string, string>();
    const persistentData: Record<string, unknown> = {};
    const sleeps: number[] = [];
    const logs: string[] = [];
    let postIndex = 0;

    const taskPayload = {
      id: 'task_phx',
      parentTaskId: 'task_phx',
      executionId: 'task_phx/run/1',
      runWorkerId: 'task_phx/run/1',
      moduleId: MODULE_ORACLE,
      config: normalizeConfig({
        runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
        proxy: { source: 'none', rotationInterval: 1 },
        module: {
          [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
          [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
          [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
          [MODULE_SETTING_OCI_REGION]: 'us-phoenix-1',
          [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
          [MODULE_SETTING_LAUNCH_SHAPE_TYPE]: LAUNCH_SHAPE_TYPE_ARM,
          [MODULE_SETTING_LAUNCH_SUBNET_ID]: 'ocid1.subnet.1',
          [MODULE_SETTING_LAUNCH_IMAGE_ID]: 'ocid1.image.1',
          [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIManualTestKey user@host',
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: opts.enabled,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: opts.minSeconds ?? 3,
          [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: opts.maxSeconds ?? 5,
        },
      }),
    };

    let outcome: ReturnType<NonNullable<typeof oraclePlugin.executeNode>> | undefined;
    await withMockAm(
      {
        ...realCryptoHandlers(),
        'runtime.now': () => ({ unixMs: Date.UTC(2026, 11, 25, 20, 0, 0) }),
        'runtime.sleep': (params: unknown) => {
          const ms = Number((params as { ms?: number }).ms ?? 0);
          sleeps.push(ms);
          return { sleptMs: ms };
        },
        'runtime.log': (params: unknown) => {
          logs.push(String((params as { message?: string }).message ?? ''));
          return null;
        },
        'runtime.exportLine': () => null,
        'runtime.patchModuleSettings': () => ({}),
        'runtime.stateGet': (params: unknown) => {
          const key = String((params as { key?: string }).key ?? '');
          return runtimeState.has(key) ? { exists: true, value: runtimeState.get(key)! } : { exists: false, value: '' };
        },
        'runtime.stateSet': (params: unknown) => {
          const p = params as { key: string; value: string };
          runtimeState.set(p.key, p.value);
          return null;
        },
        'persistentData.get': () => JSON.parse(JSON.stringify(persistentData)),
        'persistentData.update': (params: unknown) => {
          const p = params as { set?: Record<string, unknown>; delete?: string[] };
          for (const [k, v] of Object.entries(p.set ?? {})) persistentData[k] = JSON.parse(JSON.stringify(v));
          for (const k of p.delete ?? []) delete persistentData[k];
          return JSON.parse(JSON.stringify(persistentData));
        },
        'http.request': (params: unknown) => {
          const req = params as { method: string; url: string };
          const u = new URL(req.url);
          if (u.pathname === '/20160918/availabilityDomains') {
            return {
              status: 200,
              headers: {},
              bodyBase64: Buffer.from(JSON.stringify(opts.ads.map((name) => ({ name })))).toString('base64'),
              finalUrl: req.url,
            };
          }
          if (u.pathname === '/20160918/instances') {
            const idx = postIndex;
            postIndex += 1;
            if (opts.abort401OnFirst && idx === 0) {
              return {
                status: 401,
                headers: {},
                bodyBase64: Buffer.from(JSON.stringify({ code: 'NotAuthenticated', message: 'bad key' })).toString('base64'),
                finalUrl: req.url,
              };
            }
            if (opts.succeedOnAdIndex === idx) {
              return {
                status: 200,
                headers: {},
                bodyBase64: Buffer.from(
                  JSON.stringify({ id: `ocid1.instance.ad${idx + 1}`, availabilityDomain: opts.ads[idx], shape: OCI_SHAPE_ARM_FREE }),
                ).toString('base64'),
                finalUrl: req.url,
              };
            }
            return {
              status: 500,
              headers: {},
              bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity' })).toString('base64'),
              finalUrl: req.url,
            };
          }
          if (u.pathname === '/20160918/vnicAttachments') {
            return {
              status: 200,
              headers: {},
              bodyBase64: Buffer.from(JSON.stringify([{ vnicId: 'ocid1.vnic.1' }])).toString('base64'),
              finalUrl: req.url,
            };
          }
          if (u.pathname === '/20160918/vnics/ocid1.vnic.1') {
            return {
              status: 200,
              headers: {},
              bodyBase64: Buffer.from(JSON.stringify({ publicIp: '129.146.1.1' })).toString('base64'),
              finalUrl: req.url,
            };
          }
          throw new Error(`unexpected: ${req.url}`);
        },
      },
      () => {
        oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
        oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY });
        oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES });
        outcome = oraclePlugin.executeNode?.({ task: taskPayload, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      },
    );
    return { outcome, sleeps, logs, postIndex };
  }

  // 1. Multi-AD (3 ADs) + enabled (3-5s) + all 3 out of capacity => exactly 2 sleeps in [3000, 5000]
  const allFail = await runScenario({ ads: ['PHX-AD-1', 'PHX-AD-2', 'PHX-AD-3'], enabled: true, minSeconds: 3, maxSeconds: 5, succeedOnAdIndex: -1 });
  assert.equal(allFail.outcome?.status, 'failed');
  assert.equal(allFail.postIndex, 3);
  assert.equal(allFail.sleeps.length, 2, 'must sleep only between AD-1->AD-2 and AD-2->AD-3');
  for (const ms of allFail.sleeps) {
    assert.ok(ms >= 3000 && ms <= 5000, `sleep ${ms}ms out of [3000, 5000]`);
  }
  assert.ok(allFail.logs.some((line) => line.includes('检测到多可用区（共 3 个 AD）')));

  // 2. Multi-AD (3 ADs) + enabled + succeeds on AD-2 => 1 sleep (between AD-1 and AD-2), stops before AD-3
  const ad2Ok = await runScenario({ ads: ['PHX-AD-1', 'PHX-AD-2', 'PHX-AD-3'], enabled: true, minSeconds: 3, maxSeconds: 5, succeedOnAdIndex: 1 });
  assert.equal(ad2Ok.outcome?.status, 'complete');
  assert.equal(ad2Ok.postIndex, 2);
  assert.equal(ad2Ok.sleeps.length, 1);
  assert.ok(ad2Ok.sleeps[0] >= 3000 && ad2Ok.sleeps[0] <= 5000);

  // 3. Multi-AD + enabled + succeeds on AD-1 => 0 sleeps
  const ad1Ok = await runScenario({ ads: ['PHX-AD-1', 'PHX-AD-2', 'PHX-AD-3'], enabled: true, minSeconds: 3, maxSeconds: 5, succeedOnAdIndex: 0 });
  assert.equal(ad1Ok.outcome?.status, 'complete');
  assert.equal(ad1Ok.sleeps.length, 0);

  // 4. Multi-AD + enabled + 401 abort on AD-1 => 0 sleeps, immediate abort
  const authAbort = await runScenario({ ads: ['PHX-AD-1', 'PHX-AD-2', 'PHX-AD-3'], enabled: true, minSeconds: 3, maxSeconds: 5, abort401OnFirst: true });
  assert.equal(authAbort.outcome?.status, 'failed');
  assert.equal(authAbort.postIndex, 1);
  assert.equal(authAbort.sleeps.length, 0);

  // 5. Single-AD region + enabled => auto-detected single AD, 0 sleeps
  const singleAd = await runScenario({ ads: ['SJC-AD-1'], enabled: true, minSeconds: 3, maxSeconds: 5, succeedOnAdIndex: -1 });
  assert.equal(singleAd.outcome?.status, 'failed');
  assert.equal(singleAd.postIndex, 1);
  assert.equal(singleAd.sleeps.length, 0);

  // 6. Multi-AD + disabled => 0 sleeps
  const disabled = await runScenario({ ads: ['PHX-AD-1', 'PHX-AD-2', 'PHX-AD-3'], enabled: false, minSeconds: 3, maxSeconds: 5, succeedOnAdIndex: -1 });
  assert.equal(disabled.outcome?.status, 'failed');
  assert.equal(disabled.postIndex, 3);
  assert.equal(disabled.sleeps.length, 0);

  // 7. pickRandomDelayMs helper handles fixed interval
  await withMockAm({ ...realCryptoHandlers() }, () => {
    assert.equal(pickRandomDelayMs(4, 4), 4000);
    const sample = pickRandomDelayMs(3, 5);
    assert.ok(sample >= 3000 && sample <= 5000);
  });
});

function assertSameJsonFields(actual: unknown, expected: unknown, label: string): void {
  const serialize = (v: unknown): string => (v === undefined ? '__UNDEFINED__' : JSON.stringify(v));
  if (serialize(actual) === serialize(expected)) {
    return;
  }
  const diffs: string[] = [];
  const walk = (x: unknown, y: unknown, prefix: string): void => {
    if (serialize(x) === serialize(y)) return;
    if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x) && !Array.isArray(y)) {
      const xo = x as Record<string, unknown>;
      const yo = y as Record<string, unknown>;
      const keys = new Set([...Object.keys(xo), ...Object.keys(yo)]);
      for (const k of keys) {
        const hasX = Object.prototype.hasOwnProperty.call(xo, k);
        const hasY = Object.prototype.hasOwnProperty.call(yo, k);
        if (hasX !== hasY) {
          diffs.push(prefix ? `${prefix}.${k}` : k);
          continue;
        }
        walk(xo[k], yo[k], prefix ? `${prefix}.${k}` : k);
      }
      return;
    }
    diffs.push(prefix || '<root>');
  };
  walk(actual, expected, '');
  assert.fail(`${label}: differed fields=${diffs.join(',')} (count=${diffs.length})`);
}

function makeQ3Helpers(privateKeyPem: string) {
  function makeTask(moduleOverrides: Record<string, unknown> = {}, proxySource = 'none') {
    return {
      id: 'task_q3',
      parentTaskId: 'task_q3',
      executionId: 'task_q3/run/1',
      runWorkerId: 'task_q3/run/1',
      moduleId: MODULE_ORACLE,
      config: normalizeConfig({
        runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
        proxy: { source: proxySource, rotationInterval: 1 },
        module: {
          [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
          [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
          [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
          [MODULE_SETTING_OCI_REGION]: 'us-sanjose-1',
          [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
          [MODULE_SETTING_LAUNCH_SHAPE_TYPE]: LAUNCH_SHAPE_TYPE_ARM,
          [MODULE_SETTING_LAUNCH_SUBNET_ID]: 'ocid1.subnet.m',
          [MODULE_SETTING_LAUNCH_IMAGE_ID]: 'ocid1.image.m',
          [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIManualTestKey user@host',
          ...moduleOverrides,
        },
      }),
    };
  }

  const validPending = {
    intentId: 'intent_abc123',
    createdAt: Date.UTC(2026, 11, 25, 18, 0, 0),
    region: 'us-sanjose-1',
    tenancy: 'ocid1.tenancy.oc1..t1',
    compartmentId: 'ocid1.tenancy.oc1..t1',
    availabilityDomain: 'AD-1',
    displayName: 'oracle-arm-2c12g',
    shape: OCI_SHAPE_ARM_FREE,
    ocpus: 2,
    memoryInGBs: 12,
    bootVolumeSizeInGBs: 50,
    imageId: 'ocid1.image.m',
    subnetId: 'ocid1.subnet.m',
    sshUsername: 'ubuntu',
    sshPublicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIManualTestKey user@host',
    pendingPatchSources: ['availabilityDomain'],
  };

  function makeHarness(
    initialPd: Record<string, unknown> = {},
    opts?: {
      nowMs?: () => number;
      onSleep?: (ms: number) => void;
      onUpdate?: (p: { set?: Record<string, unknown>; delete?: string[] }, pd: Record<string, unknown>) => void;
      onPatch?: (p: { fillIfEmpty?: Array<Record<string, unknown>> }) => Record<string, unknown>;
      onHttp?: (req: { method: string; url: string; headers?: Record<string, string>; body?: string }, seq: number) => unknown;
    },
  ) {
    const runtimeState = new Map<string, string>();
    const pd: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(initialPd)) {
      pd[k] = v === undefined ? undefined : JSON.parse(JSON.stringify(v));
    }
    const events: string[] = [];
    const postTokens: string[] = [];
    const listUrls: string[] = [];
    const sleeps: number[] = [];
    const normalLogs: Array<{ level: string; message: string }> = [];
    const progressLogs: Array<{ level: string; message: string; kind?: string; slot?: string; overviewMessage?: string }> = [];
    const exportedLines: string[] = [];
    const patchCalls: Array<{ fillIfEmpty?: Array<Record<string, unknown>> }> = [];
    let discoverGets = 0;
    let ipGets = 0;
    let proxyResolves = 0;
    let proxyReleases = 0;
    let httpSeq = 0;

    const seedResources = (ads = ['AD-1', 'AD-2']) => {
      runtimeState.set(
        'oracle.launch.runtime.resources',
        JSON.stringify({
          fingerprint: 'fp',
          availabilityDomains: ads,
          subnetId: 'ocid1.subnet.m',
          imageId: 'ocid1.image.m',
          imageName: 'custom',
          cachedAt: Date.UTC(2026, 11, 25, 18, 0, 0),
          fromCache: true,
        }),
      );
    };

    const handlers = {
      ...realCryptoHandlers(),
      'runtime.now': () => ({ unixMs: opts?.nowMs ? opts.nowMs() : Date.UTC(2026, 11, 25, 18, 0, 0) }),
      'runtime.sleep': (params: unknown) => {
        const ms = Number((params as { ms?: number }).ms ?? 0);
        sleeps.push(ms);
        opts?.onSleep?.(ms);
        return { sleptMs: ms };
      },
      'runtime.log': (params: unknown) => {
        const p = params as { level?: string; message?: string };
        normalLogs.push({ level: String(p.level ?? ''), message: String(p.message ?? '') });
        return null;
      },
      'runtime.logEvent': (params: unknown) => {
        const p = params as { level?: string; message?: string; kind?: string; slot?: string; overviewMessage?: string };
        progressLogs.push({
          level: String(p.level ?? ''),
          message: String(p.message ?? ''),
          kind: p.kind,
          slot: p.slot,
          overviewMessage: p.overviewMessage,
        });
        return null;
      },
      'runtime.exportLine': (params: unknown) => {
        exportedLines.push(String((params as { line?: string }).line ?? ''));
        return null;
      },
      'runtime.setRunProxy': () => null,
      'runtime.setLastProxy': () => null,
      'runtime.stateGet': (params: unknown) => {
        const key = String((params as { key?: string }).key ?? '');
        return runtimeState.has(key) ? { exists: true, value: runtimeState.get(key)! } : { exists: false, value: '' };
      },
      'runtime.stateSet': (params: unknown) => {
        const p = params as { key: string; value: string };
        runtimeState.set(p.key, p.value);
        return null;
      },
      'runtime.patchModuleSettings': (params: unknown) => {
        const p = params as { fillIfEmpty?: Array<Record<string, unknown>> };
        events.push('patch');
        patchCalls.push(JSON.parse(JSON.stringify(p)));
        return opts?.onPatch ? opts.onPatch(p) : {};
      },
      'persistentData.get': () => JSON.parse(JSON.stringify(pd)),
      'persistentData.update': (params: unknown) => {
        const p = params as { set?: Record<string, unknown>; delete?: string[] };
        opts?.onUpdate?.(p, pd);
        if (p.set && PERSISTENT_KEY_LAUNCHED_INSTANCE in p.set && p.delete?.includes(PERSISTENT_KEY_PENDING_LAUNCH)) {
          events.push('commitLaunched');
        } else if (p.set && PERSISTENT_KEY_PENDING_LAUNCH in p.set) {
          events.push('persistPending');
        } else if (p.delete?.includes(PERSISTENT_KEY_PENDING_LAUNCH)) {
          events.push('deletePending');
        } else if (p.set && PERSISTENT_KEY_LAUNCHED_INSTANCE in p.set) {
          events.push('updateLaunched');
        }
        for (const [k, v] of Object.entries(p.set ?? {})) pd[k] = JSON.parse(JSON.stringify(v));
        for (const k of p.delete ?? []) delete pd[k];
        return JSON.parse(JSON.stringify(pd));
      },
      'proxy.resolveBrowser': () => {
        events.push('proxyResolve');
        proxyResolves += 1;
        return { enabled: true, source: 'resin', key: 'am-proxy-ref:q3', trustedProxy: true, hideGatewayDetail: true };
      },
      'proxy.reportResult': () => null,
      'proxy.releaseLease': () => {
        events.push('proxyRelease');
        proxyReleases += 1;
        return null;
      },
      'proxy.releaseTask': () => null,
      'http.request': (params: unknown) => {
        const req = params as { method: string; url: string; headers?: Record<string, string>; body?: string };
        const seq = httpSeq++;
        const u = new URL(req.url);
        if (req.method === 'POST' && u.pathname === '/20160918/instances') {
          events.push('post');
          const persisted = pd[PERSISTENT_KEY_PENDING_LAUNCH] as { intentId?: string } | undefined;
          assert.ok(persisted && typeof persisted.intentId === 'string' && persisted.intentId !== '', 'pending intent must be persisted before POST');
          const parsedBody = JSON.parse(req.body ?? '{}') as { freeformTags?: Record<string, string> };
          const headerToken = req.headers?.['opc-retry-token'] ?? '';
          const tagToken = parsedBody.freeformTags?.autoManagerLaunchIntent ?? '';
          assert.equal(headerToken, persisted.intentId, 'opc-retry-token must match persisted intentId');
          assert.equal(tagToken, persisted.intentId, 'intent tag must match persisted intentId');
          postTokens.push(headerToken);
        } else if (req.method === 'GET' && u.pathname === '/20160918/instances') {
          events.push('listGet');
          listUrls.push(req.url);
        } else if (req.method === 'GET' && (u.pathname === '/20160918/vnicAttachments' || u.pathname.startsWith('/20160918/vnics/'))) {
          events.push('ipGet');
          ipGets += 1;
        } else if (req.method === 'GET') {
          events.push('discoverGet');
          discoverGets += 1;
        }
        if (opts?.onHttp) return opts.onHttp(req, seq);
        throw new Error(`unexpected http: ${req.method} ${u.pathname}`);
      },
    };
    return {
      handlers,
      pd,
      runtimeState,
      events,
      postTokens,
      listUrls,
      sleeps,
      normalLogs,
      progressLogs,
      exportedLines,
      patchCalls,
      seedResources,
      counts: () => ({ discoverGets, ipGets, proxyResolves, proxyReleases, posts: postTokens.length, lists: listUrls.length }),
    };
  }

  return { makeTask, validPending, makeHarness };
}

test('Q3 pre-persist intent failure aborts with zero POST across repeated retries', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, makeHarness } = makeQ3Helpers(privateKeyPem);
  const h = makeHarness({ 'other.key': 'keep' }, {
    onUpdate: (p) => {
      if (p.set && PERSISTENT_KEY_PENDING_LAUNCH in p.set) throw new Error('disk full');
    },
  });
  h.seedResources(['AD-1', 'AD-2']);
  const before = JSON.parse(JSON.stringify(h.pd));
  await withMockAm(h.handlers, () => {
    const out1 = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(out1?.status, 'failed');
    assert.match(out1?.resultMessage ?? '', /disk full/);
    const out2 = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(out2?.status, 'failed');
    assert.match(out2?.resultMessage ?? '', /disk full/);
  });
  assert.equal(h.counts().posts, 0);
  assert.equal(h.counts().discoverGets, 0);
  assertSameJsonFields(h.pd, before, 'pre-persist pd unchanged');
});

test('Q3 unknown outcomes and commit failures preserve pending snapshot with single POST and zero POST on re-entry', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, makeHarness } = makeQ3Helpers(privateKeyPem);

  const cases: Array<{
    name: string;
    onHttp: (r: { url: string }) => unknown;
    blockDelete?: boolean;
    blockCommit?: boolean;
  }> = [
    { name: 'transport drop', onHttp: () => { throw new Error('connection reset'); } },
    { name: '2xx missing id', onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from('{}').toString('base64'), finalUrl: r.url }) },
    { name: '2xx invalid json', onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from('not-json').toString('base64'), finalUrl: r.url }) },
    { name: 'unknown 5xx', onHttp: (r) => ({ status: 503, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'ServiceUnavailable', message: 'busy' })).toString('base64'), finalUrl: r.url }) },
    { name: 'unstructured 400', onHttp: (r) => ({ status: 400, headers: {}, bodyBase64: Buffer.from('Bad Request').toString('base64'), finalUrl: r.url }) },
    { name: 'unstructured 404', onHttp: (r) => ({ status: 404, headers: {}, bodyBase64: Buffer.from('Not Found').toString('base64'), finalUrl: r.url }) },
    { name: 'unstructured 429', onHttp: (r) => ({ status: 429, headers: {}, bodyBase64: Buffer.from('Too Many Requests').toString('base64'), finalUrl: r.url }) },
    { name: 'non-exact capacity 500', onHttp: (r) => ({ status: 500, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity extra' })).toString('base64'), finalUrl: r.url }) },
    {
      name: 'definite rejection delete pending failure',
      blockDelete: true,
      onHttp: (r) => ({ status: 500, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity.' })).toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'valid id but atomic commit failure',
      blockCommit: true,
      onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ id: 'ocid1.inst.x', availabilityDomain: 'AD-1' })).toString('base64'), finalUrl: r.url }),
    },
  ];

  for (const tc of cases) {
    let savedPending: unknown;
    const h = makeHarness({}, {
      onUpdate: (p) => {
        if (p.set && PERSISTENT_KEY_PENDING_LAUNCH in p.set) {
          savedPending = JSON.parse(JSON.stringify(p.set[PERSISTENT_KEY_PENDING_LAUNCH]));
        }
        if (tc.blockDelete && p.delete?.includes(PERSISTENT_KEY_PENDING_LAUNCH) && !(p.set && PERSISTENT_KEY_LAUNCHED_INSTANCE in p.set)) {
          throw new Error('delete pending failed');
        }
        if (tc.blockCommit && p.set && PERSISTENT_KEY_LAUNCHED_INSTANCE in p.set) {
          throw new Error('commit launched failed');
        }
      },
      onHttp: (req) => {
        if (req.method === 'POST') return tc.onHttp(req);
        return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
      },
    });
    h.seedResources(['AD-1', 'AD-2']);
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed', tc.name);
      assert.equal(h.counts().posts, 1, `${tc.name}: single POST`);
      assert.equal(h.counts().discoverGets, 0, `${tc.name}: zero refresh`);
      assertSameJsonFields(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], savedPending, `${tc.name}: pending unchanged`);

      const reOut = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(reOut?.status, 'failed', `${tc.name}: re-entry fails`);
      assert.equal(h.counts().posts, 1, `${tc.name}: zero new POST on re-entry`);
      assert.equal(h.counts().discoverGets, 0, `${tc.name}: zero refresh on re-entry`);
      assertSameJsonFields(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], savedPending, `${tc.name}: pending preserved on re-entry`);
    });
  }

  // Definite rejection clears pending and rotates intentId for next AD
  {
    const h = makeHarness({}, {
      onHttp: (req) => ({
        status: 500,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity.' })).toString('base64'),
        finalUrl: req.url,
      }),
    });
    h.seedResources(['AD-1', 'AD-2']);
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed');
    });
    assert.equal(h.postTokens.length, 2);
    assert.notEqual(h.postTokens[0], h.postTokens[1]);
    assert.equal(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], undefined);
  }
});

test('Q3 malformed pending, source mismatch, and reconcile anomalies preserve pending with zero POST across two runs', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, validPending, makeHarness } = makeQ3Helpers(privateKeyPem);

  const cases: Array<{
    name: string;
    initialPending: unknown;
    moduleOverrides?: Record<string, unknown>;
    errorPattern: RegExp;
    onHttp?: (req: { url: string }) => unknown;
    node?: 'init' | 'create';
  }> = [
    { name: 'malformed empty intentId', initialPending: { intentId: '' }, errorPattern: /损坏|缺失关键字段/, node: 'init' },
    { name: 'malformed null pending', initialPending: null, errorPattern: /损坏|缺失关键字段|MALFORMED/, node: 'init' },
    {
      name: 'malformed pending sshKeyPair missing private key',
      initialPending: { ...validPending, pendingPatchSources: ['sshKeyPair'] },
      errorPattern: /损坏|缺失关键字段|sshPrivateKey/,
      node: 'init',
    },
    {
      name: 'malformed unknown pendingPatchSources',
      initialPending: { ...validPending, pendingPatchSources: ['bogusField'] },
      errorPattern: /损坏|缺失关键字段|未知|pendingPatchSources/,
      node: 'init',
    },
    { name: 'source mismatch region', initialPending: validPending, moduleOverrides: { [MODULE_SETTING_OCI_REGION]: 'us-phoenix-1' }, errorPattern: /不一致/ },
    { name: 'source mismatch tenancy', initialPending: validPending, moduleOverrides: { [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.other' }, errorPattern: /不一致/ },
    { name: 'source mismatch compartment', initialPending: validPending, moduleOverrides: { [MODULE_SETTING_OCI_COMPARTMENT_ID]: 'ocid1.comp.other' }, errorPattern: /不一致/ },
    {
      name: 'zero matches',
      initialPending: validPending,
      errorPattern: /未查到匹配/,
      onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'same displayName different tag',
      initialPending: validPending,
      errorPattern: /未查到匹配/,
      onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify([{ id: 'ocid1.inst.wrong', displayName: 'oracle-arm-2c12g', freeformTags: { autoManagerLaunchIntent: 'other' } }])).toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'ambiguous two matches',
      initialPending: validPending,
      errorPattern: /查到 2 个匹配/,
      onHttp: (r) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify([
          { id: 'ocid1.inst.1', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
          { id: 'ocid1.inst.2', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
        ])).toString('base64'),
        finalUrl: r.url,
      }),
    },
    {
      name: 'http error page on reconcile',
      initialPending: validPending,
      errorPattern: /500|OCI API/,
      onHttp: (r) => ({ status: 500, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'boom' })).toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'non-array bad page',
      initialPending: validPending,
      errorPattern: /不是数组/,
      onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from('{}').toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'matched tag missing valid id',
      initialPending: validPending,
      errorPattern: /实例 ID 缺失或无效/,
      onHttp: (r) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify([
          { id: '  ', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
        ])).toString('base64'),
        finalUrl: r.url,
      }),
    },
    {
      name: 'matched tag conflicting compartment',
      initialPending: validPending,
      errorPattern: /compartmentId 缺失或不一致/,
      onHttp: (r) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify([
          { id: 'ocid1.inst.1', compartmentId: 'ocid1.comp.other', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
        ])).toString('base64'),
        finalUrl: r.url,
      }),
    },
    {
      name: 'matched tag missing compartment',
      initialPending: validPending,
      errorPattern: /compartmentId 缺失或不一致/,
      onHttp: (r) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify([
          { id: 'ocid1.inst.1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
        ])).toString('base64'),
        finalUrl: r.url,
      }),
    },
    {
      name: 'matched tag conflicting AD',
      initialPending: validPending,
      errorPattern: /availabilityDomain 缺失或不一致/,
      onHttp: (r) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify([
          { id: 'ocid1.inst.1', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-OTHER', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
        ])).toString('base64'),
        finalUrl: r.url,
      }),
    },
    {
      name: 'matched tag missing AD',
      initialPending: validPending,
      errorPattern: /availabilityDomain 缺失或不一致/,
      onHttp: (r) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify([
          { id: 'ocid1.inst.1', compartmentId: 'ocid1.tenancy.oc1..t1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
        ])).toString('base64'),
        finalUrl: r.url,
      }),
    },
    {
      name: 'duplicate opc-next-page header',
      initialPending: validPending,
      errorPattern: /重复页码/,
      onHttp: (r) => ({ status: 200, headers: { 'Opc-Next-Page': ['page-2'] }, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: r.url }),
    },
  ];

  for (const tc of cases) {
    const h = makeHarness({ [PERSISTENT_KEY_PENDING_LAUNCH]: tc.initialPending }, { onHttp: tc.onHttp });
    const hadKeyBefore = Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH);
    assert.equal(hadKeyBefore, true, `${tc.name}: pending key must exist before run`);
    const snapshotBefore = h.pd[PERSISTENT_KEY_PENDING_LAUNCH] === undefined
      ? undefined
      : JSON.parse(JSON.stringify(h.pd[PERSISTENT_KEY_PENDING_LAUNCH]));
    const nodeId = tc.node === 'init' ? NODE_LAUNCH_INITIALIZE : NODE_LAUNCH_CREATE_INSTANCE;
    const handler = tc.node === 'init' ? HANDLER_LAUNCH_INITIALIZE : HANDLER_LAUNCH_CREATE_INSTANCE;
    await withMockAm(h.handlers, () => {
      for (let run = 0; run < 2; run += 1) {
        const out = oraclePlugin.executeNode?.({ task: makeTask(tc.moduleOverrides), nodeId, handler });
        assert.equal(out?.status, 'failed', `${tc.name} run ${run + 1}`);
        assert.match(out?.resultMessage ?? '', tc.errorPattern, `${tc.name} run ${run + 1}`);
        assert.equal(h.counts().posts, 0, `${tc.name} run ${run + 1}: zero POST`);
        assert.equal(h.counts().discoverGets, 0, `${tc.name} run ${run + 1}: zero discover`);
        assert.equal(Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH), true, `${tc.name} run ${run + 1}: pending key must remain present`);
        assertSameJsonFields(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], snapshotBefore, `${tc.name} run ${run + 1}: pending unchanged`);
      }
    });
  }
});

test('Q3 unique reconcile on later page commits before IP/patch, checks IP source, manual proxy, and complete ordering', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, validPending, makeHarness } = makeQ3Helpers(privateKeyPem);

  // Unique match on page 2 with case-insensitive Opc-Next-Page and URL-encoded compartmentId
  {
    const taskWithProxy = makeTask({}, 'resin');
    const h = makeHarness({ [PERSISTENT_KEY_PENDING_LAUNCH]: validPending }, {
      onHttp: (req) => {
        const u = new URL(req.url);
        if (u.pathname === '/20160918/instances' && !u.searchParams.get('page')) {
          return { status: 200, headers: { 'Opc-Next-Page': ['page/2+ok'] }, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
        }
        if (u.pathname === '/20160918/instances' && u.searchParams.get('page') === 'page/2+ok') {
          return {
            status: 200,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify([{
              id: 'ocid1.inst.found',
              compartmentId: 'ocid1.tenancy.oc1..t1',
              displayName: 'oracle-arm-2c12g',
              availabilityDomain: 'AD-1',
              freeformTags: { autoManagerLaunchIntent: 'intent_abc123' },
            }])).toString('base64'),
            finalUrl: req.url,
          };
        }
        if (u.pathname === '/20160918/vnicAttachments') {
          return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
        }
        throw new Error(`unexpected: ${u.pathname}`);
      },
    });
    await withMockAm(h.handlers, () => {
      assert.equal(oraclePlugin.executeNode?.({ task: taskWithProxy, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task: taskWithProxy, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task: taskWithProxy, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task: taskWithProxy, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task: taskWithProxy, nodeId: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE })?.resultCode, 'success');
    });
    assert.equal(h.counts().posts, 0);
    assert.equal(h.counts().discoverGets, 0);
    assert.equal(h.counts().proxyResolves, 1);
    assert.equal(h.counts().proxyReleases, 1);
    assert.ok(h.listUrls[1]?.includes('page=page%2F2%2Bok'), 'next page token must be URL-encoded');
    const commitIdx = h.events.indexOf('commitLaunched');
    const ipIdx = h.events.indexOf('ipGet');
    const patchIdx = h.events.indexOf('patch');
    assert.ok(commitIdx >= 0 && ipIdx > commitIdx && patchIdx > ipIdx, 'must commit launched before IP lookup and patch');
    assert.equal(Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH), false);
    const foundLaunched = h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>;
    assert.equal(foundLaunched.instanceId, 'ocid1.inst.found');
    assert.equal(Object.prototype.hasOwnProperty.call(foundLaunched, 'pendingPublicIpLookup'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(foundLaunched, 'pendingPatchSources'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(foundLaunched, 'tenancy'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(foundLaunched, 'compartmentId'), false);
    assert.deepEqual(h.patchCalls[0].fillIfEmpty, [{ [MODULE_SETTING_LAUNCH_AD]: 'AD-1' }]);
  }

  // Missing/mismatched source on pendingPublicIpLookup & manual create without proxy
  const ipPendingBase = {
    launched: true,
    instanceId: 'ocid1.inst.ip',
    displayName: 'd',
    region: 'us-sanjose-1',
    availabilityDomain: 'AD-1',
    shape: OCI_SHAPE_ARM_FREE,
    bootVolumeSizeInGBs: 50,
    imageId: 'ocid1.image.m',
    subnetId: 'ocid1.subnet.m',
    sshUsername: 'ubuntu',
    sshPublicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIManualTestKey user@host',
    launchedAt: Date.UTC(2026, 11, 25, 18, 0, 0),
    pendingPublicIpLookup: true,
  };
  {
    const h = makeHarness({ [PERSISTENT_KEY_LAUNCHED_INSTANCE]: ipPendingBase });
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      assert.equal(out?.status, 'failed');
      assert.match(out?.resultMessage ?? '', /缺少来源/);
    });
    assert.equal(h.counts().posts, 0);
  }
  {
    const h = makeHarness({
      [PERSISTENT_KEY_LAUNCHED_INSTANCE]: { ...ipPendingBase, tenancy: 'ocid1.tenancy.oc1..t1', compartmentId: 'ocid1.tenancy.oc1..t1' },
    });
    await withMockAm(h.handlers, () => {
      const mismatch = oraclePlugin.executeNode?.({ task: makeTask({ [MODULE_SETTING_OCI_REGION]: 'us-phoenix-1' }), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(mismatch?.status, 'failed');
      assert.match(mismatch?.resultMessage ?? '', /不一致/);
      const noProxy = oraclePlugin.executeNode?.({ task: makeTask({}, 'resin'), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(noProxy?.status, 'failed');
      assert.match(noProxy?.resultMessage ?? '', /代理/);
    });
    assert.equal(h.counts().posts, 0);
  }

  // Cleanup error takes precedence over failure and already_launched in executeLaunchComplete
  {
    const h = makeHarness({}, { onHttp: () => ({ status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: '' }) });
    h.runtimeState.set('oracle.failure', 'primary failure');
    h.runtimeState.set('oracle.launch.runtime.already_done', 'true');
    h.runtimeState.set('oracle.runtime.proxy', JSON.stringify({ enabled: true, source: 'resin', key: 'k' }));
    const failingHandlers = {
      ...h.handlers,
      'proxy.releaseLease': () => { throw new Error('lease release failed'); },
    };
    await withMockAm(failingHandlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask({}, 'resin'), nodeId: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE });
      assert.equal(out?.status, 'failed');
      assert.match(out?.resultMessage ?? '', /primary failure/);
      assert.match(out?.resultMessage ?? '', /lease release failed/);
    });
  }
});

test('Q3 post-commit patch/marker failures retry remaining work with zero proxy, preserve old/manual records, and reset clears 3 keys', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, validPending, makeHarness } = makeQ3Helpers(privateKeyPem);

  const baseLaunched = {
    launched: true,
    instanceId: 'ocid1.inst.done',
    displayName: 'd',
    region: 'us-sanjose-1',
    availabilityDomain: 'AD-1',
    shape: OCI_SHAPE_ARM_FREE,
    bootVolumeSizeInGBs: 50,
    imageId: 'ocid1.image.m',
    subnetId: 'ocid1.subnet.m',
    sshUsername: 'ubuntu',
    sshPublicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIManualTestKey user@host',
    launchedAt: Date.UTC(2026, 11, 25, 18, 0, 0),
  };

  // Patch failure -> marker clear failure -> retry succeeds with zero proxy
  {
    let failPatch = true;
    let failClear = false;
    const h = makeHarness(
      { [PERSISTENT_KEY_LAUNCHED_INSTANCE]: { ...baseLaunched, pendingPatchSources: ['availabilityDomain'] } },
      {
        onPatch: () => { if (failPatch) throw new Error('patch failed'); return {}; },
        onUpdate: (p) => { if (failClear && p.set && PERSISTENT_KEY_LAUNCHED_INSTANCE in p.set) throw new Error('clear marker failed'); },
      },
    );
    await withMockAm(h.handlers, () => {
      const f1 = oraclePlugin.executeNode?.({ task: makeTask({}, 'resin'), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      assert.equal(f1?.status, 'failed');
      assert.match(f1?.resultMessage ?? '', /patch failed/);
      assert.deepEqual((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>).pendingPatchSources, ['availabilityDomain']);

      failPatch = false;
      failClear = true;
      const f2 = oraclePlugin.executeNode?.({ task: makeTask({}, 'resin'), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      assert.equal(f2?.status, 'failed');
      assert.match(f2?.resultMessage ?? '', /clear marker failed/);
      assert.deepEqual((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>).pendingPatchSources, ['availabilityDomain']);

      failClear = false;
      const ok = oraclePlugin.executeNode?.({ task: makeTask({}, 'resin'), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      assert.equal(ok?.signal, SIGNAL_ALREADY_LAUNCHED);
      assert.equal((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>).pendingPatchSources, undefined);
      assert.equal(h.counts().proxyResolves, 0);

      // Re-run after cleared (old/completed record) does NOT patch again
      const patchCount = h.patchCalls.length;
      const rerun = oraclePlugin.executeNode?.({ task: makeTask({}, 'resin'), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      assert.equal(rerun?.signal, SIGNAL_ALREADY_LAUNCHED);
      assert.equal(h.patchCalls.length, patchCount);

      // Manual create on completed record uses default edge with RESULT_CODE_ALREADY_LAUNCHED
      const manual = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(manual?.status, 'complete');
      assert.equal(manual?.signal, undefined);
      assert.equal(manual?.resultCode, RESULT_CODE_ALREADY_LAUNCHED);

      // Reset clears pendingLaunch, launchedInstance, cachedResources while keeping other keys
      h.pd[PERSISTENT_KEY_PENDING_LAUNCH] = validPending;
      h.pd[PERSISTENT_KEY_CACHED_RESOURCES] = { fingerprint: 'f' };
      h.pd['other.key'] = 'keep';
      oraclePlugin.resetTaskState?.({ task: makeTask() });
      assert.equal(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], undefined);
      assert.equal(h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE], undefined);
      assert.equal(h.pd[PERSISTENT_KEY_CACHED_RESOURCES], undefined);
      assert.equal(h.pd['other.key'], 'keep');
    });
  }

  // Old launched record without recovery markers skips without patching or proxy
  {
    const h = makeHarness({ [PERSISTENT_KEY_LAUNCHED_INSTANCE]: baseLaunched });
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask({}, 'resin'), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
      assert.equal(out?.signal, SIGNAL_ALREADY_LAUNCHED);
    });
    assert.equal(h.patchCalls.length, 0);
    assert.equal(h.counts().proxyResolves, 0);
    assert.equal(h.counts().posts, 0);
  }
});

test('Q3 pendingPublicIpLookup two-round recovery clears stale proxy/resources, uses distinct fresh leases, and queries only original instanceId', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, makeHarness } = makeQ3Helpers(privateKeyPem);
  const initialLaunched = {
    launched: true,
    instanceId: 'ocid1.inst.ip-rec',
    displayName: 'd',
    region: 'us-sanjose-1',
    availabilityDomain: 'AD-1',
    shape: OCI_SHAPE_ARM_FREE,
    bootVolumeSizeInGBs: 50,
    imageId: 'ocid1.image.m',
    subnetId: 'ocid1.subnet.m',
    sshUsername: 'ubuntu',
    sshPublicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIManualTestKey user@host',
    launchedAt: Date.UTC(2026, 11, 25, 18, 0, 0),
    pendingPublicIpLookup: true,
    tenancy: 'ocid1.tenancy.oc1..t1',
    compartmentId: 'ocid1.tenancy.oc1..t1',
  };

  let leaseSeq = 0;
  let failIpCommit = true;
  const seenProxies: string[] = [];
  const seenIpUrls: string[] = [];
  const h = makeHarness(
    { [PERSISTENT_KEY_LAUNCHED_INSTANCE]: initialLaunched },
    {
      onUpdate: (p) => {
        if (failIpCommit && p.set && PERSISTENT_KEY_LAUNCHED_INSTANCE in p.set) {
          throw new Error('clear ip todo failed');
        }
      },
      onHttp: (req) => {
        const u = new URL(req.url);
        const proxy = (req as { proxy?: string }).proxy ?? '';
        seenProxies.push(proxy);
        seenIpUrls.push(req.url);
        if (u.pathname === '/20160918/vnicAttachments') {
          return { status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify([{ vnicId: 'ocid1.vnic.rec1' }])).toString('base64'), finalUrl: req.url };
        }
        if (u.pathname === '/20160918/vnics/ocid1.vnic.rec1') {
          return { status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ publicIp: '129.146.9.9' })).toString('base64'), finalUrl: req.url };
        }
        throw new Error(`unexpected: ${u.pathname}`);
      },
    },
  );
  const customHandlers = {
    ...h.handlers,
    'proxy.resolveBrowser': () => {
      leaseSeq += 1;
      h.events.push(`proxyResolve:${leaseSeq}`);
      return { enabled: true, source: 'resin', key: `am-proxy-ref:lease-${leaseSeq}`, trustedProxy: true, hideGatewayDetail: true };
    },
  };

  // Seed stale proxy and stale resources before round 1
  h.runtimeState.set('oracle.runtime.proxy', JSON.stringify({ enabled: true, source: 'resin', key: 'am-proxy-ref:stale' }));
  h.runtimeState.set('oracle.launch.runtime.resources', JSON.stringify({ availabilityDomains: ['STALE'] }));

  const task = makeTask({}, 'resin');
  await withMockAm(customHandlers, () => {
    // Round 1: fails saving cleared IP todo, preserves full record, releases lease-1
    assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE })?.status, 'complete');
    assert.equal(h.runtimeState.get('oracle.runtime.proxy'), '');
    assert.equal(h.runtimeState.get('oracle.launch.runtime.resources'), '');
    assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY })?.status, 'complete');
    assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES })?.status, 'complete');
    const r1Create = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(r1Create?.status, 'failed');
    assert.match(r1Create?.resultMessage ?? '', /clear ip todo failed/);
    assertSameJsonFields(h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE], initialLaunched, 'round 1 IP todo preserved');
    const r1Complete = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE });
    assert.equal(r1Complete?.resultCode, 'failure');
    assert.equal(h.runtimeState.get('oracle.runtime.proxy'), '');

    // Round 2: acquires lease-2, queries only original instanceId, persists publicIp & removes todo + sources
    failIpCommit = false;
    assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE })?.status, 'complete');
    assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY })?.status, 'complete');
    assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES })?.status, 'complete');
    const r2Create = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(r2Create?.status, 'complete');
    assert.equal(r2Create?.resultCode, RESULT_CODE_ALREADY_LAUNCHED);
    const r2Complete = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE });
    assert.equal(r2Complete?.resultCode, RESULT_CODE_ALREADY_LAUNCHED);
  });

  assert.equal(leaseSeq, 2);
  assert.equal(h.counts().posts, 0);
  assert.equal(h.counts().discoverGets, 0);
  assert.equal(h.counts().proxyReleases, 2);
  assert.equal(seenProxies.every((p) => p !== 'am-proxy-ref:stale'), true);
  assert.deepEqual(seenProxies.slice(0, 2), ['am-proxy-ref:lease-1', 'am-proxy-ref:lease-1']);
  assert.deepEqual(seenProxies.slice(2, 4), ['am-proxy-ref:lease-2', 'am-proxy-ref:lease-2']);
  assert.ok(seenIpUrls.every((u) => u.includes('instanceId=ocid1.inst.ip-rec') || u.includes('/vnics/ocid1.vnic.rec1')));

  const finalLaunched = h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>;
  assert.equal(finalLaunched.instanceId, 'ocid1.inst.ip-rec');
  assert.equal(finalLaunched.publicIp, '129.146.9.9');
  assert.equal(Object.prototype.hasOwnProperty.call(finalLaunched, 'pendingPublicIpLookup'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(finalLaunched, 'tenancy'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(finalLaunched, 'compartmentId'), false);
});

test('Q3 fillIfEmpty respects manual overrides, partial edits, SSH half-pair skip, independent fills, and cleared re-entry', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, makeHarness } = makeQ3Helpers(privateKeyPem);

  const liveModule: Record<string, unknown> = {
    [MODULE_SETTING_LAUNCH_AD]: 'MANUAL-AD-1',
    [MODULE_SETTING_LAUNCH_SUBNET_ID]: 'USER-EDITED-SUBNET',
    [MODULE_SETTING_LAUNCH_IMAGE_ID]: '',
    [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: '',
    [MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY]: 'USER-EDITED-PRIV-KEY',
  };

  const applyFillIfEmpty = (p: { fillIfEmpty?: Array<Record<string, unknown>> }) => {
    const isEmpty = (v: unknown): boolean =>
      v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    for (const group of p.fillIfEmpty ?? []) {
      const keys = Object.keys(group);
      if (keys.length === 0) continue;
      if (keys.every((k) => isEmpty(liveModule[k]))) {
        for (const k of keys) {
          liveModule[k] = group[k];
        }
      }
    }
    return JSON.parse(JSON.stringify(liveModule));
  };

  const h = makeHarness(
    {
      [PERSISTENT_KEY_LAUNCHED_INSTANCE]: {
        launched: true,
        instanceId: 'ocid1.inst.fill',
        displayName: 'd',
        region: 'us-sanjose-1',
        availabilityDomain: 'AUTO-AD-1',
        shape: OCI_SHAPE_ARM_FREE,
        bootVolumeSizeInGBs: 50,
        imageId: 'AUTO-IMAGE-1',
        subnetId: 'AUTO-SUBNET-1',
        sshUsername: 'ubuntu',
        sshPublicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAutoPubKey auto@host',
        sshPrivateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nauto\n-----END OPENSSH PRIVATE KEY-----',
        launchedAt: Date.UTC(2026, 11, 25, 18, 0, 0),
        pendingPatchSources: ['subnetId', 'imageId', 'sshKeyPair'],
      },
    },
    { onPatch: applyFillIfEmpty },
  );

  await withMockAm(h.handlers, () => {
    const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
    assert.equal(out?.signal, SIGNAL_ALREADY_LAUNCHED);
    assert.equal(h.patchCalls.length, 1);
    assert.equal(liveModule[MODULE_SETTING_LAUNCH_AD], 'MANUAL-AD-1');
    assert.equal(liveModule[MODULE_SETTING_LAUNCH_SUBNET_ID], 'USER-EDITED-SUBNET');
    assert.equal(liveModule[MODULE_SETTING_LAUNCH_IMAGE_ID], 'AUTO-IMAGE-1');
    assert.equal(liveModule[MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY], '');
    assert.equal(liveModule[MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY], 'USER-EDITED-PRIV-KEY');
    assert.equal(Object.prototype.hasOwnProperty.call(h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>, 'pendingPatchSources'), false);

    // After marker cleared, user manually clears imageId and re-runs: must NOT write back
    liveModule[MODULE_SETTING_LAUNCH_IMAGE_ID] = '';
    const out2 = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE });
    assert.equal(out2?.signal, SIGNAL_ALREADY_LAUNCHED);
    assert.equal(h.patchCalls.length, 1);
    assert.equal(liveModule[MODULE_SETTING_LAUNCH_IMAGE_ID], '');
  });
});

test('structured 429/409/412 clear pendingLaunch and abort remaining ADs, while whitespace-padded capacity 500 clears pendingLaunch and rotates AD', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, makeHarness } = makeQ3Helpers(privateKeyPem);

  // Structured 429 / 409 / 412: definite rejection + abort all remaining ADs + 0 multi-AD sleeps
  for (const tc of [
    { status: 429, code: 'TooManyRequests', message: 'Too many requests for the user' },
    { status: 409, code: 'Conflict', message: 'Resource conflict' },
    { status: 412, code: 'IncorrectState', message: 'Precondition failed' },
  ]) {
    const h = makeHarness({}, {
      onHttp: (req) => ({
        status: tc.status,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify({ code: tc.code, message: tc.message })).toString('base64'),
        finalUrl: req.url,
      }),
    });
    h.seedResources(['PHX-AD-1', 'PHX-AD-2', 'PHX-AD-3']);
    const task = makeTask({
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: true,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: 3,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: 5,
    });
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed', `HTTP ${tc.status} must fail`);
      assert.match(out?.resultMessage ?? '', new RegExp(tc.code));
    });
    assert.equal(h.counts().posts, 1, `HTTP ${tc.status} must abort remaining ADs after first rejection`);
    assert.equal(h.sleeps.length, 0, `HTTP ${tc.status} must not sleep for next AD`);
    assert.equal(Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH), false, `HTTP ${tc.status} must delete pendingLaunch`);
  }

  // Whitespace-padded 500 Out of host capacity: definite rejection, clears pendingLaunch, continues to AD-2
  {
    const h = makeHarness({}, {
      onHttp: (req) => ({
        status: 500,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: ' Out of host capacity. \n' })).toString('base64'),
        finalUrl: req.url,
      }),
    });
    h.seedResources(['AD-1', 'AD-2']);
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed');
      assert.match(out?.resultMessage ?? '', /Out of host capacity/);
    });
    assert.equal(h.postTokens.length, 2, 'trimmed capacity error must rotate through all ADs');
    assert.notEqual(h.postTokens[0], h.postTokens[1]);
    assert.equal(Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH), false);
  }
});

test('pendingLaunch reconciliation auto-clears 0 matches only after grace period, preserves cache, and still guards anomalies & real matches', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, validPending, makeHarness } = makeQ3Helpers(privateKeyPem);

  // 1) Within grace period (59,999ms) and backward clock skew (-5,000ms): keep pendingLaunch
  for (const offsetMs of [-5_000, LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS - 1]) {
    const h = makeHarness(
      { [PERSISTENT_KEY_PENDING_LAUNCH]: validPending },
      {
        nowMs: () => validPending.createdAt + offsetMs,
        onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: r.url }),
      },
    );
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed');
      assert.match(out?.resultMessage ?? '', /保护期/);
    });
    assert.equal(h.counts().posts, 0);
    assertSameJsonFields(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], validPending, `offset=${offsetMs}: pending preserved`);
  }

  // 2) At/after grace period with clean multi-page 0 matches (even with same displayName different tag):
  //    auto-clears pendingLaunch, keeps cachedResources & other keys, 0 POSTs in reconcile run, next run launches normally!
  {
    let now = validPending.createdAt + LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS;
    const cachedSample = {
      fingerprint: '',
      availabilityDomains: ['AD-1'],
      subnetId: 'ocid1.subnet.m',
      imageId: 'ocid1.image.m',
      imageName: 'custom',
      cachedAt: validPending.createdAt,
    };
    let allowPost = false;
    const h = makeHarness(
      {
        [PERSISTENT_KEY_PENDING_LAUNCH]: validPending,
        'other.key': 'keep',
      },
      {
        nowMs: () => now,
        onHttp: (req) => {
          const u = new URL(req.url);
          if (req.method === 'GET' && u.pathname === '/20160918/instances') {
            if (!u.searchParams.get('page')) {
              return {
                status: 200,
                headers: { 'opc-next-page': ['p2'] },
                bodyBase64: Buffer.from(
                  JSON.stringify([
                    {
                      id: 'ocid1.inst.unrelated',
                      displayName: 'oracle-arm-2c12g',
                      compartmentId: 'ocid1.tenancy.oc1..t1',
                      availabilityDomain: 'AD-1',
                      freeformTags: { autoManagerLaunchIntent: 'different_intent' },
                    },
                  ]),
                ).toString('base64'),
                finalUrl: req.url,
              };
            }
            return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
          }
          if (req.method === 'GET' && u.pathname === '/20160918/availabilityDomains') {
            return { status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify([{ name: 'AD-1' }])).toString('base64'), finalUrl: req.url };
          }
          if (req.method === 'POST' && u.pathname === '/20160918/instances') {
            assert.equal(allowPost, true, 'must not POST during reconcile run');
            return {
              status: 200,
              headers: {},
              bodyBase64: Buffer.from(JSON.stringify({ id: 'ocid1.inst.recovered', availabilityDomain: 'AD-1', shape: OCI_SHAPE_ARM_FREE })).toString('base64'),
              finalUrl: req.url,
            };
          }
          if (req.method === 'GET' && u.pathname === '/20160918/vnicAttachments') {
            return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
          }
          throw new Error(`unexpected: ${req.method} ${req.url}`);
        },
      },
    );

    const task = makeTask();
    await withMockAm(h.handlers, () => {
      // Seed matching fingerprint cachedResources to prove auto-clear preserves it
      const fp = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            tenancy: 'ocid1.tenancy.oc1..t1',
            compartmentId: 'ocid1.tenancy.oc1..t1',
            region: 'us-sanjose-1',
            shape: OCI_SHAPE_ARM_FREE,
            osPreset: LAUNCH_OS_UBUNTU_24_04_MINIMAL,
            manualAd: '',
            manualSubnetId: 'ocid1.subnet.m',
            manualImageId: 'ocid1.image.m',
          }),
        )
        .digest('hex');
      h.pd[PERSISTENT_KEY_CACHED_RESOURCES] = { ...cachedSample, fingerprint: fp };

      // Reconcile run: clears pendingLaunch with 0 POSTs and 0 discovery GETs
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES })?.status, 'complete');
      const recOut = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(recOut?.status, 'failed');
      assert.match(recOut?.resultMessage ?? '', /已自动清除待确认记录/);
      assert.equal(h.counts().lists, 2, 'must scan all pages before auto-clearing');
      assert.equal(h.counts().posts, 0, 'reconcile run must never send POST');
      assert.equal(h.counts().discoverGets, 0);
      assert.equal(Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH), false);
      assert.ok(h.pd[PERSISTENT_KEY_CACHED_RESOURCES], 'auto-clear must preserve cachedResources');
      assert.equal(h.pd['other.key'], 'keep');

      // Next scheduled run: reuses cachedResources (0 discover GETs) and launches cleanly!
      allowPost = true;
      now += 120_000;
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES })?.status, 'complete');
      const nextOut = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(nextOut?.status, 'complete');
      assert.equal(nextOut?.resultCode, 'success');
      assert.equal(h.counts().discoverGets, 0, 'preserved cachedResources avoids re-discovery');
      assert.equal(h.counts().posts, 1);
      assert.equal((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>)?.instanceId, 'ocid1.inst.recovered');
    });
  }

  // 3) Delete failure during auto-clear preserves pendingLaunch cleanly
  {
    const h = makeHarness(
      { [PERSISTENT_KEY_PENDING_LAUNCH]: validPending },
      {
        nowMs: () => validPending.createdAt + 120_000,
        onUpdate: (p) => {
          if (p.delete?.includes(PERSISTENT_KEY_PENDING_LAUNCH)) throw new Error('disk io error');
        },
        onHttp: (r) => ({ status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: r.url }),
      },
    );
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed');
      assert.match(out?.resultMessage ?? '', /disk io error/);
    });
    assertSameJsonFields(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], validPending, 'delete failure preserves pendingLaunch');
  }

  // 4) After grace period (120s), anomalies MUST STILL preserve pendingLaunch and never auto-clear
  for (const tc of [
    {
      name: 'http 500 during list',
      onHttp: (r: { url: string }) => ({ status: 500, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'boom' })).toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'bad page non-array',
      onHttp: (r: { url: string }) => ({ status: 200, headers: {}, bodyBase64: Buffer.from('{}').toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'duplicate opc-next-page',
      onHttp: (r: { url: string }) => ({ status: 200, headers: { 'opc-next-page': ['loop'] }, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: r.url }),
    },
    {
      name: 'ambiguous two matches',
      onHttp: (r: { url: string }) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(
          JSON.stringify([
            { id: 'ocid1.inst.1', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
            { id: 'ocid1.inst.2', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
          ]),
        ).toString('base64'),
        finalUrl: r.url,
      }),
    },
  ]) {
    const h = makeHarness(
      { [PERSISTENT_KEY_PENDING_LAUNCH]: validPending },
      { nowMs: () => validPending.createdAt + 120_000, onHttp: tc.onHttp },
    );
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed', tc.name);
    });
    assertSameJsonFields(h.pd[PERSISTENT_KEY_PENDING_LAUNCH], validPending, `${tc.name}: preserved after grace period`);
  }

  // 5) After grace period (120s), if remote instance actually exists, commits launchedInstance and NEVER double-launches
  {
    const h = makeHarness(
      { [PERSISTENT_KEY_PENDING_LAUNCH]: validPending },
      {
        nowMs: () => validPending.createdAt + 120_000,
        onHttp: (req) => {
          const u = new URL(req.url);
          if (u.pathname === '/20160918/instances') {
            return {
              status: 200,
              headers: {},
              bodyBase64: Buffer.from(
                JSON.stringify([
                  {
                    id: 'ocid1.inst.real',
                    compartmentId: 'ocid1.tenancy.oc1..t1',
                    displayName: 'oracle-arm-2c12g',
                    availabilityDomain: 'AD-1',
                    freeformTags: { autoManagerLaunchIntent: 'intent_abc123' },
                  },
                ]),
              ).toString('base64'),
              finalUrl: req.url,
            };
          }
          if (u.pathname === '/20160918/vnicAttachments') {
            return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
          }
          throw new Error(`unexpected: ${req.url}`);
        },
      },
    );
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task: makeTask(), nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'complete');
      assert.equal(out?.resultCode, 'success');
    });
    assert.equal(h.counts().posts, 0);
    assert.equal(Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH), false);
    assert.equal((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>)?.instanceId, 'ocid1.inst.real');
  }
});

test('continuous retry settings schema, workflow replace_by_slot policy, self-loop transition, validation, and chunked sleep', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const described = oraclePlugin.describe();
  const launchWf = (described.workflows ?? []).find((w) => w.id === WORKFLOW_LAUNCH_INSTANCE);
  assert.ok(launchWf);

  // Workflow runPolicy uses replace_by_slot scoped to task_run
  const runPolicy = launchWf.runPolicy as Record<string, unknown> | undefined;
  assert.equal(runPolicy?.progressLogProjectionStrategy, 'replace_by_slot');
  assert.equal(runPolicy?.progressLogScope, 'task_run');

  // Self-loop transition for batch rollover
  const transitions = launchWf.transitions as Array<{
    from?: string;
    to?: string;
    signal?: string;
    intent?: string;
    resetNodeIds?: string[];
  }>;
  const retryEdge = transitions.find(
    (edge) => edge.from === NODE_LAUNCH_CREATE_INSTANCE && edge.signal === SIGNAL_RETRY_LATER,
  );
  assert.deepEqual(retryEdge, {
    from: NODE_LAUNCH_CREATE_INSTANCE,
    to: NODE_LAUNCH_CREATE_INSTANCE,
    signal: SIGNAL_RETRY_LATER,
    intent: 'retry',
    resetNodeIds: [NODE_LAUNCH_CREATE_INSTANCE],
  });

  // Settings schema & visibility
  const sections = (launchWf.settingsSchema ?? []) as Array<{
    id: string;
    items: Array<{ key: string; controlType: string; visibility?: unknown }>;
  }>;
  const specSection = sections.find((s) => s.id === 'oracle_instance_spec');
  assert.ok(specSection);
  const toggleItem = specSection.items.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS}`);
  const minItem = specSection.items.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS}`);
  const maxItem = specSection.items.find((i) => i.key === `module.${MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS}`);
  assert.equal(toggleItem?.controlType, 'switch');
  assert.equal(minItem?.controlType, 'number');
  assert.equal(maxItem?.controlType, 'number');
  assert.deepEqual(minItem?.visibility, {
    all: [{ key: `module.${MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS}`, op: 'in', values: ['true'] }],
  });
  assert.deepEqual(maxItem?.visibility, minItem?.visibility);

  // Normalization defaults
  const defaults = normalizeConfig({ runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE } });
  assert.equal(defaults.module[MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS], false);
  assert.equal(defaults.module[MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS], 60);
  assert.equal(defaults.module[MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS], 120);

  const normalizedOn = normalizeConfig({
    runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
    module: {
      [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: 'true',
      [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: '30',
      [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: '90',
    },
  });
  assert.equal(normalizedOn.module[MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS], true);
  assert.equal(normalizedOn.module[MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS], 30);
  assert.equal(normalizedOn.module[MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS], 90);

  const makeTask = (modOverrides: Record<string, unknown>) => ({
    config: {
      runtime: { workflow: WORKFLOW_LAUNCH_INSTANCE },
      module: {
        ...defaults.module,
        [MODULE_SETTING_OCI_USER]: 'ocid1.user.oc1..u1',
        [MODULE_SETTING_OCI_FINGERPRINT]: 'aa:bb:cc',
        [MODULE_SETTING_OCI_TENANCY]: 'ocid1.tenancy.oc1..t1',
        [MODULE_SETTING_OCI_REGION]: 'us-sanjose-1',
        [MODULE_SETTING_OCI_PRIVATE_KEY]: privateKeyPem,
        ...modOverrides,
      },
    },
  });

  // Valid fixed and ranged intervals
  const fixed = validateLaunchInput(
    makeTask({
      [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
      [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 60,
      [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 60,
    }),
  );
  assert.equal(fixed.retryUntilSuccess, true);
  assert.equal(fixed.retryMinSeconds, 60);
  assert.equal(fixed.retryMaxSeconds, 60);

  // Invalid bounds rejected when enabled
  assert.throws(
    () =>
      validateLaunchInput(
        makeTask({
          [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
          [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 4,
          [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 60,
        }),
      ),
    /最小间隔/,
  );
  assert.throws(
    () =>
      validateLaunchInput(
        makeTask({
          [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
          [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 60,
          [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 86401,
        }),
      ),
    /最大间隔/,
  );
  assert.throws(
    () =>
      validateLaunchInput(
        makeTask({
          [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
          [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 120,
          [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 60,
        }),
      ),
    /不能小于最小间隔/,
  );

  // Disabled switch skips bounds validation
  const disabled = validateLaunchInput(
    makeTask({
      [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: false,
      [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 1,
      [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 0,
    }),
  );
  assert.equal(disabled.retryUntilSuccess, false);

  // sleepChunked splits durations > 600,000ms cleanly
  const sleepChunks: number[] = [];
  await withMockAm(
    {
      'runtime.sleep': (params: unknown) => {
        const ms = Number((params as { ms?: number }).ms ?? 0);
        sleepChunks.push(ms);
        return { sleptMs: ms };
      },
    },
    () => {
      sleepChunked(1_250_000);
    },
  );
  assert.deepEqual(sleepChunks, [600_000, 600_000, 50_000]);
});

test('continuous retry loop uses slot-replaced progress logs, handles capacity + 429 + unknown reconcile, and exports SSH keys on success', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, makeHarness } = makeQ3Helpers(privateKeyPem);

  let now = Date.UTC(2026, 11, 29, 12, 0, 0);
  let postCall = 0;
  let listCalls = 0;

  const h = makeHarness({}, {
    nowMs: () => now,
    onSleep: (ms) => {
      now += ms;
    },
    onHttp: (req) => {
      const u = new URL(req.url);
      if (req.method === 'POST' && u.pathname === '/20160918/instances') {
        postCall += 1;
        // Round 1 (AD-1, AD-2): both Out of host capacity
        if (postCall <= 2) {
          return {
            status: 500,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity.' })).toString('base64'),
            finalUrl: req.url,
          };
        }
        // Round 2 (AD-1): 429 TooManyRequests -> clears pending, aborts AD-2, sleeps, continues
        if (postCall === 3) {
          return {
            status: 429,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify({ code: 'TooManyRequests', message: 'Too many requests' })).toString('base64'),
            finalUrl: req.url,
          };
        }
        // Round 3 (AD-1): network drop (unknown outcome) -> preserves pending, sleeps >= 60s, reconciles
        if (postCall === 4) {
          throw new Error('socket hang up');
        }
        // Round 4 (AD-1): succeeds!
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(
            JSON.stringify({ id: 'ocid1.inst.loopok', availabilityDomain: 'AD-1', shape: OCI_SHAPE_ARM_FREE }),
          ).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (req.method === 'GET' && u.pathname === '/20160918/instances') {
        listCalls += 1;
        // First reconcile: transient 503 -> stays read-only, sleeps, retries reconcile
        if (listCalls === 1) {
          return {
            status: 503,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify({ code: 'ServiceUnavailable', message: 'busy' })).toString('base64'),
            finalUrl: req.url,
          };
        }
        // Second reconcile: clean 0 matches after 60s -> auto-clears pending, resumes Round 4
        return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
      }
      if (req.method === 'GET' && u.pathname === '/20160918/vnicAttachments') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify([{ vnicId: 'ocid1.vnic.loopok' }])).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (req.method === 'GET' && u.pathname === '/20160918/vnics/ocid1.vnic.loopok') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify({ publicIp: '129.146.10.99' })).toString('base64'),
          finalUrl: req.url,
        };
      }
      throw new Error(`unexpected: ${req.method} ${req.url}`);
    },
  });
  h.seedResources(['AD-1', 'AD-2']);

  // Leave SSH public key blank so auto-generated SSH keypair is exported + backfilled on success
  const task = makeTask({
    [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: '',
    [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
    [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 15,
    [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 15,
  });

  await withMockAm(h.handlers, () => {
    const out = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(out?.status, 'complete');
    assert.equal(out?.resultCode, 'success');
    assert.equal((out?.data as Record<string, unknown>)?.instanceId, 'ocid1.inst.loopok');
  });

  assert.equal(postCall, 5, 'R1(2 ADs) + R2(429 on AD-1, skipped AD-2) + R3(network drop) + R4(success)');
  assert.equal(listCalls, 2, 'reconcile retried transiently after 503 then cleared on 0 matches');
  // Every sleep: R1=15s, R2(429)=15s, R3(unknown)=60s (>= grace), reconcile 503=15s
  assert.deepEqual(h.sleeps, [15_000, 15_000, 60_000, 15_000]);
  // All loop logs went through progress slot (zero normal runtime.log chatter during retries; only 1 final success log!)
  assert.ok(h.progressLogs.length >= 8);
  assert.equal(
    h.progressLogs.every((e) => e.kind === 'progress' && e.slot === LAUNCH_LOOP_PROGRESS_SLOT && e.overviewMessage === e.message),
    true,
  );
  assert.equal(h.normalLogs.length, 1, 'only final launch success summary should emit a normal log');
  assert.match(h.normalLogs[0].message, /ocid1\.inst\.loopok/);
  // Exported lines contain instance summary AND auto-generated SSH public/private keys
  assert.ok(h.exportedLines.some((line) => line.includes('ocid1.inst.loopok')));
  assert.ok(h.exportedLines.some((line) => line.includes('BEGIN OPENSSH PRIVATE KEY')));
  assert.equal(Object.prototype.hasOwnProperty.call(h.pd, PERSISTENT_KEY_PENDING_LAUNCH), false);
  assert.equal((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>)?.instanceId, 'ocid1.inst.loopok');
  assert.equal(h.runtimeState.get(RUNTIME_STATE_LAUNCH_ATTEMPT_COUNT), '4');
});

test('continuous retry starting from pre-existing pendingLaunch reconciles, hydrates cachedResources, and aborts on fatal errors', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, validPending, makeHarness } = makeQ3Helpers(privateKeyPem);

  // 1) Pre-existing pendingLaunch (launch-discover-resources skipped so runtime resources empty):
  //    reconciles 0 matches after grace -> clears pending -> hydrates cachedResources (0 discover GETs) -> launches!
  {
    let now = validPending.createdAt + 120_000;
    const fp = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          tenancy: 'ocid1.tenancy.oc1..t1',
          compartmentId: 'ocid1.tenancy.oc1..t1',
          region: 'us-sanjose-1',
          shape: OCI_SHAPE_ARM_FREE,
          osPreset: LAUNCH_OS_UBUNTU_24_04_MINIMAL,
          manualAd: '',
          manualSubnetId: 'ocid1.subnet.m',
          manualImageId: 'ocid1.image.m',
        }),
      )
      .digest('hex');

    const h = makeHarness(
      {
        [PERSISTENT_KEY_PENDING_LAUNCH]: validPending,
        [PERSISTENT_KEY_CACHED_RESOURCES]: {
          fingerprint: fp,
          availabilityDomains: ['AD-1'],
          subnetId: 'ocid1.subnet.m',
          imageId: 'ocid1.image.m',
          imageName: 'custom',
          cachedAt: validPending.createdAt,
        },
      },
      {
        nowMs: () => now,
        onSleep: (ms) => {
          now += ms;
        },
        onHttp: (req) => {
          const u = new URL(req.url);
          if (req.method === 'GET' && u.pathname === '/20160918/instances') {
            return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
          }
          if (req.method === 'POST' && u.pathname === '/20160918/instances') {
            return {
              status: 200,
              headers: {},
              bodyBase64: Buffer.from(JSON.stringify({ id: 'ocid1.inst.hydrated', availabilityDomain: 'AD-1', shape: OCI_SHAPE_ARM_FREE })).toString('base64'),
              finalUrl: req.url,
            };
          }
          if (req.method === 'GET' && u.pathname === '/20160918/vnicAttachments') {
            return { status: 200, headers: {}, bodyBase64: Buffer.from('[]').toString('base64'), finalUrl: req.url };
          }
          throw new Error(`unexpected: ${req.method} ${req.url}`);
        },
      },
    );
    const task = makeTask({
      [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
      [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 10,
      [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 10,
    });
    await withMockAm(h.handlers, () => {
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE })?.status, 'complete');
      assert.equal(oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES })?.status, 'complete');
      const out = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'complete');
      assert.equal(out?.resultCode, 'success');
    });
    assert.equal(h.counts().lists, 1);
    assert.equal(h.counts().discoverGets, 0, 'hydrated from cachedResources with zero discovery calls');
    assert.equal(h.counts().posts, 1);
    assert.equal((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>)?.instanceId, 'ocid1.inst.hydrated');
  }

  // 2) Fatal errors in continuous mode MUST abort immediately (never spin)
  for (const tc of [
    {
      name: 'structured 401 auth error',
      initialPd: {},
      onHttp: (r: { url: string }) => ({ status: 401, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'NotAuthenticated', message: 'bad key' })).toString('base64'), finalUrl: r.url }),
      pattern: /NotAuthenticated/,
    },
    {
      name: 'structured 400 LimitExceeded',
      initialPd: {},
      onHttp: (r: { url: string }) => ({ status: 400, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ code: 'LimitExceeded', message: 'limit hit' })).toString('base64'), finalUrl: r.url }),
      pattern: /LimitExceeded/,
    },
    {
      name: 'ambiguous reconcile matches',
      initialPd: { [PERSISTENT_KEY_PENDING_LAUNCH]: validPending },
      onHttp: (r: { url: string }) => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from(
          JSON.stringify([
            { id: 'ocid1.inst.1', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
            { id: 'ocid1.inst.2', compartmentId: 'ocid1.tenancy.oc1..t1', availabilityDomain: 'AD-1', freeformTags: { autoManagerLaunchIntent: 'intent_abc123' } },
          ]),
        ).toString('base64'),
        finalUrl: r.url,
      }),
      pattern: /查到 2 个匹配/,
    },
  ]) {
    const h = makeHarness(tc.initialPd, {
      nowMs: () => validPending.createdAt + 120_000,
      onHttp: tc.onHttp,
    });
    h.seedResources(['AD-1', 'AD-2']);
    const task = makeTask({
      [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
      [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 10,
      [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 10,
    });
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed', tc.name);
      assert.match(out?.resultMessage ?? '', tc.pattern, tc.name);
    });
    assert.equal(h.sleeps.length, 0, `${tc.name}: fatal error must abort with 0 sleeps`);
  }

  // 3) Context cancellation during sleep aborts immediately
  {
    const h = makeHarness({}, {
      onSleep: () => {
        throw new Error('context canceled');
      },
      onHttp: (r) => ({
        status: 500,
        headers: {},
        bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity.' })).toString('base64'),
        finalUrl: r.url,
      }),
    });
    h.seedResources(['AD-1']);
    const task = makeTask({
      [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
      [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 10,
      [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 10,
    });
    await withMockAm(h.handlers, () => {
      const out = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
      assert.equal(out?.status, 'failed');
      assert.match(out?.resultMessage ?? '', /context canceled/);
    });
    assert.equal(h.counts().posts, 1);
  }
});

test('continuous retry emits SIGNAL_RETRY_LATER after LAUNCH_RETRY_BATCH_ROUNDS and seamlessly continues count in next batch', async () => {
  const { privateKeyPem } = makeTestRsaPem();
  const { makeTask, makeHarness } = makeQ3Helpers(privateKeyPem);

  let postCount = 0;
  const h = makeHarness({}, {
    onHttp: (req) => {
      const u = new URL(req.url);
      if (req.method === 'POST' && u.pathname === '/20160918/instances') {
        postCount += 1;
        if (postCount <= LAUNCH_RETRY_BATCH_ROUNDS + 1) {
          return {
            status: 500,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify({ code: 'InternalError', message: 'Out of host capacity.' })).toString('base64'),
            finalUrl: req.url,
          };
        }
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify({ id: 'ocid1.inst.batch2', availabilityDomain: 'AD-1', shape: OCI_SHAPE_ARM_FREE })).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (req.method === 'GET' && u.pathname === '/20160918/vnicAttachments') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify([{ vnicId: 'ocid1.vnic.loopok' }])).toString('base64'),
          finalUrl: req.url,
        };
      }
      if (req.method === 'GET' && u.pathname === '/20160918/vnics/ocid1.vnic.loopok') {
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify({ publicIp: '129.146.10.99' })).toString('base64'),
          finalUrl: req.url,
        };
      }
      throw new Error(`unexpected: ${req.method} ${req.url}`);
    },
  });
  h.seedResources(['AD-1']);

  const task = makeTask({
    [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: true,
    [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: 10,
    [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: 10,
  });

  await withMockAm(h.handlers, () => {
    // Batch 1: runs exactly LAUNCH_RETRY_BATCH_ROUNDS (50) rounds then emits SIGNAL_RETRY_LATER
    const batch1 = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(batch1?.status, 'complete');
    assert.equal(batch1?.signal, SIGNAL_RETRY_LATER);
    assert.equal(postCount, LAUNCH_RETRY_BATCH_ROUNDS);
    assert.equal(h.runtimeState.get(RUNTIME_STATE_LAUNCH_ATTEMPT_COUNT), String(LAUNCH_RETRY_BATCH_ROUNDS));
    assert.equal(h.sleeps.length, LAUNCH_RETRY_BATCH_ROUNDS);

    // Batch 2 (simulating Runner self-looping into a fresh JS VM): resumes at round 51, succeeds on round 52!
    const batch2 = oraclePlugin.executeNode?.({ task, nodeId: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE });
    assert.equal(batch2?.status, 'complete');
    assert.equal(batch2?.signal, undefined);
    assert.equal(batch2?.resultCode, 'success');
    assert.equal(postCount, LAUNCH_RETRY_BATCH_ROUNDS + 2);
    assert.equal(h.runtimeState.get(RUNTIME_STATE_LAUNCH_ATTEMPT_COUNT), String(LAUNCH_RETRY_BATCH_ROUNDS + 2));
    assert.equal((h.pd[PERSISTENT_KEY_LAUNCHED_INSTANCE] as Record<string, unknown>)?.instanceId, 'ocid1.inst.batch2');
  });
});
