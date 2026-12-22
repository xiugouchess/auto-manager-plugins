import type { WorkflowDefinition } from '@am/sdk';
import {
  antigravityAppealSettingsSchema,
  browserLoginSettingsSchema,
  familySetupSettingsSchema,
  mumuLoginSettingsSchema,
  workAccountSettingsSchema,
} from '../config/module.ts';
import { geminiSettingsSchema } from '../config/gemini.ts';
import { antigravityAppealWorkflow } from './antigravity_appeal.ts';
import { browserLoginWorkflow, protocolLoginWorkflow } from './browser_login.ts';
import { familyProtocolWorkflow, familySetupWorkflow } from './family_setup.ts';
import { geminiWorkflow } from './gemini.ts';
import { mumuLoginWorkflow } from './mumu_login.ts';
import { workAccountWorkflow } from './work_account.ts';

export function googleWorkflowDefinitions(): WorkflowDefinition[] {
  const browserSchema = browserLoginSettingsSchema();
  const familySchema = familySetupSettingsSchema();
  return [
    protocolLoginWorkflow(browserSchema),
    mumuLoginWorkflow(mumuLoginSettingsSchema()),
    familyProtocolWorkflow(familySchema),
    antigravityAppealWorkflow(antigravityAppealSettingsSchema()),
    browserLoginWorkflow(browserSchema),
    familySetupWorkflow(familySchema),
    geminiWorkflow(geminiSettingsSchema()),
    workAccountWorkflow(workAccountSettingsSchema()),
  ];
}
