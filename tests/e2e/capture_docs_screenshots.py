"""Capture fresh ZetaZip v1.7.0 screenshots into docs/screenshots/ via Playwright."""

from __future__ import annotations

import subprocess
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DOCS_SHOT_DIR = PROJECT_ROOT / "docs" / "screenshots" / "v1.7.0"
PORT = 1441
BASE_URL = f"http://127.0.0.1:{PORT}"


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


def main() -> None:
    DOCS_SHOT_DIR.mkdir(parents=True, exist_ok=True)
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
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()

            page.goto(BASE_URL, wait_until="networkidle")
            page.get_by_test_id("browse-table").wait_for(state="visible", timeout=5000)

            # Switch to Light mode in Settings and capture Settings (shows v1.7.0 + ZetaZip icon + GPU card)
            page.get_by_test_id("sidebar-nav-settings").click()
            page.get_by_test_id("settings-view").wait_for(state="visible", timeout=3000)
            page.get_by_test_id("preview-theme-light").click()
            ver = page.get_by_test_id("settings-version-badge").inner_text().strip()
            assert ver == "v1.7.0", f"Expected v1.7.0 in Settings badge, got {ver}"
            page.mouse.move(720, 20)
            page.wait_for_timeout(250)
            page.screenshot(path=str(DOCS_SHOT_DIR / "06-settings-gpu-accel.png"))

            # 03 Browse
            page.get_by_test_id("sidebar-nav-browse").click()
            page.get_by_test_id("browse-table").wait_for(state="visible", timeout=3000)
            page.mouse.move(720, 20)
            page.wait_for_timeout(250)
            page.screenshot(path=str(DOCS_SHOT_DIR / "03-browse-dual-pane.png"))

            # 01 Create (via New archive toolbar button in Browse mode)
            page.get_by_test_id("toolbar-new-archive").click()
            page.get_by_test_id("create-view").wait_for(state="visible", timeout=3000)
            page.mouse.move(720, 20)
            page.wait_for_timeout(250)
            page.screenshot(path=str(DOCS_SHOT_DIR / "01-create-archive.png"))

            # 02 Extract
            page.get_by_test_id("sidebar-nav-extract").click()
            page.get_by_test_id("extract-view").wait_for(state="visible", timeout=3000)
            page.mouse.move(720, 20)
            page.wait_for_timeout(250)
            page.screenshot(path=str(DOCS_SHOT_DIR / "02-extract-archive.png"))

            # 07 Queue (load sample transfers so bars & controls are showcased cleanly)
            page.get_by_test_id("sidebar-nav-queue").click()
            page.get_by_test_id("queue-view").wait_for(state="visible", timeout=3000)
            sample_btn = page.get_by_test_id("queue-sample-btn")
            if sample_btn.count() == 0:
                sample_btn = page.get_by_role("button", name="Load sample queue").or_(
                    page.locator('[data-testid="queue-view"] [role="button"]', has_text="Load sample queue")
                )
            if sample_btn.count() > 0:
                sample_btn.first.click()
                page.wait_for_timeout(200)
            page.mouse.move(720, 20)
            page.wait_for_timeout(250)
            page.screenshot(path=str(DOCS_SHOT_DIR / "07-queue-transfers.png"))

            # 04 Tools Checksum (compute sample hashes) + 05 Tools Security
            page.get_by_test_id("sidebar-nav-tools").click()
            page.get_by_test_id("tools-view").wait_for(state="visible", timeout=3000)
            calc_btn = page.locator('[data-testid="tools-view"] [role="button"]', has_text="Compute Hash")
            if calc_btn.count() > 0:
                calc_btn.first.click()
                page.wait_for_timeout(250)
            page.mouse.move(720, 20)
            page.wait_for_timeout(250)
            page.screenshot(path=str(DOCS_SHOT_DIR / "04-tools-checksum.png"))

            sec_tab = page.locator('[data-testid="tools-tabs"] [role="tab"]').last
            sec_tab.click()
            page.mouse.move(720, 20)
            page.wait_for_timeout(250)
            page.screenshot(path=str(DOCS_SHOT_DIR / "05-tools-security.png"))
            ctx.close()

            # 08 Mini-Window (Light)
            mini_ctx = browser.new_context(viewport={"width": 840, "height": 520})
            mini_page = mini_ctx.new_page()
            mini_page.goto(f"{BASE_URL}/?mini=1&archive=C%3A%5Cdemo%5Cbrand-assets.zip", wait_until="networkidle")
            mini_page.get_by_test_id("mini-archive-window").wait_for(state="visible", timeout=3000)
            mini_page.evaluate("document.documentElement.dataset.theme = 'light'")
            mini_page.wait_for_timeout(300)
            mini_page.screenshot(path=str(DOCS_SHOT_DIR / "08-mini-window.png"))
            mini_ctx.close()

            # 09 Quick Compress Single (Light)
            qc_ctx = browser.new_context(viewport={"width": 640, "height": 480})
            qc_page = qc_ctx.new_page()
            qc_page.goto(f"{BASE_URL}/?quick=zip&path=C%3A%5Cdemo%5Cwordpress-site", wait_until="networkidle")
            qc_page.get_by_test_id("quick-compress-window").wait_for(state="visible", timeout=3000)
            qc_page.evaluate("document.documentElement.dataset.theme = 'light'")
            qc_page.wait_for_timeout(300)
            qc_page.screenshot(path=str(DOCS_SHOT_DIR / "09-quick-compress.png"))
            qc_ctx.close()

            # 10 Batch Quick Compress Multi (Light)
            bc_ctx = browser.new_context(viewport={"width": 640, "height": 500})
            bc_page = bc_ctx.new_page()
            bc_page.goto(
                f"{BASE_URL}/?quick=sevenZ&paths=C%3A%5Cdemo%5Cplugin-a%7CC%3A%5Cdemo%5Ctheme-b%7CC%3A%5Cdemo%5Cuploads",
                wait_until="networkidle",
            )
            bc_page.get_by_test_id("quick-compress-window").wait_for(state="visible", timeout=3000)
            bc_page.evaluate("document.documentElement.dataset.theme = 'light'")
            bc_page.wait_for_timeout(300)
            bc_page.screenshot(path=str(DOCS_SHOT_DIR / "10-batch-compress.png"))
            bc_ctx.close()

            # 11 Batch Extract (Light)
            be_ctx = browser.new_context(viewport={"width": 640, "height": 500})
            be_page = be_ctx.new_page()
            be_page.goto(
                f"{BASE_URL}/?batchExtract=smart&paths=C%3A%5Cdemo%5Cwordpress-backup.7z%7CC%3A%5Cdemo%5Cassets.zip",
                wait_until="networkidle",
            )
            be_page.get_by_test_id("batch-extract-window").wait_for(state="visible", timeout=3000)
            be_page.evaluate("document.documentElement.dataset.theme = 'light'")
            be_page.wait_for_timeout(300)
            be_page.screenshot(path=str(DOCS_SHOT_DIR / "11-batch-extract.png"))
            be_ctx.close()

            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main()
    print("DOCS SCREENSHOTS CAPTURED OK")
