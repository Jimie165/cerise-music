import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/macos.css';
import App from '@/App';
import i18n, { applyLanguage } from '@/i18n/index';
import { useThemeStore } from '@/store/useThemeStore';
import { markJapaneseText } from '@/utils/japaneseText';
import { isMac } from '@/utils/platform';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root element');
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language;
});
document.documentElement.toggleAttribute('data-mac', isMac);
if (isMac) markJapaneseText(document.body);
applyLanguage(useThemeStore.getState().language);
useThemeStore.getState().applyReducedMotion();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
