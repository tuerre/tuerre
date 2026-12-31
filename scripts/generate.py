#!/usr/bin/env python3
"""Genera los SVG animados del perfil. Con GH_TOKEN usa datos reales de GitHub."""
import base64, datetime as dt, json, os, re, sys, urllib.request
from html import escape
from pathlib import Path

LOGIN = "tuerre"
ROOT = Path(__file__).resolve().parent.parent
OUT, HERE = ROOT / "assets", ROOT / "scripts"
W = 840
BG, CARD, FG, MUTED, DIM, LINE, BLUE, BLUE2, PALE = "#09090b", "#111113", "#fafafa", "#9f9fa9", "#71717b", "#27272a", "#3176fe", "#6d9fff", "#c5dafe"

def b64(p): return base64.b64encode(p.read_bytes()).decode()
FONTS = {"px": ("pixel", 600), "sn": ("sans", 400), "mn": ("mono", 400), "hw": ("hand", 600)}
FONT_DATA = {k: b64(HERE / "fonts" / f"{v[0]}.woff2") for k, v in FONTS.items()}

def text(x, y, s, f="sn", size=14, fill=FG, extra="", cls=""):
    return f'<text x="{x}" y="{y}" class="{f} {cls}" font-size="{size}" fill="{fill}" {extra}>{escape(str(s))}</text>'

def beam(x, y, w, h, r, dur=4, delay=0):
    base = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="none" stroke="{LINE}"/>'
    runs = "".join(
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="none" stroke="{c}" stroke-opacity="{o}" stroke-width="1.6" '
        f'stroke-linecap="round" pathLength="100" stroke-dasharray="{n} {100-n}">'
        f'<animate attributeName="stroke-dashoffset" from="{n+delay}" to="{n+delay-100}" dur="{dur}s" repeatCount="indefinite"/></rect>'
        for n, c, o in ((22, BLUE, .3), (13, BLUE, .75), (4, PALE, 1)))
    return base + runs

def svg(name, w, h, body, fonts=("px", "sn", "mn")):
    faces = "".join(f"@font-face{{font-family:{k};src:url(data:font/woff2;base64,{FONT_DATA[k]}) format('woff2')}}" for k in fonts)
    css = (faces + "".join(f".{k}{{font-family:{k},monospace}}" for k in fonts) +
        ".in{animation:in .7s both cubic-bezier(.22,1,.36,1)}@keyframes in{from{opacity:0;transform:translateY(8px)}}"
        ".grow{transform-box:fill-box;transform-origin:left;animation:grow 1.2s both cubic-bezier(.22,1,.36,1)}@keyframes grow{from{transform:scaleX(0)}}"
        ".blink{animation:blink 1.1s steps(1) infinite}@keyframes blink{50%{opacity:0}}"
        ".glow{animation:glow 3.2s ease-in-out infinite}@keyframes glow{50%{opacity:.35}}"
        "@media (prefers-reduced-motion:reduce){*{animation:none!important}}")
    (OUT / f"{name}.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><style>{css}</style>{body}</svg>\n', encoding="utf-8")

def panel(name, h, title, body, count=None, note=None, hand=None, fonts=("px", "sn", "mn")):
    """Sección con franja rayada, título pixelado y borde con destello."""
    head = (f'<defs><pattern id="s" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
            f'<line x1="0" y1="0" x2="0" y2="8" stroke="{LINE}"/></pattern></defs>'
            f'<rect x="1" y="1" width="{W-2}" height="{h-2}" rx="12" fill="{BG}"/>'
            f'<rect x="1" y="1" width="{W-2}" height="18" fill="url(#s)"/>'
            f'<path d="M1 19H{W-1}M1 66H{W-1}" stroke="{LINE}"/>' + text(24, 51, title, "px", 24))
    if count is not None:
        head += text(30 + len(title) * 13.6, 40, f"({count})", "mn", 12, DIM)
    if note:
        head += text(W - 24, 48, note, "mn", 12, DIM, 'text-anchor="end"')
    if hand:
        fonts = (*fonts, "hw")
        head += text(W - 24, 50, hand, "hw", 22, BLUE2, f'text-anchor="end" transform="rotate(-4 {W-60} 44)"', "glow")
    svg(name, W, h, head + body + beam(1, 1, W - 2, h - 2, 12, 7), fonts)

# ---------- datos ----------
def gql(query, variables=None):
    req = urllib.request.Request("https://api.github.com/graphql",
        data=json.dumps({"query": query, "variables": variables or {}}).encode(),
        headers={"Authorization": f"Bearer {os.environ['GH_TOKEN']}", "User-Agent": "profile-readme"})
    with urllib.request.urlopen(req, timeout=60) as r:
        out = json.load(r)
    if out.get("errors"):
        sys.exit(f"GraphQL: {out['errors']}")
    return out["data"]

def fetch():
    u = gql("""query($l:String!){user(login:$l){id
      contributionsCollection{contributionYears totalCommitContributions totalPullRequestContributions
        contributionCalendar{totalContributions weeks{contributionDays{date contributionCount contributionLevel}}}}
      repositories(first:100,ownerAffiliations:OWNER,privacy:PUBLIC,isFork:false,orderBy:{field:PUSHED_AT,direction:DESC}){
        totalCount nodes{name stargazerCount languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}}}}""", {"l": LOGIN})["user"]
    cc, repos = u["contributionsCollection"], u["repositories"]
    levels = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"]
    days = [(d["date"], d["contributionCount"], levels.index(d["contributionLevel"])) for w in cc["contributionCalendar"]["weeks"] for d in w["contributionDays"]]
    parts = " ".join(f'y{y}:contributionsCollection(from:"{y}-01-01T00:00:00Z",to:"{y}-12-31T23:59:59Z"){{contributionCalendar{{totalContributions weeks{{contributionDays{{date contributionCount}}}}}}}}' for y in cc["contributionYears"])
    years = gql("query($l:String!){user(login:$l){%s}}" % parts, {"l": LOGIN})["user"].values()
    today = dt.date.today().isoformat()
    every = sorted((d["date"], d["contributionCount"]) for y in years for w in y["contributionCalendar"]["weeks"] for d in w["contributionDays"] if d["date"] <= today)
    langs, colors = {}, {}
    for r in repos["nodes"]:
        for e in r["languages"]["edges"]:
            n = e["node"]["name"]; langs[n] = langs.get(n, 0) + e["size"]; colors[n] = e["node"]["color"]
    commits = []
    for r in repos["nodes"][:8]:
        t = gql("""query($o:String!,$n:String!,$a:ID!){repository(owner:$o,name:$n){defaultBranchRef{target{... on Commit{
              history(first:6,author:{id:$a}){nodes{abbreviatedOid messageHeadline committedDate}}}}}}}""", {"o": LOGIN, "n": r["name"], "a": u["id"]})["repository"]["defaultBranchRef"]
        for c in (t or {}).get("target", {}).get("history", {}).get("nodes", []):
            commits.append((c["committedDate"], c["abbreviatedOid"], c["messageHeadline"], r["name"]))
    current, longest = streaks(every)
    return dict(days=days, total=sum(y["contributionCalendar"]["totalContributions"] for y in years), year=cc["contributionCalendar"]["totalContributions"],
        current=current, longest=longest, repos=repos["totalCount"], stars=sum(r["stargazerCount"] for r in repos["nodes"]),
        commits_year=cc["totalCommitContributions"], prs=cc["totalPullRequestContributions"],
        langs=sorted(((n, s, colors[n]) for n, s in langs.items()), key=lambda x: -x[1]), commits=sorted(commits, reverse=True)[:7])

def streaks(days):
    longest = run = 0
    for _, c in days:
        run = run + 1 if c else 0
        longest = max(longest, run)
    rest = days[:-1] if days and not days[-1][1] else days  # hoy aún puede sumar
    current = 0
    for _, c in reversed(rest):
        if not c: break
        current += 1
    return current, longest

def offline(path):
    days = [(d["date"], d["count"], d["level"]) for d in json.loads(Path(path).read_text())["contributions"]]
    current, longest = streaks([(a, b) for a, b, _ in days])
    return dict(days=days, total=None, year=sum(d[1] for d in days), current=current, longest=longest,
        repos=None, stars=None, commits_year=None, prs=None, langs=[], commits=[])

# ---------- secciones ----------
def n(v): return "—" if v is None else f"{v:,}"

def stats(d):
    allt = d["total"] is not None
    big = [(n(d["total"] if allt else d["year"]), "contribuciones totales" if allt else "contribuciones, último año"),
           (n(d["current"]), "días de racha actual"), (n(d["longest"]), "racha más larga (días)")]
    small = [(n(d["commits_year"]), "commits, último año"), (n(d["prs"]), "pull requests"), (n(d["repos"]), "repos públicos"), (n(d["stars"]), "estrellas")]
    b = ""
    for i, (v, l) in enumerate(big):
        x = 24 + i * 268
        b += f'<g class="in" style="animation-delay:{i*.15}s"><rect x="{x}" y="84" width="256" height="104" rx="10" fill="{CARD}"/>' \
             + beam(x, 84, 256, 104, 10, 4, i * 33) + text(x + 128, 138, v, "sn", 42, FG if i else BLUE2, 'text-anchor="middle"') \
             + text(x + 128, 168, l, "mn", 12, MUTED, 'text-anchor="middle"') + "</g>"
    for i, (v, l) in enumerate(small):
        x = 24 + i * 198
        b += text(x + 99, 232, v, "sn", 24, FG, 'text-anchor="middle"') + text(x + 99, 252, l, "mn", 11, DIM, 'text-anchor="middle"')
    panel("stats", 274, "Stats", b, hand="en vivo")

def activity(d):
    fills = ["#17171a", "#0b1e44", "#1c4cab", "#3176fe", "#9cbcff"]
    first = dt.date.fromisoformat(d["days"][0][0]); off = (first.weekday() + 1) % 7
    weeks = (len(d["days"]) + off + 6) // 7
    step = (W - 48) / weeks; s = step - 2.6
    b, months = "", []
    for i, (date, c, lv) in enumerate(d["days"]):
        wk, row = divmod(i + off, 7)
        b += f'<rect class="in" style="animation-delay:{wk*.018:.2f}s" x="{24+wk*step:.1f}" y="{100+row*step:.1f}" width="{s:.1f}" height="{s:.1f}" rx="2" fill="{fills[lv]}"/>'
        day = dt.date.fromisoformat(date)
        if day.day == 1: months.append((wk, "Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic".split()[day.month - 1]))
    b += "".join(text(f"{24+wk*step:.1f}", 90, m, "mn", 10, DIM) for wk, m in months if wk < weeks - 1)
    bottom = 100 + 7 * step
    b += f'<defs><linearGradient id="g"><stop offset="0" stop-color="{BLUE}" stop-opacity="0"/><stop offset=".5" stop-color="{BLUE2}" stop-opacity=".28"/><stop offset="1" stop-color="{BLUE}" stop-opacity="0"/></linearGradient><clipPath id="c"><rect x="24" y="100" width="{W-48}" height="{7*step:.1f}"/></clipPath></defs>'
    b += f'<g clip-path="url(#c)"><rect y="100" width="110" height="{7*step:.1f}" fill="url(#g)"><animate attributeName="x" from="-110" to="{W}" dur="4.5s" repeatCount="indefinite"/></rect></g>'
    b += text(24, bottom + 24, f"{d['year']:,} contribuciones en el último año", "mn", 12, MUTED)
    panel("activity", int(bottom + 44), "Actividad", b, note=f"@{LOGIN}")

def languages(d):
    total = sum(s for _, s, _ in d["langs"])
    top = d["langs"][:8]
    if not total:
        panel("languages", 130, "Lenguajes", text(24, 104, "$ sincronizando con GitHub…", "mn", 13, MUTED) + f'<rect class="blink" x="236" y="92" width="8" height="15" fill="{BLUE}"/>')
        return
    shades = [BLUE, BLUE2, "#1c4cab", "#9cbcff", "#30559b", PALE, "#2563eb", "#93c5fd"]
    b = ""
    for i, (name, size, _) in enumerate(top):
        pct = size / total * 100; x = 24 + (i % 2) * 408; y = 96 + (i // 2) * 46
        b += text(x, y, name, "mn", 13) + text(x + 384, y, f"{pct:.1f}%", "mn", 12, MUTED, 'text-anchor="end"')
        b += f'<rect x="{x}" y="{y+9}" width="384" height="7" rx="3.5" fill="{CARD}"/><rect class="grow" style="animation-delay:{i*.1}s" x="{x}" y="{y+9}" width="{max(7,3.84*pct):.1f}" height="7" rx="3.5" fill="{shades[i]}"/>'
    panel("languages", 96 + ((len(top) + 1) // 2) * 46, "Lenguajes", b, note="repos públicos")

def gitlog(d):
    rows = d["commits"]
    b = f'<rect x="24" y="84" width="{W-48}" height="{58+max(1,len(rows))*28}" rx="8" fill="#050507" stroke="{LINE}"/>'
    b += "".join(f'<circle cx="{44+i*16}" cy="102" r="4.5" fill="{c}"/>' for i, c in enumerate((BLUE, BLUE2, PALE)))
    b += text(W - 40, 106, "git log --oneline", "mn", 12, DIM, 'text-anchor="end"')
    if not rows:
        b += text(40, 134, "$ git fetch… esperando la primera sincronización", "mn", 13, MUTED)
    for i, (when, sha, msg, repo) in enumerate(rows):
        y = 134 + i * 28; msg = msg if len(msg) <= 58 else msg[:57] + "…"
        b += f'<g class="in" style="animation-delay:{.3+i*.22:.2f}s">' + text(40, y, sha[:7], "mn", 13, BLUE2) + text(112, y, msg, "mn", 13) \
             + text(W - 40, y, repo[:22], "mn", 11, DIM, 'text-anchor="end"') + "</g>"
    h = 84 + 58 + max(1, len(rows)) * 28
    b += text(40, h - 14, "$", "mn", 13, BLUE) + f'<rect class="blink" x="54" y="{h-26}" width="8" height="15" fill="{FG}"/>'
    panel("gitlog", h + 20, "Git log", b, hand="lo último")

ABOUT = ["Full Stack Developer Intern en XpertCode y CEO & Founder de Kodaris.",
    "Lideré el FrontEnd de un ecosistema de gestión institucional para más de 700 estudiantes.",
    "Interfaces con React y Next.js, móvil con React Native, APIs con Node.js.",
    "Trabajo con APIs de LLM, flujos de agentes y prompt engineering.",
    "Lejos del teclado: juegos, series, documentales, música, gym y deporte."]

STACK = [("Lenguajes", "JavaScript:javascript TypeScript:typescript Python:python SQL HTML:html5 CSS:css"),
    ("Frameworks", "React:react React_Native:react Next.js Node.js:nodejs Express.js:express Angular:angular Vite:vitejs Tailwind_CSS:tailwindcss Bootstrap:bootstrap Astro Discord.js"),
    ("IA y DevOps", "LLM_APIs Agent_Workflows Prompt_Engineering Git GitHub Claude:claude Codex CI/CD Vercel:vercel Jira:jira AWS_S3 AWS_RDS Cloudflare Figma"),
    ("Datos", "REST_APIs GraphQL:graphql PostgreSQL:postgresql MongoDB Prisma_ORM:prisma TypeORM Firebase:firebase Testing_Libraries:testinglibrary MySQL SQL_Server Supabase:supabase")]

PROJECTS = [("sarlight", "SarLight", "2026", ["Globo interactivo con datos radar del satélite", "NISAR. Mención de honor, NASA Space Apps."], "Next.js · Python · Groq"),
    ("earshot", "Earshot MCP", "2026", ["Servidor MCP local para que Claude y Cursor", "transcriban y analicen audio con Gemini."], "MCP · TypeScript · Gemini API")]

WINS = [("Top 1", "mundial", "ConstruThon 2026 (AECODE)"), ("Top 4", "mundial", "INDOTEL x MAGIC CTF 2026"),
    ("Mención", "de honor local", "NASA Space Apps 2026"), ("Ganador", "competencia", "The Coding Space RD")]

def static():
    b = "".join(f'<g class="in" style="animation-delay:{i*.15}s"><rect x="26" y="{92+i*30}" width="6" height="6" fill="{BLUE}"/>' + text(44, 100 + i * 30, t, "sn", 15) + "</g>" for i, t in enumerate(ABOUT))
    panel("about", 252, "¡Hola a todos!", b)

    b, y, k = "", 84, 0
    for group, items in STACK:
        b += text(24, y + 17, group, "mn", 12, MUTED); x = 148
        for item in items.split():
            label, _, icon = item.partition(":"); label = label.replace("_", " ")
            wd = int(len(label) * 7.3 + (36 if icon else 26))
            if x + wd > W - 20: x, y = 148, y + 32
            b += f'<g class="in" style="animation-delay:{k*.035:.2f}s"><rect x="{x}" y="{y}" width="{wd}" height="25" rx="6" fill="{CARD}" stroke="{LINE}"/>'
            f = HERE / "icons" / f"{icon}.svg"
            if icon and f.exists():
                raw = f.read_text(); vb = raw.split('viewBox="')[1].split('"')[0]
                inner = raw[raw.index(">", raw.index("<svg")) + 1: raw.rindex("</svg>")].replace("currentColor", BLUE2)
                for ident in set(re.findall(r'id="([^"]+)"', inner)):
                    inner = inner.replace(f'id="{ident}"', f'id="{icon}-{ident}"').replace(f"#{ident})", f"#{icon}-{ident})").replace(f'"#{ident}"', f'"#{icon}-{ident}"')
                b += f'<svg x="{x+8}" y="{y+6}" width="13" height="13" viewBox="{vb}" fill="{BLUE2}">{inner}</svg>'
            else:
                b += f'<rect x="{x+9}" y="{y+10}" width="5" height="5" fill="{BLUE}"/>'
            b += text(x + (26 if icon else 19), y + 17, label, "mn", 12) + "</g>"
            x += wd + 7; k += 1
        y += 44
        b += f'<path d="M24 {y-9}H{W-24}" stroke="{LINE}" stroke-dasharray="3 4"/>'
    panel("stack", y + 6, "Stack", b, count=k, hand="mis herramientas")

    b = ""
    for i, (big, label, name) in enumerate(WINS):
        x = 24 + i * 200
        b += f'<g class="in" style="animation-delay:{i*.15}s"><rect x="{x}" y="84" width="192" height="108" rx="10" fill="{CARD}"/>' + beam(x, 84, 192, 108, 10, 4, i * 25)
        b += text(x + 16, 126, big, "px", 30, BLUE2) + text(x + 16, 148, label, "mn", 11, MUTED) + text(x + 16, 174, name, "sn", 11.5) + "</g>"
    panel("achievements", 214, "Logros", b, count=len(WINS))

    for i, (slug, name, year, desc, tags) in enumerate(PROJECTS):
        img = HERE / "images" / f"{slug}.jpg"
        b = f'<defs><clipPath id="c"><rect x="1" y="1" width="410" height="180" rx="12"/></clipPath></defs><rect x="1" y="1" width="410" height="318" rx="12" fill="{BG}"/>'
        if img.exists():
            b += f'<image clip-path="url(#c)" x="1" y="1" width="410" height="180" preserveAspectRatio="xMidYMin slice" href="data:image/jpeg;base64,{b64(img)}"/>'
        else:
            b += f'<rect x="1" y="1" width="410" height="180" rx="12" fill="{CARD}"/>' + text(206, 100, name, "px", 30, BLUE2, 'text-anchor="middle"', "glow")
        b += f'<path d="M1 181H411" stroke="{LINE}"/>' + text(20, 214, name, "px", 20) + text(392, 212, year, "mn", 11, DIM, 'text-anchor="end"')
        b += text(20, 242, desc[0], "sn", 13.5, MUTED) + text(20, 262, desc[1], "sn", 13.5, MUTED) + text(20, 298, tags, "mn", 11, BLUE2)
        svg(f"project-{slug}", 412, 320, b + beam(1, 1, 410, 318, 12, 5, i * 17))

    for slug, label in [("portfolio", "Portfolio"), ("github", "GitHub"), ("linkedin", "LinkedIn"), ("x", "X / Twitter"), ("instagram", "Instagram"), ("email", "Correo")]:
        svg(f"btn-{slug}", 132, 46, f'<rect x="7" y="8" width="120" height="34" fill="#1c4cab"/><rect x="3" y="4" width="120" height="34" fill="{BG}"/>'
            + beam(3, 4, 120, 34, 0, 3) + text(63, 26, label, "mn", 13, FG, 'text-anchor="middle"'), ("mn",))

    svg("footer", W, 96, f'<rect x="1" y="1" width="{W-2}" height="94" rx="12" fill="{BG}"/>' + beam(1, 1, W - 2, 94, 12, 7)
        + text(W / 2, 40, "© Jendry De León Abreu · Hecho a mano y con cariño", "mn", 12, MUTED, 'text-anchor="middle"')
        + beam(W / 2 - 17, 52, 34, 30, 6, 2.5) + text(W / 2, 73, "↑", "mn", 17, FG, 'text-anchor="middle"'), ("mn",))

if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    data = offline(sys.argv[1]) if len(sys.argv) > 1 else fetch()
    static(); stats(data); activity(data); languages(data); gitlog(data)
