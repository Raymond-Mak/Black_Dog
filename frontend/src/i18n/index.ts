import { useSyncExternalStore } from 'react';
import { en } from './en';

export type AppLanguage = 'zh' | 'en';
const KEY = 'black-dog-language';
const listeners = new Set<() => void>();

function initialLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch { /* Storage can be disabled in private browsing. */ }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh';
}

let language = initialLanguage();
export const getLanguage = (): AppLanguage => language;
export const getDateLocale = () => language === 'en' ? 'en-US' : 'zh-CN';
export const PRODUCT_TITLE_EN = 'Black Dog: Expert Mental Models × AI-Powered Learning Loops';

function updateDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
  document.title = language === 'en' ? PRODUCT_TITLE_EN : '黑狗：思维模型与 AI 循环学习';
}

export function setLanguage(next: AppLanguage) {
  if (next === language) return;
  language = next;
  try { localStorage.setItem(KEY, next); } catch { /* Keep the choice for this tab. */ }
  updateDocument();
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useLanguage() {
  return useSyncExternalStore(subscribe, getLanguage, () => 'zh' as AppLanguage);
}

/** Translate app-owned text only. Course text and stored answers are never passed here. */
export function tr(source: string, values: readonly unknown[] = []): string {
  const message = language === 'en' ? (en[source] ?? source) : source;
  return message.replace(/\{(\d+)\}/g, (match, index: string) =>
    Number(index) < values.length ? String(values[Number(index)] ?? '') : match);
}

updateDocument();
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === KEY && (event.newValue === 'zh' || event.newValue === 'en')) setLanguage(event.newValue);
  });
}
