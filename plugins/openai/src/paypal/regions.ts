import { lookupCountryISO2 } from '../country_catalog.ts';

export interface PayPalBillingAddress {
  line1: string;
  city: string;
  state: string;
  postalCode: string;
}

export interface PayPalRegion {
  country: string;
  currency: string;
  label: string;
  browserLocale: string;
  elementsLocale: string;
  timezone: string;
  phonePrefix: string;
  billingNames: string[];
  billing: PayPalBillingAddress[];
}

interface RawPayPalRegion {
  country: string;
  currency: string;
  browserLocale: string;
  elementsLocale: string;
  timezone: string;
  billingNames: string[];
  billing: PayPalBillingAddress[];
}

const RAW_PAYPAL_REGIONS: RawPayPalRegion[] = [
  {
    country: 'US',
    currency: 'USD',
    browserLocale: 'en-US',
    elementsLocale: 'en',
    timezone: 'America/Los_Angeles',
    billingNames: ['James Smith', 'John Brown', 'Michael Johnson'],
    billing: [
      { line1: '3110 Sunset Boulevard', city: 'Los Angeles', state: 'CA', postalCode: '90026' },
      { line1: '1200 Market Street', city: 'San Francisco', state: 'CA', postalCode: '94102' },
    ],
  },
  {
    country: 'BR',
    currency: 'BRL',
    browserLocale: 'pt-BR',
    elementsLocale: 'pt-BR',
    timezone: 'America/Sao_Paulo',
    billingNames: ['Lucas Silva', 'Gabriel Santos', 'Julia Oliveira'],
    billing: [
      { line1: '100 Avenida Paulista', city: 'Sao Paulo', state: 'SP', postalCode: '01310-100' },
      { line1: '500 Avenida Atlantica', city: 'Rio de Janeiro', state: 'RJ', postalCode: '22010-000' },
    ],
  },
  {
    country: 'DE',
    currency: 'EUR',
    browserLocale: 'de-DE',
    elementsLocale: 'de',
    timezone: 'Europe/Berlin',
    billingNames: ['Lukas Schneider', 'Felix Muller', 'Marie Wagner'],
    billing: [
      { line1: 'Friedrichstrasse 123', city: 'Berlin', state: 'BE', postalCode: '10117' },
      { line1: 'Leopoldstrasse 50', city: 'Munich', state: 'BY', postalCode: '80802' },
    ],
  },
  {
    country: 'FR',
    currency: 'EUR',
    browserLocale: 'fr-FR',
    elementsLocale: 'fr',
    timezone: 'Europe/Paris',
    billingNames: ['Louis Martin', 'Gabriel Bernard', 'Emma Dubois'],
    billing: [
      { line1: '25 Avenue des Champs-Elysees', city: 'Paris', state: 'Ile-de-France', postalCode: '75008' },
      { line1: '10 Rue de la Republique', city: 'Lyon', state: 'Auvergne-Rhone-Alpes', postalCode: '69001' },
    ],
  },
  {
    country: 'GB',
    currency: 'GBP',
    browserLocale: 'en-GB',
    elementsLocale: 'en',
    timezone: 'Europe/London',
    billingNames: ['Oliver Smith', 'George Taylor', 'Olivia Johnson'],
    billing: [
      { line1: '221B Baker Street', city: 'London', state: 'England', postalCode: 'NW1 6XE' },
      { line1: '45 Deansgate', city: 'Manchester', state: 'England', postalCode: 'M3 2AY' },
    ],
  },
  {
    country: 'CA',
    currency: 'CAD',
    browserLocale: 'en-CA',
    elementsLocale: 'en',
    timezone: 'America/Toronto',
    billingNames: ['Liam Martin', 'Noah Wilson', 'Emma Brown'],
    billing: [
      { line1: '100 King Street West', city: 'Toronto', state: 'ON', postalCode: 'M5X 1A9' },
      { line1: '555 West Hastings Street', city: 'Vancouver', state: 'BC', postalCode: 'V6B 4N6' },
    ],
  },
  {
    country: 'AU',
    currency: 'AUD',
    browserLocale: 'en-AU',
    elementsLocale: 'en',
    timezone: 'Australia/Sydney',
    billingNames: ['Jack Wilson', 'Oliver Taylor', 'Charlotte Smith'],
    billing: [
      { line1: '88 George Street', city: 'Sydney', state: 'NSW', postalCode: '2000' },
      { line1: '120 Collins Street', city: 'Melbourne', state: 'VIC', postalCode: '3000' },
    ],
  },
  {
    country: 'JP',
    currency: 'JPY',
    browserLocale: 'ja-JP',
    elementsLocale: 'ja',
    timezone: 'Asia/Tokyo',
    billingNames: ['Haruto Sato', 'Yuto Suzuki', 'Yui Tanaka'],
    billing: [
      { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0005' },
      { line1: '2-8-1 Nishi-Shinjuku', city: 'Shinjuku-ku', state: 'Tokyo', postalCode: '160-0023' },
      { line1: '1-1 Umeda', city: 'Kita-ku Osaka', state: 'Osaka', postalCode: '530-0001' },
    ],
  },
  {
    country: 'PH',
    currency: 'PHP',
    browserLocale: 'en-US',
    elementsLocale: 'en',
    timezone: 'Asia/Manila',
    billingNames: ['Juan Dela Cruz', 'Maria Santos', 'Jose Reyes'],
    billing: [
      { line1: '6789 Ayala Avenue', city: 'Makati', state: 'Metro Manila', postalCode: '1226' },
      { line1: '1000 Roxas Boulevard', city: 'Manila', state: 'Metro Manila', postalCode: '1000' },
    ],
  },
  {
    country: 'TR',
    currency: 'TRY',
    browserLocale: 'tr-TR',
    elementsLocale: 'tr',
    timezone: 'Europe/Istanbul',
    billingNames: ['Ahmet Yilmaz', 'Mehmet Kaya', 'Elif Demir'],
    billing: [
      { line1: 'Istiklal Caddesi 10', city: 'Istanbul', state: 'Istanbul', postalCode: '34433' },
      { line1: 'Ataturk Bulvari 50', city: 'Ankara', state: 'Ankara', postalCode: '06420' },
    ],
  },
];

const BUILT_PAYPAL_REGIONS: PayPalRegion[] = RAW_PAYPAL_REGIONS.map((raw) => {
  const country = lookupCountryISO2(raw.country);
  if (!country || !country.callingCode) {
    throw new Error(`PayPal country is invalid: ${raw.country}`);
  }
  return {
    ...raw,
    country: country.iso2,
    label: `${country.chineseName} / ${raw.currency}`,
    phonePrefix: `+${country.callingCode}`,
  };
});

export function payPalRegions(): PayPalRegion[] {
  return BUILT_PAYPAL_REGIONS.map((r) => ({ ...r }));
}

export function lookupPayPalRegion(country: string): PayPalRegion {
  const norm = String(country ?? '').trim().toUpperCase() || 'US';
  const found = BUILT_PAYPAL_REGIONS.find((r) => r.country === norm);
  if (!found) {
    throw new Error(`不支持的 Checkout 国家: ${norm}`);
  }
  return found;
}
