from pathlib import Path
from lxml import etree
from PIL import ImageFont
ROOT=Path(__file__).resolve().parent
TRANSLATIONS={
'资料与阅读':'Materials & reading','思维模型':'Mental models','做题与 History':'Practice & History','引导式学习':'Guided study','教材':'Textbooks','原文':'Original','译文':'Translation','黑狗助教':'Black Dog Assistant','核心问题':'Core problem','关键变量':'Variables','关系机制':'Mechanisms','解题路径':'Solution steps','前置':'Prerequisites','误区':'Mistakes','边界':'Limits','依据':'Sources','理解':'Understand','例题':'Examples','检验':'Check','黑狗导师':'Black Dog Tutor','出题计划':'Question plan','作答评分':'Answer & score','学习画像':'Learner profile','弱点再练':'Practise weak areas',
'思维专家模式':'Expert Mental Models','先弄懂领域里的主要思路':'Understand how the field approaches problems','期末考试模式':'Final Exam','围绕考纲准备期末考试':'Study around your exam outline','课件':'Slides','论文':'Papers','课程资料':'Course notes','考试大纲':'Exam outline','重点文档':'Focus notes','提炼 · 筛选 · 合并':'Extract · Review · Merge','整理 · 编辑大纲':'Draft · Edit the outline','前置知识':'Prerequisites','常见误区':'Common mistakes','适用边界':'Limits','考点':'Exam topics','考法':'Question types','得分点':'Scoring points','考点讲解':'Topic lessons','查漏补讲':'Check gaps','题型题量':'Types & counts','两种模式共用的学习回路':'A shared learning loop','讲解与例题':'Study & examples','做题与评分':'Practice & score','薄弱点':'Weak areas','回看 · 再练':'Review · Practise again',
}
for name in ['black-dog-framework','black-dog-modes']:
 tree=etree.parse(str(ROOT/(name+'.svg')))
 for el in tree.findall('.//{http://www.w3.org/2000/svg}text'):
  src=el.text or '';el.text=TRANSLATIONS.get(src,src);x=float(el.get('x'));y=float(el.get('y'));size=float(el.get('font-size'))
  if name.endswith('framework'):
   limits={93:680,651:600,223:180,335:240,193:400,392:220,487:123,887:220,1020:520,810:220,1036:220,917:220,664:200}
  else:
   limits={95:680,143:680,290:128,393:620,475:350,659:180,777:160,470:190,651:200,888:700 if x==900 else 500,974:270,1053:700}
  maxwidth=limits.get(int(y),600)
  # Match each English label to the space reserved by the original layout.
  font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',int(size))
  width=font.getlength(el.text)
  if width>maxwidth: size=max(17,round(size*maxwidth/width,1))
  el.set('font-size',str(size))
 for el in tree.findall('.//{http://www.w3.org/2000/svg}title'):el.text='Black Dog: '+('learning framework' if name.endswith('framework') else 'Expert Mental Models and Final Exam modes')
 for el in tree.findall('.//{http://www.w3.org/2000/svg}desc'):el.text='Black Dog organizes study around mental models or an exam outline. Guided study leads to practice, saved History and further work on weak areas.'
 tree.write(str(ROOT/(name+'.en.svg')),encoding='utf-8',xml_declaration=True)
