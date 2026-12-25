import { emulatorPullFile } from '@am/compat';
import { PACKAGE_VENDING } from './assets.ts';
import { shellRoot, shortRandHex, type EmulatorNode } from './frida.ts';
import { columnNames, parseTable, type SqliteValue } from './sqlite_parser.ts';

const PLAY_LIBRARY_DB_REMOTE = `/data/data/${PACKAGE_VENDING}/databases/library.db`;

export interface LibrarySubRow {
  account: string;
  docId: string;
  product: string;
  initMillis: number;
  untilMillis: number;
  autoRenew: boolean;
  token: string;
  purchaseTime: number;
  productIds: string[];
  orderId: string;
  state: number;
}

export function readLibraryDB(node: EmulatorNode, accountEmail?: string): LibrarySubRow[] {
  const tmpRemote = `/data/local/tmp/g1_lib_${shortRandHex(4)}.db`;
  try {
    const cpCmd =
      `if [ -f ${PLAY_LIBRARY_DB_REMOTE} ]; then cp ${PLAY_LIBRARY_DB_REMOTE} ${tmpRemote} && chmod 666 ${tmpRemote} && echo __OK__; else echo __MISSING__; fi`;
    const out = shellRoot(node, cpCmd);
    if (out.includes('__MISSING__')) {
      return [];
    }
    if (!out.includes('__OK__')) {
      throw new Error(`复制 Play library.db 未确认成功: ${out.trim()}`);
    }
    const raw = emulatorPullFile(node, tmpRemote);
    if (!raw || raw.length === 0) {
      return [];
    }
    return parseLibraryDBBytes(raw, accountEmail);
  } finally {
    try {
      shellRoot(node, `rm -f ${tmpRemote}`);
    } catch {
      // best effort
    }
  }
}

export function parseLibraryDBBytes(raw: Uint8Array, accountEmail?: string): LibrarySubRow[] {
  const targetAccount = String(accountEmail ?? '').trim().toLowerCase();
  let table;
  try {
    table = parseTable(raw, 'ownership');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('table "ownership" not found')) {
      return [];
    }
    throw new Error(`查询 library.db ownership 表失败: ${msg}`);
  }

  const cols = columnNames(table.sql);
  const colIdx = new Map<string, number>();
  cols.forEach((name, i) => {
    colIdx.set(name.trim().toLowerCase(), i);
  });

  const getString = (row: SqliteValue[], name: string): string => {
    const idx = colIdx.get(name);
    if (idx === undefined || idx >= row.length) return '';
    const v = row[idx];
    return typeof v === 'string' ? v : '';
  };

  const getInt64 = (row: SqliteValue[], name: string): number => {
    const idx = colIdx.get(name);
    if (idx === undefined || idx >= row.length) return 0;
    const v = row[idx];
    return typeof v === 'number' ? v : 0;
  };

  const result: LibrarySubRow[] = [];
  for (const r of table.rows) {
    const doc = getString(r, 'doc_id').trim();
    if (!doc.startsWith('subs:')) continue;
    const parts = doc.split(':');
    const product = parts[parts.length - 1] ?? '';
    const rowAccount = getString(r, 'account').trim();
    if (targetAccount && rowAccount.toLowerCase() !== targetAccount) continue;
    const row: LibrarySubRow = {
      account: rowAccount,
      docId: doc,
      product,
      initMillis: getInt64(r, 'subs_initiation_time'),
      untilMillis: getInt64(r, 'subs_valid_until_time'),
      autoRenew: getInt64(r, 'subs_auto_renewing') !== 0,
      token: '',
      purchaseTime: 0,
      productIds: [],
      orderId: '',
      state: -1,
    };

    const rawJSON = getString(r, 'inapp_purchase_data').trim();
    if (rawJSON) {
      try {
        const parsed = JSON.parse(rawJSON) as {
          purchaseToken?: unknown;
          purchaseTime?: unknown;
          productIds?: unknown;
          productId?: unknown;
          orderId?: unknown;
          purchaseState?: unknown;
        };
        if (typeof parsed.purchaseToken === 'string') {
          row.token = parsed.purchaseToken.trim();
        }
        if (typeof parsed.purchaseTime === 'number') {
          row.purchaseTime = parsed.purchaseTime;
        }
        if (typeof parsed.orderId === 'string') {
          row.orderId = parsed.orderId.trim();
        }
        if (Array.isArray(parsed.productIds) && parsed.productIds.length > 0) {
          row.productIds = parsed.productIds.map((p) => String(p));
        } else if (typeof parsed.productId === 'string' && parsed.productId) {
          row.productIds = [parsed.productId];
        }
        if (typeof parsed.purchaseState === 'number') {
          row.state = parsed.purchaseState;
        }
      } catch {
        // ignore invalid purchase json
      }
    }
    result.push(row);
  }
  return result;
}

export function bestToken(items: LibrarySubRow[], prefer: string, nowMs: number): string {
  if (!items || items.length === 0) return '';
  const alive = items.filter((it) => it.untilMillis > nowMs);
  let pool = alive.length > 0 ? [...alive] : [...items];
  if (prefer) {
    const hit = pool.filter((it) => it.product.includes(prefer));
    if (hit.length > 0) pool = hit;
  }
  pool.sort((a, b) => b.untilMillis - a.untilMillis);
  for (const it of pool) {
    if (it.token) return it.token;
  }
  return '';
}

export function newestToken(
  items: LibrarySubRow[],
): { token: string; row?: LibrarySubRow; found: boolean } {
  const cands = items.filter((it) => Boolean(it.token));
  if (cands.length === 0) {
    return { token: '', found: false };
  }
  cands.sort((a, b) => b.purchaseTime - a.purchaseTime);
  return { token: cands[0].token, row: cands[0], found: true };
}

export function libraryRowsByProduct(items: LibrarySubRow[]): Record<string, LibrarySubRow> {
  const out: Record<string, LibrarySubRow> = {};
  for (const it of items) {
    out[it.product] = it;
  }
  return out;
}

export function formatMillis(ms: number): string {
  if (ms <= 0) return '-';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function daysLeft(ms: number, nowUnixSeconds: number): number {
  if (ms <= 0) return 0;
  return Math.trunc((Math.trunc(ms / 1000) - Math.trunc(nowUnixSeconds)) / 86400);
}
