from pathlib import Path
from html import escape
import base64, re, json

ROOT = Path(__file__).resolve().parent
W, H = 1800, 1120
INK = '#29342F'; BG = '#F7F7F2'; FLOW = '#4B5751'
SAGE = '#557C6D'; GOLD = '#AD7139'; BLUE = '#567C91'; PURPLE = '#826C91'
mascot = base64.b64encode((ROOT/'black-dog-face.png').read_bytes()).decode()
parts = []; labels = []; icons = []
def add(s): parts.append(s)
def text(x,y,s,size=28,color=INK,weight=500,anchor='start'):
    labels.append(s)
    add(f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}">{escape(s)}</text>')
def rect(x,y,w,h,fill,stroke='none',r=12,sw=1.7):
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
def circle(x,y,r,fill,stroke='none',sw=1.7):
    add(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
def path(d,color=FLOW,width=3,arrow=False):
    marker=' marker-end="url(#arrow)"' if arrow else ''
    add(f'<path d="{d}" stroke="{color}" stroke-width="{width}" fill="none" stroke-linecap="round" stroke-linejoin="round"{marker}/>')
def line(x1,y1,x2,y2,color=FLOW,width=3,arrow=False):
    path(f'M{x1},{y1} L{x2},{y2}',color,width,arrow)
def icon(name,x,y,size=48,color=INK,sw=1.7):
    raw=(ROOT/'lucide'/f'{name}.svg').read_text()
    inner=re.search(r'<svg\b[^>]*>(.*)</svg>',raw,re.S).group(1)
    add(f'<g transform="translate({x} {y}) scale({size/24})" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round">{inner}</g>')
    icons.append(name)
def mascot_emoji(x,y,size):
    cid=f'emoji-{x}-{y}'
    add(f'<defs><clipPath id="{cid}"><circle cx="{x+size/2}" cy="{y+size/2}" r="{size/2}"/></clipPath></defs>')
    add(f'<image href="data:image/png;base64,{mascot}" x="{x}" y="{y}" width="{size}" height="{size}" clip-path="url(#{cid})"/>')
def document(cx,name,label,color,tint):
    rect(cx-67,198,140,119,'#FFFFFF','#D7DED4',12)
    rect(cx-74,191,140,119,tint,'#D7DED4',12)
    icon(name,cx-29,207,51,color)
    text(cx-4,290,label,28,INK,500,'middle')

add(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-labelledby="title desc">')
add('<title id="title">黑狗：思维专家模式与期末考试模式</title>')
add('<desc id="desc">左侧从课程资料提炼核心问题、关键变量、关系机制和解题路径；右侧从课程资料、考纲和重点文件整理可编辑大纲，围绕考点、考法和得分点学习，并查漏补讲。中央是黑狗。两种模式共用讲解、做题评分、History 和薄弱点复习回路。</desc>')
add('<metadata>'+escape('Icons: https://github.com/lucide-icons/lucide\n'+(ROOT/'lucide/LICENSE.txt').read_text())+'</metadata>')
add('''<defs><style>text{font-family:'Noto Sans CJK SC','DejaVu Sans',sans-serif}</style>
<marker id="arrow" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="14" refX="11.5" refY="7" orient="auto"><path d="M1,1 L13,7 L1,13 Z" fill="#4B5751"/></marker>
<clipPath id="mascot"><circle cx="900" cy="518" r="101"/></clipPath></defs>''')
rect(0,0,W,H,BG,r=0)
rect(16,16,846,1088,'#F9FCF9','#D9DED7',18)
rect(938,16,846,1088,'#FFFBF5','#D9DED7',18)
line(42,17,170,17,SAGE,4)
line(964,17,1092,17,GOLD,4)

# Titles belong to each mode; there is no global banner.
for x,name,title,color,tint,subtitle in [
    (54,'brain-circuit','思维专家模式',SAGE,'#E4EFE7','先弄懂领域里的主要思路'),
    (976,'clipboard-list','期末考试模式',GOLD,'#F5E7D3','围绕考纲准备期末考试')]:
    rect(x,48,64,64,tint,r=15)
    icon(name,x+10,58,44,color)
    text(x+86,95,title,40,INK,700)
    text(x+86,143,subtitle,29,color)

for cx,name,label in [(169,'presentation','课件'),(441,'book-open','教材'),(713,'file-text','论文')]:
    document(cx,name,label,SAGE,'#E6EFE8')
for cx,name,label in [(1091,'book-open','课程资料'),(1363,'list-checks','考试大纲'),(1635,'highlighter','重点文档')]:
    document(cx,name,label,GOLD,'#F6EBD9')

# Inputs feed a different organizing task on each side.
for sources in [[169,441,713],[1091,1363,1635]]:
    for cx in sources: line(cx,321,cx,335,'#AEBDB0',2.5)
    line(sources[0],335,sources[2],335,'#AEBDB0',2.5)
    line(sources[1],335,sources[1],360,FLOW,3,True)
text(441,393,'提炼 · 筛选 · 合并',29,SAGE,600,'middle')
text(1363,393,'整理 · 编辑大纲',29,GOLD,600,'middle')

# Model structure. Narrow the middle row around the central mascot.
rect(64,429,644,68,INK,r=12)
icon('target',285,447,34,'#FFFFFF')
text(338,475,'核心问题',31,'#FFFFFF')
line(386,498,386,530,'#8DAA98',3)
line(163,530,609,530,'#8DAA98',3)
for cx in [163,386,609]: line(cx,530,cx,550,'#8DAA98',3)
for x,name,label in [(64,'sliders-horizontal','关键变量'),(287,'network','关系机制'),(510,'route','解题路径')]:
    rect(x,556,198,126,'#EAF2E9','#CFDDCD',12)
    icon(name,x+75,571,48,SAGE)
    text(x+99,659,label,29,INK,500,'middle')
for x,name,label in [(74,'book-open','前置知识'),(325,'x','常见误区'),(576,'shield-check','适用边界')]:
    rect(x,734,232,64,'#F0F5EE',r=11)
    icon(name,x+16,752,29,SAGE)
    text(x+60,777,label,29,SAGE)

# A point-level outline is retained, rather than reduced to a model name.
rect(1092,429,644,253,'#FFFFFF','#E1CFB5',12)
rect(1092,429,644,60,'#F0E2CB',r=12)
rect(1092,470,644,19,'#F0E2CB',r=0)
for xx in [1292,1500]: line(xx,429,xx,682,'#DECEB7',1.5)
for cx,label in [(1192,'考点'),(1396,'考法'),(1618,'得分点')]: text(cx,470,label,30,INK,600,'middle')
for i,yy in enumerate([515,575,635]):
    if i<2: line(1092,yy+38,1736,yy+38,'#EEE5D6',1.2)
    icon('check',1115,yy-6,28,GOLD,2)
    line(1157,yy+7,1266,yy+7,'#B9AB94',3)
    icon(['circle-check-big','square-pen','route'][i],1312,yy-7,28,GOLD)
    line(1356,yy+7,1475,yy+7,'#B9AB94',3)
    rect(1523,yy-5,176,24,'#F6E6C8',r=4)
    line(1532,yy+7,1684-i*15,yy+7,'#AA9471',3)
for x,name,label in [(996,'list-checks','考点讲解'),(1247,'refresh-cw','查漏补讲'),(1498,'sliders-horizontal','题型题量')]:
    rect(x,734,232,64,'#F7EEDD',r=11)
    icon(name,x+16,752,29,GOLD)
    text(x+60,777,label,29,GOLD)

# The same supplied brand image anchors the two modes.
circle(900,537,146,BG)
circle(900,537,136,'#FFFFFF','#D5D8CF',1.8)
circle(900,537,127,'none','#EBEAE1',1.2)
add(f'<image href="data:image/png;base64,{mascot}" x="797" y="415" width="206" height="206" clip-path="url(#mascot)"/>')
text(900,651,'BLACK DOG',25,INK,700,'middle')

# A single band makes the shared loop explicit; the return is a user's review action.
rect(54,843,1692,232,'#F8F8F5','#D9DED7',14)
mascot_emoji(80,853,47)
text(145,888,'黑狗导师',28,INK,600)
text(900,888,'两种模式共用的学习回路',29,INK,600,'middle')
for x,name,label,color,tint in [
    (102,'book-open','讲解与例题',BLUE,'#EDF4F8'),
    (518,'square-pen','做题与评分',BLUE,'#EDF4F8'),
    (934,'history','History',PURPLE,'#F0EAF4'),
    (1350,'target','薄弱点',PURPLE,'#F0EAF4')]:
    rect(x,917,344,89,tint,'#D6DDD7',11)
    icon(name,x+24,939,44,color)
    text(x+89,974,label,31,INK,500)
for x in [447,863,1279]: line(x+6,962,x+60,962,FLOW,3.5,True)
path('M1522,1007 L1522,1044 L274,1044 L274,1018',FLOW,2.8,True)
rect(766,1024,268,39,'#F8F8F5',r=5)
text(900,1053,'回看 · 再练',27,PURPLE,500,'middle')
add('</svg>')
svg='\n'.join(parts)
(ROOT/'black-dog-modes.svg').write_text(svg,encoding='utf-8')
(ROOT/'black-dog-modes-labels.json').write_text(json.dumps({'labels':labels,'icon_source':'https://github.com/lucide-icons/lucide','icons':sorted(set(icons))},ensure_ascii=False,indent=2))
print(f'Wrote modes illustration: {len(labels)} labels; {len(icons)} icons.')
