import { setLanguage, useLanguage } from './index';

export function LanguageSwitcher() {
  const language = useLanguage();
  return (
    <div className="language-switcher" role="group" aria-label={language === 'en' ? 'Interface and AI language' : '界面与 AI 语言'}>
      <button type="button" lang="zh-CN" aria-pressed={language === 'zh'} onClick={() => setLanguage('zh')}>中文</button>
      <button type="button" lang="en" aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</button>
    </div>
  );
}
