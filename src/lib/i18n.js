// UI texts. Loaded by hand rather than through api.i18n so the language can be changed in the settings.
const api = globalThis.browser ?? globalThis.chrome;

// Folder in _locales: [name used by Steam, name shown in the list]. These are all the languages Steam offers.
export const LOCALES = {
  bg: ['bulgarian', 'Български'], cs: ['czech', 'Čeština'], da: ['danish', 'Dansk'], de: ['german', 'Deutsch'],
  el: ['greek', 'Ελληνικά'], en: ['english', 'English'], es: ['spanish', 'Español (España)'],
  es_419: ['latam', 'Español (Latinoamérica)'], fi: ['finnish', 'Suomi'], fr: ['french', 'Français'],
  hu: ['hungarian', 'Magyar'], id: ['indonesian', 'Bahasa Indonesia'], it: ['italian', 'Italiano'],
  ja: ['japanese', '日本語'], ko: ['koreana', '한국어'], ms: ['malay', 'Bahasa Melayu'], nl: ['dutch', 'Nederlands'],
  no: ['norwegian', 'Norsk'], pl: ['polish', 'Polski'], pt_BR: ['brazilian', 'Português (Brasil)'],
  pt_PT: ['portuguese', 'Português (Portugal)'], ro: ['romanian', 'Română'], ru: ['russian', 'Русский'],
  sv: ['swedish', 'Svenska'], th: ['thai', 'ไทย'], tr: ['turkish', 'Türkçe'], uk: ['ukrainian', 'Українська'],
  vi: ['vietnamese', 'Tiếng Việt'], zh_CN: ['schinese', '简体中文'], zh_TW: ['tchinese', '繁體中文'],
};

/** Best match for a browser language tag such as "pt-BR" or "zh-Hant-HK". */
export function matchLocale(tag) {
  const [language, ...rest] = tag.toLowerCase().split(/[-_]/);
  const region = rest.join('-');
  if (language === 'zh') return /tw|hk|mo|hant/.test(region) ? 'zh_TW' : 'zh_CN';
  if (language === 'pt') return region === 'br' ? 'pt_BR' : 'pt_PT';
  if (language === 'es') return region && region !== 'es' ? 'es_419' : 'es';
  if (['nb', 'nn'].includes(language)) return 'no';
  return LOCALES[language] ? language : 'en';
}

let texts = {};
let locale = 'en';

export async function setLanguage(choice) {
  locale = LOCALES[choice] ? choice : matchLocale(api.i18n.getUILanguage());
  texts = await (await fetch(api.runtime.getURL(`_locales/${locale}/messages.json`))).json();
}
export const t = (key, ...subs) =>
  (texts[key]?.message ?? key).replace(/\$(\d)/g, (_, n) => String(subs[n - 1] ?? ''));
export const localeTag = () => (locale === 'no' ? 'nb' : locale.replace('_', '-'));
export const steamLanguage = () => LOCALES[locale][0];
