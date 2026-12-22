import {
  base64UrlEncode,
  hexToBytes,
  randomHex as compatRandomHex,
  randomInt as compatRandomInt,
} from '@am/compat';

const FIRST_NAMES = [
  'James', 'John', 'Robert', 'Michael', 'William', 'David', 'Richard', 'Joseph', 'Thomas', 'Christopher',
  'Mary', 'Patricia', 'Jennifer', 'Linda', 'Barbara', 'Elizabeth', 'Susan', 'Jessica', 'Sarah', 'Karen',
  'Daniel', 'Matthew', 'Anthony', 'Mark', 'Donald', 'Steven', 'Andrew', 'Paul', 'Joshua', 'Kenneth',
  'Emma', 'Olivia', 'Ava', 'Isabella', 'Sophia', 'Mia', 'Charlotte', 'Amelia', 'Harper', 'Evelyn',
];

const LAST_NAMES = [
  'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez',
  'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin',
  'Lee', 'Perez', 'Thompson', 'White', 'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson',
];

export const DEFAULT_BROWSER_RUNTIME_PROFILE = {
  browserMajorVersion: '152',
  browserFullVersion: '152.0',
  tlsClientProfile: 'firefox_152',
  randomTlsExtensionOrder: false,
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0',
  navigatorPlatform: 'Win32',
  architecture: 'x86',
  bitness: '64',
  platformVersion: '10.0.0',
} as const;

export function randomBytes(length: number): Uint8Array {
  if (length <= 0) {
    return new Uint8Array(0);
  }
  return hexToBytes(compatRandomHex(length));
}

export function randomInt(max: number): number {
  if (max <= 0) {
    return 0;
  }
  return compatRandomInt(max);
}

export function randomB64Url(size = 32): string {
  const n = size <= 0 ? 32 : size;
  return base64UrlEncode(randomBytes(n));
}

export function randomHex(byteLength: number): string {
  return compatRandomHex(byteLength);
}

export function randomUUID(): string {
  const buf = randomBytes(16);
  buf[6] = ((buf[6] ?? 0) & 0x0f) | 0x40;
  buf[8] = ((buf[8] ?? 0) & 0x3f) | 0x80;
  let hex = '';
  for (let i = 0; i < buf.length; i += 1) {
    hex += (buf[i] ?? 0).toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function generatePassword(): string {
  return `Aa1-${randomB64Url(18)}!`;
}

export function registrationPassword(existingPassword: string): string {
  const trimmed = existingPassword.trim();
  if (trimmed.length >= 12) {
    return trimmed;
  }
  return generatePassword();
}

export function protocolDisplayName(): string {
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const length = 5 + randomInt(4);
  let out = 'Lu';
  for (let i = 0; i < length; i += 1) {
    out += letters[randomInt(letters.length)];
  }
  return out;
}

export interface RegistrationProfile {
  firstName: string;
  lastName: string;
  birthYear: string;
  birthMonth: string;
  birthDay: string;
}

function currentUtcYear(): number {
  const now = am.runtime.now();
  return new Date(now.unixMs).getUTCFullYear();
}

export function fullNameOfProfile(p: RegistrationProfile): string {
  return `${p.firstName.trim()} ${p.lastName.trim()}`.trim();
}

export function ageOfProfile(p: RegistrationProfile): string {
  const year = Number.parseInt(p.birthYear.trim(), 10);
  if (!Number.isFinite(year) || year <= 0) {
    return '21';
  }
  const age = currentUtcYear() - year;
  if (age < 18 || age > 90) {
    return '21';
  }
  return String(age);
}

export function birthdateOfProfile(p: RegistrationProfile): string {
  let year = Number.parseInt(p.birthYear.trim(), 10);
  if (!Number.isFinite(year) || year <= 0) {
    year = currentUtcYear() - 21;
  }
  let month = Number.parseInt(p.birthMonth.trim(), 10);
  if (!Number.isFinite(month) || month < 1 || month > 12) {
    month = 1;
  }
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let day = Number.parseInt(p.birthDay.trim(), 10);
  if (!Number.isFinite(day) || day < 1 || day > maxDay) {
    day = 1;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function generateRegistrationProfile(): RegistrationProfile {
  const age = 19 + randomInt(7);
  const year = currentUtcYear() - age;
  const month = 1 + randomInt(12);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = 1 + randomInt(maxDay);
  return {
    firstName: FIRST_NAMES[randomInt(FIRST_NAMES.length)] ?? 'James',
    lastName: LAST_NAMES[randomInt(LAST_NAMES.length)] ?? 'Smith',
    birthYear: String(year),
    birthMonth: String(month),
    birthDay: String(day),
  };
}
