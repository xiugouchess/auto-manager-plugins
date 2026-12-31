import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  HANDLER_ACTIVATE,
  HANDLER_CLAIM_GRANT,
  HANDLER_COMPLETE,
  HANDLER_CREATE_KEY,
  HANDLER_EXTRACT_JWT,
  HANDLER_FILL_LOGIN,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_LOGIN,
  HANDLER_OPEN_REGISTER,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_READ_ACTIVATION,
  HANDLER_REGISTER,
  HANDLER_SUBMIT_LOGIN,
} from '../contract.ts';
import { type InternNodeFn, internHandler } from '../runtime.ts';
import { claimGrant, complete, createKey, persistAccount } from './discovery.ts';
import { extractJWT, fillLogin, openLogin, submitLogin } from './login.ts';
import { activate, initialize, openRegister, readActivation, register } from './setup.ts';

export { nodeDefinitions } from './defs.ts';

const HANDLER_MAP: Record<string, InternNodeFn> = {
  [HANDLER_INITIALIZE]: internHandler(initialize),
  [HANDLER_OPEN_REGISTER]: internHandler(openRegister),
  [HANDLER_REGISTER]: internHandler(register),
  [HANDLER_READ_ACTIVATION]: internHandler(readActivation),
  [HANDLER_ACTIVATE]: internHandler(activate),
  [HANDLER_OPEN_LOGIN]: internHandler(openLogin),
  [HANDLER_FILL_LOGIN]: internHandler(fillLogin),
  [HANDLER_SUBMIT_LOGIN]: internHandler(submitLogin),
  [HANDLER_EXTRACT_JWT]: internHandler(extractJWT),
  [HANDLER_CLAIM_GRANT]: internHandler(claimGrant),
  [HANDLER_CREATE_KEY]: internHandler(createKey),
  [HANDLER_PERSIST_ACCOUNT]: internHandler(persistAccount),
  [HANDLER_COMPLETE]: internHandler(complete),
};

export function executeNodeHandler(req: NodeRequest): NodeOutcome {
  const handlerName = String(req.handler ?? '').trim();
  const fn = HANDLER_MAP[handlerName];
  if (!fn) {
    throw new Error(`wool_zone 节点未注册处理函数: ${handlerName || req.nodeId}`);
  }
  return fn(req);
}
