//! Reads a package archive into a folder: `.zip` (deflate or stored) and `.tar.zst`.
//!
//! Every entry name goes through `manifest::safe_relative` first; a name that would leave the
//! folder (`..`, a drive, an absolute path) or an entry that is not a plain file or folder
//! (a link) refuses the whole archive. Files are written in streaming chunks, so a 300 MB
//! package does not sit in memory.

use std::fs;
use std::io::{self, Read, Write};
use std::path::Path;

use namzu_updater_core::manifest::safe_relative;
use namzu_updater_core::stage::{UnpackError, UnpackReport, Unpacker};

#[derive(Debug, Default)]
pub struct FileUnpacker;

fn io_error(e: io::Error) -> UnpackError {
    UnpackError::Io(e.to_string())
}

fn write_entry(
    dest: &Path,
    relative: &str,
    reader: &mut dyn Read,
    mode: Option<u32>,
) -> Result<u64, UnpackError> {
    let target = dest.join(relative);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(io_error)?;
    }
    let mut out = fs::File::create(&target).map_err(io_error)?;
    let n = io::copy(reader, &mut out).map_err(|e| UnpackError::Damaged(e.to_string()))?;
    out.flush().map_err(io_error)?;
    drop(out);
    // Windows has no mode; elsewhere the archive's execute bits are kept (a test runs a script).
    #[cfg(unix)]
    if let Some(mode) = mode {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&target, fs::Permissions::from_mode(mode & 0o777)).map_err(io_error)?;
    }
    #[cfg(not(unix))]
    let _ = mode;
    Ok(n)
}

fn unpack_zip(archive: &Path, dest: &Path) -> Result<UnpackReport, UnpackError> {
    let file = fs::File::open(archive).map_err(io_error)?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| UnpackError::Damaged(e.to_string()))?;
    let mut report = UnpackReport::default();
    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|e| UnpackError::Damaged(e.to_string()))?;
        let name = entry.name().to_string();
        if entry.is_dir() {
            let trimmed = name.trim_end_matches(['/', '\\']);
            let relative =
                safe_relative(trimmed).ok_or_else(|| UnpackError::UnsafeEntry(name.clone()))?;
            fs::create_dir_all(dest.join(relative)).map_err(io_error)?;
            continue;
        }
        if entry.is_symlink() {
            return Err(UnpackError::UnsafeEntry(name));
        }
        let relative =
            safe_relative(&name).ok_or_else(|| UnpackError::UnsafeEntry(name.clone()))?;
        let mode = entry.unix_mode();
        report.bytes += write_entry(dest, &relative, &mut entry, mode)?;
        report.files += 1;
    }
    Ok(report)
}

fn unpack_tar_zst(archive: &Path, dest: &Path) -> Result<UnpackReport, UnpackError> {
    let file = fs::File::open(archive).map_err(io_error)?;
    let decoder = ruzstd::streaming_decoder::StreamingDecoder::new(io::BufReader::new(file))
        .map_err(|e| UnpackError::Damaged(e.to_string()))?;
    let mut tar = tar::Archive::new(decoder);
    let mut report = UnpackReport::default();
    let entries = tar
        .entries()
        .map_err(|e| UnpackError::Damaged(e.to_string()))?;
    for entry in entries {
        let mut entry = entry.map_err(|e| UnpackError::Damaged(e.to_string()))?;
        let name = entry
            .path()
            .map_err(|e| UnpackError::Damaged(e.to_string()))?
            .to_string_lossy()
            .to_string();
        let kind = entry.header().entry_type();
        if kind.is_dir() {
            let relative = safe_relative(name.trim_end_matches(['/', '\\']))
                .ok_or_else(|| UnpackError::UnsafeEntry(name.clone()))?;
            fs::create_dir_all(dest.join(relative)).map_err(io_error)?;
        } else if kind.is_file() {
            let relative =
                safe_relative(&name).ok_or_else(|| UnpackError::UnsafeEntry(name.clone()))?;
            let mode = entry.header().mode().ok();
            report.bytes += write_entry(dest, &relative, &mut entry, mode)?;
            report.files += 1;
        } else if kind.is_pax_global_extensions() || kind.is_pax_local_extensions() {
            continue;
        } else {
            return Err(UnpackError::UnsafeEntry(name));
        }
    }
    Ok(report)
}

impl Unpacker for FileUnpacker {
    fn unpack(
        &mut self,
        _fs: &mut dyn namzu_updater_core::fs::Fs,
        archive: &str,
        dest: &str,
    ) -> Result<UnpackReport, UnpackError> {
        let lower = archive.to_lowercase();
        let (archive, dest) = (Path::new(archive), Path::new(dest));
        if lower.ends_with(".zip") {
            unpack_zip(archive, dest)
        } else if lower.ends_with(".tar.zst") || lower.ends_with(".tzst") {
            unpack_tar_zst(archive, dest)
        } else {
            Err(UnpackError::Unsupported(
                archive
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default(),
            ))
        }
    }
}
