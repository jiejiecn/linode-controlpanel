// Shared Linode region metadata used by the region picker and region labels.
// City / country / state names are curated for the panel UI; continent counts come from the
// regions actually returned by the current account, never from this list.
export const CONTINENTS = [
  { id: 'na', name: '北美', en: 'NORTH AMERICA' },
  { id: 'sa', name: '南美', en: 'SOUTH AMERICA' },
  { id: 'eu', name: '欧洲', en: 'EUROPE' },
  { id: 'asia', name: '亚洲', en: 'ASIA' },
  { id: 'af', name: '非洲', en: 'AFRICA' },
  { id: 'oceania', name: '澳洲', en: 'OCEANIA' },
];

export const REGION_ROWS = [
  {"id": "ap-northeast", "city": "东京 2", "country": "日本", "state": "东京都", "continent": "asia"},
  {"id": "jp-tyo-3", "city": "东京 3", "country": "日本", "state": "东京都", "continent": "asia"},
  {"id": "jp-osa", "city": "大阪", "country": "日本", "state": "大阪府", "continent": "asia"},
  {"id": "ap-south", "city": "新加坡", "country": "新加坡", "state": "", "continent": "asia"},
  {"id": "sg-sin-2", "city": "新加坡 2", "country": "新加坡", "state": "", "continent": "asia"},
  {"id": "id-cgk", "city": "雅加达", "country": "印度尼西亚", "state": "", "continent": "asia"},
  {"id": "ap-west", "city": "孟买", "country": "印度", "state": "马哈拉施特拉邦", "continent": "asia"},
  {"id": "in-bom-2", "city": "孟买 2", "country": "印度", "state": "马哈拉施特拉邦", "continent": "asia"},
  {"id": "in-maa", "city": "钦奈", "country": "印度", "state": "泰米尔纳德邦", "continent": "asia"},
  {"id": "eu-west", "city": "伦敦", "country": "英国", "state": "", "continent": "eu"},
  {"id": "gb-lon", "city": "伦敦 2", "country": "英国", "state": "", "continent": "eu"},
  {"id": "eu-central", "city": "法兰克福", "country": "德国", "state": "黑森州", "continent": "eu"},
  {"id": "de-fra-2", "city": "法兰克福 2", "country": "德国", "state": "黑森州", "continent": "eu"},
  {"id": "fr-par", "city": "巴黎", "country": "法国", "state": "法兰西岛大区", "continent": "eu"},
  {"id": "fr-par-2", "city": "巴黎 2", "country": "法国", "state": "法兰西岛大区", "continent": "eu"},
  {"id": "nl-ams", "city": "阿姆斯特丹", "country": "荷兰", "state": "北荷兰省", "continent": "eu"},
  {"id": "es-mad", "city": "马德里", "country": "西班牙", "state": "马德里自治区", "continent": "eu"},
  {"id": "it-mil", "city": "米兰", "country": "意大利", "state": "伦巴第大区", "continent": "eu"},
  {"id": "se-sto", "city": "斯德哥尔摩", "country": "瑞典", "state": "斯德哥尔摩省", "continent": "eu"},
  {"id": "us-east", "city": "纽瓦克", "country": "美国", "state": "新泽西州", "continent": "na"},
  {"id": "us-central", "city": "达拉斯", "country": "美国", "state": "得克萨斯州", "continent": "na"},
  {"id": "us-west", "city": "弗里蒙特", "country": "美国", "state": "加利福尼亚州", "continent": "na"},
  {"id": "us-southeast", "city": "亚特兰大", "country": "美国", "state": "佐治亚州", "continent": "na"},
  {"id": "us-ord", "city": "芝加哥", "country": "美国", "state": "伊利诺伊州", "continent": "na"},
  {"id": "us-iad", "city": "华盛顿", "country": "美国", "state": "华盛顿特区", "continent": "na"},
  {"id": "us-iad-2", "city": "华盛顿 2", "country": "美国", "state": "华盛顿特区", "continent": "na"},
  {"id": "us-sea", "city": "西雅图", "country": "美国", "state": "华盛顿州", "continent": "na"},
  {"id": "us-lax", "city": "洛杉矶", "country": "美国", "state": "加利福尼亚州", "continent": "na"},
  {"id": "us-mia", "city": "迈阿密", "country": "美国", "state": "佛罗里达州", "continent": "na"},
  {"id": "ca-central", "city": "多伦多", "country": "加拿大", "state": "安大略省", "continent": "na"},
  {"id": "br-gru", "city": "圣保罗", "country": "巴西", "state": "圣保罗州", "continent": "sa"},
  {"id": "ap-southeast", "city": "悉尼", "country": "澳大利亚", "state": "新南威尔士州", "continent": "oceania"},
  {"id": "au-mel", "city": "墨尔本", "country": "澳大利亚", "state": "维多利亚州", "continent": "oceania"},
];

export const REGION_META = Object.fromEntries(REGION_ROWS.map(r => [r.id, r]));

const CONTINENT_IDS = new Set(CONTINENTS.map(c => c.id));

export function inferContinent(id) {
  const s = String(id || '');
  if (/^(us|ca)-/.test(s)) return 'na';
  if (/^(br|sa)-/.test(s)) return 'sa';
  if (/^(gb|eu|de|fr|nl|se|es|it|ie|pl|fi|no|dk|ch|at|be|cz|pt)-/.test(s)) return 'eu';
  if (/^(jp|ap|in|sg|id|kr|hk|tw|cn|th|vn|my|ph)-/.test(s)) return 'asia';
  if (/^(au|nz)-/.test(s)) return 'oceania';
  if (/^(za|ng|ke|eg|ma|af)-/.test(s)) return 'af';
  return 'other';
}

export const regionMeta = id => REGION_META[String(id ?? '')] || null;
const localize = value => (typeof window !== 'undefined' && window.LumI18n?.isEnglish && value)
  ? (window.LumI18n.lookup(value) || value) : value;
export const regionCity = (id, fallback = '') => localize(regionMeta(id)?.city || fallback || String(id ?? ''));
export const regionPlace = id => {
  const m = regionMeta(id);
  if (!m) return '';
  return localize(m.country) + (m.state ? ' · ' + localize(m.state) : '');
};
export function enrichRegion(region) {
  const base = typeof region === 'string' ? { id: region } : (region || {});
  const m = regionMeta(base.id);
  return {
    ...base,
    city: localize(m?.city || base.label || base.id || ''),
    country: localize(m?.country || ''),
    state: localize(m?.state || ''),
    continent: m?.continent || inferContinent(base.id),
  };
}

export function sortRegions(regions) {
  const order = new Map(REGION_ROWS.map((r, i) => [r.id, i]));
  return [...regions].sort((a, b) => {
    const ia = order.has(a.id) ? order.get(a.id) : Number.MAX_SAFE_INTEGER;
    const ib = order.has(b.id) ? order.get(b.id) : Number.MAX_SAFE_INTEGER;
    return ia - ib || String(a.id).localeCompare(String(b.id));
  });
}
