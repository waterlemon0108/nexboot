// 面板语言。资源打进包内，离线安装不用再拉文件。只认操作员的选择，不跟浏览器语言。
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from './locales/zh-CN.json';
import en from './locales/en.json';
import ja from './locales/ja.json';
import ptBR from './locales/pt-BR.json';
import { BRAND } from './design/brand.jsx';

export const LANGUAGE_KEY = 'nd_language';
export const LANGUAGE_OPTIONS = [
  { id: 'zh-CN', label: '简体中文' },
  { id: 'en', label: 'English' },
  { id: 'ja', label: '日本語' },
  { id: 'pt-BR', label: 'Português (Brasil)' },
];
const LANGUAGES = LANGUAGE_OPTIONS.map((l) => l.id);

export function readLanguage(storage = localStorage) {
  try {
    const stored = storage.getItem(LANGUAGE_KEY);
    return LANGUAGES.includes(stored) ? stored : 'zh-CN';
  } catch {
    return 'zh-CN';
  }
}

function rememberLanguage(lng) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lng;
    document.title = `${BRAND.name} · ${i18n.t('shell.tagline', { lng })}`;
  }
  try {
    localStorage.setItem(LANGUAGE_KEY, lng);
  } catch {
    // 隐私模式记不住，当前页面仍然可以切换。
  }
}

const ready = i18n.use(initReactI18next).init({
  resources: {
    'zh-CN': { translation: zhCN },
    en: { translation: en },
    ja: { translation: ja },
    'pt-BR': { translation: ptBR },
  },
  lng: readLanguage(),
  fallbackLng: 'zh-CN',
  supportedLngs: LANGUAGES,
  load: 'currentOnly',
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

i18n.on('languageChanged', rememberLanguage);
rememberLanguage(i18n.language || readLanguage());

export { ready };
export default i18n;
