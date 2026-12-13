// Chat translation. Two providers, chosen with TRANSLATE_PROVIDER:
//   libretranslate — self-hosted, free (see docker-compose.yml)
//   deepl          — hosted API, needs DEEPL_API_KEY
const provider = (process.env.TRANSLATE_PROVIDER || 'none').toLowerCase();
const LT_URL = (process.env.LIBRETRANSLATE_URL || 'http://libretranslate:5000').replace(/\/$/, '');
const LT_KEY = process.env.LIBRETRANSLATE_API_KEY || '';
const DEEPL_KEY = process.env.DEEPL_API_KEY || '';

export const translateEnabled = provider === 'libretranslate' || (provider === 'deepl' && !!DEEPL_KEY);

async function post(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`translation provider answered ${res.status}`);
  return res.json();
}

/** @returns {Promise<{text: string, detected: string|null}>} */
export async function translate(text, target) {
  if (provider === 'libretranslate') {
    const lt = { zh: 'zh-Hans' }[target] || target;
    const r = await post(`${LT_URL}/translate`, { q: text, source: 'auto', target: lt, format: 'text', ...(LT_KEY && { api_key: LT_KEY }) });
    return { text: r.translatedText, detected: r.detectedLanguage?.language?.slice(0, 2) || null };
  }
  if (provider === 'deepl') {
    const host = DEEPL_KEY.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
    const dl = { en: 'EN-GB', pt: 'PT-PT', zh: 'ZH-HANS' }[target] || target.toUpperCase();
    const r = await post(`https://${host}/v2/translate`, { text: [text], target_lang: dl }, { Authorization: `DeepL-Auth-Key ${DEEPL_KEY}` });
    const t = r.translations[0];
    return { text: t.text, detected: t.detected_source_language?.toLowerCase().slice(0, 2) || null };
  }
  throw new Error('translation is not configured');
}
