"""Extrai do projeto do Elo (somente leitura) o card do clima: módulo TS e as regras de CSS."""
import re, sys
ELO = "C:/Users/fabio/Desktop/CMAA IA - ROBSON/frontend/src/"
OUT = sys.argv[1]  # pasta de saída

# ---------- TS ----------
L = open(ELO + "main.ts", encoding="utf-8").read().split("\n")
def seg(a, b): return "\n".join(L[a - 1:b])  # linhas 1-based, inclusivo
assert L[3118].startswith("interface WeatherHudData"), L[3118]
assert L[3141].startswith("function renderWeatherCelestialIcon"), L[3141]
assert "const esc = (value: unknown" in L[3274], L[3274]
assert L[3386].strip() == "`;", L[3386]
iface_and_icons = seg(3119, 3259)           # interface + renderWeatherCelestialIcon (até antes de showHolographicWeather)
assert "function showHolographicWeather" in L[3259]
body = seg(3275, 3387)                      # const esc ... card.innerHTML = `...`;
ts = f'''// Gerado de frontend/src/main.ts do projeto Elo (card do clima). Não editar à mão.
export {{}};
function safeHudText(value: unknown, fallback = ""): string {{
  return typeof value === "string" && value ? value : fallback;
}}
function escapeDiaryText(value: unknown): string {{
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}}
{iface_and_icons}
export function createWeatherCard(data: WeatherHudData): HTMLElement {{
  if (!data || typeof data !== "object" || Array.isArray(data)) data = {{}} as WeatherHudData;
{body}
  return card;
}}
'''
open(OUT + "/weather-card.ts", "w", encoding="utf-8").write(ts)

# ---------- CSS ----------
css = open(ELO + "style.css", encoding="utf-8").read()

def split_top(s):
    """Divide em regras/at-rules de nível superior (respeitando chaves e comentários)."""
    out, i, n = [], 0, len(s)
    while i < n:
        m = re.compile(r"\s*(/\*.*?\*/\s*)*", re.S).match(s, i); i = m.end()
        if i >= n: break
        start = i; depth = 0
        while i < n:
            c = s[i]
            if c == "/" and s[i:i + 2] == "/*":
                i = s.index("*/", i) + 2; continue
            if c == ";" and depth == 0: i += 1; break
            if c == "{": depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0: i += 1; break
            i += 1
        out.append(s[start:i])
    return out

WEATHER = re.compile(r"hud-weather|hud-temp|weather-|hud-indoor|hud-card-sheen|fog-line|.f[123]b")
def prelude(rule): return rule[:rule.index("{")] if "{" in rule else rule

keep, used_anims = [], set()
for r in split_top(css):
    p = prelude(r)
    if r.startswith("@media"):
        inner = r[r.index("{") + 1: r.rindex("}")]
        sub = [x for x in split_top(inner) if WEATHER.search(prelude(x)) and not x.startswith("@")]
        if sub: keep.append(p.strip() + " {\n" + "\n".join(sub) + "\n}")
    elif r.startswith("@keyframes") or r.startswith("@property"):
        keep.append(("KF", r))
    elif WEATHER.search(p):
        keep.append(r)
# relaciona as animações usadas
text_rules = [r for r in keep if isinstance(r, str)]
joined = "\n".join(text_rules)
used = set(re.findall(r"animation(?:-name)?\s*:[^;]*", joined))
names = set()
for u in used:
    for tok in re.findall(r"[A-Za-z][A-Za-z0-9_-]*", u): names.add(tok)
final = []
for r in keep:
    if isinstance(r, tuple):
        nm = re.match(r"@keyframes\s+([A-Za-z0-9_-]+)", r[1])
        if r[1].startswith("@property") or (nm and nm.group(1) in names): final.append(r[1])
    else:
        final.append(r)
# quadros de entrada/saída do card (usados pela classe base)
for nome in ("mediaCardEnter", "mediaCardExit", "hudCardEnter", "hudCardExit", "hudDotPulse", "hudCardGlowTravel"):
    for r in split_top(css):
        if r.startswith("@keyframes " + nome) and r not in final: final.append(r)
open(OUT + "/elo-weather.css", "w", encoding="utf-8").write("/* Card do clima do Elo (extraído de style.css do projeto Elo). Não editar à mão. */\n" + "\n\n".join(final) + "\n")
print("TS:", len(ts), "bytes | CSS regras:", len(final), "| bytes:", sum(len(x) for x in final))
