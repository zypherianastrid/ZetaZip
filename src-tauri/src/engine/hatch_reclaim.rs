//! HatchZip-style progressive in-place archive reclamation during extraction.
//!
//! Two strategies keep peak disk usage minimal without sacrificing safety:
//! 1. **Reverse tail truncation** (indexed formats: ZIP, multi-block 7z): extract entries/blocks
//!    from the highest byte offset downward and truncate the archive tail as contiguous suffixes
//!    complete (`File::set_len` + batched `sync_data`). Works on NTFS, FAT32, exFAT, and POSIX.
//! 2. **Forward sparse hole punching** (streaming formats: TAR, TAR.*, GZ, BZ2, XZ, ZST, LZ4):
//!    mark the archive file sparse on Windows NTFS (`FSCTL_SET_SPARSE`) and punch 64 KiB-aligned
//!    zero ranges behind the live read cursor (`FSCTL_SET_ZERO_DATA`).
//!
//! In both cases, all open file handles are dropped before the final `fs::remove_file`, and
//! failures/cancellations never delete remaining unextracted bytes. Read-only archives and
//! unsupported filesystems degrade gracefully without failing extraction.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use crate::engine::split_volume::{discover_volume_parts, is_split_or_multidisk_zip};

/// Alignment unit for NTFS sparse zero-data hole punching (64 KiB matches NTFS compression unit).
pub const SPARSE_ALIGN_BYTES: u64 = 64 * 1024;
/// Safety cushion kept behind the live read cursor before punching holes (512 KiB).
pub const PUNCH_CUSHION_BYTES: u64 = 512 * 1024;
/// Minimum newly readable span required before issuing another `FSCTL_SET_ZERO_DATA` call (4 MiB).
pub const PUNCH_INTERVAL_BYTES: u64 = 4 * 1024 * 1024;
/// Batch `sync_data()` calls after reclaiming at least 16 MiB via tail truncation.
const SYNC_BATCH_BYTES: u64 = 16 * 1024 * 1024;

#[inline]
fn align_up(value: u64, align: u64) -> u64 {
    if align == 0 {
        return value;
    }
    let rem = value % align;
    if rem == 0 {
        value
    } else {
        value.saturating_add(align - rem)
    }
}

#[inline]
fn align_down(value: u64, align: u64) -> u64 {
    if align == 0 {
        return value;
    }
    value - (value % align)
}

/// Resolves all backing files for a completed archive delete (single file or split volumes).
pub fn collect_archive_delete_targets(archive_path: &Path) -> Vec<PathBuf> {
    if is_split_or_multidisk_zip(archive_path) {
        if let Ok(parts) = discover_volume_parts(archive_path) {
            return parts;
        }
    }
    vec![archive_path.to_path_buf()]
}

/// Best-effort deletion of regular (non-symlink) archive file(s) after verified extraction.
pub fn try_delete_files_after_extract(paths: &[PathBuf]) -> usize {
    let mut deleted = 0usize;
    for path in paths {
        let Ok(meta) = fs::symlink_metadata(path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        if fs::remove_file(path).is_ok() {
            deleted += 1;
        }
    }
    deleted
}

/// Returns true if `path` is a single regular non-symlink, non-split archive file.
pub fn is_single_regular_file(path: &Path) -> bool {
    if is_split_or_multidisk_zip(path) {
        return false;
    }
    fs::symlink_metadata(path)
        .map(|m| !m.file_type().is_symlink() && m.is_file())
        .unwrap_or(false)
}

#[cfg(windows)]
mod win_sparse {
    use std::ffi::c_void;
    use std::fs::File;
    use std::os::windows::io::AsRawHandle;

    const FSCTL_SET_SPARSE: u32 = 0x0009_00C4;
    const FSCTL_SET_ZERO_DATA: u32 = 0x0009_80C8;

    #[repr(C)]
    struct FileZeroDataInformation {
        file_offset: i64,
        beyond_final_zero: i64,
    }

    extern "system" {
        fn DeviceIoControl(
            h_device: *mut c_void,
            dw_io_control_code: u32,
            lp_in_buffer: *const c_void,
            n_in_buffer_size: u32,
            lp_out_buffer: *mut c_void,
            n_out_buffer_size: u32,
            lp_bytes_returned: *mut u32,
            lp_overlapped: *mut c_void,
        ) -> i32;
    }

    pub fn set_sparse(file: &File) -> bool {
        let mut bytes_returned: u32 = 0;
        // SAFETY: `file` is a valid open Windows file handle; FSCTL_SET_SPARSE takes no input/output buffers.
        let ok = unsafe {
            DeviceIoControl(
                file.as_raw_handle() as *mut c_void,
                FSCTL_SET_SPARSE,
                std::ptr::null(),
                0,
                std::ptr::null_mut(),
                0,
                &mut bytes_returned,
                std::ptr::null_mut(),
            )
        };
        ok != 0
    }

    pub fn punch_zero_data(file: &File, start: u64, end: u64) -> bool {
        if end <= start || start > i64::MAX as u64 || end > i64::MAX as u64 {
            return false;
        }
        let info = FileZeroDataInformation {
            file_offset: start as i64,
            beyond_final_zero: end as i64,
        };
        let mut bytes_returned: u32 = 0;
        // SAFETY: `file` is a valid writable Windows file handle and `info` lives for the call duration.
        let ok = unsafe {
            DeviceIoControl(
                file.as_raw_handle() as *mut c_void,
                FSCTL_SET_ZERO_DATA,
                (&info as *const FileZeroDataInformation).cast::<c_void>(),
                std::mem::size_of::<FileZeroDataInformation>() as u32,
                std::ptr::null_mut(),
                0,
                &mut bytes_returned,
                std::ptr::null_mut(),
            )
        };
        ok != 0
    }

    #[cfg(test)]
    pub fn compressed_file_size(path: &std::path::Path) -> Option<u64> {
        use std::os::windows::ffi::OsStrExt;

        const INVALID_FILE_SIZE: u32 = 0xFFFF_FFFF;
        extern "system" {
            fn GetCompressedFileSizeW(lp_file_name: *const u16, lp_file_size_high: *mut u32)
                -> u32;
            fn GetLastError() -> u32;
        }

        let wide: Vec<u16> = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut high: u32 = 0;
        // SAFETY: `wide` is NUL-terminated UTF-16 and `high` is valid stack storage.
        let low = unsafe { GetCompressedFileSizeW(wide.as_ptr(), &mut high) };
        if low == INVALID_FILE_SIZE && unsafe { GetLastError() } != 0 {
            return None;
        }
        Some(((high as u64) << 32) | (low as u64))
    }
}

#[cfg(not(windows))]
mod win_sparse {
    use std::fs::File;

    pub fn set_sparse(_file: &File) -> bool {
        false
    }

    pub fn punch_zero_data(_file: &File, _start: u64, _end: u64) -> bool {
        false
    }
}

/// Manages safe monotonic tail truncation and sparse hole punching on an archive file.
pub struct ArchiveSpaceReclaimer {
    path: PathBuf,
    file: File,
    original_len: u64,
    current_len: u64,
    last_sync_len: u64,
    sparse_enabled: bool,
    punched_up_to: u64,
    reclaimed_bytes: u64,
}

impl ArchiveSpaceReclaimer {
    /// Opens a writable handle to `path` for progressive reclamation.
    /// Returns `None` for symlinks, directories, split volumes, or read-only/locked files.
    pub fn try_open(path: &Path) -> Option<Self> {
        if !is_single_regular_file(path) {
            return None;
        }
        let file = OpenOptions::new().read(true).write(true).open(path).ok()?;
        let len = file.metadata().ok()?.len();
        Some(Self {
            path: path.to_path_buf(),
            file,
            original_len: len,
            current_len: len,
            last_sync_len: len,
            sparse_enabled: false,
            punched_up_to: 0,
            reclaimed_bytes: 0,
        })
    }

    pub fn original_len(&self) -> u64 {
        self.original_len
    }

    pub fn current_len(&self) -> u64 {
        self.current_len
    }

    pub fn reclaimed_bytes(&self) -> u64 {
        self.reclaimed_bytes
    }

    pub fn sparse_enabled(&self) -> bool {
        self.sparse_enabled
    }

    /// Enables NTFS sparse mode when supported. Safe no-op returning `false` otherwise.
    pub fn enable_sparse(&mut self) -> bool {
        if self.sparse_enabled {
            return true;
        }
        self.sparse_enabled = win_sparse::set_sparse(&self.file);
        self.sparse_enabled
    }

    /// Truncates the archive strictly downward to `new_len`, batching `sync_data()`.
    /// Never grows the file and never fails extraction if truncation is refused.
    pub fn truncate_to(&mut self, new_len: u64) -> bool {
        if new_len >= self.current_len {
            return false;
        }
        if self.file.set_len(new_len).is_err() {
            return false;
        }
        let freed = self.current_len - new_len;
        self.current_len = new_len;
        self.reclaimed_bytes = self.reclaimed_bytes.saturating_add(freed);

        if new_len == 0 || self.last_sync_len.saturating_sub(new_len) >= SYNC_BATCH_BYTES {
            let _ = self.file.sync_data();
            self.last_sync_len = new_len;
        }
        true
    }

    /// Punches a 64 KiB-aligned sparse hole inside `[start, end)`.
    pub fn punch_hole(&mut self, start: u64, end: u64) -> u64 {
        if !self.sparse_enabled {
            return 0;
        }
        let clamped_end = end.min(self.current_len);
        let aligned_start = align_up(start.max(self.punched_up_to), SPARSE_ALIGN_BYTES);
        let aligned_end = align_down(clamped_end, SPARSE_ALIGN_BYTES);
        if aligned_end <= aligned_start {
            return 0;
        }
        if !win_sparse::punch_zero_data(&self.file, aligned_start, aligned_end) {
            return 0;
        }
        let freed = aligned_end - aligned_start;
        self.punched_up_to = aligned_end;
        self.reclaimed_bytes = self.reclaimed_bytes.saturating_add(freed);
        freed
    }

    /// Drops the open file handle FIRST (required on Windows NTFS) and deletes the archive file.
    pub fn finish_delete(self) -> bool {
        let path = self.path;
        drop(self.file);
        try_delete_files_after_extract(&[path]) == 1
    }
}

/// Tracks completion of items ordered ascending by byte offset `[0..n)` so reverse tail
/// truncation can safely shrink the file whenever a contiguous suffix completes.
pub struct TailWatermarkTracker {
    offsets: Vec<u64>,
    done: Vec<bool>,
    tail: usize,
}

impl TailWatermarkTracker {
    /// Creates a tracker from ascending byte start offsets (`offsets[0] <= offsets[1] <= ...`).
    pub fn new(offsets: Vec<u64>) -> Self {
        let n = offsets.len();
        Self {
            offsets,
            done: vec![false; n],
            tail: n,
        }
    }

    pub fn len(&self) -> usize {
        self.offsets.len()
    }

    pub fn is_empty(&self) -> bool {
        self.offsets.is_empty()
    }

    /// Marks ascending slot `slot` complete. If the contiguous completed suffix expanded,
    /// returns `Some(new_safe_len)` indicating the file may now be truncated to `new_safe_len`.
    pub fn mark_done(&mut self, slot: usize) -> Option<u64> {
        if slot >= self.done.len() || self.done[slot] {
            return None;
        }
        self.done[slot] = true;
        let old_tail = self.tail;
        while self.tail > 0 && self.done[self.tail - 1] {
            self.tail -= 1;
        }
        if self.tail < old_tail {
            Some(self.offsets[self.tail])
        } else {
            None
        }
    }

    /// Returns true when every tracked slot has completed.
    pub fn all_done(&self) -> bool {
        self.tail == 0
    }
}

/// Streaming reader that progressively punches 64 KiB-aligned NTFS sparse holes behind its
/// live read cursor as sequential formats (`tar`, `tar.*`, `gz`, `bz2`, `xz`, `zst`, `lz4`) decode.
pub struct ProgressiveHolePunchReader {
    file: File,
    bytes_read: u64,
    total_len: u64,
    sparse_enabled: bool,
    punched_up_to: u64,
    reclaimed_counter: Option<Arc<AtomicU64>>,
    cushion_bytes: u64,
    interval_bytes: u64,
}

impl ProgressiveHolePunchReader {
    /// Opens `path` read+write (when writable and single-file) and enables NTFS sparse mode.
    /// Falls back cleanly to a plain read-only `File` handle if unsupported or read-only.
    pub fn open(path: &Path) -> io::Result<Self> {
        Self::open_with_options(
            path,
            PUNCH_CUSHION_BYTES,
            PUNCH_INTERVAL_BYTES,
            None,
        )
    }

    /// Variant accepting custom cushion/interval and optional reclaimed-byte counter (useful for tests/metrics).
    pub fn open_with_options(
        path: &Path,
        cushion_bytes: u64,
        interval_bytes: u64,
        reclaimed_counter: Option<Arc<AtomicU64>>,
    ) -> io::Result<Self> {
        let single_regular = is_single_regular_file(path);
        let (file, sparse_enabled) = if single_regular {
            match OpenOptions::new().read(true).write(true).open(path) {
                Ok(f) => {
                    let sparse = win_sparse::set_sparse(&f);
                    (f, sparse)
                }
                Err(_) => (File::open(path)?, false),
            }
        } else {
            (File::open(path)?, false)
        };
        let total_len = file.metadata()?.len();
        Ok(Self {
            file,
            bytes_read: 0,
            total_len,
            sparse_enabled,
            punched_up_to: 0,
            reclaimed_counter,
            cushion_bytes,
            interval_bytes: interval_bytes.max(SPARSE_ALIGN_BYTES),
        })
    }

    pub fn total_len(&self) -> u64 {
        self.total_len
    }

    pub fn sparse_enabled(&self) -> bool {
        self.sparse_enabled
    }

    pub fn punched_up_to(&self) -> u64 {
        self.punched_up_to
    }

    fn maybe_punch_behind_cursor(&mut self) {
        if !self.sparse_enabled {
            return;
        }
        let safe_end = align_down(
            self.bytes_read.saturating_sub(self.cushion_bytes),
            SPARSE_ALIGN_BYTES,
        );
        if safe_end.saturating_sub(self.punched_up_to) < self.interval_bytes {
            return;
        }
        let start = self.punched_up_to;
        if win_sparse::punch_zero_data(&self.file, start, safe_end) {
            let freed = safe_end - start;
            self.punched_up_to = safe_end;
            if let Some(ref counter) = self.reclaimed_counter {
                counter.fetch_add(freed, Ordering::Relaxed);
            }
        }
    }
}

impl Read for ProgressiveHolePunchReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.file.read(buf)?;
        if n > 0 {
            self.bytes_read = self.bytes_read.saturating_add(n as u64);
            self.maybe_punch_behind_cursor();
        }
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Seek, SeekFrom, Write};
    use tempfile::tempdir;

    #[test]
    fn tail_watermark_only_truncates_contiguous_suffix() {
        let mut tracker = TailWatermarkTracker::new(vec![100, 300, 600, 1000]);
        assert_eq!(tracker.mark_done(1), None);
        assert_eq!(tracker.mark_done(3), Some(1000));
        assert_eq!(tracker.mark_done(2), Some(300));
        assert!(!tracker.all_done());
        assert_eq!(tracker.mark_done(0), Some(100));
        assert!(tracker.all_done());
    }

    #[test]
    fn reclaimer_truncates_and_deletes_archive_cleanly() {
        let tmp = tempdir().unwrap();
        let path = tmp.path().join("sample.bin");
        let data = vec![0xABu8; 512 * 1024];
        fs::write(&path, &data).unwrap();

        let mut reclaimer = ArchiveSpaceReclaimer::try_open(&path).expect("open reclaimer");
        assert_eq!(reclaimer.original_len(), 512 * 1024);

        assert!(reclaimer.truncate_to(256 * 1024));
        assert_eq!(fs::metadata(&path).unwrap().len(), 256 * 1024);
        assert_eq!(reclaimer.reclaimed_bytes(), 256 * 1024);

        // Monotonic guard: must never grow back up
        assert!(!reclaimer.truncate_to(300 * 1024));
        assert_eq!(fs::metadata(&path).unwrap().len(), 256 * 1024);

        // Unextracted head bytes remain intact
        let mut head = File::open(&path).unwrap();
        let mut buf = [0u8; 16];
        head.read_exact(&mut buf).unwrap();
        assert_eq!(buf, [0xABu8; 16]);
        drop(head);

        assert!(reclaimer.finish_delete());
        assert!(!path.exists());
    }

    #[test]
    fn reclaimer_gracefully_skips_read_only_file() {
        let tmp = tempdir().unwrap();
        let path = tmp.path().join("readonly.bin");
        fs::write(&path, b"keep-me").unwrap();
        let mut perms = fs::metadata(&path).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&path, perms.clone()).unwrap();

        assert!(ArchiveSpaceReclaimer::try_open(&path).is_none());

        // Restore write permission so TempDir cleans up cleanly
        perms.set_readonly(false);
        fs::set_permissions(&path, perms).unwrap();
    }

    #[test]
    fn hole_punch_reader_reclaims_ntfs_allocated_bytes_and_preserves_tail() {
        let tmp = tempdir().unwrap();
        let path = tmp.path().join("stream.bin");
        let total_size = 8 * 1024 * 1024usize;
        let mut payload = vec![0u8; total_size];
        for (i, b) in payload.iter_mut().enumerate() {
            *b = ((i * 31) ^ 0x5A) as u8;
        }
        {
            let mut f = File::create(&path).unwrap();
            f.write_all(&payload).unwrap();
            f.sync_all().unwrap();
        }

        let counter = Arc::new(AtomicU64::new(0));
        let mut reader = ProgressiveHolePunchReader::open_with_options(
            &path,
            256 * 1024,
            512 * 1024,
            Some(Arc::clone(&counter)),
        )
        .unwrap();

        #[cfg(windows)]
        let before_alloc = win_sparse::compressed_file_size(&path);

        let mut chunk = vec![0u8; 256 * 1024];
        let mut offset = 0usize;
        while offset < 4 * 1024 * 1024 {
            let n = reader.read(&mut chunk).unwrap();
            assert!(n > 0);
            assert_eq!(&chunk[..n], &payload[offset..offset + n]);
            offset += n;
        }

        #[cfg(windows)]
        if reader.sparse_enabled() {
            assert!(
                counter.load(Ordering::Relaxed) >= 3 * 1024 * 1024,
                "expected >= 3 MiB punched, got {}",
                counter.load(Ordering::Relaxed)
            );
            if let (Some(before), Some(after)) =
                (before_alloc, win_sparse::compressed_file_size(&path))
            {
                assert!(
                    after < before,
                    "expected NTFS allocated bytes to shrink: before={before}, after={after}"
                );
            }
        }

        // Unread tail must remain byte-for-byte intact
        let mut verify = File::open(&path).unwrap();
        verify.seek(SeekFrom::Start(4 * 1024 * 1024)).unwrap();
        let mut tail = Vec::new();
        verify.read_to_end(&mut tail).unwrap();
        assert_eq!(tail, payload[4 * 1024 * 1024..]);
    }
}
