#!/usr/bin/env python3
"""Build static preview mocks (jornal-home/jornal-post) from template-jornal-responsivo.xml."""
import re, os

import sys
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'template-jornal-responsivo.xml')
if not os.path.isabs(SRC): SRC = os.path.join(os.path.dirname(__file__), SRC)
src = open(SRC).read()

i0 = src.find('<![CDATA[', src.find('<b:skin')); i1 = src.find(']]></b:skin>')
css = src[i0+9:i1]
# strip Blogger Variable declarations + stray comment close (mock has no
# server-side skin processing; raw <Variable> text breaks CSS error recovery)
_mk = css.find('/* ===== Reset & base ===== */')
if _mk != -1:
    css = css[_mk:]
else:
    css, _n = re.subn(r'\*/\s*(?:<Variable[^>]*/>\s*)+\*/', '*/', css, count=1)
    assert _n == 1, 'skin header cleanup did not match'
for k, v in {'$(accent.color)': '#cf1322', '$(link.color)': '#1257c4', '$(text.color)': '#17191d',
             '$(muted.color)': '#616a76', '$(bg.color)': '#f5f6f8', '$(footer.color)': '#0f1318',
             '$(body.font)': '16px Inter, sans-serif', '$(title.font)': 'bold 16px Inter, sans-serif'}.items():
    css = css.replace(k, v)
assert not re.findall(r'\$\([a-zA-Z.]+\)', css)

_bm = re.search(r'<body[^>]*>', src); assert _bm, 'no <body>'
b0 = _bm.start(); b1 = src.find('<script>\n//<![CDATA[')
assert b1 > b0, 'main script not after body'
body = src[b0:b1]
body = re.sub(r"<b:include[^>]*/>", '', body)
body = re.sub(r"</?b:section[^>]*>", '', body)
body = re.sub(r"<b:if cond='!data:isFeed'>", '', body)
body = re.sub(r"expr:href='[^']*'", "href='#'", body)
body = body.replace('<data:blog.title/>', 'Afro World News')
s1 = src.find('</script>', b1) + len('</script>')
script = src[b1:s1]

head = src[:b0]
if '<b:defaultmarkups' in head:
    head = ("<!DOCTYPE html>\n<html><head><meta charset='utf-8'/>"
            "<meta content='width=device-width, initial-scale=1' name='viewport'/>"
            "<title>Afro World News — Pré-visualização</title>"
            "<style>\n" + css + "\n</style></head>")
    b0_fix = None
if '<b:defaultmarkups' not in src[:b0]:
  head = re.sub(r"<b:include[^>]*/>", '', head)
  head = re.sub(r"<title>.*?</title>", "<title>Afro World News — Pré-visualização</title>", head, flags=re.S)
  head = re.sub(r"<b:if cond='data:view.description'>.*?</b:if>", '', head, flags=re.S)
  head = re.sub(r"<script type='application/ld\+json'>.*?</script>", '', head, flags=re.S)
  head = re.sub(r"<link expr:href[^>]*/>", '', head)
  i0 = head.find('<b:skin'); i1 = head.find('</b:skin>') + len('</b:skin>')
  assert i0 != -1 and i1 > i0
  head = head[:i0] + '<style>\n' + css + '\n</style>' + head[i1:]
assert not re.findall(r'<b:[a-zA-Z]+', head)


def latest_items():
    rows = [('news-1.jpg', 'Governo apresenta pacote de medidas económicas para 2027', '18 Dez 2026'),
            ('news-2.jpg', 'Trânsito no centro da Maputa sofre alterações durante a semana', '18 Dez 2026'),
            ('tall-news.jpg', 'Seleção nacional convocada para amistosos de janeiro', '17 Dez 2026'),
            ('', 'Banco central mantém taxa de juros inalterada', '17 Dez 2026'),
            ('news-1.jpg', 'Ministério da Saúde lança campanha de vacinação nacional', '16 Dez 2026'),
            ('news-2.jpg', 'Festival de cultura africana reúne milhares de visitantes', '16 Dez 2026')]
    out = []
    for img, t, d in rows:
        media = f"<img alt='' loading='lazy' src='{img}'/>" if img else ''
        out.append(f"<li><a class='thumb' href='#'>{media}</a><div><a class='mt' href='#'>{t}</a><div class='md'>{d}</div></div></li>")
    return '\n'.join(out)


def card(img, chip, title, dek, date, hero=False, blue=False):
    cls = 'card hero' if hero else 'card'
    media = f"<img alt='' loading='lazy' src='{img}'/>" if img else "<span class='ph'></span>"
    chip_cls = 'chip blue' if blue else 'chip'
    dek_html = f"<p class='card-dek'>{dek}</p>" if dek else ''
    return f"""<article class='{cls}'>
  <a class='card-media' href='#' tabindex='-1'>{media}</a>
  <div class='card-body'>
    <a class='{chip_cls}' href='#'>{chip}</a>
    <h2 class='card-title'><a href='#'>{title}</a></h2>
    {dek_html}
    <div class='card-meta'><span>Redação</span><span class='dot'></span><time>{date}</time></div>
  </div>
</article>"""


home_main = "<div class='posts-grid'>\n" + "\n".join([
    card('news-1.jpg', 'Moçambique', 'Obras de reabilitação no troço entre 3 de Fevereiro e Incoluane continuam sem data concreta para início',
         'A garantia foi deixada pelo ministro dos Transportes e Logística, que evitou avançar prazos definitivos para o começo dos trabalhos no importante corredor rodoviário.', '17 Dez 2026', hero=True),
    card('news-2.jpg', 'África', 'Cúpula do continente aprova novo plano de comércio regional',
         'Líderes debateram durante dois dias as medidas para acelerar a integração económica entre os países membros.', '18 Dez 2026'),
    card('tall-news.jpg', 'Mundo', 'Mercados asiáticos fecham em alta com resultados acima do esperado',
         'Investidores reagiram positivamente aos dados de emprego divulgados esta manhã pelas principais bolsas.', '18 Dez 2026'),
    card('', 'Economia', 'Banco central mantém taxa de juros inalterada e sinaliza estabilidade',
         'Decisão anunciada nesta quarta-feira após reunião do conselho de política monetária na capital.', '17 Dez 2026'),
    card('news-1.jpg', 'Política', 'Parlamento debate nova lei de transparência nas contratações públicas',
         'Proposta prevê sanções mais rigorosas para adquirentes que não cumprirem os prazos de publicidade.', '17 Dez 2026', blue=True),
    card('news-2.jpg', 'Desporto e Cultura', 'Seleção nacional convocada para amistosos de janeiro',
         'Treizador anunciou lista com 24 jogadores para os encontros do estádio nacional.', '16 Dez 2026'),
]) + """
</div>
<div class='pager'>
  <a class='pager-btn' href='#'>← Mais recentes</a>
  <a class='pager-btn primary' href='#'>Mais antigas →</a>
</div>"""

# post main: reuse the previously built mock (keeps the hand-written article markup)
old = open(os.path.join(os.path.dirname(__file__), 'jornal-post.html')).read()
m0 = old.find("<main id='main'>") + len("<main id='main'>")
m1 = old.find('</main>')
post_main = old[m0:m1].strip()

for name, main in [('jornal-home.html', home_main), ('jornal-post.html', post_main)]:
    page = head + body + script + '\n</body>\n</html>'
    page = page.replace("<main id='main'>", "<main id='main'>\n" + main + "\n", 1)
    a0 = page.find("<main id='main'>"); a1 = page.find('</main>')
    seg = page[a0:a1]
    w = seg.find('<b:widget')
    if w != -1:
        seg = seg[:w]
    seg = re.sub(r'<b:section[^>]*>', '', seg)
    page = page[:a0] + seg + page[a1:]
    page = page.replace("<li class='loading'>A carregar…</li>", latest_items())
    page = page.replace('<script>\n//<![CDATA[', "<script>window.__MOCK__=true;</script>\n<script>\n//<![CDATA[", 1)
    assert not re.findall(r'<b:[a-zA-Z]+', page), name
    assert '<style>' in page and 'font:400 16px' in page
    open(os.path.join(os.path.dirname(__file__), name), 'w').write(page)
    print(name, 'OK', len(page))
