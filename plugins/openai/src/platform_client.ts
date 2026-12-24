import {
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  utf8ToBytes,
} from "@am/compat";

export interface AuthPlatformClientConfig {
  platform: string;
  url: string;
  adminKey: string;
}
export interface PlatformAccount {
  id: number;
  email?: string;
  chatgptAccountId?: string;
  status?: string;
  errorMessage?: string;
  atOnly?: boolean;
  groupIds?: number[];
  createdAt?: string;
  [key: string]: unknown;
}
export interface PlatformAccountGroup {
  id: number;
  name: string;
  description?: string;
  color?: string;
  sortOrder?: number;
  memberCount?: number;
}

interface ClientConfig {
  platform: "codex2api" | "sub2api";
  origin: string;
  adminKey: string;
  header: string;
}
interface ResponseData {
  status: number;
  headers?: Record<string, string | string[]>;
  bodyBase64?: string;
}

function clientConfig(input: AuthPlatformClientConfig): ClientConfig {
  const platform = String(input.platform ?? "")
    .trim()
    .toLowerCase();
  if (platform !== "codex2api" && platform !== "sub2api")
    throw new Error(`unsupported authorization platform: ${platform}`);
  const rawUrl = String(input.url ?? "").trim();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("auth platform URL is invalid");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    throw new Error(
      `auth platform URL scheme is unsupported: ${parsed.protocol.replace(":", "")}`,
    );
  if (!parsed.host) throw new Error("auth platform URL is invalid");
  const adminKey = String(input.adminKey ?? "").trim();
  if (!adminKey) throw new Error("auth platform admin key is required");
  return {
    platform,
    origin: parsed.origin,
    adminKey,
    header: platform === "codex2api" ? "X-Admin-Key" : "x-api-key",
  };
}

function decodeResponse(response: ResponseData): { text: string; data: any } {
  const text = response.bodyBase64
    ? bytesToUtf8(base64ToBytes(response.bodyBase64))
    : "";
  if (!text.trim()) return { text, data: {} };
  const rawContentType =
    Object.entries(response.headers ?? {}).find(
      ([key]) => key.toLowerCase() === "content-type",
    )?.[1];
  const contentType = Array.isArray(rawContentType)
    ? rawContentType.join(', ')
    : String(rawContentType ?? '');
  if (contentType.toLowerCase().includes("text/event-stream")) {
    let last: any = {};
    for (const line of text.split(/\r?\n/)) {
      const value = line.trim();
      if (!value.startsWith("data:")) continue;
      const payload = value.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      last = JSON.parse(payload);
      if (
        String(last.type ?? "")
          .trim()
          .toLowerCase() === "complete"
      )
        return { text, data: last };
    }
    return { text, data: last };
  }
  return { text, data: JSON.parse(text) };
}

function request(
  input: AuthPlatformClientConfig,
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const config = clientConfig(input);
  const requestHeaders: Record<string, string> = {
    Accept: "application/json",
    [config.header]: config.adminKey,
    ...headers,
  };
  const request: Parameters<typeof am.http.request>[0] = {
    method,
    url: `${config.origin}${path}`,
    headers: requestHeaders,
    timeoutMs: 30000,
    responseMode: "base64",
  };
  if (body instanceof Uint8Array) request.bodyBase64 = bytesToBase64(body);
  else if (body !== undefined) {
    requestHeaders["Content-Type"] = "application/json";
    request.bodyBase64 = bytesToBase64(utf8ToBytes(JSON.stringify(body)));
  }
  const response = am.http.request(request);
  const text = response.bodyBase64
    ? bytesToUtf8(base64ToBytes(response.bodyBase64))
    : '';
  if (response.status < 200 || response.status >= 300)
    throw new Error(`auth platform HTTP ${response.status}: ${text}`);
  const decoded = decodeResponse(response);
  return { config, response, ...decoded };
}

function requireSub2APISuccess(payload: any): any {
  if (Number(payload?.code) !== 0) {
    const message =
      String(payload?.message ?? "").trim() || `code=${String(payload?.code)}`;
    throw new Error(`sub2api response error: ${message}`);
  }
  return payload.data;
}
function accountId(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
function callbackParts(input: any) {
  const sessionId = String(input.sessionId ?? "").trim();
  if (!sessionId) throw new Error("auth platform session ID is required");
  let callback: URL;
  try {
    callback = new URL(
      String(input.callbackUrl ?? input.callbackURL ?? "").trim(),
    );
  } catch {
    throw new Error("OAuth callback URL is invalid");
  }
  const code = String(callback.searchParams.get("code") ?? "").trim();
  const state = String(callback.searchParams.get("state") ?? "").trim();
  if (!code) throw new Error("OAuth callback is missing code");
  const expectedState = String(input.expectedState ?? "").trim();
  if (expectedState && expectedState !== state)
    throw new Error("OAuth callback state mismatch");
  return { sessionId, code, state };
}

export function generateOAuthAuthURL(input: AuthPlatformClientConfig) {
  const config = clientConfig(input);
  const result = request(
    input,
    config.platform === "codex2api"
      ? "/api/admin/oauth/generate-auth-url"
      : "/api/v1/admin/openai/generate-auth-url",
    "POST",
    {},
  );
  const payload =
    config.platform === "sub2api"
      ? requireSub2APISuccess(result.data)
      : result.data;
  const authUrl = String(payload?.auth_url ?? payload?.authUrl ?? "").trim();
  const sessionId = String(
    payload?.session_id ?? payload?.sessionId ?? "",
  ).trim();
  if (!authUrl || !sessionId)
    throw new Error("auth platform did not return auth_url or session_id");
  const state = String(new URL(authUrl).searchParams.get("state") ?? "").trim();
  if (!state) throw new Error("auth platform auth_url is missing state");
  if (payload?.state && String(payload.state).trim() !== state)
    throw new Error(
      "auth platform auth_url state does not match response state",
    );
  return { authUrl, sessionId, state };
}

export function exchangeOAuthCallback(
  input: AuthPlatformClientConfig,
  requestInput: any,
) {
  const config = clientConfig(input);
  const callback = callbackParts(requestInput);
  const tokenResponse = request(
    input,
    config.platform === "codex2api"
      ? "/api/admin/oauth/exchange-code"
      : "/api/v1/admin/openai/exchange-code",
    "POST",
    {
      session_id: callback.sessionId,
      code: callback.code,
      state: callback.state,
    },
  );
  const token =
    config.platform === "sub2api"
      ? requireSub2APISuccess(tokenResponse.data)
      : tokenResponse.data;
  if (config.platform === "codex2api") {
    const id = accountId(token?.id);
    if (!id) throw new Error("OAuth 回调未返回平台账号ID");
    return {
      id,
      email: String(token?.email ?? "")
        .toLowerCase()
        .trim(),
      planType: String(token?.plan_type ?? token?.planType ?? "").trim(),
      updated: Boolean(token?.updated),
      message: String(token?.message ?? "").trim(),
    };
  }
  const info = token ?? {};
  const document = {
    access_token: info.access_token,
    ...(info.refresh_token ? { refresh_token: info.refresh_token } : {}),
    ...(info.id_token ? { id_token: info.id_token } : {}),
    ...(info.email ? { email: info.email } : {}),
    ...(info.chatgpt_account_id ? { chatgpt_account_id: info.chatgpt_account_id } : {}),
    ...(info.chatgpt_user_id ? { chatgpt_user_id: info.chatgpt_user_id } : {}),
    ...(info.organization_id ? { organization_id: info.organization_id } : {}),
    ...(info.plan_type ? { plan_type: info.plan_type } : {}),
    ...(info.client_id ? { client_id: info.client_id } : {}),
    ...(info.auth_mode ? { auth_mode: info.auth_mode } : {}),
    ...(info.subscription_expires_at ? { subscription_expires_at: info.subscription_expires_at } : {}),
    ...(info.privacy_mode ? { privacy_mode: info.privacy_mode } : {}),
    ...(Number(info.expires_at) > 0
      ? { expires_at: new Date(Number(info.expires_at) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z') }
      : {}),
    ...(Boolean(info.chatgpt_account_is_fedramp) ? { chatgpt_account_is_fedramp: true } : {}),
  };
  const imported = importAccounts(input, { content: JSON.stringify(document) });
  if (!imported.accountId) throw new Error("OAuth 回调未返回平台账号ID");
  return {
    id: imported.accountId,
    email: String(token?.email ?? "")
      .toLowerCase()
      .trim(),
    planType: String(token?.plan_type ?? "").trim(),
    updated: Number(imported.updated ?? 0) > 0,
    message: String(imported.message ?? "").trim(),
  };
}

function importResultFromSub2API(data: any, outerMessage = "") {
  const items = Array.isArray(data?.items) ? data.items : [];
  let importedId = 0;
  for (const item of items) {
    const id = accountId(item.account_id);
    if (!id) continue;
    if (importedId && importedId !== id) { importedId = 0; break; }
    importedId = id;
  }
  const total = Number(data?.total ?? 0),
    created = Number(data?.created ?? 0),
    updated = Number(data?.updated ?? 0),
    skipped = Number(data?.skipped ?? 0),
    failed = Number(data?.failed ?? 0);
  const messageFor = (action: string) =>
    String(
      items.find(
        (item: any) =>
          String(item.action ?? "")
            .trim()
            .toLowerCase() === action && String(item.message ?? "").trim(),
      )?.message ?? "",
    ).trim();
  const result = {
    type: "complete",
    accountId: importedId,
    status:
      failed > 0
        ? "failed"
        : skipped > 0 && created + updated === 0
          ? "skipped"
          : "success",
    result:
      failed > 0
        ? "failed"
        : skipped > 0 && created + updated === 0
          ? "skipped"
          : updated > 0 && created === 0
            ? "updated"
            : created > 0
              ? "created"
              : "success",
    message:
      failed > 0
        ? messageFor("failed")
        : skipped > 0 && created + updated === 0
          ? messageFor("skipped")
          : String(outerMessage).trim(),
    total,
    imported: created,
    updated,
    skipped,
    failed,
  };
  return result;
}

export function importAccounts(
  input: AuthPlatformClientConfig,
  requestInput: any,
) {
  const config = clientConfig(input);
  const bytes = requestInput.contentBase64
    ? base64ToBytes(String(requestInput.contentBase64))
    : utf8ToBytes(String(requestInput.content ?? ""));
  const text = bytesToUtf8(bytes);
  if (!text.trim()) throw new Error("import content is empty");
  const kind = String(requestInput.kind ?? "")
    .trim()
    .toLowerCase();
  if (config.platform === "codex2api" && kind === "agent_identity") {
    const response = request(
      input,
      "/api/admin/accounts/codex/agent-identity",
      "POST",
      {
        auth_json: text,
        ...(requestInput.proxyUrl ? { proxy_url: requestInput.proxyUrl } : {}),
      },
    );
    const id = accountId(response.data?.id);
    if (!id)
      throw new Error(
        "codex2api agent identity import did not return account ID",
      );
    return {
      type: "complete",
      accountId: id,
      status: "success",
      result: "created",
      message: String(response.data?.message ?? "").trim(),
      total: 1,
      success: 1,
    };
  }
  if (config.platform === "sub2api" && kind === "codex_personal_access_token") {
    const response = request(
      input,
      "/api/v1/admin/openai/create-from-codex-pat",
      "POST",
      {
        access_token: text,
        skip_default_group_bind: true,
        ...(requestInput.name ? { name: requestInput.name } : {}),
      },
    );
    const data = requireSub2APISuccess(response.data);
    const id = accountId(data?.account_id) || accountId(data?.id);
    return {
      type: "complete",
      accountId: id,
      status: "success",
      result: "created",
      message: String(data?.message ?? response.data?.message ?? "").trim(),
      total: 1,
      success: 1,
    };
  }
  if (config.platform === "sub2api") {
    const response = request(
      input,
      "/api/v1/admin/accounts/import/codex-session",
      "POST",
      { content: text, update_existing: true, skip_default_group_bind: true },
    );
    const data = requireSub2APISuccess(response.data);
    return importResultFromSub2API(data, response.data?.message);
  }
  const boundary = `----am${Math.random().toString(16).slice(2)}`;
  const format =
    kind === "codex_personal_access_token"
      ? "at_txt"
      : String(requestInput.format ?? "json");
  const filename = String(
    requestInput.filename ??
      (kind === "codex_personal_access_token"
        ? "codex-pat.txt"
        : "accounts.json"),
  );
  const fields = [
    `--${boundary}\r\nContent-Disposition: form-data; name="format"\r\n\r\n${format}\r\n`,
  ];
  if (requestInput.proxyUrl)
    fields.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="proxy_url"\r\n\r\n${requestInput.proxyUrl}\r\n`,
    );
  if (requestInput.allowDuplicate)
    fields.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="allow_duplicate"\r\n\r\ntrue\r\n`,
    );
  fields.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const head = utf8ToBytes(fields.join(""));
  const tail = utf8ToBytes(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  const response = request(input, "/api/admin/accounts/import", "POST", body, {
    Accept: "application/json, text/event-stream",
    "Content-Type": `multipart/form-data; boundary=${boundary}`,
  });
  const payload = response.data;
  return {
    type: String(payload?.type ?? ""),
    accountId: accountId(
      payload?.account_id ??
        payload?.accountId ??
        payload?.id ??
        payload?.items?.[0]?.account_id,
    ),
    status: String(payload?.status ?? ""),
    result: String(payload?.result ?? ""),
    message: String(payload?.message ?? "").trim(),
    current: Number(payload?.current ?? 0),
    total: Number(payload?.total ?? 0),
    success: Number(payload?.success ?? 0),
    imported: Number(payload?.imported ?? 0),
    updated: Number(payload?.updated ?? 0),
    skipped: Number(payload?.skipped ?? 0),
    failed: Number(payload?.failed ?? 0),
  };
}

export function listAccounts(
  input: AuthPlatformClientConfig,
): PlatformAccount[] {
  const config = clientConfig(input);
  const items: any[] = [];
  if (config.platform === "codex2api") {
    items.push(...(request(input, "/api/admin/accounts").data?.accounts ?? []));
  } else {
    for (let page = 1; ; page += 1) {
      const data = requireSub2APISuccess(
        request(
          input,
          `/api/v1/admin/accounts?page=${page}&page_size=1000&platform=openai&type=oauth`,
        ).data,
      );
      items.push(...(data?.items ?? []));
      if (page >= Number(data?.pages ?? 1) || !(data?.items ?? []).length)
        break;
    }
  }
  return items.map((item) => ({
    id: accountId(item.id),
    email: String(item.email ?? item.credentials?.email ?? "")
      .trim()
      .toLowerCase(),
    chatgptAccountId: String(
      item.chatgpt_account_id ?? item.credentials?.chatgpt_account_id ?? "",
    ).trim(),
    status: String(item.status ?? "")
      .trim()
      .toLowerCase(),
    errorMessage: String(item.error_message ?? "").trim(),
    atOnly: Boolean(
      item.credentials_status?.has_access_token &&
      !item.credentials_status?.has_refresh_token,
    ),
    groupIds: Array.isArray(item.group_ids) ? item.group_ids : [],
    createdAt: String(item.created_at ?? "").trim(),
  }));
}

export function listAccountGroups(
  input: AuthPlatformClientConfig,
): PlatformAccountGroup[] {
  const config = clientConfig(input);
  const data =
    config.platform === "sub2api"
      ? requireSub2APISuccess(
          request(input, "/api/v1/admin/groups/all?platform=openai").data,
        )
      : request(input, "/api/admin/account-groups").data;
  const groups = (data?.groups ?? data) as any[];
  return [...groups]
    .map((item) => ({
      id: accountId(item.id),
      name: String(item.name ?? "").trim(),
      description: String(item.description ?? "").trim(),
      color: String(item.color ?? "").trim(),
      sortOrder: Number(item.sort_order ?? 0),
      memberCount: Number(item.member_count ?? 0),
    }))
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.id - b.id ||
        a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    );
}

export function updateAccount(
  input: AuthPlatformClientConfig,
  accountIdValue: number,
  update: { groupIds?: number[]; disable?: boolean },
) {
  if (accountIdValue <= 0) throw new Error("platform account ID is invalid");
  if ((!update.groupIds || update.groupIds.length === 0) && !update.disable)
    throw new Error("platform account update is empty");
  const config = clientConfig(input);
  const body =
    config.platform === "codex2api"
      ? {
          ids: [accountIdValue],
          ...(update.groupIds?.length ? { group_ids: update.groupIds } : {}),
          ...(update.disable ? { enabled: false } : {}),
        }
      : {
          account_ids: [accountIdValue],
          ...(update.groupIds?.length ? { group_ids: update.groupIds } : {}),
          ...(update.disable ? { status: "inactive" } : {}),
        };
  const data =
    config.platform === "sub2api"
      ? requireSub2APISuccess(
          request(input, "/api/v1/admin/accounts/bulk-update", "POST", body)
            .data,
        )
      : request(input, "/api/admin/accounts/batch-update", "POST", body).data;
  if (config.platform === "sub2api" && Number(data?.failed ?? 0) > 0)
    throw new Error(
      `sub2api account update failed: failed=${Number(data.failed)}`,
    );
}

export function deleteAccount(
  input: AuthPlatformClientConfig,
  accountIdValue: number,
) {
  if (accountIdValue <= 0) return;
  const config = clientConfig(input);
  const response = request(
    input,
    `${config.platform === "codex2api" ? "/api/admin/accounts/" : "/api/v1/admin/accounts/"}${accountIdValue}`,
    "DELETE",
  );
  if (config.platform === "sub2api") requireSub2APISuccess(response.data);
}
