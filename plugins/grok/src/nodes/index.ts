import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  HANDLER_AUTHORIZE_PLATFORM,
  HANDLER_BROWSER_COMPLETE,
  HANDLER_BROWSER_COMPLETE_REGISTRATION,
  HANDLER_BROWSER_INITIALIZE,
  HANDLER_BROWSER_OPEN_SIGNUP,
  HANDLER_BROWSER_PERSIST_REGISTRATION,
  HANDLER_BROWSER_SUBMIT_EMAIL,
  HANDLER_BROWSER_SUBMIT_PROFILE,
  HANDLER_BROWSER_VERIFY_EMAIL_CODE,
  HANDLER_PROTOCOL_COMPLETE,
  HANDLER_PROTOCOL_INITIALIZE,
  HANDLER_PROTOCOL_PERSIST_REGISTRATION,
  HANDLER_TURNSTILE_DIAGNOSTIC_COMPLETE,
  HANDLER_TURNSTILE_DIAGNOSTIC_INITIALIZE,
  HANDLER_TURNSTILE_DIAGNOSTIC_RUN,
} from '../contract.ts';
import { type GrokNodeFn, grokNodeHandler } from '../runtime.ts';
import {
  browserInitialize,
  browserOpenSignup,
  browserSubmitEmail,
  browserSubmitProfile,
  browserVerifyEmailCode,
} from './browser_flow.ts';
import { authorizeGrokSSO } from './platform_authorization.ts';
import {
  browserCompleteRegistration,
  protocolComplete,
  protocolInitialize,
  protocolPersistRegistration,
} from './protocol_registration.ts';
import {
  turnstileProtocolDiagnosticComplete,
  turnstileProtocolDiagnosticInitialize,
  turnstileProtocolDiagnosticRun,
} from './turnstile_diagnostic.ts';

export { nodeDefinitions } from './defs.ts';

const HANDLER_MAP: Record<string, GrokNodeFn> = {
  [HANDLER_PROTOCOL_INITIALIZE]: grokNodeHandler(protocolInitialize),
  [HANDLER_BROWSER_COMPLETE_REGISTRATION]: grokNodeHandler(browserCompleteRegistration),
  [HANDLER_AUTHORIZE_PLATFORM]: grokNodeHandler(authorizeGrokSSO),
  [HANDLER_PROTOCOL_PERSIST_REGISTRATION]: grokNodeHandler(protocolPersistRegistration),
  [HANDLER_PROTOCOL_COMPLETE]: protocolComplete,

  [HANDLER_BROWSER_INITIALIZE]: grokNodeHandler(browserInitialize),
  [HANDLER_BROWSER_OPEN_SIGNUP]: grokNodeHandler(browserOpenSignup),
  [HANDLER_BROWSER_SUBMIT_EMAIL]: grokNodeHandler(browserSubmitEmail),
  [HANDLER_BROWSER_VERIFY_EMAIL_CODE]: grokNodeHandler(browserVerifyEmailCode),
  [HANDLER_BROWSER_SUBMIT_PROFILE]: grokNodeHandler(browserSubmitProfile),
  [HANDLER_BROWSER_PERSIST_REGISTRATION]: grokNodeHandler(protocolPersistRegistration),
  [HANDLER_BROWSER_COMPLETE]: protocolComplete,

  [HANDLER_TURNSTILE_DIAGNOSTIC_INITIALIZE]: turnstileProtocolDiagnosticInitialize,
  [HANDLER_TURNSTILE_DIAGNOSTIC_RUN]: turnstileProtocolDiagnosticRun,
  [HANDLER_TURNSTILE_DIAGNOSTIC_COMPLETE]: turnstileProtocolDiagnosticComplete,
};

export function executeNodeHandler(req: NodeRequest): NodeOutcome {
  const handlerName = String(req.handler ?? '').trim();
  const fn = HANDLER_MAP[handlerName];
  if (!fn) {
    throw new Error(`Grok 节点未注册处理函数: ${handlerName || req.nodeId}`);
  }
  return fn(req);
}
