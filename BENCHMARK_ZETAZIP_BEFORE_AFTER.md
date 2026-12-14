# ZetaZip — Benchmark Before vs After (Anti-Stuck & Mixed Small+Large File Optimization)

**Lingkungan Uji**: Windows x86_64 · 8 Logical CPUs · Release Build (`cargo run --manifest-path src-tauri\Cargo.toml --release --example perf_bench`)  
**Benchmark Harness**: [`src-tauri/examples/perf_bench.rs`](src-tauri/examples/perf_bench.rs)  
**Verifikasi Integritas & UI**: `cargo clippy --all-targets` (0 warnings) · `cargo test` (`109 passed; 0 failed`) · `test_zetazip_redesign.py` (`ZETAZIP TOTAL REDESIGN E2E PASS`)

---

## 1. Benchmark Mixed Workload (5.000 File Kecil WordPress + File Besar 24 MiB) & 7z Anti-Stuck (Sesi Ini)

Perbandingan langsung antara build **Before** (Run awal sesi ini sebelum perbaikan `7z` LZMA2 multi-thread chunking, precompressed Store, dan parallel multi-block `BlockDecoder`) dan **After** (build final yang dibundel ke `ZetaZip_1.6.0_x64-setup.exe`):

| Skenario Uji | Before (Create) | After (Create) | Speedup Create | Before (Extract) | After (Extract) | Speedup Extract | Catatan Output |
|---|---:|---:|---:|---:|---:|---:|---|
| **[1] ZIP Deflate 32 MiB** *(Run A -> Run C)* | 227.3 ms *(140.8 MB/s)* | **180.7 ms *(177.1 MB/s)*** | **1.26x** | 55.1 ms *(580.6 MB/s)* | **42.6 ms *(752.0 MB/s)*** | **1.29x** | Out: 4663 KB |
| **[2] ZIP Mixed 48 MiB (Smart)** *(Run A -> Run C)* | 135.4 ms *(354.5 MB/s)* | **103.1 ms *(465.4 MB/s)*** | **1.31x** | 60.5 ms *(793.9 MB/s)* | **45.9 ms *(1045.5 MB/s)*** | **1.32x** | Out: 35109 KB |
| **[3] ZIP Zstd 32 MiB** *(Run A -> Run C)* | 346.0 ms *(92.5 MB/s)* | **198.3 ms *(161.3 MB/s)*** | **1.74x** | 66.3 ms *(482.7 MB/s)* | **48.1 ms *(665.5 MB/s)*** | **1.38x** | Out: 4780 KB |
| **[4] TAR.ZST Auto 32 MiB** *(Run A -> Run C)* | 186.1 ms *(171.9 MB/s)* | **130.8 ms *(244.6 MB/s)*** | **1.42x** | 73.5 ms *(435.4 MB/s)* | **42.9 ms *(746.6 MB/s)*** | **1.71x** | Out: 4732 KB |
| **[5] TAR.GZ 32 MiB** *(Run A -> Run C)* | 203.3 ms *(157.4 MB/s)* | **175.4 ms *(182.4 MB/s)*** | **1.16x** | 53.1 ms *(602.9 MB/s)* | **41.8 ms *(765.6 MB/s)*** | **1.27x** | Out: 4663 KB |
| **[6] 7z LZMA2 16 MiB** *(Run A -> Run C)* | 7131.3 ms *(2.2 MB/s)* | **859.7 ms *(18.6 MB/s)*** | **8.29x** | 164.2 ms *(97.5 MB/s)* | **66.3 ms *(241.3 MB/s)*** | **2.48x** | Out: 1838 KB -> 2339 KB |
| **[6b] 7z LZMA2 16 MiB** *(Run B -> Run C)* | 4687.0 ms *(3.4 MB/s)* | **859.7 ms *(18.6 MB/s)*** | **5.45x** | 140.6 ms *(113.8 MB/s)* | **66.3 ms *(241.3 MB/s)*** | **2.12x** | Out: 1838 KB -> 2339 KB |
| **[7] ZIP 2,000 Small Files** *(2021 entri, Run A -> Run C)* | 420.2 ms | **334.3 ms** | **1.26x** | 1216.2 ms | **674.3 ms** | **1.80x** | 2021 entries |
| **[8] 7-Alg Checksum 32 MiB** *(Run A -> Run C)* | 334.1 ms *(95.8 MB/s)* | **290.0 ms *(110.4 MB/s)*** | **1.15x** | — | — | — | `blake3=603e8eb46839..` |
| **[9] ZIP Mixed 5k+24 MiB** *(5056 entri WP+SQL+Bin, Run B -> C)* | 269.3 ms | **245.9 ms** | **1.10x** | 1891.5 ms | **1587.0 ms** | **1.19x** | 5056 files |
| **[10] 7z Solid Mixed 5k+24 MiB** *(5056 entri WP+SQL+Bin, Run B -> C)* | 5384.1 ms | **941.0 ms** | **5.72x** | 4163.0 ms | **1198.0 ms** | **3.48x** | 5056 files |
| **[11] TAR.ZST Mixed 5k+24 MiB** *(5056 entri WP+SQL+Bin, Run B -> C)* | 257.6 ms | **254.3 ms** | **1.01x** | 2181.0 ms | **1786.9 ms** | **1.22x** | 5056 files |

---

## 2. Perbandingan Terhadap Baseline Historis Repo ([`PERFORMANCE_REPORT.md`](PERFORMANCE_REPORT.md))

Membandingkan baseline awal repo (sebelum seluruh rangkaian optimasi SIMD/batching/MT/cache) dengan hasil **After Final (Run C)** saat ini:

| Skenario Uji | Baseline Awal (`PERFORMANCE_REPORT.md`) | ZetaZip Final (Run C) | Total Speedup |
|---|---:|---:|---:|
| **[1] ZIP Deflate 32 MiB (Create)** | 472.0 ms *(67.8 MB/s)* | **180.7 ms *(177.1 MB/s)*** | **2.61x** |
| **[1] ZIP Deflate 32 MiB (Extract)** | 82.2 ms *(389.1 MB/s)* | **42.6 ms *(752.0 MB/s)*** | **1.93x** |
| **[2] ZIP Mixed 48 MiB Smart (Create)** | 1450.2 ms *(33.1 MB/s)* | **103.1 ms *(465.4 MB/s)*** | **14.07x** |
| **[2] ZIP Mixed 48 MiB Smart (Extract)** | 89.4 ms *(537.0 MB/s)* | **45.9 ms *(1045.5 MB/s)*** | **1.95x** |
| **[4] TAR.ZST Auto 32 MiB (Create)** | 515.4 ms *(62.1 MB/s)* | **130.8 ms *(244.6 MB/s)*** | **3.94x** |
| **[6] 7z LZMA2 16 MiB (Create)** | 6170.6 ms *(2.6 MB/s)* | **859.7 ms *(18.6 MB/s)*** | **7.18x** |
| **[6] 7z LZMA2 16 MiB (Extract)** | 248.8 ms *(64.3 MB/s)* | **66.3 ms *(241.3 MB/s)*** | **3.75x** |
| **[7] ZIP 2,000 Small Files (Create)** | 547.5 ms | **334.3 ms** | **1.64x** |
| **[7] ZIP 2,000 Small Files (Extract)** | 3174.3 ms | **674.3 ms** | **4.71x** |
| **[8] 7-Alg Checksum 32 MiB** | 418.2 ms *(76.5 MB/s)* | **290.0 ms *(110.4 MB/s)*** | **1.44x** |

---

## 3. Penjelasan Penyebab Lonjakan Kecepatan

1. **7z Multi-Thread Chunking & Solid Parallel Extract (`sevenz_engine.rs`)**:
   - Preset `Balanced` (level 5) sebelumnya memakai dictionary 16 MiB yang memaksa `sevenz-rust2` memakai `chunk_size >= 16 MiB` (hanya **1 thread** yang berjalan untuk file 4–16 MiB). Sekarang level `1..=5` menggunakan fast match-finder + chunking `1–2 MiB` agar semua core CPU aktif paralel, sedangkan file precompressed (`jpg/png/zip/woff2/mp4`) atau incompressible langsung disimpan (`Store`/`COPY`).
   - Pada ekstraksi, penghapusan syarat `!reader.archive().is_solid` untuk arsip dengan `blocks.len() > 1` membuat setiap blok solid terkompresi (hingga 512 file kecil per blok) diekstrak **paralel lewat `BlockDecoder`** memakai `DirCache`, `resolve_safe_destination_cached`, dan `commit_with_mtime` (menghindari double-scan Windows Defender).
2. **ZIP Small-File Shard Batching & Bebas OpenCL Stall (`zip_engine.rs`, `perf.rs`)**:
   - Meniadakan kompilasi/konteks OpenCL per-file yang sebelumnya dapat memicu stall driver puluhan detik pada proyek berisi ribuan file atau artefak build.
   - Worker mengompres batch file kecil ke shard lalu digabungkan menurut urutan selesai (*completion order*), menghindari antrean buffer memori besar dan *head-of-line stall* saat bertemu file besar.
3. **TAR.* & RAR5 I/O Streamlined (`tar_engine.rs`, `rar_engine.rs`)**:
   - Memakai `collect_source_files_with_progress`, `ProgressReader` agar file besar tetap melaporkan progres dan merespons Pause/Cancel, reusable RAM buffer satu kali baca (`<= 4 MiB` pada RAR5), dan cache verifikasi path tujuan.
