import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { getLanguage, withLanguage, requestLanguage, localizedSystemPrompt, withOutputLanguage, translationCacheKey, tr } from '../src/i18n/language';
import { parseExamPoints, checkSessionCoverage } from '../src/services/learning/learningValidator';
import { scoreQuestion } from '../src/services/scoring/scorer';
import type { AnyQuestion, LearningStep } from '../src/types';

test('explicit preference overrides Accept-Language; quality and exclusions work', () => {
  assert.equal(requestLanguage('zh', 'en-US'), 'zh');
  assert.equal(requestLanguage('en', 'zh-CN'), 'en');
  assert.equal(requestLanguage(undefined, 'fr,zh-TW;q=.7,en-GB;q=.9'), 'en');
  assert.equal(requestLanguage(undefined, 'en;q=0,zh;q=.5'), 'zh');
  assert.equal(requestLanguage('invalid', 'en;q=bogus,zh'), 'zh');
});

test('overlapping requests and background callbacks keep their own language', async () => {
  const captured: string[] = [];
  const client = withOutputLanguage({ async completeJson(system: string, user: string) { await delay(1); captured.push(system); return { user, language: getLanguage() }; } });
  const result = await Promise.all([
    withLanguage('en', async () => { await delay(8); return client.completeJson('中文教学；JSON: {"targetConcept":"贝叶斯"}', 'English request'); }),
    withLanguage('zh', async () => { await delay(2); return client.completeJson('中文教学', '中文请求'); }),
  ]);
  assert.deepEqual(result, [{user:'English request',language:'en'}, {user:'中文请求',language:'zh'}]);
  assert.equal(getLanguage(), 'zh');
  assert.equal(captured[0], '中文教学');
  assert.match(captured[1], /Black Dog output language: English/);
  assert.match(captured[1], /"targetConcept":"贝叶斯"/);
});

test('language wrapper is idempotent and leaves the Chinese prompt unchanged', () => {
  assert.equal(localizedSystemPrompt('原始提示词'), '原始提示词');
  withLanguage('en', () => {
    const first = localizedSystemPrompt('原始提示词');
    assert.equal(localizedSystemPrompt(first), first);
    assert.equal(tr('选择正确。'), 'Correct choice.');
  });
});

test('translation cache separates target languages and reuses trimmed selections', () => {
  assert.notEqual(translationCacheKey('same passage','zh'), translationCacheKey('same passage','en'));
  assert.equal(translationCacheKey(' same passage ','en'), translationCacheKey('same passage','en'));
});

test('English outlines exclude metadata, scoring details and code', () => {
  const outline = '# Exam outline\n**1. Bayes rule 【▲】**\n**Extracted content:** A description.\n- Not a new topic\n\n**Scoring points:**\n- Show the prior\nSource: lecture 2\n**2. Conditional independence 【△】**\nSource: book\n```\n3. Not a topic\n```';
  assert.deepEqual(parseExamPoints(outline), ['Bayes rule','Conditional independence']);
  assert.deepEqual(parseExamPoints('1. Bayes rule\n  - posterior\nScoring points: details\n2. Conditional independence'), ['Bayes rule','Conditional independence']);
});

test('Chinese outlines retain priority topics and omit supporting details', () => {
  assert.deepEqual(parseExamPoints('## 概率\n- 贝叶斯更新【▲】\n【提取内容】定义\n  - 先验与后验\n【考点具体考什么】列公式\n- 条件独立【△】\n【来源】讲义'), ['贝叶斯更新','条件独立']);
  assert.deepEqual(parseExamPoints('- 贝叶斯更新\n- 条件独立'), ['贝叶斯更新','条件独立']);
});

test('exam coverage excludes quiz-only mentions in either language', () => {
  const steps = [{type:'core_mechanism',relatedConcepts:['Bayes rule'],content:'Bayes rule'}, {type:'micro_check',relatedConcepts:['Conditional independence'],content:'Conditional independence'}] as LearningStep[];
  const coverage = checkSessionCoverage(steps, '1. Bayes rule\n2. Conditional independence');
  assert.deepEqual(coverage.covered, ['Bayes rule']);
  assert.deepEqual(coverage.uncovered, ['Conditional independence']);
});

test('English feedback does not disable model scoring for written answers', async () => {
  const question = {id:'q1',type:'short_answer',stem:'Explain Bayes rule',targetConcepts:['Bayes rule'],scoring:{totalPoints:10},referenceAnswer:'A posterior update',keyPoints:[]} as unknown as AnyQuestion;
  const en = await withLanguage('en', () => scoreQuestion(question, {type:'short_answer',text:'My answer'}));
  const zh = await withLanguage('zh', () => scoreQuestion(question, {type:'short_answer',text:'我的回答'}));
  assert.equal(en.requiresLlm,true);
  assert.equal(zh.requiresLlm,true);
  assert.match(en.scoringReason, /requires model scoring/);
  assert.match(zh.scoringReason, /需 LLM/);
});

// English model descriptions also need the optional subject-specific lesson steps.
import { inferSubjectAndModes } from '../src/services/learning/subjectModeInferer';
import type { MapBranch } from '../src/types';
test('English subject and learning-mode inference preserves explicit choices', () => {
  const branch = {modelName:'Calculus',coreQuestion:'Use derivatives for numerical calculation',modelSummary:'Formula derivation',coreConcepts:['derivative'],commonMisconceptions:[]} as unknown as MapBranch;
  const inferred = inferSubjectAndModes(branch);
  assert.equal(inferred.subjectArea,'mathematics');
  assert(inferred.learningModes.includes('calculation'));
  const explicit = {...branch, subjectArea:'engineering',learningModes:['visual']} as MapBranch;
  assert.deepEqual(inferSubjectAndModes(explicit), {subjectArea:'engineering',learningModes:['visual']});
});
