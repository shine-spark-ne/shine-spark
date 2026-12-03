"""Build index.html for GitHub Pages from src/app.html + src/shim.js.

Usage: python3 build.py <SUPABASE_URL> <SUPABASE_PUBLISHABLE_KEY> [test]
With "test", writes staging/index.html, which uses Spark's separate test data.
"""
import pathlib, sys

root = pathlib.Path(__file__).parent
app = (root / "src/app.html").read_text()
shim = (root / "src/shim.js").read_text()
url, key = sys.argv[1], sys.argv[2]
env = "test" if len(sys.argv) > 3 and sys.argv[3] == "test" else "live"
shim = shim.replace("__SUPABASE_URL__", url).replace("__SUPABASE_PUBLISHABLE_KEY__", key).replace("__SPARK_ENV__", env)

GATE_CSS = """
.gate{position:fixed;inset:0;z-index:50;background:#000000;color:#FFFFFF;display:grid;place-items:center;padding:24px max(16px,env(safe-area-inset-left,0px));overflow:auto}
.gate::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--foil)}
.gatebox{width:min(460px,100%);display:flex;flex-direction:column;gap:14px}
.gatebox h1{font-size:clamp(2rem,6vw,2.8rem);line-height:1.08;color:#FFFFFF}
.gatebox p{color:#CFCFCF;font-weight:300}
.gatelbl{font-weight:600;font-size:.9rem}
.gatebox input{background:#111112;color:#FFFFFF;border:1px solid #36393B;border-radius:8px;padding:12px}
.gatebox .btn.light{background:#FFFFFF;color:#000000;border-color:#FFFFFF;align-self:flex-start}
.gateerr{color:#F08A7E!important;min-height:1.2em;margin:0}
.linkbtn{background:none;border:0;padding:0;color:var(--muted);text-decoration:underline;cursor:pointer;font:inherit}
"""

head_end = app.index("<style>")
head_bits = app[:head_end]  # title, meta, font links
rest = app[head_end:]
rest = rest.replace("</style>", GATE_CSS + "</style>", 1)
rest = rest.replace(
    "<h2>Sign in to use Spark</h2><p class=\"lede\">Ideas and frameworks are shared between SHINE members, so this page needs you to open it in claude.ai while signed in.</p>",
    "<h2>Spark can't be reached right now</h2><p class=\"lede\">Check your connection and refresh the page. If it keeps happening, let your SHINE contact know.</p>",
)
# shim must define window.claude before the app script runs
rest = rest.replace("<script>", "<script>\n" + shim + "\n</script>\n<script>", 1)

page = (
    "<!doctype html>\n<html lang=\"en-GB\">\n<head>\n<meta charset=\"utf-8\">\n"
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n"
    "<meta name=\"description\" content=\"Spark by SHINE: submit social housing innovation ideas, score them and get a practical plan to start.\">\n"
    "<meta name=\"robots\" content=\"noindex\">\n"
    + head_bits
    + "<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>\n"
    + "</head>\n<body>\n"
    + rest
    + "\n</body>\n</html>\n"
)
out = root / ("staging/index.html" if env == "test" else "index.html")
out.parent.mkdir(exist_ok=True)
if env == "test":
    page = page.replace("<body>\n", "<body>\n<div class=\"testbar\" role=\"note\">Test site: try things out here. Nothing you do affects the live Spark. <a href=\"../\">Go to the live site</a></div>\n", 1).replace("<title>", "<title>[TEST] ", 1)
out.write_text(page)
print("wrote", out, len(page), "bytes")
