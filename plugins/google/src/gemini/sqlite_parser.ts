// Pure TypeScript SQLite3 B-tree table parser for Play Store library.db in ES2020 JS runtime.

export type SqliteValue = null | number | bigint | Uint8Array | string;

export interface SqliteTable {
  name: string;
  sql: string;
  rows: SqliteValue[][];
}

function readUint16BE(data: Uint8Array, offset: number): number {
  return ((data[offset] << 8) | data[offset + 1]) >>> 0;
}

function readUint32BE(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] << 24) |
      (data[offset + 1] << 16) |
      (data[offset + 2] << 8) |
      data[offset + 3]) >>>
    0
  );
}

function readFloat64BE(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset, 8);
  return view.getFloat64(0, false);
}

function utf8Decode(data: Uint8Array): string {
  return new TextDecoder('utf-8').decode(data);
}

function asciiEquals(data: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > data.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (data[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function databaseLayout(data: Uint8Array): { pageSize: number; reserved: number } {
  if (data.length < 100 || !asciiEquals(data, 0, 'SQLite format 3\x00')) {
    throw new Error('sqliteparser: invalid SQLite header');
  }
  let pageSize = readUint16BE(data, 16);
  if (pageSize === 1) {
    pageSize = 65536;
  }
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) {
    throw new Error(`sqliteparser: invalid page size ${pageSize}`);
  }
  const reserved = data[20];
  if (reserved >= pageSize) {
    throw new Error('sqliteparser: invalid reserved byte count');
  }
  if (data.length % pageSize !== 0) {
    throw new Error('sqliteparser: truncated database image');
  }
  return { pageSize, reserved };
}

function readVarint(data: Uint8Array, offset: number, endLimit = data.length): [bigint, number] {
  let value = 0n;
  for (let i = 0; i < 9; i++) {
    const idx = offset + i;
    if (idx >= endLimit) {
      throw new Error('sqliteparser: truncated varint');
    }
    const b = data[idx];
    if (i === 8) {
      value = (value << 8n) | BigInt(b);
      return [value, 9];
    }
    value = (value << 7n) | BigInt(b & 0x7f);
    if ((b & 0x80) === 0) {
      return [value, i + 1];
    }
  }
  throw new Error('sqliteparser: invalid varint');
}

function serialSize(serial: bigint): number {
  if (serial === 0n || serial === 8n || serial === 9n) return 0;
  if (serial === 1n) return 1;
  if (serial === 2n) return 2;
  if (serial === 3n) return 3;
  if (serial === 4n) return 4;
  if (serial === 5n) return 6;
  if (serial === 6n || serial === 7n) return 8;
  if (serial >= 12n) {
    if (serial % 2n === 0n) {
      return Number((serial - 12n) / 2n);
    }
    return Number((serial - 13n) / 2n);
  }
  return -1;
}

function decodeSignedInt(data: Uint8Array): number {
  let v = 0n;
  for (let i = 0; i < data.length; i++) {
    v = (v << 8n) | BigInt(data[i]);
  }
  const bits = BigInt(data.length * 8);
  const signBit = 1n << (bits - 1n);
  if ((v & signBit) !== 0n) {
    v -= 1n << bits;
  }
  return Number(v);
}

function decodeValue(serial: bigint, data: Uint8Array): SqliteValue {
  if (serial === 0n) return null;
  if (serial === 8n) return 0;
  if (serial === 9n) return 1;
  if (serial === 7n) return readFloat64BE(data);
  if (serial >= 1n && serial <= 6n) return decodeSignedInt(data);
  if (serial >= 12n) {
    if (serial % 2n === 0n) {
      return new Uint8Array(data);
    }
    return utf8Decode(data);
  }
  throw new Error(`sqliteparser: unsupported serial type ${serial.toString()}`);
}

function decodeRecord(payload: Uint8Array): SqliteValue[] {
  const [headerSizeBig, n] = readVarint(payload, 0, payload.length);
  const headerSize = Number(headerSizeBig);
  if (headerSize < n || headerSize > payload.length) {
    throw new Error('sqliteparser: invalid record header');
  }
  const serials: bigint[] = [];
  for (let pos = n; pos < headerSize; ) {
    const [serial, size] = readVarint(payload, pos, headerSize);
    serials.push(serial);
    pos += size;
  }
  let pos = headerSize;
  const values: SqliteValue[] = [];
  for (const serial of serials) {
    const size = serialSize(serial);
    if (size < 0 || pos + size > payload.length) {
      throw new Error('sqliteparser: invalid record value size');
    }
    values.push(decodeValue(serial, payload.subarray(pos, pos + size)));
    pos += size;
  }
  return values;
}

function readTable(
  data: Uint8Array,
  pageSize: number,
  reserved: number,
  root: number,
): SqliteValue[][] {
  const rows: SqliteValue[][] = [];
  const visited = new Set<number>();

  const visit = (pageNo: number): void => {
    if (pageNo === 0 || visited.has(pageNo)) {
      throw new Error(`sqliteparser: invalid or repeated page ${pageNo}`);
    }
    visited.add(pageNo);
    const start = (pageNo - 1) * pageSize;
    const end = start + pageSize;
    if (start < 0 || end > data.length) {
      throw new Error(`sqliteparser: page ${pageNo} outside database image`);
    }
    const page = data.subarray(start, end);
    const base = pageNo === 1 ? 100 : 0;
    if (base >= page.length) {
      throw new Error('sqliteparser: malformed page 1');
    }
    const pageType = page[base];
    if (pageType !== 0x05 && pageType !== 0x0d) {
      throw new Error(`sqliteparser: page ${pageNo} is not a table b-tree page`);
    }
    const headerSize = pageType === 0x05 ? 12 : 8;
    if (base + headerSize > page.length) {
      throw new Error('sqliteparser: truncated b-tree header');
    }
    const cells = readUint16BE(page, base + 3);
    const pointerStart = base + headerSize;
    if (pointerStart + cells * 2 > page.length) {
      throw new Error('sqliteparser: invalid cell pointer array');
    }
    if (pageType === 0x05) {
      for (let i = 0; i < cells; i++) {
        const cell = readUint16BE(page, pointerStart + i * 2);
        if (cell + 4 > page.length) {
          throw new Error('sqliteparser: invalid interior cell');
        }
        visit(readUint32BE(page, cell));
      }
      const right = readUint32BE(page, base + 8);
      visit(right);
      return;
    }
    const usableEnd = page.length - reserved;
    for (let i = 0; i < cells; i++) {
      const cell = readUint16BE(page, pointerStart + i * 2);
      if (cell >= usableEnd) {
        throw new Error('sqliteparser: invalid leaf cell');
      }
      const [payloadSizeBig, n] = readVarint(page, cell, usableEnd);
      const [, m] = readVarint(page, cell + n, usableEnd);
      const payloadStart = cell + n + m;
      const payloadSize = Number(payloadSizeBig);
      if (payloadSize > usableEnd - payloadStart) {
        throw new Error(`sqliteparser: overflow payload on page ${pageNo}`);
      }
      rows.push(decodeRecord(page.subarray(payloadStart, payloadStart + payloadSize)));
    }
  };

  visit(root);
  return rows;
}

export function parseTable(database: Uint8Array, name: string): SqliteTable {
  const { pageSize, reserved } = databaseLayout(database);
  const master = readTable(database, pageSize, reserved, 1);
  for (const row of master) {
    if (row.length < 5 || row[0] !== 'table' || row[1] !== name) {
      continue;
    }
    const root = row[3];
    if (typeof root !== 'number' || !Number.isInteger(root) || root < 1) {
      throw new Error(`sqliteparser: invalid root page for "${name}"`);
    }
    const rows = readTable(database, pageSize, reserved, root);
    const sql = typeof row[4] === 'string' ? row[4] : '';
    return { name, sql, rows };
  }
  throw new Error(`sqliteparser: table "${name}" not found`);
}

export function columnNames(createSQL: string): string[] {
  const open = createSQL.indexOf('(');
  const close = createSQL.lastIndexOf(')');
  if (open < 0 || close <= open) {
    return [];
  }
  const parts = createSQL.slice(open + 1, close).split(',');
  const columns: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const fields = trimmed.split(/\s+/);
    const first = fields[0] ?? '';
    const lower = first.toLowerCase();
    if (
      first &&
      lower !== 'constraint' &&
      lower !== 'primary' &&
      lower !== 'unique' &&
      lower !== 'foreign' &&
      lower !== 'check'
    ) {
      columns.push(first.replace(/^[`"[]+|[`"\]]+$/g, ''));
    }
  }
  return columns;
}
