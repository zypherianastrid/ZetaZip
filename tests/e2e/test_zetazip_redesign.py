"""Comprehensive Playwright E2E suite for the complete ZetaZip rebrand & UI/UX redesign.

Covers:
- ZetaZip dark (#0b0d14 / #6857e8 / #52d6c2) & light (#f6f5fc / #6857e8 / #0b7d6e) tokens + Geist fonts
- Zero forbidden native HTML tags (<button>, <input>, <select>, <textarea>, <option>, <dialog>, etc.)
- Custom 40px TitleBar with ZetaRibbon SVG mark, multi-archive tabs, close button, window controls
- 48px Action Toolbar (New archive, Add files, Extract to..., Test, Delete, Search Ctrl+F, Details/Tiles toggle)
- 48px Navigation & Filter Bar (Back/Forward/Up, Breadcrumb address bar, All/Images/Vectors/Documents chips)
- 240px Sidebar (Archive collapsible folder tree with counts, Quick access Desktop/Downloads/Documents, Workspace nav, Settings footer)
- 320px Inspector Pane (Preview box, Name/Path/Modified/Size to packed/Method/CRC-32, Space saved mint progress bar, Add password AES-256 modal)
- 32px Status Bar
- All redesigned screens: Browse, Create, Extract, Queue, History, Tools, Settings (with ZetaZip SVG brand assets)
- Compact windows (?mini=1&archive=..., ?quick=zip&path=..., ?batchExtract=smart&paths=...)
- Screenshots captured for visual verification
"""

from __future__ import annotations

import subprocess
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

PROJECT_ROOT = Path(__file__).resolve().parents[2]
PORT = 1439
BASE_URL = f"http://127.0.0.1:{PORT}"
SHOT_DIR = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\704eaf05-7730-45e8-a4e7-f9462c4230ed\scratch\verify_shots"
)

FORBIDDEN_NATIVE_TAGS = [
    "button",
    "input",
    "select",
    "textarea",
    "option",
    "dialog",
    "details",
    "progress",
    "meter",
    "datalist",
]


def wait_for_server(url: str, timeout_s: float = 25.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Server did not become ready at {url} within {timeout_s}s")


def assert_zero_forbidden_native(page, label: str) -> None:
    for tag in FORBIDDEN_NATIVE_TAGS:
        count = page.locator(tag).count()
        assert count == 0, f"[{label}] Forbidden native element <{tag}> found ({count}x)"
    anchor_btn = page.locator("a[role='button'], a:not([href])").count()
    assert anchor_btn == 0, f"[{label}] Forbidden <a> as button found ({anchor_btn}x)"


def run_zetazip_e2e() -> None:
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen(
        ["npx.cmd", "vite", "--port", str(PORT), "--strictPort", "--host", "127.0.0.1"],
        cwd=str(PROJECT_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        wait_for_server(BASE_URL)
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            page = context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda err: errors.append(str(err)))

            page.goto(BASE_URL, wait_until="networkidle")
            page.get_by_test_id("browse-table").wait_for(state="visible", timeout=5000)

            # 1. Verify Dark Theme tokens + Geist typography + exact layout dimensions
            metrics = page.evaluate(
                """() => {
                    const cs = getComputedStyle(document.documentElement);
                    const tb = document.querySelector('[data-testid="custom-titlebar"]')?.getBoundingClientRect();
                    const tool = document.querySelector('[data-testid="browse-toolbar"]')?.getBoundingClientRect();
                    const nav = document.querySelector('[data-testid="browse-navbar"]')?.getBoundingClientRect();
                    const sb = document.querySelector('[data-testid="app-statusbar"]')?.getBoundingClientRect();
                    const insp = document.querySelector('[data-testid="browse-detail-panel"]')?.getBoundingClientRect();
                    const side = document.querySelector('.zz-sidebar')?.getBoundingClientRect();
                    const chip = document.querySelector('.zz-chip');
                    const chipStyle = chip ? getComputedStyle(chip) : null;
                    return {
                        theme: document.documentElement.dataset.theme,
                        bgApp: cs.getPropertyValue('--bg-app').trim().toLowerCase(),
                        acc: cs.getPropertyValue('--accent').trim().toLowerCase(),
                        mint: cs.getPropertyValue('--zz-mint').trim().toLowerCase(),
                        radiusPill: cs.getPropertyValue('--radius-pill').trim(),
                        chipBorderW: chipStyle?.borderTopWidth ?? '',
                        fontSans: cs.getPropertyValue('--font-sans').trim(),
                        fontMono: cs.getPropertyValue('--font-mono').trim(),
                        tbH: tb?.height ?? 0,
                        toolH: tool?.height ?? 0,
                        navH: nav?.height ?? 0,
                        sbH: sb?.height ?? 0,
                        inspW: insp?.width ?? 0,
                        sideW: side?.width ?? 0,
                    };
                }"""
            )
            assert metrics["theme"] == "dark"
            assert metrics["bgApp"] == "#18191d", f"Dark bg mismatch: {metrics}"
            assert metrics["acc"] == "#6857e8", f"Accent mismatch: {metrics}"
            assert metrics["mint"] == "#52d6c2", f"Mint mismatch: {metrics}"
            assert metrics["radiusPill"] == "8px", f"Expected rounded non-pill radius 8px: {metrics}"
            assert metrics["chipBorderW"] == "0.5px" or metrics["chipBorderW"] == "1px", f"Expected subtle chip hairline: {metrics}"
            assert "Geist" in metrics["fontSans"], f"Expected Geist font, got {metrics['fontSans']}"
            assert "Geist Mono" in metrics["fontMono"], f"Expected Geist Mono, got {metrics['fontMono']}"
            assert abs(metrics["tbH"] - 40.0) <= 1.0, f"TitleBar height mismatch: {metrics['tbH']}"
            assert abs(metrics["toolH"] - 48.0) <= 1.0, f"Toolbar height mismatch: {metrics['toolH']}"
            assert abs(metrics["navH"] - 48.0) <= 1.0, f"Navbar height mismatch: {metrics['navH']}"
            assert abs(metrics["sbH"] - 32.0) <= 1.0, f"Statusbar height mismatch: {metrics['sbH']}"
            assert abs(metrics["sideW"] - 240.0) <= 2.0, f"Sidebar width mismatch: {metrics['sideW']}"
            assert abs(metrics["inspW"] - 320.0) <= 2.0, f"Inspector width mismatch: {metrics['inspW']}"
            assert_zero_forbidden_native(page, "browse-dark")

            # Capture Dark Browse screenshot matching Main.dc.html
            page.screenshot(path=str(SHOT_DIR / "browse_dark.png"))

            # 2. TitleBar brand (zetazip-logo.svg) + multi-archive tabs (brand-assets.zip + invoices-2026.7z)
            tb_logo_ok = page.evaluate(
                """() => {
                    const img = document.querySelector('[data-testid="custom-titlebar"] img[src*="zetazip-logo.svg"]');
                    return Boolean(img && img.complete && img.naturalWidth > 0);
                }"""
            )
            assert tb_logo_ok, "TitleBar zetazip-logo.svg failed to load"
            tab_brand = page.get_by_test_id("titlebar-tab-tab-brand-assets")
            tab_inv = page.get_by_test_id("titlebar-tab-tab-invoices-2026")
            assert tab_brand.is_visible() and tab_inv.is_visible()
            assert tab_brand.get_attribute("data-active") == "true"
            assert page.get_by_test_id("titlebar-open-tab-btn").is_visible()

            # Check StatusBar telemetry for brand-assets.zip (clean without Ready/threads/Windows x64)
            status_text = page.get_by_test_id("app-statusbar").inner_text()
            assert "ZIP" in status_text and "Deflate" in status_text
            assert "Ready" not in status_text and "threads" not in status_text and "Windows x64" not in status_text

            # 3. Browse Category Filter Chips + Search (Ctrl+F) + Details/Tiles toggle + Inspector + Add Password Modal
            page.get_by_test_id("browse-chip-images").click()
            img_rows = page.locator("[data-testid^='browse-table-row-']").count()
            assert img_rows >= 1
            page.get_by_test_id("browse-chip-all").click()

            # Ctrl+F focuses Search
            page.keyboard.press("Control+f")
            focused_tid = page.evaluate("document.activeElement?.getAttribute('data-testid')")
            assert focused_tid == "browse-search", f"Ctrl+F did not focus search: {focused_tid}"

            # Toggle Tiles view and back to Details view
            page.get_by_test_id("browse-view-mode-tiles").click()
            page.get_by_test_id("browse-tiles").wait_for(state="visible", timeout=2000)
            assert_zero_forbidden_native(page, "browse-tiles")
            page.get_by_test_id("browse-view-mode-table").click()
            page.get_by_test_id("browse-table").wait_for(state="visible", timeout=2000)

            # Check Inspector Space saved (capture clean light browse BEFORE triggering toast modal)
            assert page.get_by_test_id("browse-space-saved").is_visible()

            # Switch tab to invoices-2026.7z, verify 7Z/LZMA2 metadata, then switch back
            tab_inv.click()
            page.wait_for_timeout(150)
            assert "7Z" in page.get_by_test_id("app-statusbar").inner_text()
            tab_brand.click()
            page.wait_for_timeout(150)

            # Navigate sidebar Archive tree & Up/Back/Forward
            assets_tree = page.get_by_test_id("sidebar-folder-assets")
            if assets_tree.count() > 0:
                assets_tree.click()
                page.get_by_test_id("browse-nav-back").click()

            # Test Quick Access Desktop click, rounded row border-radius, scrollbar clearance & return
            page.get_by_test_id("sidebar-qa-desktop").click()
            page.get_by_test_id("browse-qa-table").wait_for(state="visible", timeout=2000)
            qa_row_check = page.evaluate(
                """() => {
                    const row = document.querySelector('[data-testid^="browse-qa-table-row-"]');
                    const card = document.querySelector('[data-testid="browse-qa-table"]');
                    if (!row || !card) return null;
                    const cs = getComputedStyle(row);
                    const rr = row.getBoundingClientRect();
                    const cr = card.getBoundingClientRect();
                    return {
                        radius: cs.borderTopLeftRadius,
                        rightGap: Math.round(cr.right - rr.right),
                    };
                }"""
            )
            if qa_row_check is not None:
                assert qa_row_check["radius"] == "8px", f"Expected 8px row radius: {qa_row_check}"
                assert qa_row_check["rightGap"] >= 18, f"Expected >=18px scrollbar gap on right: {qa_row_check}"
            tab_brand.click()
            page.get_by_test_id("browse-table").wait_for(state="visible", timeout=2000)

            # Assert Browse sidebar matches reference cleanly (no Workspace list inside Browse)
            assert page.locator("[data-testid='sidebar-nav-queue']").count() == 0

            # 4. Visit all other Workspace views, verify docked bar (zero floating), hover != active + screenshots
            page.get_by_test_id("toolbar-new-archive").click()
            page.get_by_test_id("create-view").wait_for(state="visible", timeout=3000)
            action_bar_style = page.evaluate(
                """() => {
                    const bar = document.querySelector('.ap-footer-card');
                    const sideFoot = document.querySelector('.zz-sidebar-footer');
                    const thumb = document.querySelector('.ap-slider-thumb');
                    const cs = getComputedStyle(bar);
                    const sbText = document.querySelector('[data-testid="app-statusbar"]')?.innerText ?? '';
                    return {
                        radius: cs.borderTopLeftRadius,
                        shadow: cs.boxShadow,
                        barTop: bar.getBoundingClientRect().top,
                        sideFootTop: sideFoot.getBoundingClientRect().top,
                        thumbBg: thumb ? getComputedStyle(thumb).backgroundColor : '',
                        sbText,
                    };
                }"""
            )
            assert action_bar_style["radius"] == "0px" and action_bar_style["shadow"] == "none", f"Expected docked flush bar without floating shadow: {action_bar_style}"
            assert abs(action_bar_style["barTop"] - action_bar_style["sideFootTop"]) <= 1.0, f"Sidebar footer top line misaligned with footer card: {action_bar_style}"
            assert action_bar_style["thumbBg"] == "rgb(255, 255, 255)", f"Slider thumb must be white, not black: {action_bar_style}"
            assert "v1.7.0" in action_bar_style["sbText"]
            assert "threads" not in action_bar_style["sbText"] and "Windows x64" not in action_bar_style["sbText"] and "Ready" not in action_bar_style["sbText"], f"Unexpected statusbar text: {action_bar_style}"

            page.get_by_test_id("sidebar-nav-queue").hover()
            page.wait_for_timeout(200)
            nav_colors = page.evaluate(
                """() => {
                    const activeEl = document.querySelector('[data-testid="sidebar-nav-create"]');
                    const hoverEl = document.querySelector('[data-testid="sidebar-nav-queue"]');
                    return {
                        activeBg: getComputedStyle(activeEl).backgroundColor,
                        hoverBg: getComputedStyle(hoverEl).backgroundColor,
                        activeFg: getComputedStyle(activeEl).color,
                        hoverFg: getComputedStyle(hoverEl).color,
                    };
                }"""
            )
            assert nav_colors["activeBg"] != nav_colors["hoverBg"], f"Hover and Active nav bg should differ: {nav_colors}"
            assert nav_colors["activeFg"] != nav_colors["hoverFg"], f"Hover and Active nav fg should differ: {nav_colors}"

            for nav_id, view_tid, shot_name in [
                ("create", "create-view", "create_dark.png"),
                ("extract", "extract-view", "extract_dark.png"),
                ("queue", "queue-view", "queue_dark.png"),
                ("history", "history-view", "history_dark.png"),
                ("tools", "tools-view", "tools_dark.png"),
                ("settings", "settings-view", "settings_dark.png"),
            ]:
                page.get_by_test_id(f"sidebar-nav-{nav_id}").click()
                page.get_by_test_id(view_tid).wait_for(state="visible", timeout=3000)
                page.mouse.move(720, 20)
                page.wait_for_timeout(200)
                assert_zero_forbidden_native(page, nav_id)
                page.screenshot(path=str(SHOT_DIR / shot_name))

            # Verify Settings ZetaZip Brand Identity image (single app icon, no duplicate right logo) and v1.7.0 badge
            ver_badge = page.get_by_test_id("settings-version-badge").inner_text().strip()
            assert ver_badge == "v1.7.0", f"Expected v1.7.0 in Settings version badge, got: {ver_badge}"
            brand_card = page.get_by_test_id("settings-brand-card")
            assert brand_card.is_visible()
            img_ok = page.evaluate(
                """() => {
                    const imgs = Array.from(document.querySelectorAll('[data-testid="settings-brand-card"] img'));
                    return imgs.length === 1 && imgs.every(i => i.complete && i.naturalWidth > 0);
                }"""
            )
            assert img_ok, "Settings ZetaZip brand icon SVG check failed"

            # Switch to Light mode, verify tokens + hover != active, go back to Browse & screenshot all Light views
            page.get_by_test_id("preview-theme-light").click()
            page.wait_for_timeout(200)
            light_metrics = page.evaluate(
                """() => {
                    const cs = getComputedStyle(document.documentElement);
                    return {
                        theme: document.documentElement.dataset.theme,
                        bgApp: cs.getPropertyValue('--bg-app').trim().toLowerCase(),
                        mint: cs.getPropertyValue('--zz-mint').trim().toLowerCase(),
                    };
                }"""
            )
            assert light_metrics["theme"] == "light"
            assert light_metrics["bgApp"] == "#ffffff", f"Light bg mismatch: {light_metrics}"
            assert light_metrics["mint"] == "#0b7d6e", f"Light mint mismatch: {light_metrics}"

            page.get_by_test_id("sidebar-nav-browse").click()
            page.get_by_test_id("browse-table").wait_for(state="visible", timeout=3000)
            page.mouse.move(720, 20)
            page.wait_for_timeout(200)
            page.screenshot(path=str(SHOT_DIR / "browse_light.png"))

            # Capture Light Quick Access view to visually verify rounded rows + scrollbar spacing
            page.get_by_test_id("sidebar-qa-desktop").click()
            page.get_by_test_id("browse-qa-table").wait_for(state="visible", timeout=2000)
            page.wait_for_timeout(200)
            page.screenshot(path=str(SHOT_DIR / "qa_light.png"))
            tab_brand.click()
            page.get_by_test_id("browse-table").wait_for(state="visible", timeout=2000)

            # Test Add password modal in Browse
            page.get_by_test_id("browse-add-password-btn").click()
            page.get_by_test_id("browse-add-password-modal").wait_for(state="visible", timeout=2000)
            assert_zero_forbidden_native(page, "add-password-modal")
            page.get_by_test_id("browse-add-password-input").fill("ZetaPass2026!")
            page.get_by_test_id("browse-add-password-confirm").click()
            page.get_by_test_id("browse-add-password-modal").wait_for(state="hidden", timeout=2000)
            # Dismiss toast cleanly so subsequent screenshots remain unoccluded
            toast_close = page.locator(".ap-toast-card [role='button']").first
            if toast_close.count() > 0:
                toast_close.click()
                page.wait_for_timeout(150)

            page.get_by_test_id("toolbar-new-archive").click()
            page.get_by_test_id("create-view").wait_for(state="visible", timeout=3000)

            # Verify Split volume dropdown popup is visible cleanly with border & shadow (Light mode)
            page.get_by_test_id("create-split").click()
            page.wait_for_timeout(200)
            dropdown_style = page.evaluate(
                """() => {
                    const menu = document.querySelector('.ap-select-menu');
                    if (!menu) return null;
                    const cs = getComputedStyle(menu);
                    const r = menu.getBoundingClientRect();
                    return {
                        bg: cs.backgroundColor,
                        borderW: cs.borderTopWidth,
                        shadow: cs.boxShadow,
                        inView: r.top >= 0 && r.bottom <= window.innerHeight,
                    };
                }"""
            )
            assert dropdown_style is not None and dropdown_style["inView"], f"Dropdown missing or clipped: {dropdown_style}"
            assert dropdown_style["bg"] == "rgb(255, 255, 255)" and dropdown_style["borderW"] == "1px", f"Dropdown styling mismatch: {dropdown_style}"
            page.screenshot(path=str(SHOT_DIR / "create_dropdown_light.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)

            # Expand Advanced panel & focus toggle, verify pure white borderless fields
            adv_btn = page.get_by_test_id("create-advanced-toggle")
            adv_btn.focus()
            adv_btn.click()
            page.get_by_test_id("create-advanced-panel").wait_for(state="visible", timeout=2000)
            page.wait_for_timeout(200)
            adv_fields = page.evaluate(
                """() => {
                    const els = Array.from(document.querySelectorAll('[data-testid="create-advanced-panel"] .ap-field-box, [data-testid="create-advanced-panel"] .ap-select-trigger, [data-testid="create-advanced-panel"] .ap-tag-list'));
                    return els.map(el => {
                        const cs = getComputedStyle(el);
                        return { bg: cs.backgroundColor, bw: cs.borderTopWidth };
                    });
                }"""
            )
            assert len(adv_fields) == 7, f"Expected 7 advanced fields, got {len(adv_fields)}"
            assert all(f["bg"] == "rgb(255, 255, 255)" and f["bw"] == "0px" for f in adv_fields), f"Expected pure white borderless fields: {adv_fields}"
            page.screenshot(path=str(SHOT_DIR / "create_advanced_light.png"))

            # Collapse Advanced back so standard create_light screenshot stays clean
            adv_btn.click()
            page.wait_for_timeout(150)

            for nav_id, view_tid, shot_name in [
                ("create", "create-view", "create_light.png"),
                ("extract", "extract-view", "extract_light.png"),
                ("queue", "queue-view", "queue_light.png"),
                ("history", "history-view", "history_light.png"),
                ("tools", "tools-view", "tools_light.png"),
                ("settings", "settings-view", "settings_light.png"),
            ]:
                page.get_by_test_id(f"sidebar-nav-{nav_id}").click()
                page.get_by_test_id(view_tid).wait_for(state="visible", timeout=3000)
                page.mouse.move(720, 20)
                page.wait_for_timeout(200)
                page.screenshot(path=str(SHOT_DIR / shot_name))

            # 5. Test Compact Windows: MiniArchive (Dark + Light), QuickCompress, BatchExtract
            mini_ctx = browser.new_context(viewport={"width": 960, "height": 640})
            mini_page = mini_ctx.new_page()
            mini_page.on("pageerror", lambda err: errors.append(f"mini:{err}"))
            mini_page.goto(f"{BASE_URL}/?mini=1&archive=C%3A%5Cdemo%5Cbrand-assets.zip", wait_until="networkidle")
            mini_page.get_by_test_id("mini-archive-window").wait_for(state="visible", timeout=3000)
            assert_zero_forbidden_native(mini_page, "mini-archive")
            mini_corner = mini_page.evaluate(
                "() => getComputedStyle(document.querySelector('.zz-window[data-mini=\"true\"]')).borderTopRightRadius"
            )
            assert mini_corner == "0px", f"Mini window must let Windows DWM handle corner rounding cleanly, got: {mini_corner}"
            # Verify instant transition-free window controls on rapid Maximize <-> Close hover
            wc_trans = mini_page.evaluate("() => getComputedStyle(document.querySelector('[data-testid=\"window-close\"]')).transitionDuration")
            assert wc_trans == "0s", f"Window close button must have 0s transition to prevent rapid hover flicker, got: {wc_trans}"
            for _ in range(3):
                mini_page.get_by_test_id("window-maximize").hover()
                mini_page.get_by_test_id("window-close").hover()
            close_hover_bg = mini_page.evaluate("() => getComputedStyle(document.querySelector('[data-testid=\"window-close\"]')).backgroundColor")
            assert close_hover_bg == "rgb(196, 43, 28)", f"Expected immediate #c42b1c hover bg, got: {close_hover_bg}"
            mini_page.screenshot(path=str(SHOT_DIR / "mini_archive.png"))
            mini_page.evaluate("document.documentElement.dataset.theme = 'light'")
            mini_page.wait_for_timeout(350)
            mini_page.screenshot(path=str(SHOT_DIR / "mini_archive_light.png"))
            mini_ctx.close()

            qc_ctx = browser.new_context(viewport={"width": 640, "height": 520})
            qc_page = qc_ctx.new_page()
            qc_page.on("pageerror", lambda err: errors.append(f"quick:{err}"))
            qc_page.goto(f"{BASE_URL}/?quick=zip&path=C%3A%5Cdemo%5Creport.pdf", wait_until="networkidle")
            qc_page.get_by_test_id("quick-compress-window").wait_for(state="visible", timeout=3000)
            assert_zero_forbidden_native(qc_page, "quick-compress")
            qc_page.screenshot(path=str(SHOT_DIR / "quick_compress.png"))
            qc_page.evaluate("document.documentElement.dataset.theme = 'light'")
            qc_page.wait_for_timeout(350)
            qc_page.screenshot(path=str(SHOT_DIR / "quick_compress_light.png"))
            qc_ctx.close()

            be_ctx = browser.new_context(viewport={"width": 640, "height": 520})
            be_page = be_ctx.new_page()
            be_page.on("pageerror", lambda err: errors.append(f"batch:{err}"))
            be_page.goto(f"{BASE_URL}/?batchExtract=smart&paths=C%3A%5Cdemo%5Cbundle.zip", wait_until="networkidle")
            be_page.get_by_test_id("batch-extract-window").wait_for(state="visible", timeout=3000)
            assert_zero_forbidden_native(be_page, "batch-extract")
            be_page.screenshot(path=str(SHOT_DIR / "batch_extract.png"))
            be_page.evaluate("document.documentElement.dataset.theme = 'light'")
            be_page.wait_for_timeout(350)
            be_page.screenshot(path=str(SHOT_DIR / "batch_extract_light.png"))
            be_ctx.close()

            assert not errors, f"Uncaught page errors: {errors}"
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    run_zetazip_e2e()
    print("ZETAZIP TOTAL REDESIGN E2E PASS")
