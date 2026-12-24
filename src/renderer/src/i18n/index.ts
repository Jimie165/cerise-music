import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '@/i18n/en';
import zhCN from '@/i18n/zh-CN';

export type LanguageSetting = 'system' | 'zh-CN' | 'en';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof zhCN };
  }
}

void i18n.use(initReactI18next).init({
  lng: 'zh-CN',
  fallbackLng: 'zh-CN',
  initAsync: false,
  // React escapes text itself, and toasts render plain strings.
  interpolation: { escapeValue: false },
  resources: { 'zh-CN': { translation: zhCN }, en: { translation: en } },
});

export function applyLanguage(setting: LanguageSetting): void {
  const system = navigator.language.startsWith('zh') ? 'zh-CN' : 'en';
  void i18n.changeLanguage(setting === 'system' ? system : setting);
}

export default i18n;
