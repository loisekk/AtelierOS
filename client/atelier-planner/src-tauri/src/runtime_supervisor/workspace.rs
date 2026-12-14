use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CanonicalWorkspace {
    pub raw_input: String,
    pub canonical_root: PathBuf,
    pub display_root: String,
}

/// Strips Windows `\\?\` and `\\?\UNC\` verbatim prefixes while preserving valid UNC paths.
pub fn strip_win32_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(unc_tail) = raw.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{unc_tail}"));
    }
    if let Some(drive_tail) = raw.strip_prefix(r"\\?\") {
        return PathBuf::from(drive_tail);
    }
    path.to_path_buf()
}

pub fn normalize_slashes_for_check(raw: &str) -> String {
    raw.replace('/', "\\")
}

/// Case-insensitive Windows path prefix check operating component-by-component.
pub fn is_same_or_descendant_path(candidate: &Path, root: &Path) -> bool {
    let cand_clean = strip_win32_verbatim_prefix(candidate);
    let root_clean = strip_win32_verbatim_prefix(root);

    let cand_parts: Vec<String> = cand_clean
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect();
    let root_parts: Vec<String> = root_clean
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect();

    if root_parts.is_empty() || cand_parts.len() < root_parts.len() {
        return false;
    }

    cand_parts[..root_parts.len()] == root_parts[..]
}

fn reject_unsafe_raw_input(raw: &str, allow_relative: bool) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Workspace path cannot be empty".to_string());
    }
    if trimmed.chars().any(|c| c == '\0' || c == '\r' || c == '\n') {
        return Err("Path contains forbidden control characters".to_string());
    }
    let normalized = normalize_slashes_for_check(trimmed);
    if normalized.starts_with(r"\\.\") || normalized.to_ascii_uppercase().starts_with(r"\\?\GLOBALROOT") {
        return Err("Raw Win32 device namespace paths are forbidden".to_string());
    }
    for segment in normalized.split('\\') {
        if segment == ".." {
            return Err("Path traversal ('..') segments are forbidden".to_string());
        }
    }
    if !allow_relative {
        let p = Path::new(&normalized);
        if !p.is_absolute() {
            return Err("Workspace root must be an absolute path".to_string());
        }
    }
    Ok(())
}

/// Canonicalizes a workspace root and confirms it is an existing directory.
pub fn canonicalize_workspace_root(raw_root: &str) -> Result<CanonicalWorkspace, String> {
    reject_unsafe_raw_input(raw_root, false)?;
    let trimmed = raw_root.trim();
    let raw_path = Path::new(trimmed);
    let canonical = fs::canonicalize(raw_path)
        .map_err(|e| format!("Failed canonicalizing workspace root '{trimmed}': {e}"))?;
    let clean = strip_win32_verbatim_prefix(&canonical);
    if !clean.is_dir() {
        return Err(format!(
            "Workspace root '{}' is not an existing directory",
            clean.display()
        ));
    }
    let display_root = clean.to_string_lossy().to_string();
    Ok(CanonicalWorkspace {
        raw_input: trimmed.to_string(),
        canonical_root: clean,
        display_root,
    })
}

/// Resolves an untrusted relative or absolute target path inside an already-canonicalized workspace root.
/// Fails closed on `..`, mixed-slash escapes, alternate drives/UNC paths, and symlink/NTFS junction escapes.
pub fn resolve_within_workspace(canonical_root: &Path, untrusted_target: &str) -> Result<PathBuf, String> {
    reject_unsafe_raw_input(untrusted_target, true)?;
    let trimmed = untrusted_target.trim();
    let root_clean = strip_win32_verbatim_prefix(canonical_root);
    let root_canon = fs::canonicalize(&root_clean)
        .map(|p| strip_win32_verbatim_prefix(&p))
        .map_err(|e| format!("Workspace root is inaccessible: {e}"))?;

    let normalized = normalize_slashes_for_check(trimmed);
    let target_path = Path::new(&normalized);
    if matches!(
        target_path.components().next(),
        Some(Component::RootDir)
    ) && target_path.components().count() == 1
    {
        return Err("Ambiguous bare root directory target is forbidden".to_string());
    }

    let joined = if target_path.is_absolute() {
        target_path.to_path_buf()
    } else {
        root_canon.join(target_path)
    };

    if !is_same_or_descendant_path(&joined, &root_canon) {
        return Err(format!(
            "Target path '{}' escapes workspace root '{}'",
            trimmed,
            root_canon.display()
        ));
    }

    // Walk up to nearest existing ancestor so symlink/NTFS junction escapes fail closed even on uncreated leaf files.
    let mut existing_prefix = joined.as_path();
    let mut non_existing_suffix: Vec<std::ffi::OsString> = Vec::new();
    while !existing_prefix.exists() {
        let name = existing_prefix
            .file_name()
            .ok_or_else(|| format!("Target path '{}' has no valid ancestor inside workspace", trimmed))?;
        non_existing_suffix.push(name.to_os_string());
        existing_prefix = existing_prefix
            .parent()
            .ok_or_else(|| format!("Target path '{}' escaped filesystem root", trimmed))?;
    }

    let resolved_existing = fs::canonicalize(existing_prefix)
        .map(|p| strip_win32_verbatim_prefix(&p))
        .map_err(|e| format!("Failed resolving target ancestor '{}': {e}", existing_prefix.display()))?;

    if !is_same_or_descendant_path(&resolved_existing, &root_canon) {
        return Err(format!(
            "Symlink or junction escape blocked: '{}' resolves to '{}', outside '{}'",
            trimmed,
            resolved_existing.display(),
            root_canon.display()
        ));
    }

    let mut final_path = resolved_existing;
    for part in non_existing_suffix.into_iter().rev() {
        final_path.push(part);
    }

    if !is_same_or_descendant_path(&final_path, &root_canon) {
        return Err(format!(
            "Resolved target '{}' escapes workspace root '{}'",
            final_path.display(),
            root_canon.display()
        ));
    }

    Ok(final_path)
}
