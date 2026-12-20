import sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

def text_path(font_file, text, size, tracking=0.0):
    f = TTFont(font_file); gs = f.getGlyphSet(); cmap = f.getBestCmap()
    upm = f['head'].unitsPerEm; s = size / upm
    pen = SVGPathPen(gs); x = 0
    for ch in text:
        g = cmap[ord(ch)]
        tp = TransformPen(pen, (s, 0, 0, -s, x, 0))
        gs[g].draw(tp)
        x += gs[g].width * s + tracking * size
    x -= tracking * size
    cap = f['OS/2'].sCapHeight * s
    return pen.getCommands(), x, cap

OUT = sys.argv[1]  # e.g. brand/ (copy logo-horizontal, logo-mark, app-icon into public/assets/brand/)
LIME = '<linearGradient id="lime" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E6FF80"/><stop offset=".55" stop-color="#A3E635"/><stop offset="1" stop-color="#5E9E0C"/></linearGradient>'
def crown(fill="url(#lime)", gem="#0B0C0B", band=None):
    band = band or fill
    return f'''<g>
  <path d="M11 44 L5.5 17 L13 31 L19.5 22 L25.5 31 L32 7 L38.5 31 L44.5 22 L51 31 L58.5 17 L53 44 Z" fill="{fill}"/>
  <path d="M32 7 L38.5 31 L44.5 22 L51 31 L58.5 17 L53 44 L32 44 Z" fill="{gem}" opacity=".2"/>
  <path d="M32 27 L36.5 34 L32 41 L27.5 34 Z" fill="{gem}"/>
  <path d="M5.5 8.6 L8.4 12.2 L5.5 15.8 L2.6 12.2 Z" fill="{fill}"/>
  <path d="M58.5 8.6 L61.4 12.2 L58.5 15.8 L55.6 12.2 Z" fill="{fill}"/>
  <path d="M11 47.5 H53 L51.6 55 H12.4 Z" fill="{band}"/>
  <path d="M32 49.2 L34.4 51.25 L32 53.3 L29.6 51.25 Z" fill="{gem}"/>
</g>'''

def write(name, w, h, body, defs=LIME):
    open(f"{OUT}/{name}", "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">\n<defs>{defs}</defs>\n{body}\n</svg>\n')

# 1. Mark
write("logo-mark.svg", 64, 64, crown())
# 2. Mono marks
write("logo-mark-white.svg", 64, 64, crown("#F2F4EF", "#0B0C0B"), "")
write("logo-mark-black.svg", 64, 64, crown("#0B0C0B", "#F2F4EF"), "")
# 3. App icon (favicon / Telegram avatar)
write("app-icon.svg", 512, 512,
  '<rect width="512" height="512" rx="112" fill="#0B0C0B"/>'
  '<rect x="6" y="6" width="500" height="500" rx="106" fill="none" stroke="#2A2D2A" stroke-width="4"/>'
  '<circle cx="256" cy="300" r="190" fill="url(#glow)"/>'
  f'<g transform="translate(96 92) scale(5)">{crown()}</g>',
  LIME + '<radialGradient id="glow"><stop offset="0" stop-color="#A3E635" stop-opacity=".28"/><stop offset="1" stop-color="#A3E635" stop-opacity="0"/></radialGradient>')
# 4. Horizontal lockup
d1, w1, cap = text_path("/tmp/fonts/unb700.ttf", "ORBIT", 40, 0.06)
d2, w2, _ = text_path("/tmp/fonts/unb700.ttf", "TITANS", 40, 0.06)
gap = 0.06*40
mark = 64; pad = 22
W = mark + pad + w1 + gap + w2; H = 64
ty = 32 + cap/2
for name, c1, l1, l2 in (("logo-horizontal.svg", "#F2F4EF", "#E6FF80", "#8BD41A"), ("logo-horizontal-light.svg", "#0B0C0B", "#65A30D", "#3F6212")):
    write(name, round(W,1), H, crown() + f'<g transform="translate({mark+pad} {ty:.2f})"><path d="{d1}" fill="{c1}"/><path transform="translate({w1+gap:.2f} 0)" d="{d2}" fill="url(#limeh)"/></g>',
      LIME + f'<linearGradient id="limeh" x1="0" y1="{-cap:.1f}" x2="0" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="{l1}"/><stop offset="1" stop-color="{l2}"/></linearGradient>')
# 5. Stacked lockup
d3, w3, cap3 = text_path("/tmp/fonts/unb700.ttf", "ORBITTITANS", 30, 0.08)
d4, w4, cap4 = text_path("/tmp/fonts/unb500.ttf", "WEB3 INTELLIGENCE", 11, 0.32)
SW = max(w3, 160) + 40; SH = 200
write("logo-stacked.svg", round(SW,1), SH,
  f'<g transform="translate({SW/2-48} 8) scale(1.5)">{crown()}</g>'
  f'<path transform="translate({(SW-w3)/2:.2f} {118+cap3:.2f})" d="{d3}" fill="#F2F4EF"/>'
  f'<rect x="{SW/2-20:.1f}" y="{118+cap3+18:.1f}" width="40" height="2" rx="1" fill="#A3E635"/>'
  f'<path transform="translate({(SW-w4)/2:.2f} {118+cap3+40+cap4:.2f})" d="{d4}" fill="#8A9088"/>')
print("ok", W, SW)
