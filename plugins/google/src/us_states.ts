// US state / territory options accepted by policies.google.com/country-association-form.

export interface GoogleUSState {
  code: string;
  chineseName: string;
  englishName: string;
  searchAlias?: string;
}

const GOOGLE_US_STATES: GoogleUSState[] = [
  { code: 'AL', chineseName: '亚拉巴马州', englishName: 'Alabama', searchAlias: '阿拉巴马' },
  { code: 'AK', chineseName: '阿拉斯加州', englishName: 'Alaska' },
  { code: 'AZ', chineseName: '亚利桑那州', englishName: 'Arizona' },
  { code: 'AR', chineseName: '阿肯色州', englishName: 'Arkansas' },
  { code: 'CA', chineseName: '加利福尼亚州', englishName: 'California', searchAlias: '加州' },
  { code: 'CO', chineseName: '科罗拉多州', englishName: 'Colorado' },
  { code: 'CT', chineseName: '康涅狄格州', englishName: 'Connecticut' },
  { code: 'DE', chineseName: '特拉华州', englishName: 'Delaware' },
  { code: 'FL', chineseName: '佛罗里达州', englishName: 'Florida', searchAlias: '佛州' },
  { code: 'GA', chineseName: '乔治亚州', englishName: 'Georgia', searchAlias: '佐治亚' },
  { code: 'HI', chineseName: '夏威夷州', englishName: 'Hawaii' },
  { code: 'ID', chineseName: '爱达荷州', englishName: 'Idaho' },
  { code: 'IL', chineseName: '伊利诺伊州', englishName: 'Illinois' },
  { code: 'IN', chineseName: '印第安纳州', englishName: 'Indiana' },
  { code: 'IA', chineseName: '艾奥瓦州', englishName: 'Iowa', searchAlias: '爱荷华' },
  { code: 'KS', chineseName: '堪萨斯州', englishName: 'Kansas' },
  { code: 'KY', chineseName: '肯塔基州', englishName: 'Kentucky' },
  { code: 'LA', chineseName: '路易斯安那州', englishName: 'Louisiana' },
  { code: 'ME', chineseName: '缅因州', englishName: 'Maine' },
  { code: 'MD', chineseName: '马里兰州', englishName: 'Maryland' },
  { code: 'MA', chineseName: '马萨诸塞州', englishName: 'Massachusetts', searchAlias: '麻省' },
  { code: 'MI', chineseName: '密歇根州', englishName: 'Michigan' },
  { code: 'MN', chineseName: '明尼苏达州', englishName: 'Minnesota' },
  { code: 'MS', chineseName: '密西西比州', englishName: 'Mississippi' },
  { code: 'MO', chineseName: '密苏里州', englishName: 'Missouri' },
  { code: 'MT', chineseName: '蒙大拿州', englishName: 'Montana' },
  { code: 'NE', chineseName: '内布拉斯加州', englishName: 'Nebraska' },
  { code: 'NV', chineseName: '内华达州', englishName: 'Nevada' },
  { code: 'NH', chineseName: '新罕布什尔州', englishName: 'New Hampshire' },
  { code: 'NJ', chineseName: '新泽西州', englishName: 'New Jersey' },
  { code: 'NM', chineseName: '新墨西哥州', englishName: 'New Mexico' },
  { code: 'NY', chineseName: '纽约州', englishName: 'New York', searchAlias: '纽约' },
  { code: 'NC', chineseName: '北卡罗来纳州', englishName: 'North Carolina', searchAlias: '北卡' },
  { code: 'ND', chineseName: '北达科他州', englishName: 'North Dakota' },
  { code: 'OH', chineseName: '俄亥俄州', englishName: 'Ohio' },
  { code: 'OK', chineseName: '俄克拉何马州', englishName: 'Oklahoma' },
  { code: 'OR', chineseName: '俄勒冈州', englishName: 'Oregon' },
  { code: 'PA', chineseName: '宾夕法尼亚州', englishName: 'Pennsylvania', searchAlias: '宾州' },
  { code: 'RI', chineseName: '罗得岛州', englishName: 'Rhode Island' },
  { code: 'SC', chineseName: '南卡罗来纳州', englishName: 'South Carolina', searchAlias: '南卡' },
  { code: 'SD', chineseName: '南达科他州', englishName: 'South Dakota' },
  { code: 'TN', chineseName: '田纳西州', englishName: 'Tennessee' },
  { code: 'TX', chineseName: '得克萨斯州', englishName: 'Texas', searchAlias: '德州 德克萨斯' },
  { code: 'UT', chineseName: '犹他州', englishName: 'Utah' },
  { code: 'VT', chineseName: '佛蒙特州', englishName: 'Vermont' },
  { code: 'VA', chineseName: '弗吉尼亚州', englishName: 'Virginia' },
  { code: 'WA', chineseName: '华盛顿州', englishName: 'Washington' },
  { code: 'XX', chineseName: '华盛顿特区', englishName: 'Washington, D.C.', searchAlias: 'DC District of Columbia 哥伦比亚特区' },
  { code: 'WV', chineseName: '西弗吉尼亚州', englishName: 'West Virginia' },
  { code: 'WI', chineseName: '威斯康星州', englishName: 'Wisconsin' },
  { code: 'WY', chineseName: '怀俄明州', englishName: 'Wyoming' },
];

const byCode = new Map<string, GoogleUSState>(GOOGLE_US_STATES.map((s) => [s.code, s]));

export function googleUSStates(): GoogleUSState[] {
  return GOOGLE_US_STATES.map((s) => ({ ...s }));
}

export function googleUSStateLabel(code: string): string {
  const item = byCode.get(String(code ?? '').trim().toUpperCase());
  return item ? item.chineseName : String(code ?? '').trim().toUpperCase();
}

export function normalizeGoogleUSStateCode(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (upper === 'DC') return 'XX';
  if (byCode.has(upper)) return upper;
  const lower = trimmed.toLowerCase();
  for (const item of GOOGLE_US_STATES) {
    if (item.chineseName.toLowerCase() === lower || item.englishName.toLowerCase() === lower) {
      return item.code;
    }
  }
  return '';
}
