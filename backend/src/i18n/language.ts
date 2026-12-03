import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { en } from './en';

export type AppLanguage = 'zh' | 'en';
const context = new AsyncLocalStorage<AppLanguage>();
export const getLanguage = (): AppLanguage => context.getStore() ?? 'zh';
export const withLanguage = <T>(language: AppLanguage, work: () => T): T => context.run(language, work);
export const localText = (zh: string, en: string): string => getLanguage() === 'en' ? en : zh;

export function tr(source: string, values: readonly unknown[] = []): string {
  const message = getLanguage() === 'en' ? (en[source] ?? source) : source;
  return message.replace(/\{(\d+)\}/g, (match, index: string) =>
    Number(index) < values.length ? String(values[Number(index)] ?? '') : match);
}

export function requestLanguage(explicit?: string, accept?: string): AppLanguage {
  if (explicit === 'en' || explicit === 'zh') return explicit;
  const candidates = (accept ?? '').split(',').map((entry, order) => {
    const [tag, ...parameters] = entry.trim().toLowerCase().split(';');
    const q = parameters.find(p => p.trim().startsWith('q='));
    const quality = q ? Number(q.trim().slice(2)) : 1;
    return { tag, quality, order };
  }).filter(c => Number.isFinite(c.quality) && c.quality > 0 && c.quality <= 1)
    .sort((a, b) => b.quality - a.quality || a.order - b.order);
  for (const { tag } of candidates) {
    if (/^en(?:-|$)/.test(tag)) return 'en';
    if (/^zh(?:-|$)/.test(tag)) return 'zh';
  }
  return 'zh';
}

const LANGUAGE_MARKER = '[Black Dog output language: English]';
export function localizedSystemPrompt(prompt: string): string {
  if (getLanguage() !== 'en' || prompt.includes(LANGUAGE_MARKER)) return prompt;
  return `${prompt}\n\n${LANGUAGE_MARKER}\nThe user's interface and requested teaching language is English. Write all new user-facing explanations, titles, model descriptions, examples, questions, answer explanations, scoring feedback, follow-up questions, and diagram labels in natural English. This language instruction overrides any earlier default request for Chinese. Refer to yourself as Black Dog.\nKeep JSON field names, IDs, enum values, code, LaTeX, URLs, numeric values, and required structural markers unchanged. Preserve verbatim source quotations, filenames, and supplied concept names used as matching keys (including targetConcept, relatedConcepts, and examPointMap.point). You may explain those names in English. Do not rewrite the user's uploaded text or historical answers.\nFor exam outlines, use numbered topic headings and the English labels Extracted content, Scoring points, and Source. Preserve the priority markers 【▲】 and 【△】. For exam-topic tables, use the headings Exam topic | Question type | Covered in step. Keep existing requirements for coverage, source attribution, and uncertainty. Do not claim expert endorsement or verified exam frequency without evidence.\nUse short, direct sentences. Explain what the learner should understand or do, without slogans or promotional language.`;
}

export function withOutputLanguage<T extends { completeJson(system: string, user: string): Promise<unknown> }>(client: T) {
  return {
    completeJson(system: string, user: string) {
      return client.completeJson(localizedSystemPrompt(system), user);
    },
  };
}

export function translationCacheKey(text: string, language: AppLanguage): string {
  return createHash('sha256').update(`${language}\0${text.trim()}`).digest('hex');
}
