import { runtimeReadAsset } from '@am/compat';

export const FRIDA_VERSION = '16.5.9';
export const FRIDA_INJECT_REMOTE = '/data/local/tmp/frida-inject';
export const BILLING_MODULE_REMOTE = '/data/local/tmp/module_billing910.apk';

export const PACKAGE_VENDING = 'com.android.vending';
export const PACKAGE_GOOGLE_ONE = 'com.google.android.apps.subscriptions.red';
export const PACKAGE_GMS = 'com.google.android.gms';
export const PACKAGE_GOOGLE_INSTALLER = 'com.nemu.googleinstaller';

export const ASSET_BILLING_JS = 'assets/billing.js';
export const ASSET_GOOGLE_INSTALLER_APK = 'assets/googleinstaller.apk';
export const ASSET_BILLING_MODULE_APK = 'assets/module_billing910.apk';

export const BILLING_MODULE_EXPECTED_SHA =
  '3888ec5764e93871df09685394e12c5f307b3d33ec8b38efe111feba1e9694c5';
export const GOOGLE_INSTALLER_EXPECTED_SHA =
  '2c920449e6b5aec923c487cd618f189768ae20734201d568672fd26f0caa6db3';

export function readBillingJSAsset(): string {
  const res = runtimeReadAsset({ path: ASSET_BILLING_JS, encoding: 'utf8' });
  const text = String(res.data ?? '');
  if (!text) {
    throw new Error('embedded billing.js is empty');
  }
  return text;
}

function readAndVerifyAPKBase64(assetPath: string, expectedSha256: string, label: string): string {
  const res = runtimeReadAsset({ path: assetPath, encoding: 'base64' });
  const dataBase64 = String(res.data ?? '').trim();
  if (!dataBase64) {
    throw new Error(`embedded ${label} is empty`);
  }
  const hashed = am.crypto.hash({
    algorithm: 'sha256',
    dataBase64,
    outputEncoding: 'hex',
  });
  const digest = String(hashed.digest ?? '').trim().toLowerCase();
  if (digest !== expectedSha256) {
    throw new Error(`embedded ${label} SHA-256 mismatch: got ${digest}, want ${expectedSha256}`);
  }
  return dataBase64;
}

export function readBillingModuleAPKBase64(): string {
  return readAndVerifyAPKBase64(
    ASSET_BILLING_MODULE_APK,
    BILLING_MODULE_EXPECTED_SHA,
    'module_billing910.apk',
  );
}

export function readBillingModuleSize(): number {
  const res = runtimeReadAsset({ path: ASSET_BILLING_MODULE_APK, encoding: 'base64' });
  return Number(res.totalSize ?? 0);
}

export function readGoogleInstallerAPKBase64(): string {
  return readAndVerifyAPKBase64(
    ASSET_GOOGLE_INSTALLER_APK,
    GOOGLE_INSTALLER_EXPECTED_SHA,
    'googleinstaller.apk',
  );
}
