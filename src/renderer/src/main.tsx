import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import App from '@/App';
import i18n, { applyLanguage } from '@/i18n/index';
import { useThemeStore } from '@/store/useThemeStore';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root element');
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language;
});
applyLanguage(useThemeStore.getState().language);
useThemeStore.getState().applyReducedMotion();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
