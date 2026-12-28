// Lightweight runtime localisation for the Linode Console (zh-CN / en).
//
// The original interface is written in Chinese.  To avoid spreading translation calls
// through every template and helper, English is applied to rendered text and to the
// handful of user-facing attributes (title, placeholder, aria-label, ...).  Vue keeps
// its own Chinese source values; the MutationObserver re-applies the translation when
// Vue writes a new value.  Chinese is simply the original, untouched document.
(function resolveLocale() {
  try {
    const url = new URL(location.href);
    const q = url.searchParams.get('lang');
    if (q === 'en' || q === 'zh') {
      persist(q);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  } catch {}
  document.documentElement.lang = readLang() === 'en' ? 'en' : 'zh-CN';
})();
(function (global) {
  'use strict';
  const COOKIE = 'lum_lang';
  const STORAGE = 'lum.lang';
  const CJK = /[\u3400-\u9fff]/;
  const EN = document.documentElement.lang === 'en' ? 'en' : 'zh';
  const ENGLISH = EN === 'en';
  const LOCALE = EN === 'en' ? 'en-US' : 'zh-CN';
  const DICT = Object.assign({}, global.LUM_I18N_EN || {});
  const PATTERNS = Array.isArray(global.LUM_I18N_PATTERNS) ? global.LUM_I18N_PATTERNS : [];
  const ATTRS = ['title', 'placeholder', 'aria-label', 'aria-description', 'alt', 'label', 'data-tip', 'data-tooltip'];
  const SKIP_SELECTOR = '[data-i18n-skip], [data-lang-switch], script, style, noscript, textarea, code, pre, [contenteditable="true"]';
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE']);

  function normalize(s) {
    return String(s == null ? '' : s).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const lowerFirst = s => s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
  const upperFirst = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const plural = (n, one, many) => `${n} ${String(n).replace(/,/g, '') === '1' ? one : many}`;
  const COUNT_UNITS = [
    [/^([\d,]+)\s*台$/, n => plural(n, 'Linode', 'Linodes')],
    [/^([\d,]+)\s*卷$/, n => plural(n, 'volume', 'volumes')],
    [/^([\d,]+)\s*核$/, n => plural(n, 'core', 'cores')],
    [/^([\d,]+)\s*节点$/, n => plural(n, 'node', 'nodes')],
    [/^([\d,]+)\s*个子网$/, n => plural(n, 'subnet', 'subnets')],
    [/^([\d,]+)\s*子网$/, n => plural(n, 'subnet', 'subnets')],
    [/^([\d,]+)\s*个$/, n => n],
  ];
  const SINGULAR = {
    items: 'item', volumes: 'volume', clusters: 'cluster', nodes: 'node', subnets: 'subnet', cores: 'core',
    tickets: 'ticket', accounts: 'account', linodes: 'Linode', images: 'image', firewalls: 'firewall',
    domains: 'domain', addresses: 'address', records: 'record', rules: 'rule', keys: 'key', members: 'member',
    pools: 'pool', regions: 'region', ports: 'port', hours: 'hour', days: 'day', minutes: 'minute', listeners: 'listener',
  };
  function grammar(text) {
    return String(text)
      .replace(/\b1 ([A-Za-z]+)\b/g, (m, word) => {
        const one = SINGULAR[word.toLowerCase()];
        if (!one) return m;
        return '1 ' + (/^[A-Z]/.test(word) ? one[0].toUpperCase() + one.slice(1) : one);
      })
      .replace(/\b1 IP addresses\b/g, '1 IP address');
  }

  // ---------- dictionary lookup ----------
  function exact(text) {
    const key = normalize(text);
    if (!key) return null;
    if (Object.prototype.hasOwnProperty.call(DICT, key)) {
      const value = DICT[key];
      // Standalone exact lookups are labels/buttons/messages: give them a capital first
      // letter. Fragments used by the concatenation fallback keep their original case.
      return typeof value === 'string' && /^[a-z]/.test(value) ? value[0].toUpperCase() + value.slice(1) : value;
    }
    return null;
  }
  // Some messages are assembled with string concatenation (`'已选择 ' + n + ' 项'`).
  // Cover those without touching arbitrary resource labels: known phrases of at least
  // three Chinese characters are matched, longest first.
  let looseKeys = null, looseTrie = null;
  function buildLoose() {
    looseKeys = Object.keys(DICT).filter(k => k.length >= 2 && CJK.test(k))
      .sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
    looseTrie = new Map();
    for (const key of looseKeys) {
      let node = looseTrie;
      for (const ch of key) {
        let next = node.get(ch);
        if (!next) node.set(ch, next = new Map());
        node = next;
      }
      node.set('\0', key);
    }
  }
  function loose(text) {
    if (!looseKeys) buildLoose();
    let out = '', i = 0, changed = false;
    while (i < text.length) {
      let node = looseTrie, j = i, best = null;
      while (j < text.length) {
        const next = node.get(text[j]);
        if (!next) break;
        node = next; j++;
        if (node.has('\0')) best = { key: node.get('\0'), end: j };
      }
      if (best) {
        const piece = DICT[best.key];
        // Chinese has no spaces, English does: insert a separator when two Latin
        // words meet at a concatenation boundary.
        if (/[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(piece)) out += ' ';
        out += piece; i = best.end; changed = true;
      } else {
        out += text[i++];
      }
    }
    if (!changed) return null;
    const clean = out.replace(/[ \t]{2,}/g, ' ').trim();
    // Never leave a half-translated label made of user data (for example an account name).
    return CJK.test(clean) ? null : clean;
  }
  function patternTranslate(text, depth) {
    for (const p of PATTERNS) {
      if (!p.re) { try { p.re = new RegExp(p.regex, 'su'); } catch { continue; } }
      const m = p.re.exec(text);
      if (!m) continue;
      let ok = true;
      const out = p.en.replace(/\{(\d+)\}/g, (_, n) => {
        const value = m[Number(n) + 1] ?? '';
        if (!p.raw) {
          const translated = lookup(value, depth + 1, true);
          if (translated == null) { if (CJK.test(value)) { ok = false; return value; } return value; }
          return translated;
        }
        return value;
      });
      if (ok) return out.replace(/\s+/g, ' ').trim();
    }
    return null;
  }
  function lookup(text, depth = 0, strict = false) {
    const key = normalize(text);
    if (!key) return null;
    const hit = exact(key);
    if (hit != null) return grammar(hit);
    if (depth > 2) return null;
    const pat = patternTranslate(key, depth);
    if (pat != null) return grammar(pat);
    for (const [re, fn] of COUNT_UNITS) { const m = re.exec(key); if (m) return grammar(fn(m[1])); }
    const fallback = strict ? null : loose(key);
    return fallback == null ? null : grammar(fallback);
  }

  function translateText(raw, { keepWhitespace = true } = {}) {
    if (!ENGLISH || raw == null || !CJK.test(raw)) return raw;
    const s = String(raw);
    if (!keepWhitespace) {
      const out = lookup(s);
      return out == null ? null : out;
    }
    const lead = (s.match(/^\s*/) || [''])[0];
    const trail = (s.match(/\s*$/) || [''])[0];
    const core = s.slice(lead.length, s.length - trail.length);
    if (!CJK.test(core)) return raw;
    const out = lookup(core);
    return out == null ? raw : lead + out + trail;
  }

  // ---------- DOM walking ----------
  function skipped(el) {
    if (!el) return true;
    if (el.nodeType === 3) return skipped(el.parentElement);
    if (el.nodeType !== 1) return true;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    return typeof el.closest === 'function' && !!el.closest(SKIP_SELECTOR);
  }
  const translatedText = new WeakMap();
  function translateTextNode(node) {
    const parent = node.parentElement;
    if (!parent || skipped(parent)) return;
    const before = node.nodeValue;
    if (before == null || !CJK.test(before)) return;
    // Only re-translate values written by Vue; strings we produced are already English.
    if (translatedText.get(node) === before) return;
    const after = translateText(before, { keepWhitespace: true });
    if (after !== before) {
      node.nodeValue = after;
      translatedText.set(node, after);
    }
  }
  function translateAttr(el, name) {
    if (!el.hasAttribute || !el.hasAttribute(name) || skipped(el)) return;
    const before = el.getAttribute(name);
    if (!before || !CJK.test(before)) return;
    const after = translateText(before, { keepWhitespace: false });
    if (after != null && after !== before) el.setAttribute(name, after);
  }
  function walk(node) {
    if (!ENGLISH || !node) return;
    if (node.nodeType === 3) { translateTextNode(node); return; }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      if (skipped(node)) return;
      for (const name of ATTRS) if (node.hasAttribute(name)) translateAttr(node, name);
    }
    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i++) walk(children[i]);
  }

  // ---------- language links ----------
  function targetForLinks() {
    const url = new URL(location.href);
    url.searchParams.set('lang', EN === 'en' ? 'zh' : 'en');
    return url.pathname + url.search + url.hash;
  }
  function updateLinks(root) {
    const scope = root && root.querySelectorAll ? root : document;
    const href = targetForLinks();
    const label = EN === 'en' ? '中文' : 'English';
    const title = EN === 'en' ? '切换到中文' : 'Switch to English';
    for (const a of scope.querySelectorAll('[data-lang-switch]')) {
      if (a.getAttribute('href') !== href) a.setAttribute('href', href);
      a.setAttribute('hreflang', EN === 'en' ? 'zh-CN' : 'en');
      a.setAttribute('title', title);
      a.setAttribute('aria-label', title);
      const holder = a.querySelector('[data-lang-label]') || a;
      if (holder.textContent !== label) holder.textContent = label;
    }
  }
  document.addEventListener('click', e => {
    const a = e.target && e.target.closest && e.target.closest('[data-lang-switch]');
    if (a) a.setAttribute('href', targetForLinks());
  }, true);

  // ---------- observer ----------
  let scheduled = false;
  const pending = new Set();
  function flush() {
    scheduled = false;
    const nodes = [...pending]; pending.clear();
    if (ENGLISH) for (const n of nodes) walk(n);
    updateLinks(document);
  }
  function schedule(node) {
    pending.add(node);
    if (!scheduled) { scheduled = true; queueMicrotask(flush); }
  }
  function onMutations(mutations) {
    for (const m of mutations) {
      if (m.type === 'characterData') {
        if (ENGLISH && m.target.parentElement && !skipped(m.target.parentElement)) translateTextNode(m.target);
      } else if (m.type === 'childList') {
        if (m.target.nodeType === 1 && !ENGLISH) schedule(m.target);
        for (const n of m.addedNodes) if (n.nodeType === 1 || n.nodeType === 3) schedule(n);
      } else if (m.type === 'attributes') {
        const el = m.target;
        if (!ENGLISH) { schedule(el); continue; }
        if (el.nodeType !== 1 || skipped(el)) continue;
        if (ATTRS.includes(m.attributeName)) translateAttr(el, m.attributeName);
        if (el.matches && el.matches('[data-lang-switch]')) updateLinks(document);
      }
    }
  }

  const api = {
    lang: EN, isEnglish: ENGLISH, locale: LOCALE,
    t: translateText, lookup, normalize, updateLinks,
    switchTo(lang) { persist(lang === 'en' ? 'en' : 'zh'); location.reload(); },
    get stored() { return readLang(); },
    strings: DICT,
  };
  global.LumI18n = api;

  if (!ENGLISH) {
    updateLinks(document);
    const observer = new MutationObserver(onMutations);
    if (document.documentElement) observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    return;
  }

  // Translate anything already present, then observe Vue's dynamic updates.
  walk(document.documentElement);
  updateLinks(document);
  const observer = new MutationObserver(onMutations);
  observer.observe(document.documentElement, {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ATTRS,
  });
})(window);

// Language preference is shared by the login page and the console.
function readLang() {
  try {
    const m = document.cookie.match(/(?:^|;\s*)lum_lang=(zh|en)(?:;|$)/);
    if (m) return m[1];
  } catch {}
  try { return localStorage.getItem('lum.lang') === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
}
function persist(lang) {
  try { document.cookie = 'lum_lang=' + lang + '; Path=/; Max-Age=31536000; SameSite=Lax'; } catch {}
  try { localStorage.setItem('lum.lang', lang); } catch {}
}
