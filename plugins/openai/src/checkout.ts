import { lookupCountryISO2 } from './country_catalog.ts';

export interface CheckoutRegion {
  country: string;
  currency: string;
  label: string;
  browserLocale: string;
  timezone: string;
}

const RAW_REGIONS: Array<Omit<CheckoutRegion, 'label'>> = [
  { country: 'US', currency: 'USD', browserLocale: 'en-US', timezone: 'America/Los_Angeles' },
  { country: 'BR', currency: 'BRL', browserLocale: 'pt-BR', timezone: 'America/Sao_Paulo' },
  { country: 'DE', currency: 'EUR', browserLocale: 'de-DE', timezone: 'Europe/Berlin' },
  { country: 'FR', currency: 'EUR', browserLocale: 'fr-FR', timezone: 'Europe/Paris' },
  { country: 'GB', currency: 'GBP', browserLocale: 'en-GB', timezone: 'Europe/London' },
  { country: 'CA', currency: 'CAD', browserLocale: 'en-CA', timezone: 'America/Toronto' },
  { country: 'AU', currency: 'AUD', browserLocale: 'en-AU', timezone: 'Australia/Sydney' },
  { country: 'JP', currency: 'JPY', browserLocale: 'ja-JP', timezone: 'Asia/Tokyo' },
  { country: 'PH', currency: 'PHP', browserLocale: 'en-US', timezone: 'Asia/Manila' },
  { country: 'TR', currency: 'TRY', browserLocale: 'tr-TR', timezone: 'Europe/Istanbul' },
];

const REGIONS: CheckoutRegion[] = RAW_REGIONS.map((item) => {
  const c = lookupCountryISO2(item.country);
  if (!c) {
    throw new Error(`Checkout country is invalid: ${item.country}`);
  }
  return {
    ...item,
    country: c.iso2,
    label: `${c.chineseName} / ${item.currency}`,
  };
});

export function checkoutRegions(): CheckoutRegion[] {
  return REGIONS.map((r) => ({ ...r }));
}

export function lookupCheckoutRegion(country: string): CheckoutRegion {
  let code = country.trim().toUpperCase();
  if (!code) {
    code = 'PH';
  }
  const found = REGIONS.find((r) => r.country === code);
  if (!found) {
    throw new Error(`不支持的 Checkout 国家: ${code}`);
  }
  return { ...found };
}
