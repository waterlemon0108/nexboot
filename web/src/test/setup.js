import { beforeAll, afterEach } from 'vitest';
import i18n, { ready, LANGUAGE_KEY } from '../i18n.js';

beforeAll(async () => {
  await ready;
});

afterEach(async () => {
  localStorage.removeItem(LANGUAGE_KEY);
  if (i18n.language !== 'zh-CN') await i18n.changeLanguage('zh-CN');
  document.documentElement.lang = 'zh-CN';
});
