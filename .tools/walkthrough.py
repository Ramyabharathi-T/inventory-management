import re, json, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

OUT = Path(r"C:\Users\rthirumurt001\OneDrive - PwC\Documents\AI repos\inventory-management\.tools\screenshots")
OUT.mkdir(parents=True, exist_ok=True)

console_msgs = []
page_errors = []

def slug(s):
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.strip().lower()).strip("-")
    return s or "tab"

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda m: console_msgs.append({"type": m.type, "text": m.text}))
    page.on("pageerror", lambda e: page_errors.append(str(e)))

    page.goto("http://localhost:3000", wait_until="networkidle")
    page.wait_for_timeout(1500)

    # Dashboard screenshot
    page.screenshot(path=str(OUT / "01-dashboard.png"), full_page=True)

    # Enumerate nav links
    links = page.eval_on_selector_all(
        ".nav-link",
        "els => els.map(e => ({text: (e.querySelector('.nav-label')?.innerText || e.innerText || '').trim(), href: e.getAttribute('href')}))"
    )
    print("NAVLINKS=" + json.dumps(links))

    results = []
    idx = 2
    for lk in links:
        text = lk["text"] or lk["href"]
        href = lk["href"]
        entry = {"tab": text, "href": href}
        try:
            # click the matching nav-link by href
            sel = f'.nav-link[href="{href}"]'
            page.click(sel)
            page.wait_for_load_state("networkidle")
            page.wait_for_timeout(1200)
            # capture main heading + main content text length
            heading = page.eval_on_selector("main", "el => { const h = el.querySelector('h1,h2'); return h ? h.innerText.trim() : ''; }") if page.query_selector("main") else ""
            main_txt = page.eval_on_selector("main", "el => el.innerText.trim().length") if page.query_selector("main") else 0
            url = page.url
            fname = f"{idx:02d}-{slug(text)}.png"
            page.screenshot(path=str(OUT / fname), full_page=True)
            entry.update({"ok": True, "url": url, "heading": heading, "main_text_len": main_txt, "screenshot": str(OUT / fname)})
        except Exception as e:
            fname = f"{idx:02d}-{slug(text)}-ERROR.png"
            try:
                page.screenshot(path=str(OUT / fname), full_page=True)
            except Exception:
                pass
            entry.update({"ok": False, "error": str(e), "screenshot": str(OUT / fname)})
        results.append(entry)
        print("RESULT=" + json.dumps(entry))
        idx += 1

    browser.close()

print("CONSOLE=" + json.dumps(console_msgs))
print("PAGEERRORS=" + json.dumps(page_errors))
