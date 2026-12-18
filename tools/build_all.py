"""Builds three editions of the Jump Era starmap from the GM's working sources.

  offline  GM edition for the Obsidian vault: starmap + hex map + world classes + chronology, every library and font
           built in, the GM's full data embedded, edits saved into the vault folder (vaultshim.js).
  site     player edition for the Of the Waters website (GitHub Pages): GM-only notes stripped, visitors' changes kept
           in their own browser (shim.js), the hex map built in, three.js and fonts served from the repository.
  engine   starmap-only engine for its own repository: no campaign data, named setting lore removed, no hex map,
           data kept in the visitor's browser with Export and Import (vaultshim.js, engine mode).

python3 build_all.py offline OUTDIR
python3 build_all.py site REPO          (the of-the-waters checkout)
python3 build_all.py engine REPO        (the starmap checkout)
Sources are read from this scratchpad (see SRC below); map data from mapdata/ and tldata/ (ArtifactData dumps)."""
import json, os, sys, glob, datetime, re, base64, shutil
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = dict(
    starmap=os.path.join(ROOT, 'starmap', 'index.html'),                       # GM starmap (published artifact source)
    hex=os.path.join(ROOT, 'hexworld', 'hex-survey-map.html'),                 # hex map source
    wiki=os.path.join(ROOT, 'worldclasses', 'index.html'),                     # world classes wiki source
    timeline=sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, 'tlpage.html'),  # chronology page (Artifact read)
    three=os.path.join(ROOT, 'nm', 'node_modules', 'three', 'build', 'three.min.js'),
    orbit=os.path.join(ROOT, 'nm', 'node_modules', 'three', 'examples', 'js', 'controls', 'OrbitControls.js'),
    fonts=os.path.join(ROOT, 'vendor', 'node_modules', '@fontsource'),
    vaultshim=os.path.join(HERE, 'vaultshim.js'))
MAPDATA, TLDATA = os.path.join(ROOT, 'mapdata'), os.path.join(ROOT, 'tldata')
WIKI_URL = 'https://claude.ai/artifact/RH9rUoRCF4UJL8RhX3HTx5'
NOW = datetime.datetime.now(datetime.timezone.utc).isoformat()

def read(p): return open(p, encoding='utf-8').read()
def write(p, t):
    os.makedirs(os.path.dirname(p), exist_ok=True); open(p, 'w', encoding='utf-8').write(t)
def src(p):
    """page content of a saved artifact, without the skeleton the artifact service wraps around it"""
    t = read(p)
    if t.lstrip().lower().startswith('<!doctype'):
        i = t.find('<body>'); j = t.rfind('</body>')
        if i >= 0: t = t[i + 6:j if j > i else None]
    return t.strip()
def page(body, lang='en'):
    """the page skeleton the artifact service adds, so the pages behave the same outside claude.ai"""
    return ('<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
            '<style>:root{box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style>'
            '</head><body>\n' + body + '\n</body></html>\n')
def rep(t, old, new, n=1):
    assert t.count(old) == n, (old[:80], t.count(old)); return t.replace(old, new)

# ---------- fonts: the Google Fonts links become @font-face rules (Latin subset; other characters fall back to system fonts)
FONTPKG = {'Chakra Petch': 'chakra-petch', 'IBM Plex Mono': 'ibm-plex-mono', 'IBM Plex Sans Condensed': 'ibm-plex-sans-condensed',
           'IBM Plex Sans': 'ibm-plex-sans', 'Barlow': 'barlow', 'Barlow Condensed': 'barlow-condensed'}
GLINK = re.compile(r'<link rel="preconnect" href="https://fonts\.googleapis\.com"[^>]*>\s*|<link[^>]*href="https://fonts\.googleapis\.com/css2\?([^"]*)"[^>]*>')
def faces(query):
    """[(family, weight)] from a Google Fonts css2 query string"""
    out = []
    for part in query.split('&'):
        if not part.startswith('family='): continue
        fam, _, w = part[7:].partition(':wght@'); fam = fam.replace('+', ' ')
        for wt in (w.split(';') if w else ['400']): out.append((fam, wt))
    return out
def fontfile(fam, wt):
    pk = FONTPKG[fam]; return os.path.join(SRC['fonts'], pk, 'files', f'{pk}-latin-{wt}-normal.woff2')
def fonts_inline(html):
    """replace the Google Fonts links with base64 @font-face rules"""
    def sub(m):
        if not m.group(1): return ''
        css = ''.join("@font-face{font-family:'%s';font-style:normal;font-weight:%s;font-display:swap;src:url(data:font/woff2;base64,%s) format('woff2')}"
                      % (f, w, base64.b64encode(open(fontfile(f, w), 'rb').read()).decode()) for f, w in faces(m.group(1)))
        return '<style>' + css + '</style>'
    return GLINK.sub(sub, html)
def fonts_files(html, repo, rel):
    """replace the Google Fonts links with a stylesheet in the repository (fonts copied to assets/fonts/)"""
    def sub(m):
        if not m.group(1): return ''
        css = ''
        for f, w in faces(m.group(1)):
            name = os.path.basename(fontfile(f, w)); dst = os.path.join(repo, 'assets', 'fonts', name)
            os.makedirs(os.path.dirname(dst), exist_ok=True); shutil.copy(fontfile(f, w), dst)
            css += "@font-face{font-family:'%s';font-style:normal;font-weight:%s;font-display:swap;src:url(%sassets/fonts/%s) format('woff2')}" % (f, w, rel, name)
        return '<style>' + css + '</style>'
    return GLINK.sub(sub, html)
# ---------- three.js: the CDN script tags become inline code or files in the repository
T1 = '<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>'
T2 = '<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js"></script>'
def three_inline(h):
    h = rep(h, T1, '<script>' + read(SRC['three']).replace('</script', '<\\/script') + '</script>')
    return rep(h, T2, '<script>' + read(SRC['orbit']).replace('</script', '<\\/script') + '</script>')
def three_files(h, repo, rel):
    for k, n in (('three', 'three.min.js'), ('orbit', 'OrbitControls.js')):
        d = os.path.join(repo, 'assets', 'vendor', n); os.makedirs(os.path.dirname(d), exist_ok=True); shutil.copy(SRC[k], d)
    h = rep(h, T1, f'<script src="{rel}assets/vendor/three.min.js"></script>')
    return rep(h, T2, f'<script src="{rel}assets/vendor/OrbitControls.js"></script>')

# ---------- data
def load(d, col):
    out = {}
    for f in sorted(glob.glob(os.path.join(d, col, '*.json'))):
        j = json.load(open(f, encoding='utf-8')); out[os.path.basename(f)[:-5]] = j.get('data', j) if isinstance(j, dict) and 'data' in j and 'id' in j else j
    return out
def inject(html, data, shim):
    blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    return f'<script type="application/json" id="otw-snapshot">{blob}</script>\n<script>{shim}</script>\n' + html
HIDE_SYNC = '\n<style>#bSync,#bPublish{display:none!important}</style>'

# ---------- engine edition: named setting lore removed, generators kept
def scrub_lore(h):
    i = h.index('const POL = ['); j = h.index('];', i) + 2
    h = h[:i] + 'const POL = [];' + h[j:]                                                     # no named polities
    i = h.index("['Persephone',"); k = h.rfind('],', 0, i) + 1; j = h.index(']];', i) + 1     # Persephone (the campaign's Planet Nine) out of Sol
    h = h[:k] + h[j:]
    h = rep(h, 'planets, dwarf planets, major moons, belts and Persephone', 'planets, dwarf planets, major moons and belts')
    h = rep(h, 'major moons, belts, and Persephone', 'major moons and belts')
    h = rep(h, "n==='Persephone'", "n==='-'", 2)
    h = rep(h, 'const bl=out.wave.blight;if(bl){', 'const bl=null;if(bl){')                   # no blight in colony histories
    h = rep(h, ': the Collapse and the blight`', ': the Collapse`')
    h = rep(h, ',blight:1,', ',blight:0,')                                                    # blight wavefront off and its controls hidden
    i = h.index('const DATA = ') + len('const DATA = '); D, n = json.JSONDecoder().raw_decode(h[i:])   # the built-in campaign map
    for x in D['s']:                                                                          # stars stay; their campaign roles go
        x['st'] = 'none'; x['inf'] = False; x['cf'] = 'high'; x.pop('sec', None)
        if re.search(r'\?|\(unread|\(unnumbered|^Unlabeled$', x['n']) and x.get('cat'): x['n'] = x['cat']   # source-map readings become catalogue names
    D['r'] = [r[:3] + [r[3] if len(r) > 3 else None, None] for r in D['r']]                   # jump lines kept, no charting years
    D['r0'] = []                                                                              # no original campaign map
    h = h[:i] + json.dumps(D, ensure_ascii=False, separators=(',', ':')) + h[i + n:]
    h = h.replace('Jump Era Starmap', 'Starmap')
    h = rep(h, 'Each line appears in the year it was charted, from Proxima–Alpha Centauri in 2876 onward: drag the campaign year to watch the network grow. Charted lines only: the known jumplines with well-mapped endpoints. Many more exist, especially low-bandwidth and comms-only lines through the background dwarfs, waiting to be found.', 'Jumplines laid out by the jump geometry rules. Many more could exist, especially low-bandwidth and comms-only lines through the background dwarfs.')
    return h + '\n<style>#tBlight,#blightPlay,#blightNote,#snF,#bReview,[data-net="orig"]{display:none!important}</style>'

def build_offline(out):
    data = {c: load(MAPDATA, c) for c in ('systems', 'bodies', 'routes', 'objects', 'hexworlds', 'hexstacks', 'lexicon', 'worlds')}  # lexicon: Wordbook changes (2026-12-16); worlds: planet library (2026-12-17)
    data.update({'__key': 'jes-starmap', '__mode': 'gm', '__file': 'starmap-data.json', '__made': NOW})
    shim = read(SRC['vaultshim'])
    H = src(SRC['starmap'])
    H = rep(H, f"const WIKI='{WIKI_URL}';", "const WIKI='world-classes.html';")
    H = H.replace(f'href="{WIKI_URL}#', 'href="world-classes.html#')
    H = three_inline(fonts_inline(H)) + HIDE_SYNC
    write(os.path.join(out, 'index.html'), page(inject(H, data, shim)))
    write(os.path.join(out, 'hex.html'), page(fonts_inline(src(SRC['hex']))))
    W = fonts_inline(src(SRC['wiki'])) + '<style>#bPublish{display:none!important}</style>\n<p style="text-align:center;margin:24px 0"><a href="index.html" style="color:inherit">← Starmap</a></p>'
    write(os.path.join(out, 'world-classes.html'), page(W))
    tl = {'entries': load(TLDATA, 'entries'), '__key': 'jes-chronology', '__mode': 'gm', '__file': 'chronology-data.json', '__made': NOW}
    T = fonts_inline(src(SRC['timeline'])) + '\n<style>#sync,#publish{display:none!important}</style>'
    write(os.path.join(out, 'chronology.html'), page(inject(T, tl, shim)))
    n = {k: len(v) for k, v in data.items() if not k.startswith('__')}
    print('offline', out, n, 'entries', len(tl['entries']))

def build_site(repo):
    """the existing player build (tools/build.py in the repository) with the hex map added and no CDN or Google Fonts"""
    sys.argv = [sys.argv[0], '--starmap', SRC['starmap'], '--timeline', SRC['timeline'], '--wiki', SRC['wiki'],
                '--map-data', MAPDATA, '--timeline-data', TLDATA, '--repo', repo]
    exec(compile(read(os.path.join(repo, 'tools', 'build.py')), 'build.py', 'exec'), {'__file__': os.path.join(repo, 'tools', 'build.py'), '__name__': '__main__'})
    p = os.path.join(repo, 'starmap', 'index.html'); h = read(p)
    h = rep(h, "${window.PLAYER_EDITION?'':'<button class=\"btn\" type=\"button\" data-hexmap", "${'<button class=\"btn\" type=\"button\" data-hexmap")  # hex map for players too
    write(p, three_files(fonts_files(h, repo, '../'), repo, '../'))
    # the crew link (window.OTWCrew: crew tokens linked to the Crew page's sheets, ship schematics) for the website only;
    # without it the hex map behaves as before. Added by the Web app development chat, 2026-12-06: keep it when rebuilding.
    write(os.path.join(repo, 'starmap', 'hex.html'), page(fonts_files(src(SRC['hex']), repo, '../')).replace('</head>', '<script src="../assets/crewlink.js"></script>\n<script src="../assets/sessionlink.js"></script>\n<script src="../assets/tablelink.js"></script>\n</head>', 1)
          # the site-wide Feedback button (assets/feedback.js), website build only; Web app development chat, 2026-12-06.
          .replace('</body>', '<script src="../assets/feedback.js" data-pos="left"></script>\n</body>', 1))
    for sub in ('world-classes', 'chronology'):
        p = os.path.join(repo, sub, 'index.html'); write(p, fonts_files(read(p), repo, '../'))
    print('site', repo)

def build_engine(repo):
    data = {'systems': {}, 'bodies': {}, 'routes': {}, 'objects': {}, 'hexworlds': {}, 'hexstacks': {},
            '__key': 'starmap', '__mode': 'engine', '__file': 'starmap-data.json', '__made': NOW}
    H = src(SRC['starmap'])
    H = rep(H, f"const WIKI='{WIKI_URL}';", "const WIKI='';")
    H = H.replace(f'href="{WIKI_URL}#', 'href="#')                                           # wiki links (hidden below)
    H = scrub_lore(H)
    H = rep(H, "${window.PLAYER_EDITION?'':'<button class=\"btn\" type=\"button\" data-hexmap", "${true?'':'<button class=\"btn\" type=\"button\" data-hexmap")  # no hex map
    H = three_files(fonts_files(H, repo, ''), repo, '') + HIDE_SYNC + '\n<style>a[href^="#class-"],a[href^="#ewocs-"],a[href*="world-classes"]{display:none!important}</style>'
    write(os.path.join(repo, 'index.html'), page(inject(H, data, read(SRC['vaultshim']))))
    print('engine', repo)

if __name__ == '__main__':
    {'offline': build_offline, 'site': build_site, 'engine': build_engine}[sys.argv[1]](sys.argv[2])
