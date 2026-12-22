import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  HANDLER_COMPLETE,
  HANDLER_FINISH_PLATFORM_LOGIN,
  HANDLER_INITIALIZE,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_REGISTRATION_NEW_AUTHORIZE,
  HANDLER_REGISTRATION_NEW_COMPLETE,
  HANDLER_REGISTRATION_NEW_INITIALIZE,
  HANDLER_REGISTRATION_NEW_PERSIST,
  HANDLER_REGISTRATION_NEW_REWARD,
  HANDLER_REGISTRATION_NEW_SEND_EMAIL_CODE,
  HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
  HANDLER_SKIP_AUTHORIZATION_PAGES,
  HANDLER_SUBMIT_EMAIL,
  HANDLER_VERIFY_EMAIL_CODE,
} from '../contract.ts';
import {
  type MirasimNodeFn,
  mirasimNodeHandler,
  registrationNewNodeHandler,
} from '../runtime.ts';
import {
  complete,
  finishPlatformLogin,
  initialize,
  persistAccount,
  skipAuthorizationPages,
  submitEmail,
  verifyEmailCode,
} from './browser_auth.ts';
import {
  registrationNewAuthorize,
  registrationNewComplete,
  registrationNewInitialize,
  registrationNewPersist,
  registrationNewReward,
  registrationNewSendEmailCode,
  registrationNewVerifyEmailCode,
} from './protocol_auth.ts';

export { nodeDefinitions } from './defs.ts';

const HANDLER_MAP: Record<string, MirasimNodeFn> = {
  [HANDLER_INITIALIZE]: mirasimNodeHandler(initialize),
  [HANDLER_SUBMIT_EMAIL]: mirasimNodeHandler(submitEmail),
  [HANDLER_VERIFY_EMAIL_CODE]: mirasimNodeHandler(verifyEmailCode),
  [HANDLER_SKIP_AUTHORIZATION_PAGES]: mirasimNodeHandler(skipAuthorizationPages),
  [HANDLER_FINISH_PLATFORM_LOGIN]: mirasimNodeHandler(finishPlatformLogin),
  [HANDLER_PERSIST_ACCOUNT]: mirasimNodeHandler(persistAccount),
  [HANDLER_COMPLETE]: complete,

  [HANDLER_REGISTRATION_NEW_INITIALIZE]: registrationNewNodeHandler(registrationNewInitialize),
  [HANDLER_REGISTRATION_NEW_SEND_EMAIL_CODE]: registrationNewNodeHandler(
    registrationNewSendEmailCode,
  ),
  [HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE]: registrationNewNodeHandler(
    registrationNewVerifyEmailCode,
  ),
  [HANDLER_REGISTRATION_NEW_REWARD]: registrationNewNodeHandler(registrationNewReward),
  [HANDLER_REGISTRATION_NEW_PERSIST]: registrationNewNodeHandler(registrationNewPersist),
  [HANDLER_REGISTRATION_NEW_AUTHORIZE]: registrationNewNodeHandler(registrationNewAuthorize),
  [HANDLER_REGISTRATION_NEW_COMPLETE]: registrationNewComplete,
};

export function executeNodeHandler(req: NodeRequest): NodeOutcome {
  const handlerName = String(req.handler ?? '').trim();
  const fn = HANDLER_MAP[handlerName];
  if (!fn) {
    throw new Error(`Mirasim 节点未注册处理函数: ${handlerName || req.nodeId}`);
  }
  return fn(req);
}
