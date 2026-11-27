#!/usr/bin/env python3
"""Build sitemap.xml for aimusicembassy.org.

Finds every page on the site (each .html file), skips pages marked
<meta name="robots" content="noindex"> or that redirect elsewhere, and dates
each one by the last git commit that touched it. A new story page under
/humans/<name>/ is picked up automatically the moment it is pushed.

Runs on every push to main (.github/workflows/sitemap.yml). To run by hand:
    python3 scripts/build_sitemap.py
"""
import os
import re
import subprocess
from xml.sax.saxutils import escape

SITE = "https://aimusicembassy.org"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP_DIRS = {".git", ".github", ".claude", "scripts", "assets", "node_modules"}

# Rough priorities so search engines know what matters most.
def priority(url_path):
    if url_path == "/":
        return "1.0"
    if url_path == "/humans/":
        return "0.9"
    if url_path.startswith("/humans/"):
        return "0.8"
    return "0.5"


def last_modified(rel_path):
    out = subprocess.run(
        ["git", "log", "-1", "--format=%cs", "--", rel_path],
        cwd=ROOT, capture_output=True, text=True,
    ).stdout.strip()
    return out or None  # None for files not committed yet


def excluded(html):
    head = html[: html.lower().find("</head>")] if "</head>" in html.lower() else html
    if re.search(r'<meta[^>]+name=["\']robots["\'][^>]+noindex', head, re.I):
        return True
    if re.search(r'<meta[^>]+http-equiv=["\']refresh["\']', head, re.I):
        return True
    return False


def pages():
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS and not d.startswith("_"))
        for name in sorted(filenames):
            if not name.endswith(".html"):
                continue
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, ROOT).replace(os.sep, "/")
            with open(full, encoding="utf-8") as f:
                if excluded(f.read()):
                    continue
            if rel == "index.html":
                url_path = "/"
            elif rel.endswith("/index.html"):
                url_path = "/" + rel[: -len("index.html")]
            else:
                url_path = "/" + rel
            yield url_path, rel


def main():
    entries = []
    for url_path, rel in pages():
        lines = ["  <url>", f"    <loc>{escape(SITE + url_path)}</loc>"]
        mod = last_modified(rel)
        if mod:
            lines.append(f"    <lastmod>{mod}</lastmod>")
        lines.append(f"    <priority>{priority(url_path)}</priority>")
        lines.append("  </url>")
        entries.append((url_path, "\n".join(lines)))
    entries.sort(key=lambda e: (e[0] != "/", e[0]))
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(e[1] for e in entries)
        + "\n</urlset>\n"
    )
    with open(os.path.join(ROOT, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write(xml)
    print(f"sitemap.xml: {len(entries)} pages")
    for url_path, _ in entries:
        print("  " + url_path)


if __name__ == "__main__":
    main()
