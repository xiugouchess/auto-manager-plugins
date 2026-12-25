import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import {
  ACCOUNT_FIELD_APPLY_STATUS,
  ACCOUNT_FIELD_FIRST_NAME,
  ACCOUNT_FIELD_STUDENT_EMAIL,
  ACCOUNT_FIELD_TOTP_SECRET,
  ACCOUNT_FILTER_MODE_INCLUDE,
  ACCOUNT_POOL_OUTLOOK,
  ACCOUNT_POOL_UMGC,
  CLASS_FORMAT_ONLINE,
  DEFAULT_IDENTITY_API_URL,
  FINANCE_OPTION_SELF_PAY,
  HANDLER_PROCESS_WELCOME_MAIL,
  HANDLER_UPDATE_STATUS_COMPLETE,
  HANDLER_UPDATE_STATUS_INITIALIZE,
  IdentityClient,
  MODULE_SETTING_APPLY_STATUS_FILTERS,
  MODULE_SETTING_CLASS_FORMAT,
  MODULE_SETTING_COURSE_KEYWORD,
  MODULE_SETTING_DEGREE_LEVEL,
  MODULE_SETTING_FINANCE_OPTION,
  MODULE_SETTING_IDENTITY_API_URL,
  MODULE_SETTING_INTEREST_DEGREE,
  MODULE_SETTING_STATUS_FILTER_MODE,
  MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS,
  MODULE_SETTING_TUITION_RATE,
  MODULE_UMGC,
  NODE_COMPLETE,
  NODE_PROCESS_WELCOME_MAIL,
  NODE_UPDATE_STATUS_COMPLETE,
  NODE_VERIFY_EMAIL_CODE,
  SIGNAL_ENTRY_LOCATION,
  SIGNAL_PORTAL_CART_READY,
  SIGNAL_UPDATE_STATUS_NO_ACCOUNTS,
  TUITION_RATE_EXEMPTION,
  UMGC_APPLY_APPLIED,
  UMGC_APPLY_APPROVED,
  UMGC_APPLY_ENROLLED,
  UMGC_APPLY_FAILED,
  UMGC_APPLY_FORWARDED,
  UMGC_APPLY_MAILBOX_UNAVAILABLE,
  UMGC_APPLY_PENDING,
  UMGC_APPLY_REGISTERED,
  WORKFLOW_UMGC_APPLY,
  WORKFLOW_UMGC_SELECT_COURSE,
  WORKFLOW_UMGC_SET_FORWARDING,
  WORKFLOW_UMGC_UPDATE_STATUS,
  daysInMonth,
  defaultConfig,
  generateBirthdate,
  splitFullName,
  umgcPlugin,
  validSocialSecurityNumber,
  validUSPhoneNumber,
} from '../src/index.ts';
import {
  datepickerStepsBackward,
  nextInterestAttempt,
  parseUMGCDate,
  umgcEntryKindForStatus,
  umgcFeeTextForReport,
  umgcFeeWaiverFromText,
  umgcFinanceChoice,
  umgcTuitionChoice,
} from '../src/nodes/apply.ts';
import {
  extractUMGCStudentCredentials,
  extractUMGCVerificationCodeFromText,
  isStudentCredentialsComplete,
  umgcHTMLToText,
  umgcMailMatches,
  umgcSenderMatches,
  umgcSubjectMatches,
  umgcWelcomeMailMatches,
} from '../src/nodes/email.ts';
import {
  applicationProfileValues,
  mergeStringMaps,
} from '../src/nodes/update_status.ts';

function readPluginSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...readPluginSourceFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('umgc manifest, describe, config & pure utilities', () => {
  it('uses js runtime, replaces twofa with totp, and has pure ES2020 src with zero twofa refs', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      runtime: string;
      entry: string;
      audience: string;
      capabilities: string[];
    };
    assert.equal(manifest.id, MODULE_UMGC);
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    assert.ok(manifest.capabilities.includes('totp'));
    assert.ok(!manifest.capabilities.includes('twofa'));
    for (const cap of ['http', 'browser', 'controlNodes', 'accountPool', 'proxy', 'webSession', 'mail']) {
      assert.ok(manifest.capabilities.includes(cap), `missing capability ${cap}`);
    }

    const srcRoot = path.resolve(import.meta.dirname, '../src');
    for (const file of readPluginSourceFiles(srcRoot)) {
      const text = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(text, /from\s+['"]node:/, `forbidden node: import in ${file}`);
      assert.doesNotMatch(text, /\brequire\(['"]/, `forbidden require() in ${file}`);
      assert.doesNotMatch(text, /\bBuffer\./, `forbidden Buffer usage in ${file}`);
      assert.doesNotMatch(text, /\bprocess\./, `forbidden process usage in ${file}`);
      assert.doesNotMatch(text, /twofa/i, `forbidden twofa reference in ${file}`);
    }
  });

  it('describes 1 module, 4 workflows, 35 nodes, and all UMGC account fields including hidden totp_secret', () => {
    const desc = umgcPlugin.describe();
    assert.equal(desc.modules?.length, 1);
    assert.equal(desc.modules?.[0].id, MODULE_UMGC);
    assert.equal(desc.modules?.[0].defaultWorkflow, WORKFLOW_UMGC_APPLY);
    assert.equal(desc.workflows?.length, 4);
    assert.equal(desc.nodes?.length, 35);
    assert.deepEqual(
      desc.workflows?.map((w) => w.id),
      [
        WORKFLOW_UMGC_APPLY,
        WORKFLOW_UMGC_UPDATE_STATUS,
        WORKFLOW_UMGC_SELECT_COURSE,
        WORKFLOW_UMGC_SET_FORWARDING,
      ],
    );

    const applyWf = desc.workflows?.find((w) => w.id === WORKFLOW_UMGC_APPLY);
    assert.ok(applyWf);
    assert.ok(
      Array.isArray(applyWf.transitions) &&
        applyWf.transitions.some(
          (t) =>
            t.from === NODE_VERIFY_EMAIL_CODE &&
            t.signal === SIGNAL_ENTRY_LOCATION &&
            t.intent === 'jump',
        ),
    );
    const updateWf = desc.workflows?.find((w) => w.id === WORKFLOW_UMGC_UPDATE_STATUS);
    assert.ok(
      Array.isArray(updateWf?.transitions) &&
        updateWf.transitions.some(
          (t) => t.signal === SIGNAL_UPDATE_STATUS_NO_ACCOUNTS && t.to === NODE_UPDATE_STATUS_COMPLETE,
        ),
    );
    const courseWf = desc.workflows?.find((w) => w.id === WORKFLOW_UMGC_SELECT_COURSE);
    assert.ok(
      Array.isArray(courseWf?.transitions) &&
        courseWf.transitions.some((t) => t.signal === SIGNAL_PORTAL_CART_READY),
    );

    // Ensure node capabilities only declare canonical task-runner capabilities (totp stays in manifest.json)
    const signInNode = desc.nodes?.find((n) => n.handler === 'umgc.select_course.sign_in');
    assert.deepEqual(signInNode?.capabilities, ['browser']);
    assert.ok(!signInNode?.capabilities?.includes('totp'));
    assert.ok(!signInNode?.capabilities?.includes('twofa'));

    // Ensure totp_secret is registered as hidden sideloaded field across UMGC pools
    const totpField = desc.accountFields?.find((f) => f.key === ACCOUNT_FIELD_TOTP_SECRET);
    assert.ok(totpField);
    assert.equal(totpField.defaultVisible, false);
    assert.equal(totpField.group, 'UMGC');
    assert.ok(totpField.pools?.includes(ACCOUNT_POOL_UMGC));
    assert.ok(totpField.pools?.includes(ACCOUNT_POOL_OUTLOOK));
    assert.ok(desc.accountFields?.some((f) => f.key === ACCOUNT_FIELD_APPLY_STATUS));
    assert.ok(desc.accountFields?.some((f) => f.key === ACCOUNT_FIELD_STUDENT_EMAIL));
  });

  it('normalizes and validates config across workflows cleanly', () => {
    const def = defaultConfig();
    assert.equal(def.runtime.workflow, WORKFLOW_UMGC_APPLY);
    assert.equal(def.module[MODULE_SETTING_IDENTITY_API_URL], DEFAULT_IDENTITY_API_URL);

    // Workflow-specific status filters + forced UMGC pool for select_course / set_forwarding
    const normSelect = (
      umgcPlugin.normalizeConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_SELECT_COURSE },
          account: { source: 'outlook' },
          module: {},
        },
      }) as { config: ReturnType<typeof defaultConfig> }
    ).config;
    assert.equal(normSelect.account?.source, ACCOUNT_POOL_UMGC);
    assert.deepEqual(normSelect.module[MODULE_SETTING_APPLY_STATUS_FILTERS], [UMGC_APPLY_APPROVED]);

    const normFwd = (
      umgcPlugin.normalizeConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_SET_FORWARDING },
          account: { source: 'outlook' },
          module: {},
        },
      }) as { config: ReturnType<typeof defaultConfig> }
    ).config;
    assert.equal(normFwd.account?.source, ACCOUNT_POOL_UMGC);
    assert.deepEqual(normFwd.module[MODULE_SETTING_APPLY_STATUS_FILTERS], [UMGC_APPLY_ENROLLED]);

    const normUpdate = (
      umgcPlugin.normalizeConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_UPDATE_STATUS },
          module: { [MODULE_SETTING_STATUS_FILTER_MODE]: ' INCLUDE ' },
        },
      }) as { config: ReturnType<typeof defaultConfig> }
    ).config;
    assert.equal(normUpdate.module[MODULE_SETTING_STATUS_FILTER_MODE], ACCOUNT_FILTER_MODE_INCLUDE);
    assert.deepEqual(normUpdate.module[MODULE_SETTING_APPLY_STATUS_FILTERS], [UMGC_APPLY_APPLIED]);

    // Validation cases
    assert.doesNotThrow(() =>
      umgcPlugin.validateConfig?.({
        config: umgcPlugin.normalizeConfig?.({ config: def }) && normSelect,
      }),
    );
    assert.throws(() =>
      umgcPlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_APPLY },
          module: {
            [MODULE_SETTING_IDENTITY_API_URL]: 'not-a-url',
            [MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS]: 100,
            [MODULE_SETTING_TUITION_RATE]: TUITION_RATE_EXEMPTION,
            [MODULE_SETTING_FINANCE_OPTION]: [FINANCE_OPTION_SELF_PAY],
          },
        },
      }),
    );
    assert.throws(() =>
      umgcPlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_APPLY },
          module: {
            [MODULE_SETTING_IDENTITY_API_URL]: DEFAULT_IDENTITY_API_URL,
            [MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS]: 100,
            [MODULE_SETTING_TUITION_RATE]: TUITION_RATE_EXEMPTION,
            [MODULE_SETTING_FINANCE_OPTION]: ['self_pay', 'financial_aid', 'unsure'],
          },
        },
      }),
    );
    assert.throws(() =>
      umgcPlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_APPLY },
          module: {
            [MODULE_SETTING_IDENTITY_API_URL]: DEFAULT_IDENTITY_API_URL,
            [MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS]: 100,
            [MODULE_SETTING_TUITION_RATE]: TUITION_RATE_EXEMPTION,
            [MODULE_SETTING_DEGREE_LEVEL]: "Graduate/Master's",
          },
        },
      }),
    );
    assert.throws(() =>
      umgcPlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_APPLY },
          module: {
            [MODULE_SETTING_IDENTITY_API_URL]: DEFAULT_IDENTITY_API_URL,
            [MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS]: 100,
            [MODULE_SETTING_TUITION_RATE]: TUITION_RATE_EXEMPTION,
            [MODULE_SETTING_INTEREST_DEGREE]: 'Doctorate',
          },
        },
      }),
    );
    assert.throws(() =>
      umgcPlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_UMGC_SELECT_COURSE },
          module: {
            [MODULE_SETTING_CLASS_FORMAT]: CLASS_FORMAT_ONLINE,
            [MODULE_SETTING_COURSE_KEYWORD]: '',
          },
        },
      }),
    );
  });

  it('generates valid birthdates, validates phones/SSNs, and retries IdentityClient on invalid records', async () => {
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(daysInMonth(2025, 2), 28);
    assert.equal(validUSPhoneNumber('+15643836647'), false);
    assert.equal(validUSPhoneNumber('1234567890'), false);
    assert.equal(validUSPhoneNumber('240-555-0199'), true);
    assert.equal(validSocialSecurityNumber('597-00-5463'), false);
    assert.equal(validSocialSecurityNumber('666-12-3456'), false);
    assert.equal(validSocialSecurityNumber('901-12-3456'), false);
    assert.equal(validSocialSecurityNumber('123-45-6789'), true);
    assert.deepEqual(splitFullName('Mary  Jane  Watson'), { firstName: 'Mary Jane', lastName: 'Watson' });
    assert.deepEqual(splitFullName('Cher'), { firstName: 'Cher', lastName: 'Cher' });

    let attempt = 0;
    await withMockAm(
      {
        'crypto.randomBytes': () => ({ data: '00000001', encoding: 'hex', size: 4 }),
        'http.request': () => {
          attempt++;
          const badFirst = attempt === 1;
          return {
            status: 200,
            headers: {},
            finalUrl: DEFAULT_IDENTITY_API_URL,
            bodyBase64: Buffer.from(
              JSON.stringify({
                status: 'ok',
                address: {
                  Full_Name: 'Alice Smith',
                  Telephone: badFirst ? '+15643836647' : '240-555-0188',
                  Zip_Code: '20783',
                  Address: '3501 University Blvd',
                  City: 'Adelphi',
                  State: 'MD',
                  State_Full: 'Maryland',
                  Social_Security_Number: '123-45-6789',
                },
              }),
            ).toString('base64'),
          };
        },
      },
      () => {
        const bd = generateBirthdate();
        const parsed = parseUMGCDate(bd);
        assert.ok(parsed.year >= 2000 && parsed.year <= 2007);
        const client = new IdentityClient(DEFAULT_IDENTITY_API_URL);
        const id = client.fetchIdentity();
        assert.equal(attempt, 2);
        assert.equal(id.telephone, '240-555-0188');
        assert.equal(id.stateCode, 'MD');
      },
    );
  });

  it('handles entry router, datepicker, fee waiver, email parsers, and update_status batch flow', async () => {
    assert.equal(umgcEntryKindForStatus(''), 'interest_form');
    assert.equal(umgcEntryKindForStatus(UMGC_APPLY_PENDING), 'interest_form');
    assert.equal(umgcEntryKindForStatus(UMGC_APPLY_REGISTERED), 'resume');
    assert.equal(umgcEntryKindForStatus(UMGC_APPLY_APPLIED), 'already_done');
    assert.equal(umgcEntryKindForStatus(UMGC_APPLY_FORWARDED), 'already_done');
    assert.equal(umgcEntryKindForStatus(UMGC_APPLY_MAILBOX_UNAVAILABLE), 'already_done');
    assert.equal(umgcEntryKindForStatus(UMGC_APPLY_FAILED), 'rejected');
    assert.throws(() => umgcEntryKindForStatus('unknown_status'));

    assert.equal(datepickerStepsBackward(8, 1), true);
    assert.equal(datepickerStepsBackward(3, 11), false);
    assert.equal(nextInterestAttempt(1, 'recaptcha').canRetry, true);
    assert.equal(nextInterestAttempt(5, 'recaptcha').canRetry, false);
    assert.equal(nextInterestAttempt(5, 'identity').canRetry, false);
    assert.equal(nextInterestAttempt(1, '').canRetry, false);
    assert.equal(umgcFeeWaiverFromText('Congratulations. Your application fee has been waived.'), 'waived');
    assert.equal(umgcFeeWaiverFromText('Your application fee will be processed within two to three days.'), 'charged');
    assert.equal(umgcFeeWaiverFromText('Successfully submitted!'), 'unknown');
    assert.ok(umgcFeeTextForReport('').includes('没有读到'));
    assert.equal(umgcTuitionChoice(TUITION_RATE_EXEMPTION).label, '州外学费豁免选项');
    assert.equal(umgcFinanceChoice(FINANCE_OPTION_SELF_PAY).label, 'Self-Pay 选项');

    assert.equal(umgcSenderMatches('noreply@umgc.edu'), true);
    assert.equal(umgcSenderMatches('noreply=umgc.edu__0-x@y.bnc.salesforce.com'), true);
    assert.equal(umgcSenderMatches('x=umgc.edu@evil.test'), false);
    assert.equal(umgcSenderMatches('attacker@umgc.edu.evil.com'), false);
    assert.equal(umgcSubjectMatches('FW: Verify your identity in Admissions Portal'), true);
    assert.equal(umgcHTMLToText('<span>Email:</span><span>a@b.com</span>'), 'Email: a@b.com');
    assert.equal(extractUMGCVerificationCodeFromText('Your code is 849201 today.'), '849201');
    assert.equal(
      umgcMailMatches(
        { id: '1', from: 'noreply@umgc.edu', subject: 'Verify your identity in Admissions Portal', timestamp: 1_000_000 },
        1_020_000,
      ),
      true,
    );

    const welcomeMsg = {
      id: 'w1',
      from: 'provisioning@umgc.edu',
      subject: 'Welcome Beta Beta to UMGC – Get Started Today!',
      bodyHtml:
        '<p>Email: bbeta@student.umgc.edu</p><p>Temporary Password: TempPass@123</p><p>UMGC Student ID (EmplID): 3496483Keep</p>',
    };
    assert.equal(umgcWelcomeMailMatches(welcomeMsg), true);
    const creds = extractUMGCStudentCredentials(welcomeMsg);
    assert.equal(isStudentCredentialsComplete(creds), true);
    assert.equal(creds.email, 'bbeta@student.umgc.edu');
    assert.equal(creds.password, 'TempPass@123');
    assert.equal(creds.studentId, '3496483');

    assert.deepEqual(
      mergeStringMaps(applicationProfileValues({ [ACCOUNT_FIELD_FIRST_NAME]: 'Beta', lastProxySource: 'resin' }), {
        [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_APPROVED,
      }),
      { [ACCOUNT_FIELD_FIRST_NAME]: 'Beta', [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_APPROVED },
    );

    // End-to-end update_status mocked execution
    const state = new Map<string, string>();
    const savedStudents: Array<Record<string, unknown>> = [];
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'runtime.stateGet': (p) => {
          const k = (p as { key: string }).key;
          return { value: state.get(k) ?? '', exists: state.has(k) };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state.set(key, value);
          return {};
        },
        'runtime.logEvent': () => ({}),
        'accountPool.listAccounts': () => [
          {
            id: 'ol-1',
            pool: 'outlook',
            email: 'apply@outlook.com',
            pluginData: { umgc: { [ACCOUNT_FIELD_FIRST_NAME]: 'Beta', [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_APPLIED } },
          },
        ],
        'accountPool.setPluginData': () => ({}),
        'accountPool.saveUMGC': (p) => {
          const inp = (p as { input: Record<string, unknown> }).input;
          savedStudents.push(inp);
          return { id: 'umgc-1', pool: 'umgc', email: inp.email };
        },
        'accountPool.releaseTaskAccounts': () => ({}),
        'mail.listMessages': () => [welcomeMsg],
      },
      () => {
        const task = {
          id: 't-up',
          executionId: 'e-up',
          workerId: 'w-up',
          parentTaskId: 't-up',
          moduleId: MODULE_UMGC,
          config: {
            runtime: { workflow: WORKFLOW_UMGC_UPDATE_STATUS },
            account: { source: 'outlook' },
            module: {
              [MODULE_SETTING_STATUS_FILTER_MODE]: 'include',
              [MODULE_SETTING_APPLY_STATUS_FILTERS]: [UMGC_APPLY_APPLIED],
            },
          },
        };
        const request = { handler: HANDLER_UPDATE_STATUS_INITIALIZE, task, workerId: 'w-up', executionId: 'e-up', parentTaskId: 't-up' };
        const initOut = umgcPlugin.executeNode?.(request);
        assert.equal(initOut?.status, 'complete');
        const scanOut = umgcPlugin.executeNode?.({ ...request, handler: HANDLER_PROCESS_WELCOME_MAIL });
        assert.equal(scanOut?.status, 'complete');
        const doneOut = umgcPlugin.executeNode?.({ ...request, handler: HANDLER_UPDATE_STATUS_COMPLETE });
        assert.equal(doneOut?.resultCode, 'success');
        assert.equal(savedStudents.length, 1);
        assert.equal(savedStudents[0].applyEmail, 'apply@outlook.com');
        assert.equal(savedStudents[0].studentId, '3496483');
      },
    );
  });

  it('releases task proxy for serial task using top-level executionId/parentTaskId and skips for child worker', async () => {
    const { completeCleanup } = await import('../src/runtime.ts');
    const releasedSerial: string[] = [];
    await withMockAm(
      {
        'runtime.stateGet': () => ({ exists: false, value: '' }),
        'runtime.stateSet': () => ({}),
        'runtime.setLastProxy': () => ({}),
        'proxy.reportResult': () => ({}),
        'proxy.releaseLease': () => ({}),
        'accountPool.releaseTaskAccounts': () => ({}),
        'proxy.releaseTask': (p) => {
          releasedSerial.push(String((p as { taskId?: string }).taskId ?? ''));
          return {};
        },
      },
      () => {
        const makeStore = () => ({ data: { proxy: { enabled: true, key: 'k1' } }, clear() {}, flush() {} });
        completeCleanup(
          {
            handler: 'umgc.apply.complete',
            workerId: 'w-serial',
            executionId: 't-serial',
            parentTaskId: 't-serial',
            task: { id: 't-serial', nodes: [] },
          },
          makeStore() as never,
          false,
          '',
        );
        completeCleanup(
          {
            handler: 'umgc.apply.complete',
            workerId: 'w-child-1',
            executionId: 'exec-child-1',
            parentTaskId: 't-parent',
            task: { id: 't-parent', nodes: [] },
          },
          makeStore() as never,
          false,
          '',
        );
      },
    );
    assert.deepEqual(releasedSerial, ['w-serial']);
  });

  it('requires top-level worker, execution, and parent task identities', async () => {
    const runtime = await import('../src/runtime.ts');
    const request = {} as Parameters<typeof runtime.taskWorkerId>[0];
    assert.throws(() => runtime.taskWorkerId(request), /missing required task identity: workerId/);
    assert.throws(() => runtime.taskExecutionId(request), /missing required task identity: executionId/);
    assert.throws(() => runtime.parentTaskId(request), /missing required task identity: parentTaskId/);
  });
});
