export interface Country {
  iso2: string;
  iso3: string;
  chineseName: string;
  englishName: string;
  callingCode: string;
  official: boolean;
  aliases?: string[];
}

interface CountryRecord {
  code: string;
  iso3: string;
  nameZh: string;
  nameEn: string;
  callingCode: string;
  official: boolean;
  aliases: string[];
}

const RAW_COUNTRIES: CountryRecord[] = [
  { code: 'AD', iso3: 'AND', nameZh: '安道尔', nameEn: 'Andorra', callingCode: '376', official: true, aliases: ['AD', 'ad', 'AND', 'Andorra', '安道尔'] },
  { code: 'AE', iso3: 'ARE', nameZh: '阿拉伯联合酋长国', nameEn: 'United Arab Emirates', callingCode: '971', official: true, aliases: ['AE', 'ae', 'ARE', 'United Arab Emirates', '阿拉伯联合酋长国', 'دولة الإمارات العربية المتحدة', 'UAE'] },
  { code: 'AF', iso3: 'AFG', nameZh: '阿富汗', nameEn: 'Afghanistan', callingCode: '93', official: true, aliases: ['AF', 'af', 'AFG', 'Afghanistan', '阿富汗', 'افغانستان'] },
  { code: 'AG', iso3: 'ATG', nameZh: '安提瓜和巴布达', nameEn: 'Antigua and Barbuda', callingCode: '1', official: true, aliases: ['AG', 'ag', 'ATG', 'Antigua and Barbuda', '安提瓜和巴布达'] },
  { code: 'AI', iso3: 'AIA', nameZh: '安圭拉', nameEn: 'Anguilla', callingCode: '1', official: true, aliases: ['AI', 'ai', 'AIA', 'Anguilla', '安圭拉'] },
  { code: 'AL', iso3: 'ALB', nameZh: '阿尔巴尼亚', nameEn: 'Albania', callingCode: '355', official: true, aliases: ['AL', 'al', 'ALB', 'Albania', '阿尔巴尼亚', 'Shqipëria'] },
  { code: 'AM', iso3: 'ARM', nameZh: '亚美尼亚', nameEn: 'Armenia', callingCode: '374', official: true, aliases: ['AM', 'am', 'ARM', 'Armenia', '亚美尼亚', 'Հայաստան'] },
  { code: 'AO', iso3: 'AGO', nameZh: '安哥拉', nameEn: 'Angola', callingCode: '244', official: true, aliases: ['AO', 'ao', 'AGO', 'Angola', '安哥拉'] },
  { code: 'AQ', iso3: 'ATA', nameZh: '南极洲', nameEn: 'Antarctica', callingCode: '', official: true, aliases: ['AQ', 'aq', 'ATA', 'Antarctica', '南极洲'] },
  { code: 'AR', iso3: 'ARG', nameZh: '阿根廷', nameEn: 'Argentina', callingCode: '54', official: true, aliases: ['AR', 'ar', 'ARG', 'Argentina', '阿根廷'] },
  { code: 'AS', iso3: 'ASM', nameZh: '美属萨摩亚', nameEn: 'American Samoa', callingCode: '1', official: true, aliases: ['AS', 'as', 'ASM', 'American Samoa', '美属萨摩亚'] },
  { code: 'AT', iso3: 'AUT', nameZh: '奥地利', nameEn: 'Austria', callingCode: '43', official: true, aliases: ['AT', 'at', 'AUT', 'Austria', '奥地利', 'Österreich'] },
  { code: 'AU', iso3: 'AUS', nameZh: '澳大利亚', nameEn: 'Australia', callingCode: '61', official: true, aliases: ['AU', 'au', 'AUS', 'Australia', '澳大利亚'] },
  { code: 'AW', iso3: 'ABW', nameZh: '阿鲁巴', nameEn: 'Aruba', callingCode: '297', official: true, aliases: ['AW', 'aw', 'ABW', 'Aruba', '阿鲁巴'] },
  { code: 'AX', iso3: 'ALA', nameZh: '奥兰群岛', nameEn: 'Aland Islands', callingCode: '358', official: true, aliases: ['AX', 'ax', 'ALA', 'Aland Islands', '奥兰群岛', 'Åland'] },
  { code: 'AZ', iso3: 'AZE', nameZh: '阿塞拜疆', nameEn: 'Azerbaijan', callingCode: '994', official: true, aliases: ['AZ', 'az', 'AZE', 'Azerbaijan', '阿塞拜疆', 'Azərbaycan'] },
  { code: 'BA', iso3: 'BIH', nameZh: '波斯尼亚和黑塞哥维那', nameEn: 'Bosnia and Herzegovina', callingCode: '387', official: true, aliases: ['BA', 'ba', 'BIH', 'Bosnia and Herzegovina', '波斯尼亚和黑塞哥维那', 'Bosna i Hercegovina'] },
  { code: 'BB', iso3: 'BRB', nameZh: '巴巴多斯', nameEn: 'Barbados', callingCode: '1', official: true, aliases: ['BB', 'bb', 'BRB', 'Barbados', '巴巴多斯'] },
  { code: 'BD', iso3: 'BGD', nameZh: '孟加拉国', nameEn: 'Bangladesh', callingCode: '880', official: true, aliases: ['BD', 'bd', 'BGD', 'Bangladesh', '孟加拉国', '孟加拉'] },
  { code: 'BE', iso3: 'BEL', nameZh: '比利时', nameEn: 'Belgium', callingCode: '32', official: true, aliases: ['BE', 'be', 'BEL', 'Belgium', '比利时', 'België'] },
  { code: 'BF', iso3: 'BFA', nameZh: '布基纳法索', nameEn: 'Burkina Faso', callingCode: '226', official: true, aliases: ['BF', 'bf', 'BFA', 'Burkina Faso', '布基纳法索'] },
  { code: 'BG', iso3: 'BGR', nameZh: '保加利亚', nameEn: 'Bulgaria', callingCode: '359', official: true, aliases: ['BG', 'bg', 'BGR', 'Bulgaria', '保加利亚', 'България'] },
  { code: 'BH', iso3: 'BHR', nameZh: '巴林', nameEn: 'Bahrain', callingCode: '973', official: true, aliases: ['BH', 'bh', 'BHR', 'Bahrain', '巴林', '‏البحرين'] },
  { code: 'BI', iso3: 'BDI', nameZh: '布隆迪', nameEn: 'Burundi', callingCode: '257', official: true, aliases: ['BI', 'bi', 'BDI', 'Burundi', '布隆迪'] },
  { code: 'BJ', iso3: 'BEN', nameZh: '贝宁', nameEn: 'Benin', callingCode: '229', official: true, aliases: ['BJ', 'bj', 'BEN', 'Benin', '贝宁', 'Bénin'] },
  { code: 'BL', iso3: 'BLM', nameZh: '圣巴泰勒米', nameEn: 'Saint Barthelemy', callingCode: '590', official: true, aliases: ['BL', 'bl', 'BLM', 'Saint Barthelemy', '圣巴泰勒米', 'Saint-Barthelemy', 'Saint-Barthélemy'] },
  { code: 'BM', iso3: 'BMU', nameZh: '百慕大', nameEn: 'Bermuda', callingCode: '1', official: true, aliases: ['BM', 'bm', 'BMU', 'Bermuda', '百慕大'] },
  { code: 'BN', iso3: 'BRN', nameZh: '文莱', nameEn: 'Brunei', callingCode: '673', official: true, aliases: ['BN', 'bn', 'BRN', 'Brunei', '文莱', 'Negara Brunei Darussalam'] },
  { code: 'BO', iso3: 'BOL', nameZh: '玻利维亚', nameEn: 'Bolivia', callingCode: '591', official: true, aliases: ['BO', 'bo', 'BOL', 'Bolivia', '玻利维亚'] },
  { code: 'BQ', iso3: 'BES', nameZh: '博内尔岛、圣尤斯特歇斯和萨巴岛', nameEn: 'Bonaire, Saint Eustatius and Saba', callingCode: '599', official: true, aliases: ['BQ', 'bq', 'BES', 'Bonaire, Saint Eustatius and Saba', '博内尔岛、圣尤斯特歇斯和萨巴岛', 'Bonaire, Sint Eustatius and Saba', 'Caribisch Nederland'] },
  { code: 'BR', iso3: 'BRA', nameZh: '巴西', nameEn: 'Brazil', callingCode: '55', official: true, aliases: ['BR', 'br', 'BRA', 'Brazil', '巴西', 'Brasil'] },
  { code: 'BS', iso3: 'BHS', nameZh: '巴哈马', nameEn: 'Bahamas', callingCode: '1', official: true, aliases: ['BS', 'bs', 'BHS', 'Bahamas', '巴哈马', 'The Bahamas'] },
  { code: 'BT', iso3: 'BTN', nameZh: '不丹', nameEn: 'Bhutan', callingCode: '975', official: true, aliases: ['BT', 'bt', 'BTN', 'Bhutan', '不丹', 'ʼbrug-yul'] },
  { code: 'BV', iso3: 'BVT', nameZh: '布维岛', nameEn: 'Bouvet Island', callingCode: '', official: true, aliases: ['BV', 'bv', 'BVT', 'Bouvet Island', '布维岛', 'Bouvetøya'] },
  { code: 'BW', iso3: 'BWA', nameZh: '博茨瓦纳', nameEn: 'Botswana', callingCode: '267', official: true, aliases: ['BW', 'bw', 'BWA', 'Botswana', '博茨瓦纳'] },
  { code: 'BY', iso3: 'BLR', nameZh: '白俄罗斯', nameEn: 'Belarus', callingCode: '375', official: true, aliases: ['BY', 'by', 'BLR', 'Belarus', '白俄罗斯', 'Белару́сь'] },
  { code: 'BZ', iso3: 'BLZ', nameZh: '伯利兹', nameEn: 'Belize', callingCode: '501', official: true, aliases: ['BZ', 'bz', 'BLZ', 'Belize', '伯利兹'] },
  { code: 'CA', iso3: 'CAN', nameZh: '加拿大', nameEn: 'Canada', callingCode: '1', official: true, aliases: ['CA', 'ca', 'CAN', 'Canada', '加拿大'] },
  { code: 'CC', iso3: 'CCK', nameZh: '科科斯（基林）群岛', nameEn: 'Cocos Islands', callingCode: '61', official: true, aliases: ['CC', 'cc', 'CCK', 'Cocos Islands', '科科斯（基林）群岛', 'Cocos (Keeling) Islands'] },
  { code: 'CD', iso3: 'COD', nameZh: '刚果（金）', nameEn: 'Democratic Republic of the Congo', callingCode: '243', official: true, aliases: ['CD', 'cd', 'COD', 'Democratic Republic of the Congo', '刚果（金）', 'République démocratique du Congo'] },
  { code: 'CF', iso3: 'CAF', nameZh: '中非共和国', nameEn: 'Central African Republic', callingCode: '236', official: true, aliases: ['CF', 'cf', 'CAF', 'Central African Republic', '中非共和国', '中非', 'Ködörösêse tî Bêafrîka'] },
  { code: 'CG', iso3: 'COG', nameZh: '刚果（布）', nameEn: 'Republic of the Congo', callingCode: '242', official: true, aliases: ['CG', 'cg', 'COG', 'Republic of the Congo', '刚果（布）', '刚果', 'Congo', 'République du Congo'] },
  { code: 'CH', iso3: 'CHE', nameZh: '瑞士', nameEn: 'Switzerland', callingCode: '41', official: true, aliases: ['CH', 'ch', 'CHE', 'Switzerland', '瑞士', 'Schweiz'] },
  { code: 'CI', iso3: 'CIV', nameZh: '科特迪瓦', nameEn: 'Ivory Coast', callingCode: '225', official: true, aliases: ['CI', 'ci', 'CIV', 'Ivory Coast', '科特迪瓦', "Cote D'Ivoire"] },
  { code: 'CK', iso3: 'COK', nameZh: '库克群岛', nameEn: 'Cook Islands', callingCode: '682', official: true, aliases: ['CK', 'ck', 'COK', 'Cook Islands', '库克群岛'] },
  { code: 'CL', iso3: 'CHL', nameZh: '智利', nameEn: 'Chile', callingCode: '56', official: true, aliases: ['CL', 'cl', 'CHL', 'Chile', '智利'] },
  { code: 'CM', iso3: 'CMR', nameZh: '喀麦隆', nameEn: 'Cameroon', callingCode: '237', official: true, aliases: ['CM', 'cm', 'CMR', 'Cameroon', '喀麦隆'] },
  { code: 'CN', iso3: 'CHN', nameZh: '中国', nameEn: 'China', callingCode: '86', official: true, aliases: ['CN', 'cn', 'CHN', 'China', '中国'] },
  { code: 'CO', iso3: 'COL', nameZh: '哥伦比亚', nameEn: 'Colombia', callingCode: '57', official: true, aliases: ['CO', 'co', 'COL', 'Colombia', '哥伦比亚'] },
  { code: 'CR', iso3: 'CRI', nameZh: '哥斯达黎加', nameEn: 'Costa Rica', callingCode: '506', official: true, aliases: ['CR', 'cr', 'CRI', 'Costa Rica', '哥斯达黎加'] },
  { code: 'CU', iso3: 'CUB', nameZh: '古巴', nameEn: 'Cuba', callingCode: '53', official: true, aliases: ['CU', 'cu', 'CUB', 'Cuba', '古巴'] },
  { code: 'CV', iso3: 'CPV', nameZh: '佛得角', nameEn: 'Cabo Verde', callingCode: '238', official: true, aliases: ['CV', 'cv', 'CPV', 'Cabo Verde', '佛得角', 'Cape Verde'] },
  { code: 'CW', iso3: 'CUW', nameZh: '库拉索', nameEn: 'Curacao', callingCode: '599', official: true, aliases: ['CW', 'cw', 'CUW', 'Curacao', '库拉索', 'Curaçao'] },
  { code: 'CX', iso3: 'CXR', nameZh: '圣诞岛', nameEn: 'Christmas Island', callingCode: '61', official: true, aliases: ['CX', 'cx', 'CXR', 'Christmas Island', '圣诞岛'] },
  { code: 'CY', iso3: 'CYP', nameZh: '塞浦路斯', nameEn: 'Cyprus', callingCode: '357', official: true, aliases: ['CY', 'cy', 'CYP', 'Cyprus', '塞浦路斯', 'Κύπρος'] },
  { code: 'CZ', iso3: 'CZE', nameZh: '捷克', nameEn: 'Czechia', callingCode: '420', official: true, aliases: ['CZ', 'cz', 'CZE', 'Czechia', '捷克', 'Czech', 'Czech Republic', 'Česká republika'] },
  { code: 'DE', iso3: 'DEU', nameZh: '德国', nameEn: 'Germany', callingCode: '49', official: true, aliases: ['DE', 'de', 'DEU', 'Germany', '德国', 'Deutschland'] },
  { code: 'DJ', iso3: 'DJI', nameZh: '吉布提', nameEn: 'Djibouti', callingCode: '253', official: true, aliases: ['DJ', 'dj', 'DJI', 'Djibouti', '吉布提'] },
  { code: 'DK', iso3: 'DNK', nameZh: '丹麦', nameEn: 'Denmark', callingCode: '45', official: true, aliases: ['DK', 'dk', 'DNK', 'Denmark', '丹麦', 'Danmark'] },
  { code: 'DM', iso3: 'DMA', nameZh: '多米尼克', nameEn: 'Dominica', callingCode: '1', official: true, aliases: ['DM', 'dm', 'DMA', 'Dominica', '多米尼克'] },
  { code: 'DO', iso3: 'DOM', nameZh: '多米尼加共和国', nameEn: 'Dominican Republic', callingCode: '1', official: true, aliases: ['DO', 'do', 'DOM', 'Dominican Republic', '多米尼加共和国', '多米尼加', '多明尼加共和国', 'República Dominicana', 'dominicana'] },
  { code: 'DZ', iso3: 'DZA', nameZh: '阿尔及利亚', nameEn: 'Algeria', callingCode: '213', official: true, aliases: ['DZ', 'dz', 'DZA', 'Algeria', '阿尔及利亚', 'الجزائر'] },
  { code: 'EC', iso3: 'ECU', nameZh: '厄瓜多尔', nameEn: 'Ecuador', callingCode: '593', official: true, aliases: ['EC', 'ec', 'ECU', 'Ecuador', '厄瓜多尔'] },
  { code: 'EE', iso3: 'EST', nameZh: '爱沙尼亚', nameEn: 'Estonia', callingCode: '372', official: true, aliases: ['EE', 'ee', 'EST', 'Estonia', '爱沙尼亚', 'Eesti'] },
  { code: 'EG', iso3: 'EGY', nameZh: '埃及', nameEn: 'Egypt', callingCode: '20', official: true, aliases: ['EG', 'eg', 'EGY', 'Egypt', '埃及', 'مصر‎'] },
  { code: 'EH', iso3: 'ESH', nameZh: '西撒哈拉', nameEn: 'Western Sahara', callingCode: '212', official: true, aliases: ['EH', 'eh', 'ESH', 'Western Sahara', '西撒哈拉', 'الصحراء الغربية'] },
  { code: 'ER', iso3: 'ERI', nameZh: '厄立特里亚', nameEn: 'Eritrea', callingCode: '291', official: true, aliases: ['ER', 'er', 'ERI', 'Eritrea', '厄立特里亚', 'ኤርትራ'] },
  { code: 'ES', iso3: 'ESP', nameZh: '西班牙', nameEn: 'Spain', callingCode: '34', official: true, aliases: ['ES', 'es', 'ESP', 'Spain', '西班牙', 'España'] },
  { code: 'ET', iso3: 'ETH', nameZh: '埃塞俄比亚', nameEn: 'Ethiopia', callingCode: '251', official: true, aliases: ['ET', 'et', 'ETH', 'Ethiopia', '埃塞俄比亚', 'ኢትዮጵያ'] },
  { code: 'FI', iso3: 'FIN', nameZh: '芬兰', nameEn: 'Finland', callingCode: '358', official: true, aliases: ['FI', 'fi', 'FIN', 'Finland', '芬兰', 'Suomi'] },
  { code: 'FJ', iso3: 'FJI', nameZh: '斐济', nameEn: 'Fiji', callingCode: '679', official: true, aliases: ['FJ', 'fj', 'FJI', 'Fiji', '斐济', 'Fiji Islands'] },
  { code: 'FK', iso3: 'FLK', nameZh: '福克兰群岛', nameEn: 'Falkland Islands', callingCode: '500', official: true, aliases: ['FK', 'fk', 'FLK', 'Falkland Islands', '福克兰群岛'] },
  { code: 'FM', iso3: 'FSM', nameZh: '密克罗尼西亚联邦', nameEn: 'Micronesia', callingCode: '691', official: true, aliases: ['FM', 'fm', 'FSM', 'Micronesia', '密克罗尼西亚联邦', '密克罗尼西亚'] },
  { code: 'FO', iso3: 'FRO', nameZh: '法罗群岛', nameEn: 'Faroe Islands', callingCode: '298', official: true, aliases: ['FO', 'fo', 'FRO', 'Faroe Islands', '法罗群岛', 'Føroyar'] },
  { code: 'FR', iso3: 'FRA', nameZh: '法国', nameEn: 'France', callingCode: '33', official: true, aliases: ['FR', 'fr', 'FRA', 'France', '法国'] },
  { code: 'GA', iso3: 'GAB', nameZh: '加蓬', nameEn: 'Gabon', callingCode: '241', official: true, aliases: ['GA', 'ga', 'GAB', 'Gabon', '加蓬'] },
  { code: 'GB', iso3: 'GBR', nameZh: '英国', nameEn: 'United Kingdom', callingCode: '44', official: true, aliases: ['GB', 'gb', 'GBR', 'United Kingdom', '英国', 'UK', 'Britain', 'England'] },
  { code: 'GD', iso3: 'GRD', nameZh: '格林纳达', nameEn: 'Grenada', callingCode: '1', official: true, aliases: ['GD', 'gd', 'GRD', 'Grenada', '格林纳达'] },
  { code: 'GE', iso3: 'GEO', nameZh: '格鲁吉亚', nameEn: 'Georgia', callingCode: '995', official: true, aliases: ['GE', 'ge', 'GEO', 'Georgia', '格鲁吉亚', 'საქართველო'] },
  { code: 'GF', iso3: 'GUF', nameZh: '法属圭亚那', nameEn: 'French Guiana', callingCode: '594', official: true, aliases: ['GF', 'gf', 'GUF', 'French Guiana', '法属圭亚那', 'Guyane française'] },
  { code: 'GG', iso3: 'GGY', nameZh: '根西岛', nameEn: 'Guernsey', callingCode: '44', official: true, aliases: ['GG', 'gg', 'GGY', 'Guernsey', '根西岛'] },
  { code: 'GH', iso3: 'GHA', nameZh: '加纳', nameEn: 'Ghana', callingCode: '233', official: true, aliases: ['GH', 'gh', 'GHA', 'Ghana', '加纳'] },
  { code: 'GI', iso3: 'GIB', nameZh: '直布罗陀', nameEn: 'Gibraltar', callingCode: '350', official: true, aliases: ['GI', 'gi', 'GIB', 'Gibraltar', '直布罗陀'] },
  { code: 'GL', iso3: 'GRL', nameZh: '格陵兰岛', nameEn: 'Greenland', callingCode: '299', official: true, aliases: ['GL', 'gl', 'GRL', 'Greenland', '格陵兰岛', 'Kalaallit Nunaat'] },
  { code: 'GM', iso3: 'GMB', nameZh: '冈比亚', nameEn: 'Gambia', callingCode: '220', official: true, aliases: ['GM', 'gm', 'GMB', 'Gambia', '冈比亚', 'The Gambia'] },
  { code: 'GN', iso3: 'GIN', nameZh: '几内亚', nameEn: 'Guinea', callingCode: '224', official: true, aliases: ['GN', 'gn', 'GIN', 'Guinea', '几内亚', 'Guinée'] },
  { code: 'GP', iso3: 'GLP', nameZh: '瓜德罗普岛', nameEn: 'Guadeloupe', callingCode: '590', official: true, aliases: ['GP', 'gp', 'GLP', 'Guadeloupe', '瓜德罗普岛'] },
  { code: 'GQ', iso3: 'GNQ', nameZh: '赤道几内亚', nameEn: 'Equatorial Guinea', callingCode: '240', official: true, aliases: ['GQ', 'gq', 'GNQ', 'Equatorial Guinea', '赤道几内亚', 'Guinea Ecuatorial'] },
  { code: 'GR', iso3: 'GRC', nameZh: '希腊', nameEn: 'Greece', callingCode: '30', official: true, aliases: ['GR', 'gr', 'GRC', 'Greece', '希腊', 'Ελλάδα'] },
  { code: 'GS', iso3: 'SGS', nameZh: '南乔治亚和南桑威奇群岛', nameEn: 'South Georgia and the South Sandwich Islands', callingCode: '', official: true, aliases: ['GS', 'gs', 'SGS', 'South Georgia and the South Sandwich Islands', '南乔治亚和南桑威奇群岛', '南乔治亚', 'South Georgia'] },
  { code: 'GT', iso3: 'GTM', nameZh: '危地马拉', nameEn: 'Guatemala', callingCode: '502', official: true, aliases: ['GT', 'gt', 'GTM', 'Guatemala', '危地马拉'] },
  { code: 'GU', iso3: 'GUM', nameZh: '关岛', nameEn: 'Guam', callingCode: '1', official: true, aliases: ['GU', 'gu', 'GUM', 'Guam', '关岛'] },
  { code: 'GW', iso3: 'GNB', nameZh: '几内亚比绍', nameEn: 'Guinea-Bissau', callingCode: '245', official: true, aliases: ['GW', 'gw', 'GNB', 'Guinea-Bissau', '几内亚比绍', 'Guiné-Bissau'] },
  { code: 'GY', iso3: 'GUY', nameZh: '圭亚那', nameEn: 'Guyana', callingCode: '592', official: true, aliases: ['GY', 'gy', 'GUY', 'Guyana', '圭亚那'] },
  { code: 'HK', iso3: 'HKG', nameZh: '中国香港', nameEn: 'Hong Kong', callingCode: '852', official: true, aliases: ['HK', 'hk', 'HKG', 'Hong Kong', '中国香港', 'Hong Kong S.A.R.', '香港'] },
  { code: 'HM', iso3: 'HMD', nameZh: '赫德岛和麦克唐纳群岛', nameEn: 'Heard Island and McDonald Islands', callingCode: '', official: true, aliases: ['HM', 'hm', 'HMD', 'Heard Island and McDonald Islands', '赫德岛和麦克唐纳群岛', '赫德·唐纳岛及麦唐纳岛'] },
  { code: 'HN', iso3: 'HND', nameZh: '洪都拉斯', nameEn: 'Honduras', callingCode: '504', official: true, aliases: ['HN', 'hn', 'HND', 'Honduras', '洪都拉斯'] },
  { code: 'HR', iso3: 'HRV', nameZh: '克罗地亚', nameEn: 'Croatia', callingCode: '385', official: true, aliases: ['HR', 'hr', 'HRV', 'Croatia', '克罗地亚', 'Hrvatska'] },
  { code: 'HT', iso3: 'HTI', nameZh: '海地', nameEn: 'Haiti', callingCode: '509', official: true, aliases: ['HT', 'ht', 'HTI', 'Haiti', '海地', 'Haïti'] },
  { code: 'HU', iso3: 'HUN', nameZh: '匈牙利', nameEn: 'Hungary', callingCode: '36', official: true, aliases: ['HU', 'hu', 'HUN', 'Hungary', '匈牙利', 'Magyarország'] },
  { code: 'ID', iso3: 'IDN', nameZh: '印度尼西亚', nameEn: 'Indonesia', callingCode: '62', official: true, aliases: ['ID', 'id', 'IDN', 'Indonesia', '印度尼西亚'] },
  { code: 'IE', iso3: 'IRL', nameZh: '爱尔兰', nameEn: 'Ireland', callingCode: '353', official: true, aliases: ['IE', 'ie', 'IRL', 'Ireland', '爱尔兰', 'Éire'] },
  { code: 'IL', iso3: 'ISR', nameZh: '以色列', nameEn: 'Israel', callingCode: '972', official: true, aliases: ['IL', 'il', 'ISR', 'Israel', '以色列', 'יִשְׂרָאֵל'] },
  { code: 'IM', iso3: 'IMN', nameZh: '马恩岛', nameEn: 'Isle of Man', callingCode: '44', official: true, aliases: ['IM', 'im', 'IMN', 'Isle of Man', '马恩岛', 'Man (Isle of)'] },
  { code: 'IN', iso3: 'IND', nameZh: '印度', nameEn: 'India', callingCode: '91', official: true, aliases: ['IN', 'in', 'IND', 'India', '印度', 'भारत'] },
  { code: 'IO', iso3: 'IOT', nameZh: '英属印度洋领地', nameEn: 'British Indian Ocean Territory', callingCode: '246', official: true, aliases: ['IO', 'io', 'IOT', 'British Indian Ocean Territory', '英属印度洋领地'] },
  { code: 'IQ', iso3: 'IRQ', nameZh: '伊拉克', nameEn: 'Iraq', callingCode: '964', official: true, aliases: ['IQ', 'iq', 'IRQ', 'Iraq', '伊拉克', 'العراق'] },
  { code: 'IR', iso3: 'IRN', nameZh: '伊朗', nameEn: 'Iran', callingCode: '98', official: true, aliases: ['IR', 'ir', 'IRN', 'Iran', '伊朗', 'ایران'] },
  { code: 'IS', iso3: 'ISL', nameZh: '冰岛', nameEn: 'Iceland', callingCode: '354', official: true, aliases: ['IS', 'is', 'ISL', 'Iceland', '冰岛', 'Ísland'] },
  { code: 'IT', iso3: 'ITA', nameZh: '意大利', nameEn: 'Italy', callingCode: '39', official: true, aliases: ['IT', 'it', 'ITA', 'Italy', '意大利', 'Italia'] },
  { code: 'JE', iso3: 'JEY', nameZh: '泽西岛', nameEn: 'Jersey', callingCode: '44', official: true, aliases: ['JE', 'je', 'JEY', 'Jersey', '泽西岛'] },
  { code: 'JM', iso3: 'JAM', nameZh: '牙买加', nameEn: 'Jamaica', callingCode: '1', official: true, aliases: ['JM', 'jm', 'JAM', 'Jamaica', '牙买加'] },
  { code: 'JO', iso3: 'JOR', nameZh: '约旦', nameEn: 'Jordan', callingCode: '962', official: true, aliases: ['JO', 'jo', 'JOR', 'Jordan', '约旦', 'الأردن'] },
  { code: 'JP', iso3: 'JPN', nameZh: '日本', nameEn: 'Japan', callingCode: '81', official: true, aliases: ['JP', 'jp', 'JPN', 'Japan', '日本'] },
  { code: 'KE', iso3: 'KEN', nameZh: '肯尼亚', nameEn: 'Kenya', callingCode: '254', official: true, aliases: ['KE', 'ke', 'KEN', 'Kenya', '肯尼亚'] },
  { code: 'KG', iso3: 'KGZ', nameZh: '吉尔吉斯斯坦', nameEn: 'Kyrgyzstan', callingCode: '996', official: true, aliases: ['KG', 'kg', 'KGZ', 'Kyrgyzstan', '吉尔吉斯斯坦', 'Кыргызстан'] },
  { code: 'KH', iso3: 'KHM', nameZh: '柬埔寨', nameEn: 'Cambodia', callingCode: '855', official: true, aliases: ['KH', 'kh', 'KHM', 'Cambodia', '柬埔寨', 'Kâmpŭchéa'] },
  { code: 'KI', iso3: 'KIR', nameZh: '基里巴斯', nameEn: 'Kiribati', callingCode: '686', official: true, aliases: ['KI', 'ki', 'KIR', 'Kiribati', '基里巴斯'] },
  { code: 'KM', iso3: 'COM', nameZh: '科摩罗', nameEn: 'Comoros', callingCode: '269', official: true, aliases: ['KM', 'km', 'COM', 'Comoros', '科摩罗', 'Komori'] },
  { code: 'KN', iso3: 'KNA', nameZh: '圣基茨和尼维斯', nameEn: 'Saint Kitts and Nevis', callingCode: '1', official: true, aliases: ['KN', 'kn', 'KNA', 'Saint Kitts and Nevis', '圣基茨和尼维斯'] },
  { code: 'KP', iso3: 'PRK', nameZh: '朝鲜', nameEn: 'North Korea', callingCode: '850', official: true, aliases: ['KP', 'kp', 'PRK', 'North Korea', '朝鲜', '북한'] },
  { code: 'KR', iso3: 'KOR', nameZh: '韩国', nameEn: 'South Korea', callingCode: '82', official: true, aliases: ['KR', 'kr', 'KOR', 'South Korea', '韩国', '대한민국'] },
  { code: 'KW', iso3: 'KWT', nameZh: '科威特', nameEn: 'Kuwait', callingCode: '965', official: true, aliases: ['KW', 'kw', 'KWT', 'Kuwait', '科威特', 'الكويت'] },
  { code: 'KY', iso3: 'CYM', nameZh: '开曼群岛', nameEn: 'Cayman Islands', callingCode: '1', official: true, aliases: ['KY', 'ky', 'CYM', 'Cayman Islands', '开曼群岛'] },
  { code: 'KZ', iso3: 'KAZ', nameZh: '哈萨克斯坦', nameEn: 'Kazakhstan', callingCode: '7', official: true, aliases: ['KZ', 'kz', 'KAZ', 'Kazakhstan', '哈萨克斯坦', 'Қазақстан'] },
  { code: 'LA', iso3: 'LAO', nameZh: '老挝', nameEn: 'Laos', callingCode: '856', official: true, aliases: ['LA', 'la', 'LAO', 'Laos', '老挝', '寮人民民主共和国', 'ສປປລາວ'] },
  { code: 'LB', iso3: 'LBN', nameZh: '黎巴嫩', nameEn: 'Lebanon', callingCode: '961', official: true, aliases: ['LB', 'lb', 'LBN', 'Lebanon', '黎巴嫩', 'لبنان'] },
  { code: 'LC', iso3: 'LCA', nameZh: '圣卢西亚', nameEn: 'Saint Lucia', callingCode: '1', official: true, aliases: ['LC', 'lc', 'LCA', 'Saint Lucia', '圣卢西亚'] },
  { code: 'LI', iso3: 'LIE', nameZh: '列支敦士登', nameEn: 'Liechtenstein', callingCode: '423', official: true, aliases: ['LI', 'li', 'LIE', 'Liechtenstein', '列支敦士登'] },
  { code: 'LK', iso3: 'LKA', nameZh: '斯里兰卡', nameEn: 'Sri Lanka', callingCode: '94', official: true, aliases: ['LK', 'lk', 'LKA', 'Sri Lanka', '斯里兰卡', 'śrī laṃkāva'] },
  { code: 'LR', iso3: 'LBR', nameZh: '利比里亚', nameEn: 'Liberia', callingCode: '231', official: true, aliases: ['LR', 'lr', 'LBR', 'Liberia', '利比里亚'] },
  { code: 'LS', iso3: 'LSO', nameZh: '莱索托', nameEn: 'Lesotho', callingCode: '266', official: true, aliases: ['LS', 'ls', 'LSO', 'Lesotho', '莱索托'] },
  { code: 'LT', iso3: 'LTU', nameZh: '立陶宛', nameEn: 'Lithuania', callingCode: '370', official: true, aliases: ['LT', 'lt', 'LTU', 'Lithuania', '立陶宛', 'Lietuva'] },
  { code: 'LU', iso3: 'LUX', nameZh: '卢森堡', nameEn: 'Luxembourg', callingCode: '352', official: true, aliases: ['LU', 'lu', 'LUX', 'Luxembourg', '卢森堡'] },
  { code: 'LV', iso3: 'LVA', nameZh: '拉脱维亚', nameEn: 'Latvia', callingCode: '371', official: true, aliases: ['LV', 'lv', 'LVA', 'Latvia', '拉脱维亚', 'Latvija'] },
  { code: 'LY', iso3: 'LBY', nameZh: '利比亚', nameEn: 'Libya', callingCode: '218', official: true, aliases: ['LY', 'ly', 'LBY', 'Libya', '利比亚', '‏ليبيا'] },
  { code: 'MA', iso3: 'MAR', nameZh: '摩洛哥', nameEn: 'Morocco', callingCode: '212', official: true, aliases: ['MA', 'ma', 'MAR', 'Morocco', '摩洛哥', 'المغرب'] },
  { code: 'MC', iso3: 'MCO', nameZh: '摩纳哥', nameEn: 'Monaco', callingCode: '377', official: true, aliases: ['MC', 'mc', 'MCO', 'Monaco', '摩纳哥'] },
  { code: 'MD', iso3: 'MDA', nameZh: '摩尔多瓦', nameEn: 'Moldova', callingCode: '373', official: true, aliases: ['MD', 'md', 'MDA', 'Moldova', '摩尔多瓦'] },
  { code: 'ME', iso3: 'MNE', nameZh: '黑山', nameEn: 'Montenegro', callingCode: '382', official: true, aliases: ['ME', 'me', 'MNE', 'Montenegro', '黑山', 'Црна Гора'] },
  { code: 'MF', iso3: 'MAF', nameZh: '法属圣马丁', nameEn: 'Saint Martin', callingCode: '590', official: true, aliases: ['MF', 'mf', 'MAF', 'Saint Martin', '法属圣马丁', '圣马丁', 'Saint-Martin (French part)', 'Saint-Martin'] },
  { code: 'MG', iso3: 'MDG', nameZh: '马达加斯加', nameEn: 'Madagascar', callingCode: '261', official: true, aliases: ['MG', 'mg', 'MDG', 'Madagascar', '马达加斯加', 'Madagasikara'] },
  { code: 'MH', iso3: 'MHL', nameZh: '马绍尔群岛', nameEn: 'Marshall Islands', callingCode: '692', official: true, aliases: ['MH', 'mh', 'MHL', 'Marshall Islands', '马绍尔群岛', 'M̧ajeļ'] },
  { code: 'MK', iso3: 'MKD', nameZh: '北马其顿', nameEn: 'North Macedonia', callingCode: '389', official: true, aliases: ['MK', 'mk', 'MKD', 'North Macedonia', '北马其顿', '北馬其頓', 'Северна Македонија'] },
  { code: 'ML', iso3: 'MLI', nameZh: '马里', nameEn: 'Mali', callingCode: '223', official: true, aliases: ['ML', 'ml', 'MLI', 'Mali', '马里'] },
  { code: 'MM', iso3: 'MMR', nameZh: '缅甸', nameEn: 'Myanmar', callingCode: '95', official: true, aliases: ['MM', 'mm', 'MMR', 'Myanmar', '缅甸', 'မြန်မာ', 'Burma'] },
  { code: 'MN', iso3: 'MNG', nameZh: '蒙古', nameEn: 'Mongolia', callingCode: '976', official: true, aliases: ['MN', 'mn', 'MNG', 'Mongolia', '蒙古', 'Монгол улс'] },
  { code: 'MO', iso3: 'MAC', nameZh: '中国澳门', nameEn: 'Macao', callingCode: '853', official: true, aliases: ['MO', 'mo', 'MAC', 'Macao', '中国澳门', 'Macau', 'Macau S.A.R.', '澳門'] },
  { code: 'MP', iso3: 'MNP', nameZh: '北马里亚纳群岛', nameEn: 'Northern Mariana Islands', callingCode: '1', official: true, aliases: ['MP', 'mp', 'MNP', 'Northern Mariana Islands', '北马里亚纳群岛'] },
  { code: 'MQ', iso3: 'MTQ', nameZh: '马提尼克岛', nameEn: 'Martinique', callingCode: '596', official: true, aliases: ['MQ', 'mq', 'MTQ', 'Martinique', '马提尼克岛'] },
  { code: 'MR', iso3: 'MRT', nameZh: '毛里塔尼亚', nameEn: 'Mauritania', callingCode: '222', official: true, aliases: ['MR', 'mr', 'MRT', 'Mauritania', '毛里塔尼亚', 'موريتانيا'] },
  { code: 'MS', iso3: 'MSR', nameZh: '蒙特塞拉特', nameEn: 'Montserrat', callingCode: '1', official: true, aliases: ['MS', 'ms', 'MSR', 'Montserrat', '蒙特塞拉特'] },
  { code: 'MT', iso3: 'MLT', nameZh: '马耳他', nameEn: 'Malta', callingCode: '356', official: true, aliases: ['MT', 'mt', 'MLT', 'Malta', '马耳他'] },
  { code: 'MU', iso3: 'MUS', nameZh: '毛里求斯', nameEn: 'Mauritius', callingCode: '230', official: true, aliases: ['MU', 'mu', 'MUS', 'Mauritius', '毛里求斯', 'Maurice'] },
  { code: 'MV', iso3: 'MDV', nameZh: '马尔代夫', nameEn: 'Maldives', callingCode: '960', official: true, aliases: ['MV', 'mv', 'MDV', 'Maldives', '马尔代夫'] },
  { code: 'MW', iso3: 'MWI', nameZh: '马拉维', nameEn: 'Malawi', callingCode: '265', official: true, aliases: ['MW', 'mw', 'MWI', 'Malawi', '马拉维'] },
  { code: 'MX', iso3: 'MEX', nameZh: '墨西哥', nameEn: 'Mexico', callingCode: '52', official: true, aliases: ['MX', 'mx', 'MEX', 'Mexico', '墨西哥', 'México'] },
  { code: 'MY', iso3: 'MYS', nameZh: '马来西亚', nameEn: 'Malaysia', callingCode: '60', official: true, aliases: ['MY', 'my', 'MYS', 'Malaysia', '马来西亚'] },
  { code: 'MZ', iso3: 'MOZ', nameZh: '莫桑比克', nameEn: 'Mozambique', callingCode: '258', official: true, aliases: ['MZ', 'mz', 'MOZ', 'Mozambique', '莫桑比克', 'Moçambique'] },
  { code: 'NA', iso3: 'NAM', nameZh: '纳米比亚', nameEn: 'Namibia', callingCode: '264', official: true, aliases: ['NA', 'na', 'NAM', 'Namibia', '纳米比亚'] },
  { code: 'NC', iso3: 'NCL', nameZh: '新喀里多尼亚', nameEn: 'New Caledonia', callingCode: '687', official: true, aliases: ['NC', 'nc', 'NCL', 'New Caledonia', '新喀里多尼亚', 'Nouvelle-Calédonie'] },
  { code: 'NE', iso3: 'NER', nameZh: '尼日尔', nameEn: 'Niger', callingCode: '227', official: true, aliases: ['NE', 'ne', 'NER', 'Niger', '尼日尔'] },
  { code: 'NF', iso3: 'NFK', nameZh: '诺福克岛', nameEn: 'Norfolk Island', callingCode: '672', official: true, aliases: ['NF', 'nf', 'NFK', 'Norfolk Island', '诺福克岛'] },
  { code: 'NG', iso3: 'NGA', nameZh: '尼日利亚', nameEn: 'Nigeria', callingCode: '234', official: true, aliases: ['NG', 'ng', 'NGA', 'Nigeria', '尼日利亚'] },
  { code: 'NI', iso3: 'NIC', nameZh: '尼加拉瓜', nameEn: 'Nicaragua', callingCode: '505', official: true, aliases: ['NI', 'ni', 'NIC', 'Nicaragua', '尼加拉瓜'] },
  { code: 'NL', iso3: 'NLD', nameZh: '荷兰', nameEn: 'The Netherlands', callingCode: '31', official: true, aliases: ['NL', 'nl', 'NLD', 'The Netherlands', '荷兰', 'Netherlands', 'Nederland'] },
  { code: 'NO', iso3: 'NOR', nameZh: '挪威', nameEn: 'Norway', callingCode: '47', official: true, aliases: ['NO', 'no', 'NOR', 'Norway', '挪威', 'Norge'] },
  { code: 'NP', iso3: 'NPL', nameZh: '尼泊尔', nameEn: 'Nepal', callingCode: '977', official: true, aliases: ['NP', 'np', 'NPL', 'Nepal', '尼泊尔', 'नेपाल'] },
  { code: 'NR', iso3: 'NRU', nameZh: '瑙鲁', nameEn: 'Nauru', callingCode: '674', official: true, aliases: ['NR', 'nr', 'NRU', 'Nauru', '瑙鲁'] },
  { code: 'NU', iso3: 'NIU', nameZh: '纽埃', nameEn: 'Niue', callingCode: '683', official: true, aliases: ['NU', 'nu', 'NIU', 'Niue', '纽埃', 'Niuē'] },
  { code: 'NZ', iso3: 'NZL', nameZh: '新西兰', nameEn: 'New Zealand', callingCode: '64', official: true, aliases: ['NZ', 'nz', 'NZL', 'New Zealand', '新西兰'] },
  { code: 'OM', iso3: 'OMN', nameZh: '阿曼', nameEn: 'Oman', callingCode: '968', official: true, aliases: ['OM', 'om', 'OMN', 'Oman', '阿曼', 'عمان'] },
  { code: 'PA', iso3: 'PAN', nameZh: '巴拿马', nameEn: 'Panama', callingCode: '507', official: true, aliases: ['PA', 'pa', 'PAN', 'Panama', '巴拿马', 'Panamá'] },
  { code: 'PE', iso3: 'PER', nameZh: '秘鲁', nameEn: 'Peru', callingCode: '51', official: true, aliases: ['PE', 'pe', 'PER', 'Peru', '秘鲁', 'Perú'] },
  { code: 'PF', iso3: 'PYF', nameZh: '法属波利尼西亚', nameEn: 'French Polynesia', callingCode: '689', official: true, aliases: ['PF', 'pf', 'PYF', 'French Polynesia', '法属波利尼西亚', 'Polynésie française'] },
  { code: 'PG', iso3: 'PNG', nameZh: '巴布亚新几内亚', nameEn: 'Papua New Guinea', callingCode: '675', official: true, aliases: ['PG', 'pg', 'PNG', 'Papua New Guinea', '巴布亚新几内亚', 'Papua Niugini'] },
  { code: 'PH', iso3: 'PHL', nameZh: '菲律宾', nameEn: 'Philippines', callingCode: '63', official: true, aliases: ['PH', 'ph', 'PHL', 'Philippines', '菲律宾', 'Pilipinas'] },
  { code: 'PK', iso3: 'PAK', nameZh: '巴基斯坦', nameEn: 'Pakistan', callingCode: '92', official: true, aliases: ['PK', 'pk', 'PAK', 'Pakistan', '巴基斯坦', 'پاکستان'] },
  { code: 'PL', iso3: 'POL', nameZh: '波兰', nameEn: 'Poland', callingCode: '48', official: true, aliases: ['PL', 'pl', 'POL', 'Poland', '波兰', 'Polska'] },
  { code: 'PM', iso3: 'SPM', nameZh: '圣皮埃尔和密克隆', nameEn: 'Saint Pierre and Miquelon', callingCode: '508', official: true, aliases: ['PM', 'pm', 'SPM', 'Saint Pierre and Miquelon', '圣皮埃尔和密克隆', 'Saint-Pierre-et-Miquelon'] },
  { code: 'PN', iso3: 'PCN', nameZh: '皮特凯恩群岛', nameEn: 'Pitcairn', callingCode: '', official: true, aliases: ['PN', 'pn', 'PCN', 'Pitcairn', '皮特凯恩群岛', 'Pitcairn Island', 'Pitcairn Islands'] },
  { code: 'PR', iso3: 'PRI', nameZh: '波多黎各', nameEn: 'Puerto Rico', callingCode: '1', official: true, aliases: ['PR', 'pr', 'PRI', 'Puerto Rico', '波多黎各'] },
  { code: 'PS', iso3: 'PSE', nameZh: '巴勒斯坦', nameEn: 'Palestinian Territory', callingCode: '970', official: true, aliases: ['PS', 'ps', 'PSE', 'Palestinian Territory', '巴勒斯坦', 'Palestine', 'Palestinian Territory Occupied', 'فلسطين'] },
  { code: 'PT', iso3: 'PRT', nameZh: '葡萄牙', nameEn: 'Portugal', callingCode: '351', official: true, aliases: ['PT', 'pt', 'PRT', 'Portugal', '葡萄牙'] },
  { code: 'PW', iso3: 'PLW', nameZh: '帕劳', nameEn: 'Palau', callingCode: '680', official: true, aliases: ['PW', 'pw', 'PLW', 'Palau', '帕劳'] },
  { code: 'PY', iso3: 'PRY', nameZh: '巴拉圭', nameEn: 'Paraguay', callingCode: '595', official: true, aliases: ['PY', 'py', 'PRY', 'Paraguay', '巴拉圭'] },
  { code: 'QA', iso3: 'QAT', nameZh: '卡塔尔', nameEn: 'Qatar', callingCode: '974', official: true, aliases: ['QA', 'qa', 'QAT', 'Qatar', '卡塔尔', 'قطر'] },
  { code: 'RE', iso3: 'REU', nameZh: '留尼汪岛', nameEn: 'Reunion', callingCode: '262', official: true, aliases: ['RE', 're', 'REU', 'Reunion', '留尼汪岛', 'La Réunion'] },
  { code: 'RO', iso3: 'ROU', nameZh: '罗马尼亚', nameEn: 'Romania', callingCode: '40', official: true, aliases: ['RO', 'ro', 'ROU', 'Romania', '罗马尼亚', 'România'] },
  { code: 'RS', iso3: 'SRB', nameZh: '塞尔维亚', nameEn: 'Serbia', callingCode: '381', official: true, aliases: ['RS', 'rs', 'SRB', 'Serbia', '塞尔维亚', 'Србија'] },
  { code: 'RU', iso3: 'RUS', nameZh: '俄罗斯', nameEn: 'Russia', callingCode: '7', official: true, aliases: ['RU', 'ru', 'RUS', 'Russia', '俄罗斯', '俄罗斯联邦', 'Russian Federation', 'Россия'] },
  { code: 'RW', iso3: 'RWA', nameZh: '卢旺达', nameEn: 'Rwanda', callingCode: '250', official: true, aliases: ['RW', 'rw', 'RWA', 'Rwanda', '卢旺达'] },
  { code: 'SA', iso3: 'SAU', nameZh: '沙特阿拉伯', nameEn: 'Saudi Arabia', callingCode: '966', official: true, aliases: ['SA', 'sa', 'SAU', 'Saudi Arabia', '沙特阿拉伯', 'المملكة العربية السعودية'] },
  { code: 'SB', iso3: 'SLB', nameZh: '所罗门群岛', nameEn: 'Solomon Islands', callingCode: '677', official: true, aliases: ['SB', 'sb', 'SLB', 'Solomon Islands', '所罗门群岛'] },
  { code: 'SC', iso3: 'SYC', nameZh: '塞舌尔', nameEn: 'Seychelles', callingCode: '248', official: true, aliases: ['SC', 'sc', 'SYC', 'Seychelles', '塞舌尔'] },
  { code: 'SD', iso3: 'SDN', nameZh: '苏丹', nameEn: 'Sudan', callingCode: '249', official: true, aliases: ['SD', 'sd', 'SDN', 'Sudan', '苏丹', 'السودان'] },
  { code: 'SE', iso3: 'SWE', nameZh: '瑞典', nameEn: 'Sweden', callingCode: '46', official: true, aliases: ['SE', 'se', 'SWE', 'Sweden', '瑞典', 'Sverige'] },
  { code: 'SG', iso3: 'SGP', nameZh: '新加坡', nameEn: 'Singapore', callingCode: '65', official: true, aliases: ['SG', 'sg', 'SGP', 'Singapore', '新加坡'] },
  { code: 'SH', iso3: 'SHN', nameZh: '圣赫勒拿', nameEn: 'Saint Helena', callingCode: '290', official: true, aliases: ['SH', 'sh', 'SHN', 'Saint Helena', '圣赫勒拿'] },
  { code: 'SI', iso3: 'SVN', nameZh: '斯洛文尼亚', nameEn: 'Slovenia', callingCode: '386', official: true, aliases: ['SI', 'si', 'SVN', 'Slovenia', '斯洛文尼亚', 'Slovenija'] },
  { code: 'SJ', iso3: 'SJM', nameZh: '斯瓦尔巴和扬马延群岛', nameEn: 'Svalbard and Jan Mayen', callingCode: '47', official: true, aliases: ['SJ', 'sj', 'SJM', 'Svalbard and Jan Mayen', '斯瓦尔巴和扬马延群岛', 'Svalbard and Jan Mayen Islands', 'Svalbard og Jan Mayen'] },
  { code: 'SK', iso3: 'SVK', nameZh: '斯洛伐克', nameEn: 'Slovakia', callingCode: '421', official: true, aliases: ['SK', 'sk', 'SVK', 'Slovakia', '斯洛伐克', 'Slovensko'] },
  { code: 'SL', iso3: 'SLE', nameZh: '塞拉利昂', nameEn: 'Sierra Leone', callingCode: '232', official: true, aliases: ['SL', 'sl', 'SLE', 'Sierra Leone', '塞拉利昂'] },
  { code: 'SM', iso3: 'SMR', nameZh: '圣马力诺', nameEn: 'San Marino', callingCode: '378', official: true, aliases: ['SM', 'sm', 'SMR', 'San Marino', '圣马力诺'] },
  { code: 'SN', iso3: 'SEN', nameZh: '塞内加尔', nameEn: 'Senegal', callingCode: '221', official: true, aliases: ['SN', 'sn', 'SEN', 'Senegal', '塞内加尔', 'Sénégal'] },
  { code: 'SO', iso3: 'SOM', nameZh: '索马里', nameEn: 'Somalia', callingCode: '252', official: true, aliases: ['SO', 'so', 'SOM', 'Somalia', '索马里', 'Soomaaliya'] },
  { code: 'SR', iso3: 'SUR', nameZh: '苏里南', nameEn: 'Suriname', callingCode: '597', official: true, aliases: ['SR', 'sr', 'SUR', 'Suriname', '苏里南'] },
  { code: 'SS', iso3: 'SSD', nameZh: '南苏丹', nameEn: 'South Sudan', callingCode: '211', official: true, aliases: ['SS', 'ss', 'SSD', 'South Sudan', '南苏丹'] },
  { code: 'ST', iso3: 'STP', nameZh: '圣多美和普林西比', nameEn: 'Sao Tome and Principe', callingCode: '239', official: true, aliases: ['ST', 'st', 'STP', 'Sao Tome and Principe', '圣多美和普林西比', 'São Tomé e Príncipe'] },
  { code: 'SV', iso3: 'SLV', nameZh: '萨尔瓦多', nameEn: 'El Salvador', callingCode: '503', official: true, aliases: ['SV', 'sv', 'SLV', 'El Salvador', '萨尔瓦多'] },
  { code: 'SX', iso3: 'SXM', nameZh: '圣马丁岛（荷兰部分）', nameEn: 'Sint Maarten', callingCode: '1', official: true, aliases: ['SX', 'sx', 'SXM', 'Sint Maarten', '圣马丁岛（荷兰部分）', 'Sint Maarten (Dutch part)'] },
  { code: 'SY', iso3: 'SYR', nameZh: '叙利亚', nameEn: 'Syria', callingCode: '963', official: true, aliases: ['SY', 'sy', 'SYR', 'Syria', '叙利亚', 'سوريا'] },
  { code: 'SZ', iso3: 'SWZ', nameZh: '斯威士兰', nameEn: 'Eswatini', callingCode: '268', official: true, aliases: ['SZ', 'sz', 'SWZ', 'Eswatini', '斯威士兰', 'Swaziland'] },
  { code: 'TC', iso3: 'TCA', nameZh: '特克斯和凯科斯群岛', nameEn: 'Turks and Caicos Islands', callingCode: '1', official: true, aliases: ['TC', 'tc', 'TCA', 'Turks and Caicos Islands', '特克斯和凯科斯群岛'] },
  { code: 'TD', iso3: 'TCD', nameZh: '乍得', nameEn: 'Chad', callingCode: '235', official: true, aliases: ['TD', 'td', 'TCD', 'Chad', '乍得', 'Tchad'] },
  { code: 'TF', iso3: 'ATF', nameZh: '法属南部领地', nameEn: 'French Southern Territories', callingCode: '', official: true, aliases: ['TF', 'tf', 'ATF', 'French Southern Territories', '法属南部领地', 'Territoire des Terres australes et antarctiques fr'] },
  { code: 'TG', iso3: 'TGO', nameZh: '多哥', nameEn: 'Togo', callingCode: '228', official: true, aliases: ['TG', 'tg', 'TGO', 'Togo', '多哥'] },
  { code: 'TH', iso3: 'THA', nameZh: '泰国', nameEn: 'Thailand', callingCode: '66', official: true, aliases: ['TH', 'th', 'THA', 'Thailand', '泰国', 'ประเทศไทย'] },
  { code: 'TJ', iso3: 'TJK', nameZh: '塔吉克斯坦', nameEn: 'Tajikistan', callingCode: '992', official: true, aliases: ['TJ', 'tj', 'TJK', 'Tajikistan', '塔吉克斯坦', 'Тоҷикистон'] },
  { code: 'TK', iso3: 'TKL', nameZh: '托克劳', nameEn: 'Tokelau', callingCode: '690', official: true, aliases: ['TK', 'tk', 'TKL', 'Tokelau', '托克劳'] },
  { code: 'TL', iso3: 'TLS', nameZh: '东帝汶', nameEn: 'Timor Leste', callingCode: '670', official: true, aliases: ['TL', 'tl', 'TLS', 'Timor Leste', '东帝汶', 'Timor-Leste', 'East Timor'] },
  { code: 'TM', iso3: 'TKM', nameZh: '土库曼斯坦', nameEn: 'Turkmenistan', callingCode: '993', official: true, aliases: ['TM', 'tm', 'TKM', 'Turkmenistan', '土库曼斯坦', 'Türkmenistan'] },
  { code: 'TN', iso3: 'TUN', nameZh: '突尼斯', nameEn: 'Tunisia', callingCode: '216', official: true, aliases: ['TN', 'tn', 'TUN', 'Tunisia', '突尼斯', 'تونس'] },
  { code: 'TO', iso3: 'TON', nameZh: '汤加', nameEn: 'Tonga', callingCode: '676', official: true, aliases: ['TO', 'to', 'TON', 'Tonga', '汤加'] },
  { code: 'TR', iso3: 'TUR', nameZh: '土耳其', nameEn: 'Türkiye', callingCode: '90', official: true, aliases: ['TR', 'tr', 'TUR', 'Turkey', 'Türkiye', '土耳其'] },
  { code: 'TT', iso3: 'TTO', nameZh: '特立尼达和多巴哥', nameEn: 'Trinidad and Tobago', callingCode: '1', official: true, aliases: ['TT', 'tt', 'TTO', 'Trinidad and Tobago', '特立尼达和多巴哥'] },
  { code: 'TV', iso3: 'TUV', nameZh: '图瓦卢', nameEn: 'Tuvalu', callingCode: '688', official: true, aliases: ['TV', 'tv', 'TUV', 'Tuvalu', '图瓦卢'] },
  { code: 'TW', iso3: 'TWN', nameZh: '中国台湾', nameEn: 'Taiwan', callingCode: '886', official: true, aliases: ['TW', 'tw', 'TWN', 'Taiwan', '中国台湾', '臺灣'] },
  { code: 'TZ', iso3: 'TZA', nameZh: '坦桑尼亚', nameEn: 'Tanzania', callingCode: '255', official: true, aliases: ['TZ', 'tz', 'TZA', 'Tanzania', '坦桑尼亚'] },
  { code: 'UA', iso3: 'UKR', nameZh: '乌克兰', nameEn: 'Ukraine', callingCode: '380', official: true, aliases: ['UA', 'ua', 'UKR', 'Ukraine', '乌克兰', 'Україна'] },
  { code: 'UG', iso3: 'UGA', nameZh: '乌干达', nameEn: 'Uganda', callingCode: '256', official: true, aliases: ['UG', 'ug', 'UGA', 'Uganda', '乌干达'] },
  { code: 'UM', iso3: 'UMI', nameZh: '美国本土外小岛屿', nameEn: 'United States Minor Outlying Islands', callingCode: '', official: true, aliases: ['UM', 'um', 'UMI', 'United States Minor Outlying Islands', '美国本土外小岛屿'] },
  { code: 'US', iso3: 'USA', nameZh: '美国', nameEn: 'United States', callingCode: '1', official: true, aliases: ['US', 'us', 'USA', 'United States', '美国', 'United States of America'] },
  { code: 'UY', iso3: 'URY', nameZh: '乌拉圭', nameEn: 'Uruguay', callingCode: '598', official: true, aliases: ['UY', 'uy', 'URY', 'Uruguay', '乌拉圭'] },
  { code: 'UZ', iso3: 'UZB', nameZh: '乌兹别克斯坦', nameEn: 'Uzbekistan', callingCode: '998', official: true, aliases: ['UZ', 'uz', 'UZB', 'Uzbekistan', '乌兹别克斯坦', 'O‘zbekiston'] },
  { code: 'VA', iso3: 'VAT', nameZh: '梵蒂冈', nameEn: 'Vatican', callingCode: '39', official: true, aliases: ['VA', 'va', 'VAT', 'Vatican', '梵蒂冈', 'Vatican City State (Holy See)', 'Vaticano'] },
  { code: 'VC', iso3: 'VCT', nameZh: '圣文森特和格林纳丁斯', nameEn: 'Saint Vincent and the Grenadines', callingCode: '1', official: true, aliases: ['VC', 'vc', 'VCT', 'Saint Vincent and the Grenadines', '圣文森特和格林纳丁斯'] },
  { code: 'VE', iso3: 'VEN', nameZh: '委内瑞拉', nameEn: 'Venezuela', callingCode: '58', official: true, aliases: ['VE', 've', 'VEN', 'Venezuela', '委内瑞拉'] },
  { code: 'VG', iso3: 'VGB', nameZh: '英属维尔京群岛', nameEn: 'British Virgin Islands', callingCode: '1', official: true, aliases: ['VG', 'vg', 'VGB', 'British Virgin Islands', 'Virgin Islands (British)'] },
  { code: 'VI', iso3: 'VIR', nameZh: '美属维尔京群岛', nameEn: 'U.S. Virgin Islands', callingCode: '1', official: true, aliases: ['VI', 'vi', 'VIR', 'U.S. Virgin Islands', '美属维尔京群岛', '维尔京群岛（美国）', 'Virgin Islands (US)', 'United States Virgin Islands'] },
  { code: 'VN', iso3: 'VNM', nameZh: '越南', nameEn: 'Vietnam', callingCode: '84', official: true, aliases: ['VN', 'vn', 'VNM', 'Vietnam', '越南', 'Việt Nam'] },
  { code: 'VU', iso3: 'VUT', nameZh: '瓦努阿图', nameEn: 'Vanuatu', callingCode: '678', official: true, aliases: ['VU', 'vu', 'VUT', 'Vanuatu', '瓦努阿图'] },
  { code: 'WF', iso3: 'WLF', nameZh: '瓦利斯群岛和富图纳群岛', nameEn: 'Wallis and Futuna', callingCode: '681', official: true, aliases: ['WF', 'wf', 'WLF', 'Wallis and Futuna', '瓦利斯群岛和富图纳群岛', 'Wallis and Futuna Islands', 'Wallis et Futuna'] },
  { code: 'WS', iso3: 'WSM', nameZh: '萨摩亚', nameEn: 'Samoa', callingCode: '685', official: true, aliases: ['WS', 'ws', 'WSM', 'Samoa', '萨摩亚'] },
  { code: 'XK', iso3: 'XKX', nameZh: '科索沃', nameEn: 'Kosovo', callingCode: '383', official: false, aliases: ['XK', 'xk', 'XKX', 'Kosovo', '科索沃', 'Republika e Kosovës'] },
  { code: 'YE', iso3: 'YEM', nameZh: '也门', nameEn: 'Yemen', callingCode: '967', official: true, aliases: ['YE', 'ye', 'YEM', 'Yemen', '也门', 'اليَمَن'] },
  { code: 'YT', iso3: 'MYT', nameZh: '马约特', nameEn: 'Mayotte', callingCode: '262', official: true, aliases: ['YT', 'yt', 'MYT', 'Mayotte', '马约特'] },
  { code: 'ZA', iso3: 'ZAF', nameZh: '南非', nameEn: 'South Africa', callingCode: '27', official: true, aliases: ['ZA', 'za', 'ZAF', 'South Africa', '南非'] },
  { code: 'ZM', iso3: 'ZMB', nameZh: '赞比亚', nameEn: 'Zambia', callingCode: '260', official: true, aliases: ['ZM', 'zm', 'ZMB', 'Zambia', '赞比亚'] },
  { code: 'ZW', iso3: 'ZWE', nameZh: '津巴布韦', nameEn: 'Zimbabwe', callingCode: '263', official: true, aliases: ['ZW', 'zw', 'ZWE', 'Zimbabwe', '津巴布韦'] },
];

const SHARED_CALLING_CODE_PRIMARY_ISO2: Record<string, string> = {
  '1': 'US',
  '7': 'RU',
  '39': 'IT',
  '44': 'GB',
  '47': 'NO',
  '61': 'AU',
  '212': 'MA',
  '262': 'RE',
  '358': 'FI',
  '590': 'GP',
  '599': 'CW',
};

const BY_ISO2 = new Map<string, Country>();
const BY_ALIAS = new Map<string, string>();
const BY_CALLING_CODE = new Map<string, string>();
const CALLING_CODE_LENGTHS: number[] = [];
const ALL_COUNTRIES: Country[] = [];

function normalizeAlias(value: string): string {
  const trimmed = value.trim();
  let out = '';
  for (const ch of trimmed) {
    if (/[\p{L}\p{N}]/u.test(ch)) {
      out += ch.toLowerCase();
    }
  }
  return out;
}

(function initCatalog(): void {
  const codeLenSet = new Set<number>();
  for (const record of RAW_COUNTRIES) {
    const c: Country = {
      iso2: record.code,
      iso3: record.iso3,
      chineseName: record.nameZh,
      englishName: record.nameEn,
      callingCode: record.callingCode,
      official: record.official,
      aliases: [...record.aliases],
    };
    BY_ISO2.set(c.iso2, c);
    ALL_COUNTRIES.push(c);
    for (const alias of [c.iso2, c.iso3, c.chineseName, c.englishName, ...(c.aliases ?? [])]) {
      const key = normalizeAlias(alias);
      if (key && !BY_ALIAS.has(key)) {
        BY_ALIAS.set(key, c.iso2);
      }
    }
    if (!c.callingCode) {
      continue;
    }
    codeLenSet.add(c.callingCode.length);
    const primary = SHARED_CALLING_CODE_PRIMARY_ISO2[c.callingCode];
    if (primary) {
      if (c.iso2 === primary || !BY_CALLING_CODE.has(c.callingCode)) {
        BY_CALLING_CODE.set(c.callingCode, c.iso2);
      }
      continue;
    }
    const existingIso = BY_CALLING_CODE.get(c.callingCode);
    if (!existingIso) {
      BY_CALLING_CODE.set(c.callingCode, c.iso2);
    } else {
      const existing = BY_ISO2.get(existingIso);
      if (existing && !existing.official && c.official) {
        BY_CALLING_CODE.set(c.callingCode, c.iso2);
      }
    }
  }
  CALLING_CODE_LENGTHS.push(...Array.from(codeLenSet).sort((a, b) => b - a));
})();

export function normalizeCountryISO2(value: string): string {
  const code = value.trim().toUpperCase();
  if (code.length !== 2) {
    return '';
  }
  return BY_ISO2.has(code) ? code : '';
}

export function normalizeCountry(value: string): string {
  const iso2 = normalizeCountryISO2(value);
  if (iso2) {
    return iso2;
  }
  return BY_ALIAS.get(normalizeAlias(value)) ?? '';
}

export function lookupCountry(value: string): Country | undefined {
  const code = normalizeCountry(value);
  return code ? BY_ISO2.get(code) : undefined;
}

export function lookupCountryISO2(value: string): Country | undefined {
  const code = normalizeCountryISO2(value);
  return code ? BY_ISO2.get(code) : undefined;
}

export function isOfficialCountryISO2(value: string): boolean {
  const c = lookupCountryISO2(value);
  return Boolean(c && c.official);
}

export function allCountries(): Country[] {
  return ALL_COUNTRIES.map((c) => ({ ...c, aliases: c.aliases ? [...c.aliases] : undefined }));
}

export function lookupCountryByPhoneNumber(phone: string): Country | undefined {
  const trimmed = phone.trim();
  if (!trimmed) {
    return undefined;
  }
  const hasPlus = trimmed.startsWith('+');
  let digits = '';
  for (const ch of trimmed) {
    if (ch >= '0' && ch <= '9') {
      digits += ch;
    }
  }
  if (!hasPlus && digits.startsWith('00') && digits.length > 2) {
    digits = digits.slice(2);
  }
  if (digits.length < 5 || digits.length > 15) {
    return undefined;
  }
  for (const len of CALLING_CODE_LENGTHS) {
    if (digits.length <= len) {
      continue;
    }
    const iso = BY_CALLING_CODE.get(digits.slice(0, len));
    if (iso) {
      return BY_ISO2.get(iso);
    }
  }
  return undefined;
}
