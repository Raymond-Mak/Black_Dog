from pathlib import Path
from html import escape
import base64, re, json

ROOT=Path(__file__).resolve().parent
mascot_image=base64.b64encode((ROOT/'black-dog-face.png').read_bytes()).decode()
W,H=1800,1100
INK='#29342F'; MUTED='#718079'; FLOW='#4B5751'; BG='#F7F7F2'
READ='#557C6D'; MODEL='#AD7139'; LEARN='#567C91'; QUIZ='#826C91'
parts=[]; icon_usage=[]
def add(s): parts.append(s)
def text(x,y,s,size=28,color=INK,weight=500,anchor='start',**attrs):
    a=' '.join(f'{k.replace("_","-").rstrip("-")}="{v}"' for k,v in attrs.items())
    add(f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}" {a}>{escape(s)}</text>')
def rect(x,y,w,h,fill,stroke='none',r=12,sw=1.7):
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
def circle(x,y,r,fill,stroke='none',sw=1.7):
    add(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
def path(d,color=FLOW,width=3,arrow=False,fill='none'):
    m=' marker-end="url(#arrow)"' if arrow else ''
    add(f'<path d="{d}" stroke="{color}" stroke-width="{width}" fill="{fill}" stroke-linejoin="round" stroke-linecap="round"{m}/>')
def line(x1,y1,x2,y2,color=FLOW,width=3,arrow=False):
    path(f'M{x1},{y1} L{x2},{y2}',color,width,arrow)
def icon(name,x,y,size=48,color=INK,sw=1.7):
    svg=(ROOT/'lucide'/f'{name}.svg').read_text()
    inner=re.search(r'<svg\b[^>]*>(.*)</svg>',svg,re.S).group(1)
    add(f'<g transform="translate({x} {y}) scale({size/24})" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round">{inner}</g>')
    icon_usage.append(name)
def mascot_emoji(x,y,size):
    clip=f'mascot-emoji-{x}-{y}'
    add(f'<defs><clipPath id="{clip}"><circle cx="{x+size/2}" cy="{y+size/2}" r="{size/2}"/></clipPath></defs>')
    add(f'<image href="data:image/png;base64,{mascot_image}" x="{x}" y="{y}" width="{size}" height="{size}" clip-path="url(#{clip})"/>')
def panel(x,y,color,fill):
    rect(x,y,846,510,fill,'#D9DED7',18,1.8)
    line(x+26,y+1,x+154,y+1,color,4)
def heading(x,y,name,title,color,tint):
    rect(x,y,64,64,tint,r=15)
    icon(name,x+10,y+10,44,color)
    text(x+86,y+46,title,37,INK,600)
def chip(x,y,name,label,color,tint,w=157):
    rect(x,y,w,48,tint,r=9)
    icon(name,x+13,y+10,28,color)
    text(x+54,y+34,label,26,color)

license_text=(ROOT/'lucide'/'LICENSE.txt').read_text()
add(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-labelledby="title desc">')
add('<title id="title">Black Dog：资料阅读、思维模型、引导学习与练习反馈</title>')
add('<desc id="desc">四个板块延伸至画面边缘，中央保留黑狗形象。资料通过三栏阅读界面呈现；思维模型用问题、变量、机制、路径的结构图呈现；学习通过理解、例题、检验及导师支持呈现；练习通过出题计划、作答评分、History、学习画像的闭环呈现。</desc>')
add('<metadata>'+escape('Icons from Lucide: https://github.com/lucide-icons/lucide\n'+license_text)+'</metadata>')
add('''<defs>
<style>text{font-family:'Noto Sans CJK SC','DejaVu Sans',sans-serif;}</style>
<marker id="arrow" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="14" refX="11.5" refY="7" orient="auto"><path d="M1,1 L13,7 L1,13 Z" fill="#4B5751"/></marker>
<clipPath id="mascot"><circle cx="900" cy="531" r="101"/></clipPath>
</defs>''')
rect(0,0,W,H,BG,r=0)

# Four full-page quadrants. Color has a stable module meaning.
panel(16,16,READ,'#F9FCF9')
panel(938,16,MODEL,'#FFFBF5')
panel(16,574,QUIZ,'#FCFAFD')
panel(938,574,LEARN,'#F8FBFD')
heading(54,47,'book-open','资料与阅读',READ,'#E4EFE7')
heading(976,47,'brain-circuit','思维模型',MODEL,'#F5E7D3')
heading(54,605,'refresh-cw','做题与 History',QUIZ,'#EBE4F0')
heading(1046,605,'graduation-cap','引导式学习',LEARN,'#E2EDF4')

# Materials as familiar objects, feeding an annotated three-pane reader.
for cx,name,label,tint in [(150,'file-text','PDF','#E6EFE9'),(438,'presentation','PPT','#F6E7D4'),(726,'book-open','教材','#E6ECF4')]:
    rect(cx-54,142,118,103,'#FFFFFF','#D3DCCF',12)
    rect(cx-61,134,118,103,tint,'#D3DCCF',12)
    icon(name,cx-23,148,48,READ if label!='PPT' else MODEL)
    text(cx-2,223,label,24,INK,500,'middle')
# The three-pane reader applies specifically to text PDFs.
line(150,249,150,291,FLOW,3.5,True)
rect(54,303,770,182,'#FFFFFF','#C9D6CA',11)
rect(54,303,770,46,'#EAF1E8',r=11)
rect(54,334,770,15,'#EAF1E8',r=0)
for x in [311,568]: line(x,303,x,485,'#CBD7CB',1.6)
text(79,335,'原文',27,INK,500)
text(336,335,'译文',27,INK,500)
text(593,335,'黑狗助教',27,INK,500)
# Selected source text and annotation.
line(78,372,280,372,'#A9B8A8',3)
rect(75,388,198,25,'#F4DBAD',r=4)
line(81,400,254,400,'#798972',3)
line(78,432,261,432,'#BBC6B6',3)
line(78,460,222,460,'#BBC6B6',3)
icon('highlighter',264,438,28,MODEL)
# Translation is represented by the language glyph and aligned text strokes.
icon('languages',415,359,49,READ)
line(337,430,535,430,'#A3B39D',3)
line(337,459,505,459,'#BBC6B6',3)
# A contextual assistant, not an invented text response.
mascot_emoji(588,360,52)
rect(642,363,157,54,'#EDF2E9',r=11)
line(658,382,780,382,'#A9B8A3',2.6)
line(658,400,749,400,'#B8C5B2',2.6)
rect(591,437,174,28,'#E3EEE1',r=11)
for cx in [612,632,652]: circle(cx,451,3,READ)

# Mental model: a problem-centred structural representation.
rect(978,146,766,70,INK,r=12)
icon('target',1233,164,35,'#FFFFFF')
text(1302,193,'核心问题',31,'#FFFFFF',500)
line(1361,217,1361,246,'#A9967A',3)
line(1093,246,1629,246,'#A9967A',3)
for x in [1093,1361,1629]: line(x,246,x,269,'#A9967A',3)
for x,name,label in [(978,'sliders-horizontal','关键变量'),(1246,'network','关系机制'),(1514,'route','解题路径')]:
    rect(x,275,230,140,'#F6ECD9','#E2CFB0',12)
    icon(name,x+87,291,56,MODEL)
    text(x+115,392,label,29,INK,500,'middle')
for x,name,label in [(1033,'book-open','前置'),(1213,'x','误区'),(1393,'shield-check','边界'),(1573,'link','依据')]:
    chip(x,453,name,label,MODEL,'#F6EDDD')

# Learning as three pictorial scenes, joined in a clear order.
card_x=[978,1246,1514]
for x in card_x:
    rect(x,718,230,192,'#FFFFFF','#CBD9E1',12)
# Understanding: a connected concept structure.
for a,b in [((1093,768),(1038,818)),((1093,768),(1148,818)),((1038,818),(1093,833)),((1148,818),(1093,833))]:
    line(*a,*b,'#7C9DAF',3)
circle(1093,764,20,'#C8DDE7',LEARN,2)
circle(1038,816,13,'#E5F0F4',LEARN,2)
circle(1148,816,13,'#E5F0F4',LEARN,2)
circle(1093,833,11,'#E5F0F4',LEARN,2)
text(1093,887,'理解',30,INK,500,'middle')
# Worked example: a marked-up page with explicit steps.
rect(1295,738,130,111,'#F5F8FA','#A9C1CF',8)
for yy in [758,784,810]:
    circle(1313,yy,5,'#AAC2D0')
    line(1330,yy,1399,yy,'#B5C9D4',3)
rect(1327,798,77,21,'#F5DCB0',r=4)
line(1330,809,1399,809,'#A78755',3)
icon('square-pen',1404,811,37,LEARN)
text(1361,887,'例题',30,INK,500,'middle')
# A micro-check: a checklist and feedback mark.
rect(1568,738,122,111,'#F5F8FA','#A9C1CF',8)
for yy in [753,785,817]:
    rect(1582,yy,15,15,'#FFFFFF','#91ACBB',3,1.6)
    line(1609,yy+8,1672,yy+8,'#B5C9D4',3)
icon('check',1580,751,20,READ,2.6)
icon('check',1580,783,20,READ,2.6)
icon('circle-check-big',1675,817,35,READ)
text(1629,887,'检验',30,INK,500,'middle')
line(1215,804,1237,804,FLOW,4,True)
line(1483,804,1505,804,FLOW,4,True)
# Contextual tutoring spans the learning steps.
line(1093,927,1629,927,'#A3B9C4',2.5)
for x in [1093,1361,1629]: line(x,911,x,927,'#A3B9C4',2.5)
line(1361,927,1361,956,'#A3B9C4',2.5)
rect(978,965,766,82,'#E7F0F5','#CBDCE5',12)
mascot_emoji(1001,975,62)
text(1081,1020,'黑狗导师',31,INK,500)
icon('messages-square',1663,983,43,LEARN)

# Quiz/History loop. All arrows are clockwise and return only to planning.
def loop_node(x,y,name,label,emphasize=False):
    rect(x,y,294,134,'#EAE1F0' if emphasize else '#FFFFFF','#CBBBD5' if emphasize else '#D9CFDF',12)
    icon(name,x+120,y+17,54,QUIZ)
    text(x+147,y+112,label,30,INK,500,'middle')
loop_node(66,698,'clipboard-list','出题计划')
loop_node(516,698,'square-pen','作答评分')
loop_node(516,924,'history','History',True)
loop_node(66,924,'chart-no-axes-combined','学习画像')
line(361,765,503,765,FLOW,4.6,True)
line(663,833,663,911,FLOW,4.6,True)
line(515,991,373,991,FLOW,4.6,True)
line(213,923,213,845,FLOW,4.6,True)
icon('target',415,839,48,QUIZ)
text(439,917,'弱点再练',28,QUIZ,600,'middle')

# Main transitions across the quadrant gutters.
line(875,296,925,296,FLOW,4,True)
line(1361,537,1361,563,FLOW,4,True)
line(925,803,875,803,FLOW,4,True)

# Preserve the supplied mascot as the centre of the system.
circle(900,550,146,BG)
circle(900,550,136,'#FFFFFF','#D5D8CF',1.8)
circle(900,550,127,'none','#EBEAE1',1.2)
add(f'<image href="data:image/png;base64,{mascot_image}" x="797" y="428" width="206" height="206" clip-path="url(#mascot)"/>')
text(900,664,'BLACK DOG',25,INK,700,'middle',letter_spacing='1.5')
add('</svg>')

svg='\n'.join(parts)
(ROOT/'black-dog-framework.svg').write_text(svg,encoding='utf-8')
(ROOT/'black-dog-framework.html').write_text('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0}svg{display:block}</style>'+svg+'</html>',encoding='utf-8')
(ROOT/'illustrated-icon-usage.json').write_text(json.dumps({'source':'https://github.com/lucide-icons/lucide','placements':len(icon_usage),'unique_icons':sorted(set(icon_usage))},indent=2))
print(f'Created pictorial diagram: {len(icon_usage)} icon placements, {len(set(icon_usage))} unique official icons.')
