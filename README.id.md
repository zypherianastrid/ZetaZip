<p align="center">
  <img src="public/zetazip-icon.svg" width="96" height="96" alt="Logo ZetaZip" />
</p>

<h1 align="center">ZetaZip</h1>

<p align="center">
  <strong>Aplikasi Manajer Arsip Modern, Berkecepatan Tinggi, &amp; Mengutamakan Keamanan untuk Windows x64</strong><br/>
  Dibangun dengan <strong>Tauri v2 · Rust · React · TypeScript · Custom Design System</strong>
</p>

<p align="center">
  <a href="README.md">English</a> | <strong>Bahasa Indonesia</strong>
</p>

<p align="center">
  <a href="https://github.com/zypherianastrid/ZetaZip/releases/latest">
    <img src="docs/badges/release-v1.7.0-id.svg" alt="Unduh Installer Windows x64 v1.7.0" />
  </a>
  <img src="docs/badges/tauri-v2.svg" alt="Tauri v2" />
  <img src="docs/badges/rust-engine-id.svg" alt="Rust Core" />
  <img src="docs/badges/gpu-hybrid.svg" alt="GPU Hybrid" />
</p>

---

## Ringkasan

**ZetaZip** adalah software pengelola arsip desktop untuk Windows x64 yang dirancang untuk kecepatan tinggi dan UI tetap responsif saat menangani arsip berukuran besar maupun folder dengan puluhan ribu file kecil. Seluruh proses I/O file, kompresi, ekstraksi, kriptografi, checksum, serta komputasi GPU berjalan di backend native Rust, sedangkan antarmuka React + TypeScript berkomunikasi secara asinkron melalui Tauri IPC.

### Fitur Utama (v1.7.0)

- **Perbaikan Anti-Stuck & Optimasi Campuran File Besar + Ribuan File Kecil (v1.7.0)**:
  - **Chunking Multi-Core 7z LZMA2 & Ekstraksi Paralel Solid Multi-Blok**: Mengatasi bottleneck `16 MiB` single-thread pada preset `Balanced` (`8.29x` lebih cepat pada `7z LZMA2 16 MiB`: **859.7 ms** vs **7131.3 ms**), otomatis menyalurkan aset precompressed/incompressible ke `Store`/`COPY`, serta mengaktifkan `BlockDecoder` paralel untuk blok solid `.7z` (**`5.72x` lebih cepat compress** dan **`3.48x` lebih cepat extract** pada 5.056 file WordPress `.php`/`.js`/`.css` + 24 MiB file besar).
  - **Tanpa Stall OpenCL Per-File & Shard Batching (ZIP / TAR / RAR5)**: Menghilangkan kompilasi ulang kernel OpenCL per file saat pre-screening, menggabung shard file kecil ZIP berdasarkan urutan selesai tanpa bottleneck antrean `BTreeMap`, single-pass RAM read (`<= 4 MiB`) di RAR5 writer native, `FastExtractFile::commit_with_mtime` untuk mengurangi kunci ulang Windows Defender, cache verifikasi direktori (`resolve_safe_destination_cached`), serta menaikkan batas `SecurityLimits.max_entries` menjadi **500.000**.
- **Rebrand Total ZetaZip & Redesign UI Soft Neutral Light/Dark (v1.7.0)**:
  - **Estetika Khas ZetaZip**: Tema **Light Soft Neutral** (`#FFFFFF` / `#F5F6F8`) & **Dark** (`#18191D`) dengan aksen **ZetaZip Violet** (`#6857E8`), meter hemat ruang **ZetaZip Mint** (`#52D6C2` / `#0B7D6E`), tipografi lokal **Geist** & **Geist Mono**, footer rata tanpa shadow mengambang, field input putih bersih tanpa border, ikon/logo baru ZetaZip, serta konsistensi active/hover state (`ZETAZIP TOTAL REDESIGN E2E PASS`).
- **Mini-Window Ekstraksi Cepat & Batch Klik-Kanan Explorer**:
  - **Mini-Window Instan Tanpa Kedipan**: Klik ganda berkas `.zip`, `.rar`, `.7z`, `.iso`, atau arsip multi-part langsung menampilkan jendela ringkas dengan ekstraksi instan di folder sebelah arsip.
  - **Batch Quick Compress & Batch Extract**: Ekstensi shell Windows 11 (`zetazip_shell.dll`, `MultiSelectModel=Player`) mendukung kompresi terpisah per item maupun ekstraksi batch secara sekuensial tanpa membuat Windows macet.
- **Buat `.rar` (RAR5) Native Tanpa WinRAR & Dukungan Penuh `.iso`**:
  - **Penulis & Pembaca RAR5 Bawaan**: Membuat berkas `.rar` (RAR5 Store + CRC32 + stempel waktu Unix) secara native di Rust **tanpa WinRAR (`Rar.exe`)**, plus jelajah, pratinjau, uji integritas, dan ekstraksi RAR4/RAR5.
  - **ISO 9660 + Joliet (UTF-16BE)** & **ASAR**: Pembaca/penulis `.iso` native di Rust dan inspeksi/ekstraksi `.asar`.
- **Arsitektur Multi-Codec & Keamanan Berlapis**:
  - **`zlib-rs` SIMD** (`AVX2`, `SSE4.2`, `PCLMULQDQ` CRC32), `zstdmt`, `sevenz-rust2` (`LZMA2`, ARM64 `0x0A`/BCJ/BCJ2/PPMd/Brotli/LZ4), split volume `.z01`/`.001`, **Hybrid CPU + GPU (CUDA / OpenCL / nvCOMP)**, proteksi Zip-Slip + pemblokiran symlink, `BombGuard`, **AES-256-GCM + Argon2id**, **tanda tangan Ed25519 `.zzsig`**, Cascade Vault (`.zzvault`), serta **Mark-of-the-Web (`Zone.Identifier`)**.

---

## Tangkapan Layar

<table>
  <tr>
    <td align="center"><strong>Buat Arsip (Soft Neutral UI &amp; RAR5 Native)</strong></td>
    <td align="center"><strong>Ekstrak Arsip &amp; Ekstrak Cerdas</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.7.0/01-create-archive.png" alt="Buat Arsip" width="100%"/></td>
    <td><img src="docs/screenshots/v1.7.0/02-extract-archive.png" alt="Ekstrak Arsip" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Mini-Window Ekstraksi Cepat</strong></td>
    <td align="center"><strong>Quick Compress dari Klik-Kanan Folder</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.7.0/08-mini-window.png" alt="Mini Window" width="100%"/></td>
    <td><img src="docs/screenshots/v1.7.0/09-quick-compress.png" alt="Quick Compress Folder" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Batch Quick Compress (Arsip Terpisah per Item)</strong></td>
    <td align="center"><strong>Batch Extract (Ekstrak Banyak Arsip Sekaligus)</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.7.0/10-batch-compress.png" alt="Batch Quick Compress" width="100%"/></td>
    <td><img src="docs/screenshots/v1.7.0/11-batch-extract.png" alt="Batch Extract" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Browser Arsip Dual-Pane &amp; Inspector</strong></td>
    <td align="center"><strong>Pengaturan, Warna Aksen &amp; GPU Hybrid (v1.7.0)</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.7.0/03-browse-dual-pane.png" alt="Browser Dual Pane" width="100%"/></td>
    <td><img src="docs/screenshots/v1.7.0/06-settings-gpu-accel.png" alt="Pengaturan Akselerasi GPU" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Checksum &amp; Hasher Multi-Algoritma</strong></td>
    <td align="center"><strong>Ed25519 Signing &amp; Cascade Vault</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/v1.7.0/04-tools-checksum.png" alt="Checksum & Hasher" width="100%"/></td>
    <td><img src="docs/screenshots/v1.7.0/05-tools-security.png" alt="Alat Keamanan" width="100%"/></td>
  </tr>
  <tr>
    <td align="center" colspan="2"><strong>Antrean Transfer Real-Time</strong></td>
  </tr>
  <tr>
    <td align="center" colspan="2"><img src="docs/screenshots/v1.7.0/07-queue-transfers.png" alt="Antrean Transfer" width="82%"/></td>
  </tr>
</table>

---

## Format Arsip yang Didukung

| Format | Jelajah &amp; Pratinjau | Ekstrak &amp; Uji | Buat Arsip | Konversi / Edit | Keterangan |
|---|:---:|:---:|:---:|:---:|---|
| **`.zip` / `.z01`** | Ya | Ya | Ya | Ya | SIMD Paralel (`zlib-rs` / Zstd / Bzip2 / Store), AES-256, Smart Auto-Store, split `.z01`+`.zip` |
| **`.7z` / `.7zip`** | Ya | Ya | Ya | Target konversi | `sevenz-rust2` MT LZMA2, ARM64 `0x0A`/BCJ/PPMd/Brotli, Parallel Solid `BlockDecoder`, AES-256, split `.001` |
| **`.rar` / `.r00` / `.partN.rar`** | Ya | Ya | **RAR5 Native** | — | **Selalu memakai RAR5 native tanpa WinRAR**, mendukung RAR4/5 &amp; split `.rar.001` |
| **`.iso`** | Ya | Ya | Ya | Target konversi | Pembaca &amp; penulis ISO 9660 + Joliet (UTF-16BE) murni Rust |
| **`.tar`, `.tar.gz`, `.tar.bz2`, `.tar.xz`, `.tar.zst`** | Ya | Ya | Ya | Ya | Multi-thread `zstdmt` + `zlib-rs` SIMD |
| **`.gz`, `.bz2`, `.xz`, `.zst`, `.lz4`** | Ya | Ya | Ya | — | Kompresi berkas tunggal + split `.001` &amp; deteksi magic bytes |
| **`.asar`** | Ya | Ya | — | — | Inspeksi, uji integritas, dan ekstraksi paket Electron ASAR |

---

## Hasil Benchmark Engine (Before vs After)

Diukur pada build Release (`opt-level = 3`, `lto = "fat"`, `codegen-units = 1`) menggunakan [`perf_bench.rs`](src-tauri/examples/perf_bench.rs) pada Windows x64 (8 Logical CPU). Rincian lengkap tersedia di [`BENCHMARK_ZETAZIP_BEFORE_AFTER.md`](BENCHMARK_ZETAZIP_BEFORE_AFTER.md) dan [`PERFORMANCE_REPORT.md`](PERFORMANCE_REPORT.md).

| Beban Kerja | Before (Buat) | ZetaZip v1.7.0 (Buat) | Peningkatan | Before (Ekstrak) | ZetaZip v1.7.0 (Ekstrak) | Peningkatan |
|---|---:|---:|---:|---:|---:|---:|
| **ZIP Deflate 32 MiB** *(Baseline -> v1.7.0)* | 472.0 ms *(67.8 MB/s)* | **180.7 ms *(177.1 MB/s)*** | **2.61x** | 82.2 ms *(389.1 MB/s)* | **42.6 ms *(752.0 MB/s)*** | **1.93x** |
| **ZIP Mixed 48 MiB (Smart Auto-Store)** *(Baseline -> v1.7.0)* | 1450.2 ms *(33.1 MB/s)* | **103.1 ms *(465.4 MB/s)*** | **14.07x** | 89.4 ms *(537.0 MB/s)* | **45.9 ms *(1045.5 MB/s)*** | **1.95x** |
| **TAR.ZST Auto 32 MiB** *(Baseline -> v1.7.0)* | 515.4 ms *(62.1 MB/s)* | **130.8 ms *(244.6 MB/s)*** | **3.94x** | 58.7 ms *(545.5 MB/s)* | **42.9 ms *(746.6 MB/s)*** | **1.37x** |
| **7z LZMA2 16 MiB** *(Pre-MT Fix -> v1.7.0)* | 7131.3 ms *(2.2 MB/s)* | **859.7 ms *(18.6 MB/s)*** | **8.29x** | 164.2 ms *(97.5 MB/s)* | **66.3 ms *(241.3 MB/s)*** | **2.48x** |
| **ZIP 2,000 File Kecil** *(Baseline -> v1.7.0)* | 547.5 ms | **334.3 ms** | **1.64x** | 3174.3 ms | **674.3 ms** | **4.71x** |
| **ZIP Mixed 5.056 File WP + 24 MiB** | 269.3 ms | **245.9 ms** | **1.10x** | 1891.5 ms | **1587.0 ms** | **1.19x** |
| **7z Solid Mixed 5.056 File WP + 24 MiB** | 5384.1 ms | **941.0 ms** | **5.72x** | 4163.0 ms | **1198.0 ms** | **3.48x** |
| **TAR.ZST Mixed 5.056 File WP + 24 MiB** | 257.6 ms | **254.3 ms** | **1.01x** | 2181.0 ms | **1786.9 ms** | **1.22x** |
| **Checksum 7-Algoritma 32 MiB** *(Baseline -> v1.7.0)* | 418.2 ms *(76.5 MB/s)* | **290.0 ms *(110.4 MB/s)*** | **1.44x** | — | — | — |

---

## Unduh Installer (Windows 64-bit)

Unduh installer resmi 64-bit (NSIS) berikon **ZetaZip** beserta registrasi menu klik-kanan Explorer Windows 11 dari [**GitHub Releases (`v1.7.0`)**](https://github.com/zypherianastrid/ZetaZip/releases/tag/v1.7.0):

- **`ZetaZip_1.7.0_x64-setup.exe`** (`Windows 10 / 11 x86_64`)

> Catatan Akselerasi GPU: Deteksi CUDA Driver &amp; OpenCL, pre-screening/benchmark entropi di GPU, dan manajemen batas VRAM berjalan otomatis pada GPU yang mendukung. Kompresi stream lossless penuh di GPU via NVIDIA nvCOMP aktif otomatis apabila `nvcomp64*.dll` diletakkan di sebelah `zetazip.exe` atau di `%CUDA_PATH%\bin`; bila belum terpasang, ZetaZip beralih mulus ke CPU SIMD (`zlib-rs` AVX2 + `zstdmt`).

---

## Build dari Source Code

```powershell
# 1. Instal dependensi frontend
npm install

# 2. Build shell extension DLL Windows 11
cd src-tauri\shell-ext
cargo build --release
cd ..\..

# 3. Jalankan seluruh uji backend Rust (109 test)
cd src-tauri
cargo test --lib
cd ..

# 4. Typecheck & build frontend
npm run build

# 5. Build Installer Windows 64-bit (.exe)
npx tauri build --bundles nsis
```
