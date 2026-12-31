<p align="center">
  <img src="public/zetazip-icon.svg" width="96" height="96" alt="ZetaZip Logo" />
</p>

<h1 align="center">ZetaZip</h1>

<p align="center">
  <strong>Modern, High-Performance, Security-First Archive Manager for Windows x64</strong><br/>
  Built with <strong>Tauri v2 · Rust · React · TypeScript · Custom Design System</strong>
</p>

<p align="center">
  <strong>English</strong> | <a href="README.id.md">Bahasa Indonesia</a>
</p>

<p align="center">
  <a href="https://github.com/zypherianastrid/ZetaZip/releases/latest">
    <img src="docs/badges/release-v1.9.1-en.svg" alt="Download Windows x64 Setup v1.9.1" />
  </a>
  <img src="docs/badges/tauri-v2.svg" alt="Tauri v2" />
  <img src="docs/badges/rust-core.svg" alt="Rust Core" />
  <img src="docs/badges/gpu-hybrid.svg" alt="GPU Hybrid" />
</p>

---

## Overview

**ZetaZip** is a fast, native desktop archive manager designed for Windows x64. All archive I/O, compression, decompression, cryptography, checksums, and GPU acceleration run in a native Rust core while keeping the React UI responsive and decoupled via Tauri IPC.

### What's New in v1.9.1

- **Security & QA Bug-Fix Sweep (13 Fixes Verified with Rust + Playwright + `nexus-windows`)**:
  - Removed hardcoded Cascade Vault default password (`vaultPassword` now starts empty and locks controls until provided).
  - Kept the **`WORKSPACE`** navigation section always visible in `Browse` mode so all tools/views remain directly reachable on startup.
  - Fixed responsive `CreateView` footer wrapping at minimum window size (`960×640`), spaced format segmented tabs (`7z`, `ZIP`, `RAR`, `ZST`, `ISO`), disabled `Start compression` / `Extract to…` when empty, and disabled `Encrypt file names` without a password.
  - Fixed WCAG AA (`>= 4.5:1`) contrast across **`Blue`**, **`Mint/Emerald`**, and dark **`Violet`** presets (including `system` light media rules).
  - Localized remaining Indonesian UI labels, `Tools` tabs/toasts, `History` buttons, and shared primitive `aria-label`s in English mode; removed placeholder fake `D:\Arsip\...` default values; clarified `INVALID_PATH` error text for missing files.
  - Filtered hidden/system OS items & NTFS junctions in `list_local_directory` (`C:\` Explorer), enabled `Up` navigation to `This PC` at drive roots, removed duplicate `C:\` heading, fixed nested dropzone button semantics, and added **`?quick=iso`** Quick Compress routing.

### Previously in v1.9.0

- **Progressive In-Place Archive Deletion During Extraction (HatchZip-style)**:
  - Enabled by default for user-initiated full extractions to minimize peak disk usage, and toggleable in **Settings → Confirmation Behavior** (`Delete archive progressively while extracting (save disk space)`) or directly inside the **Extract** view.
  - **Reverse tail truncation** (`set_len` + batched `sync_data`) for indexed formats (**`ZIP`**, multi-block **`7z`**): extracts entries/blocks from highest byte offset downward and truncates completed suffixes on NTFS, FAT32, and exFAT.
  - **Forward NTFS sparse hole punching** (`FSCTL_SET_SPARSE` + `FSCTL_SET_ZERO_DATA`) for streaming formats (**`TAR`**, **`TAR.GZ`**, **`TAR.BZ2`**, **`TAR.XZ`**, **`TAR.ZST`**, **`GZ`**, **`BZ2`**, **`XZ`**, **`ZST`**, **`LZ4`**), freeing 64 KiB-aligned ranges behind the live read cursor with a 512 KiB safety cushion.
  - Drops all reader handles before final deletion, preserves unextracted bytes on failure/cancellation, degrades gracefully on read-only files or non-sparse volumes, and stays automatically disabled for partial entry extraction (`selectedEntries`) and internal operations (`repair`, `convert`, `merge`, `encrypt`).
- **Redesigned Quick Compress & Batch Compress Windows**:
  - Compact single & sequential batch compression views with grouped cards, metadata strip, `CompressDoneBadge` status indicator, trimmed output filenames (fixing trailing spaces before extension), and balanced Light & Dark layouts (`640×380` single / `660×520` batch).

### Previously in v1.8.0

- **Built-in File Explorer (`This PC`) & Mounted Disk List**:
  - Top bar **`+`** button now opens the in-app **This PC** explorer showing Quick Access folders and all mounted Windows drives with live capacity bars, plus full disk enumeration in the left sidebar.
  - **Double-click** any supported archive to open it directly inside ZetaZip with zero extra clicks.
- **Custom Right-Click Context Menu (14 Writable Formats)**:
  - Full in-app right-click context menu with distinct per-format icons inside the **Compress to** submenu supporting **`ZIP`**, **`7z`**, **`RAR5`**, **`ISO`**, **`TAR`**, **`TAR.GZ`**, **`TAR.BZ2`**, **`TAR.XZ`**, **`TAR.ZST`**, **`GZ`**, **`BZ2`**, **`XZ`**, **`ZST`**, and **`LZ4`**, plus **Extract here**, **Extract to…**, **Test**, **Repair**, **Compute Checksum (SHA-256)**, **Reveal in Explorer**, and **Copy path**.
- **Archive Repair Engine (`repair_archive`)**:
  - Non-destructive repair (`<name>.repaired.<ext>`) accessible directly from the **Mini Window** (`Repair` button) and context menu.
  - Supports standard ZIP rebuilds, **deep `PK\x03\x04` local-header scanning** (recovers truncated ZIPs, missing EOCD/Central Directory, and prepended/trailing garbage bytes while blocking Zip Slip), TAR stream salvage, and extract-and-repack recovery for other formats.
- **Auto Update via GitHub Releases**:
  - Check for updates directly in **Settings → Auto Update & Release Verification** (with optional silent startup check) and launch signed Windows `.exe` installers from GitHub Releases.
- **UI Redesign Polish & Accessibility**:
  - Full **WCAG AA+/AAA** active-state contrast across Light, Dark, and **System-Light** modes (`6.9:1`–`8.9:1`) for all accent presets (`Violet`, `Auto`, `Blue`, `Mint`, `Amber`, `Rose`) and crisp `Ctrl ,` keycaps.
  - Full-height file tables with exact `0px` header/cell alignment, click-empty-space selection clearing, clean bottom-bar-free layout, unclipped compression slider thumb (`z-index: 3`), vector empty illustrations for Queue & History, and streamlined Mini Window (removed `Ctrl+Enter` badge, `Full Window` button, and initial purple selection; renamed `Test archive` → `Test`).

### Key Highlights (v1.7.0)

- **Anti-Stuck Mixed Small + Large File Engine Overhaul (v1.7.0)**:
  - **7z LZMA2 Multi-Core Chunking & Bounded Solid Parallel Extraction**: Fixed single-thread `16 MiB` LZMA2 chunk stalls on `Balanced` preset (`8.29x` faster on `7z LZMA2 16 MiB`: **859.7 ms** vs **7131.3 ms**), routed precompressed & incompressible large assets straight to `Store`/`COPY`, and enabled parallel `BlockDecoder` extraction for multi-block solid `.7z` archives (**`5.72x` faster create** and **`3.48x` faster extract** on 5,056 WordPress `.php`/`.js`/`.css` + 24 MiB mixed archives).
  - **Zero OpenCL Per-File Stall & Small-File Shard Batching (ZIP / TAR / RAR5)**: Removed per-file OpenCL C99 JIT compilation during compression pre-screening, switched ZIP small-file packing to completion-order shard merging without `BTreeMap` head-of-line stalls, single-pass RAM reads (`<= 4 MiB`) on native RAR5 creation, `FastExtractFile::commit_with_mtime` (eliminating closed-handle Windows Defender re-open contention), cached traversal validation (`resolve_safe_destination_cached`), and raised default `SecurityLimits.max_entries` to **500,000**.
- **Complete ZetaZip Rebrand & Soft Neutral UI Redesign (v1.7.0)**:
  - **Signature ZetaZip Aesthetic**: Clean Soft Neutral Light (`#FFFFFF` / `#F5F6F8`) & balanced Dark (`#18191D`) themes paired with **ZetaZip Violet** (`#6857E8`) CTAs, **ZetaZip Mint** (`#52D6C2` / `#0B7D6E`) space-savings meters, offline **Geist** & **Geist Mono** typography, docked flush footers, pure white borderless inputs, custom ZetaZip logo/icon branding, and consistent hover/active states (`ZETAZIP TOTAL REDESIGN E2E PASS`).
- **One-Click Mini Window & Explorer Batch Operations**:
  - **Instant WinRAR-Style Mini-Window**: Double-clicking archives or choosing **Extract Here** / **Extract Smart** opens the compact quick-browse & extraction window immediately with zero white flash.
  - **Batch Quick Compress & Batch Extract**: Windows 11 `IExplorerCommand` shell extension (`zetazip_shell.dll`, `MultiSelectModel=Player`) supporting multi-select `Compress each to .zip / .7z / .rar / .tar.zst` and `Batch Extract` sequentially without freezing Windows DWM.
- **Native `.rar` (RAR5) Creation Without WinRAR & Full `.iso` Support**:
  - **Built-in RAR5 Writer & Reader**: Create `.rar` (RAR5 Store with CRC32 & Unix timestamps) natively in pure Rust **without `Rar.exe`**, plus RAR4/RAR5 browsing, integrity testing, preview, and extraction.
  - **ISO 9660 + Joliet (UTF-16BE)** & **ASAR**: Pure-Rust `.iso` creation/conversion/extraction and Electron `.asar` inspection/extraction.
- **Multi-Engine Throughput & Layered Security**:
  - **`zlib-rs` SIMD** (`AVX2`, `SSE4.2`, `PCLMULQDQ` CRC32), `zstdmt` multi-threaded Zstd, `sevenz-rust2` (`LZMA2`, `ARM64 0x0A`, `BCJ/BCJ2`, `PPMd`, `BZip2`, `Brotli`, `LZ4`, AES-256), PKZIP `.z01` & `.001` split volumes, **NVIDIA CUDA / OpenCL / nvCOMP** hybrid acceleration, Zip-Slip + symlink blocking, `BombGuard`, **AES-256-GCM + Argon2id**, **Ed25519 `.zzsig` signing**, Cascade Vault (`.zzvault`), and **Zone.Identifier** propagation.

---

## Screenshots

<table>
  <tr>
    <td align="center"><strong>Archive Browser &amp; Inspector (v1.9.0)</strong></td>
    <td align="center"><strong>Built-in This PC Explorer &amp; Disks (v1.9.0)</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.9.0/03-browse-archive.png" alt="Browse Archive" width="100%"/></td>
    <td><img src="docs/screenshots/v1.9.0/04-this-pc-explorer.png" alt="This PC Explorer" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Context Menu &amp; 14 Format Icons (v1.9.0)</strong></td>
    <td align="center"><strong>Mini Window with Test &amp; Repair (v1.9.0)</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.9.0/05-context-menu-compress.png" alt="Context Menu Compress Submenu" width="100%"/></td>
    <td><img src="docs/screenshots/v1.9.0/09-mini-window-repair.png" alt="Mini Window Repair" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Create Archive (Unclipped Slider &amp; Clean Shell)</strong></td>
    <td align="center"><strong>Extract Archive &amp; Progressive Delete (v1.9.0)</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.9.0/01-create-archive.png" alt="Create Archive" width="100%"/></td>
    <td><img src="docs/screenshots/v1.9.0/02-extract-archive.png" alt="Extract Archive with Progressive Delete" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Settings v1.9.0 &amp; Version Badge</strong></td>
    <td align="center"><strong>Progressive Delete Toggle (Default ON)</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.9.0/06-settings-v190.png" alt="Settings v1.9.0" width="100%"/></td>
    <td><img src="docs/screenshots/v1.9.0/06b-settings-progressive-delete.png" alt="Settings Progressive Delete" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Redesigned Quick Compress (v1.9.0)</strong></td>
    <td align="center"><strong>Redesigned Batch Compress (v1.9.0)</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.9.0/11-quick-compress.png" alt="Quick Compress v1.9.0" width="100%"/></td>
    <td><img src="docs/screenshots/v1.9.0/12-batch-compress.png" alt="Batch Compress v1.9.0" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Queue Empty Illustration</strong></td>
    <td align="center"><strong>History Floating Card &amp; Illustration</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.9.0/07-queue-empty.png" alt="Queue Empty" width="100%"/></td>
    <td><img src="docs/screenshots/v1.9.0/08-history-empty.png" alt="History Empty" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Auto Update &amp; Release Verification</strong></td>
    <td align="center"><strong>Checksums &amp; Multi-Algorithm Hasher</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.9.0/06c-settings-autoupdate.png" alt="Settings Auto Update" width="100%"/></td>
    <td><img src="docs/screenshots/v1.9.0/10-tools-checksum.png" alt="Checksums and Tools" width="100%"/></td>
  </tr>
</table>

---

## Supported Archive Formats

| Format | Browse &amp; Preview | Extract &amp; Test | Create | Convert / Edit | Notes |
|---|:---:|:---:|:---:|:---:|---|
| **`.zip` / `.z01`** | Yes | Yes | Yes | Yes | Parallel SIMD (`zlib-rs` / Zstd / Bzip2 / Store), AES-256, Smart Auto-Store, PKZIP `.z01`+`.zip` split |
| **`.7z` / `.7zip`** | Yes | Yes | Yes | Convert | `sevenz-rust2` MT LZMA2, ARM64 `0x0A`/BCJ/PPMd/Brotli, Parallel Solid `BlockDecoder`, AES-256, `.001` split |
| **`.rar` / `.r00` / `.partN.rar`** | Yes | Yes | **Native RAR5** | — | **Always uses built-in native RAR5 creation without WinRAR**, RAR4/5 &amp; `.rar.001` split |
| **`.iso`** | Yes | Yes | Yes | Convert target | Pure-Rust ISO 9660 + Joliet (UTF-16BE) reader &amp; writer |
| **`.tar`, `.tar.gz`, `.tar.bz2`, `.tar.xz`, `.tar.zst`** | Yes | Yes | Yes | Yes | Multi-thread `zstdmt` + `zlib-rs` SIMD |
| **`.gz`, `.bz2`, `.xz`, `.zst`, `.lz4`** | Yes | Yes | Yes | — | Single-stream codecs + `.001` split &amp; magic-byte inference |
| **`.asar`** | Yes | Yes | — | — | Electron ASAR inspection, integrity check &amp; extraction |

---

## Engine Performance Benchmarks (Before vs After)

Measured in Release mode (`opt-level = 3`, `lto = "fat"`, `codegen-units = 1`) via [`perf_bench.rs`](src-tauri/examples/perf_bench.rs) on Windows x64 (8 Logical CPUs). Full before/after breakdown in [`BENCHMARK_ZETAZIP_BEFORE_AFTER.md`](BENCHMARK_ZETAZIP_BEFORE_AFTER.md) and [`PERFORMANCE_REPORT.md`](PERFORMANCE_REPORT.md).

| Workload | Before (Create) | ZetaZip v1.7.0 (Create) | Speedup | Before (Extract) | ZetaZip v1.7.0 (Extract) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| **ZIP Deflate 32 MiB** *(Baseline -> v1.7.0)* | 472.0 ms *(67.8 MB/s)* | **180.7 ms *(177.1 MB/s)*** | **2.61x** | 82.2 ms *(389.1 MB/s)* | **42.6 ms *(752.0 MB/s)*** | **1.93x** |
| **ZIP Mixed 48 MiB (Smart Auto-Store)** *(Baseline -> v1.7.0)* | 1450.2 ms *(33.1 MB/s)* | **103.1 ms *(465.4 MB/s)*** | **14.07x** | 89.4 ms *(537.0 MB/s)* | **45.9 ms *(1045.5 MB/s)*** | **1.95x** |
| **TAR.ZST Auto 32 MiB** *(Baseline -> v1.7.0)* | 515.4 ms *(62.1 MB/s)* | **130.8 ms *(244.6 MB/s)*** | **3.94x** | 58.7 ms *(545.5 MB/s)* | **42.9 ms *(746.6 MB/s)*** | **1.37x** |
| **7z LZMA2 16 MiB** *(Pre-MT Fix -> v1.7.0)* | 7131.3 ms *(2.2 MB/s)* | **859.7 ms *(18.6 MB/s)*** | **8.29x** | 164.2 ms *(97.5 MB/s)* | **66.3 ms *(241.3 MB/s)*** | **2.48x** |
| **ZIP 2,000 Small Files** *(Baseline -> v1.7.0)* | 547.5 ms | **334.3 ms** | **1.64x** | 3174.3 ms | **674.3 ms** | **4.71x** |
| **ZIP Mixed 5,056 WP Files + 24 MiB** | 269.3 ms | **245.9 ms** | **1.10x** | 1891.5 ms | **1587.0 ms** | **1.19x** |
| **7z Solid Mixed 5,056 WP Files + 24 MiB** | 5384.1 ms | **941.0 ms** | **5.72x** | 4163.0 ms | **1198.0 ms** | **3.48x** |
| **TAR.ZST Mixed 5,056 WP Files + 24 MiB** | 257.6 ms | **254.3 ms** | **1.01x** | 2181.0 ms | **1786.9 ms** | **1.22x** |
| **7-Algorithm Checksum 32 MiB** *(Baseline -> v1.7.0)* | 418.2 ms *(76.5 MB/s)* | **290.0 ms *(110.4 MB/s)*** | **1.44x** | — | — | — |

---

## Installation (Windows 64-bit)

Download the latest packaged 64-bit NSIS installer (with custom **ZetaZip** branding & automatic Windows 11 Explorer context menu registration) from [**GitHub Releases (`v1.9.1`)**](https://github.com/zypherianastrid/ZetaZip/releases/tag/v1.9.1):

- **`ZetaZip_1.9.1_x64-setup.exe`** (`Windows 10 / 11 x86_64`)

> Optional GPU Codec Note: CUDA Driver &amp; OpenCL hardware detection, GPU entropy pre-screening/benchmarking, and VRAM budgeting work out of the box when compatible GPU drivers are installed. Full GPU lossless LZ4/Zstd/Deflate stream compression activates automatically if NVIDIA's redistributable `nvcomp64*.dll` is placed beside `zetazip.exe` or in `%CUDA_PATH%\bin`; otherwise ZetaZip seamlessly runs its `zlib-rs` AVX2 SIMD + `zstdmt` CPU fallback.

---

## Build From Source

### Prerequisites
- **Node.js 20+** &amp; npm
- **Rust toolchain (stable MSVC)** &amp; Windows 10/11 WebView2
- **Tauri CLI v2** (`@tauri-apps/cli`)

### Commands

```powershell
# 1. Install frontend dependencies
npm install

# 2. Build Windows 11 Explorer shell extension DLL
cd src-tauri\shell-ext
cargo build --release
cd ..\..

# 3. Run Rust backend tests (125 tests)
cd src-tauri
cargo test --lib
cd ..

# 4. Typecheck & build frontend bundle
npm run build

# 5. Build Windows x64 NSIS Installer
npx tauri build --bundles nsis
```
