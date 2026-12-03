from pathlib import Path
import re, json, unicodedata
import fitz
from fontTools.ttLib import TTFont
from fontTools import subset

ROOT = Path(__file__).resolve().parent
MD = ROOT.parent.parent / 'README.md'
OUT = ROOT.parent / 'Black_Dog_README_7pages.pdf'
FIGURE = ROOT.parent / 'assets/black-dog-framework.pdf'
MODES_FIGURE = ROOT.parent / 'assets/black-dog-modes.pdf'
MASCOT = ROOT / 'black-dog-face.png'
TEXT = MD.read_text(encoding='utf-8')
(ROOT / 'fonts').mkdir(exist_ok=True)
(ROOT / 'tmp/pdfs').mkdir(parents=True, exist_ok=True)
W, H = 595.276, 841.89
M = 46
CW = W - M * 2
BG = '#FFFFFF'
INK = '#26342E'
MUTED = '#69756D'
GREEN = '#557C6D'
GOLD = '#AD7139'
BLUE = '#567C91'
PURPLE = '#826C91'
PALE = '#F2F5F0'

def rgb(s):
    s = s.lstrip('#')
    return tuple(int(s[i:i+2], 16) / 255 for i in (0, 2, 4))

def prepare_font(weight):
    target = ROOT / 'fonts' / f'NotoSansSC-{weight}.otf'
    source = f'/usr/share/fonts/opentype/noto/NotoSansCJK-{weight}.ttc'
    font = TTFont(source, fontNumber=2)
    options = subset.Options(retain_gids=True)
    options.name_IDs = ['*']
    options.name_languages = ['*']
    ss = subset.Subsetter(options=options)
    ss.populate(text=TEXT + 'BLACK DOG README 中文预览 思维模型学习系统 0123456789 / ·')
    ss.subset(font)
    font.save(target)
    return target

FONT_PATHS = {
    'R': prepare_font('Regular'),
    'B': prepare_font('Bold'),
    'C': Path('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'),
}
FONTS = {name: fitz.Font(fontfile=str(path)) for name, path in FONT_PATHS.items()}
FIG = fitz.open(FIGURE)
MODES_FIG = fitz.open(MODES_FIGURE)

def rich_runs(text, base='R', color=INK):
    pattern = r'(\*\*.*?\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))'
    runs = []
    for token in re.split(pattern, text):
        if not token:
            continue
        if token.startswith('**') and token.endswith('**'):
            runs.append((token[2:-2], 'B', color, None))
        elif token.startswith('`') and token.endswith('`'):
            value = token[1:-1]
            runs.append((value, 'R' if any(ord(c)>127 for c in value) else 'C', color, None))
        elif token.startswith('[') and '](' in token:
            label, url = re.match(r'\[([^\]]+)\]\(([^)]+)\)', token).groups()
            runs.append((label, base, GREEN, url))
        else:
            runs.append((token, base, color, None))
    return runs

def wrapped_lines(runs, width, size):
    lines = []
    line = []
    used = 0
    for text, font, color, url in runs:
        tokens = [text] if re.fullmatch(r'[\w./:@%+=#-]+', text) else re.findall(r'[“「][^”」\n]{1,18}[”」]|[A-Za-z0-9_./:@%+=#-]+|\s+|.', text)
        for token in tokens:
            if '\n' in token:
                lines.append(line)
                line, used = [], 0
                continue
            if not line and token.isspace():
                continue
            tw = FONTS[font].text_length(token, fontsize=size)
            if tw > width:
                units = list(token)
            else:
                units = [token]
            for unit in units:
                uw = FONTS[font].text_length(unit, fontsize=size)
                if used + uw > width and line:
                    # Keep closing punctuation attached to the preceding glyph.
                    if unit in '，。、；：？！）》」』】…’”' and len(line) > 1:
                        carry = line.pop()
                        used -= carry[4]
                        lines.append(line)
                        line, used = [carry], carry[4]
                    else:
                        lines.append(line)
                        line, used = [], 0
                if not line and unit.isspace():
                    continue
                line.append((unit, font, color, url, uw))
                used += uw
    if line:
        lines.append(line)
    return lines

def text_height(text, width, size=11, leading=18.5, base='R', color=INK):
    return len(wrapped_lines(rich_runs(text, base, color), width, size)) * leading

LAYOUT = []

def draw_text(page, text, x, y, width, size=11, leading=18.5, base='R', color=INK):
    lines = wrapped_lines(rich_runs(text, base, color), width, size)
    for i, line in enumerate(lines):
        xx = x
        baseline = y + size * 1.1 + leading * i
        for token, font, col, url, tw in line:
            page.insert_text((xx, baseline), token, fontname=font, fontsize=size, color=rgb(col))
            if url:
                page.insert_link({'kind': fitz.LINK_URI, 'from': fitz.Rect(xx, baseline-size, xx+tw, baseline+2), 'uri': url})
            xx += tw
    height = len(lines) * leading
    LAYOUT.append({'page': page.number+1, 'text': re.sub(r'[*`]', '', text)[:100], 'rect': [x,y,x+width,y+height]})
    return y + height

def rule(page, y, color='#DCE3DC', x=M, width=CW):
    page.draw_line((x,y),(x+width,y),color=rgb(color),width=0.6)

def frame(page, index, total):
    for name,path in FONT_PATHS.items():
        page.insert_font(fontname=name, fontfile=str(path))
    page.draw_rect(page.rect, color=None, fill=rgb(BG), overlay=False)
    draw_text(page,'BLACK DOG',M,29,200,8.5,13,'B',GREEN)
    label = 'README · 中文预览'
    width=FONTS['R'].text_length(label,fontsize=8.3)
    draw_text(page,label,W-M-width,29,width+1,8.3,13,'R',MUTED)
    rule(page,51)
    rule(page,795)
    draw_text(page,'思维模型学习系统',M,807,300,8,12,'R',MUTED)
    draw_text(page,f'{index:02d} / {total:02d}',W-M-40,807,42,8,12,'R',MUTED)

def table(page, rows, y, accent=GREEN):
    columns=len(rows[0].strip('|').split('|'))
    widths=[CW*.32, CW*.68] if columns==2 else [CW*.17, CW*.405, CW*.425]
    size=10.3
    leading=16.7
    for idx,row in enumerate(rows):
        cells=[c.strip() for c in row.strip('|').split('|')]
        heights=[text_height(cell,widths[j]-20,size,leading,'B' if idx==0 else 'R') for j,cell in enumerate(cells)]
        rh=max(heights)+14
        fill='#EEF2EC' if idx==0 else ('#FAFBF9' if idx%2 else '#FFFFFF')
        page.draw_rect(fitz.Rect(M,y,W-M,y+rh),fill=rgb(fill),color=None)
        x=M
        for j,cell in enumerate(cells):
            draw_text(page,cell,x+10,y+7,widths[j]-20,size,leading,'B' if idx==0 else 'R',accent if idx==0 else INK)
            x+=widths[j]
        rule(page,y+rh,'#E0E5DE')
        y+=rh
    return y+13

def parse_blocks(md):
    lines=md.strip().splitlines()
    blocks=[]
    i=0
    while i < len(lines):
        s=lines[i].strip()
        if not s:
            i+=1
            continue
        if s.startswith('```'):
            code=[]
            i+=1
            while i<len(lines) and not lines[i].startswith('```'):
                code.append(lines[i]); i+=1
            blocks.append(('code','\n'.join(code))); i+=1
        elif s.startswith('|'):
            rows=[]
            while i<len(lines) and lines[i].strip().startswith('|'):
                row=lines[i].strip()
                if not re.fullmatch(r'[|:\s-]+',row): rows.append(row)
                i+=1
            blocks.append(('table',rows))
        elif s.startswith('!['):
            blocks.append(('image',s)); i+=1
        elif s.startswith('#'):
            m=re.match(r'(#+)\s+(.*)',s)
            blocks.append(('h'+str(len(m[1])),m[2])); i+=1
        elif s.startswith('> '):
            blocks.append(('quote',s[2:])); i+=1
        elif s.startswith('- '):
            blocks.append(('bullet',s[2:])); i+=1
        elif re.match(r'^\d+\. ',s):
            blocks.append(('number',s)); i+=1
        else:
            p=[s]; i+=1
            while i<len(lines) and lines[i].strip():
                p.append(lines[i].strip()); i+=1
            blocks.append(('p',' '.join(p)))
    return blocks

def generate():
    pages=TEXT.split('<!-- page -->')
    doc=fitz.open()
    used=[]
    toc=[]
    for idx,md in enumerate(pages,1):
        page=doc.new_page(width=W,height=H)
        frame(page,idx,len(pages))
        y=73
        accent=GREEN
        module=0
        for kind,value in parse_blocks(md):
            if kind=='h1':
                page.insert_image(fitz.Rect(W-M-58,67,W-M,125),filename=str(MASCOT))
                y=draw_text(page,value,M,y,CW-74,29,39,'B')+8
            elif kind=='h2':
                toc.append([2 if value=='两种模式怎么用' else 1,value,idx])
                y+=5 if idx==1 else 0
                y=draw_text(page,value,M,y,CW,21,30,'B')+15
            elif kind=='h3':
                module+=1
                accent=INK
                if idx==3 and module<=2:
                    accent=[GREEN,GOLD][min(module-1,1)]
                elif idx==4 and module<=2:
                    accent=[BLUE,PURPLE][min(module-1,1)]
                elif value in ('思维专家模式','期末考试模式'):
                    accent=GREEN if value=='思维专家模式' else GOLD
                y+=8
                y=draw_text(page,value,M,y,CW,14.7,24,'B',accent)+9
            elif kind=='p':
                color=INK
                size,leading=11,18.5
                if idx==1 and value.startswith('用思维模型'):
                    color=MUTED; size=11.8; leading=20
                if idx==1 and value.startswith('[阅读'):
                    size=9.2; leading=15
                if value.startswith('[1]'):
                    size=9.3; leading=15.5
                y=draw_text(page,value,M,y,CW,size,leading,color=color)+10
            elif kind=='quote':
                size,leading=(9.7,16.5) if idx==1 else (10.5,17.5)
                height=text_height(value,CW-28,size,leading)+20
                page.draw_rect(fitz.Rect(M,y,W-M,y+height),color=None,fill=rgb(PALE))
                page.draw_rect(fitz.Rect(M,y,M+2.5,y+height),color=None,fill=rgb(accent))
                draw_text(page,value,M+14,y+10,CW-28,size,leading,color=MUTED if idx==1 else INK)
                y+=height+12
            elif kind=='image':
                figure = MODES_FIG if 'black-dog-modes' in value else FIG
                ratio = figure[0].rect.height / figure[0].rect.width
                height=CW*ratio
                page.show_pdf_page(fitz.Rect(M-4,y+2,W-M+4,y+2+(CW+8)*ratio),figure,0)
                y+=height+17
            elif kind=='table':
                y=table(page,value,y,accent)
            elif kind=='code':
                lines=value.splitlines()
                height=len(lines)*15.4+20
                page.draw_rect(fitz.Rect(M,y,W-M,y+height),color=None,fill=rgb('#F3F5F2'))
                for j,line in enumerate(lines):
                    draw_text(page,'`'+line+'`',M+13,y+10+j*15.4,CW-26,9.5,15.4)
                y+=height+11
            elif kind=='bullet':
                page.draw_circle((M+3,y+7),1.5,color=None,fill=rgb(accent))
                y=draw_text(page,value,M+13,y,CW-13,10.4,17.4)+6
            elif kind=='number':
                num,text=value.split('. ',1)
                page.draw_circle((M+8,y+8),8,color=None,fill=rgb('#E9F0E8'))
                draw_text(page,num,M+5.7,y+1,CW,8,12,'B',GREEN)
                y=draw_text(page,text,M+23,y,CW-23,10.6,18)+8
        used.append(y)
        assert y<=778, f'Overflow on page {idx}: y={y:.2f}'
    icon_license=(ROOT/'lucide/LICENSE.txt').read_text()
    doc.set_metadata({'title':'Black Dog · 黑狗 | README','author':'Black Dog','subject':'从 NotebookLM 学习故事到思维模型与练习反馈系统\nFramework icons: https://github.com/lucide-icons/lucide\n'+icon_license,'keywords':'Black Dog, 黑狗, Thinking Map, History, README'})
    doc.set_toc(toc)
    OUT.parent.mkdir(parents=True,exist_ok=True)
    doc.save(OUT,garbage=4,deflate=True)
    doc.close()
    result=fitz.open(OUT)
    normalized=unicodedata.normalize('NFKC',''.join(p.get_text() for p in result))
    for phrase in ['黑狗导师','黑狗助教','2026 年 3 月 7 日','薄弱点优先','思维模型','docs/GPT接入.md','docs/GLM接入.md','思维专家模式','期末考试模式','准备期末资料','查找遗漏']:
        assert phrase in normalized,phrase
    links=[l.get('uri') for p in result for l in p.get_links() if l.get('uri')]
    assert 'https://x.com/ihtesham2005/status/2030214970353602806' in links
    for i,p in enumerate(result):
        p.get_pixmap(matrix=fitz.Matrix(1.55,1.55),alpha=False).save(ROOT/f'tmp/pdfs/page-{i+1:02d}.png')
    stats={'pages':len(result),'content_bottoms':used,'size_bytes':OUT.stat().st_size,'link_destinations':sorted(set(links))}
    (ROOT/'tmp/pdfs/layout.json').write_text(json.dumps({'stats':stats,'blocks':LAYOUT},ensure_ascii=False,indent=2))
    print(json.dumps(stats,ensure_ascii=False))

if __name__=='__main__':
    generate()
