use std::collections::{HashSet, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::migrations::{current_utc_iso, fnv1a_64_hex};
use super::workspace::{canonicalize_workspace_root, is_same_or_descendant_path, strip_win32_verbatim_prefix};

const MAX_SCAN_DEPTH: usize = 3;
const MAX_SCAN_ENTRIES: usize = 2000;
const MAX_SCAN_PROJECTS: usize = 250;
const MAX_SCAN_DURATION_SECS: u64 = 5;

const SKIP_DIR_NAMES: &[&str] = &[
    "node_modules",
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    "target",
    "dist",
    "build",
    "out",
    ".next",
    ".turbo",
    ".cache",
    ".pytest_cache",
    ".mypy_cache",
    ".cargo",
    ".rustup",
    "appdata",
    "programdata",
    "windows",
    "program files",
    "program files (x86)",
    "$recycle.bin",
    "system volume information",
    ".vs",
    ".idea",
    "obj",
    "bin",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedRootRecord {
    pub id: String,
    pub label: String,
    pub canonical_path: String,
    pub source: String,
    pub enabled: bool,
    pub last_scanned_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredProjectRecord {
    pub id: String,
    pub display_name: String,
    pub canonical_path: String,
    pub location_label: String,
    pub approved_root_id: Option<String>,
    pub project_type: String,
    pub markers: Vec<String>,
    pub is_git_repo: bool,
    pub git_branch: Option<String>,
    pub last_used_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCandidateMatch {
    pub project: DiscoveredProjectRecord,
    pub confidence: f64,
    pub match_reason: String,
    pub approved_root_membership: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectResolutionResult {
    pub status: String, // "matched" | "ambiguous" | "not_found"
    pub query: String,
    pub selected: Option<ProjectCandidateMatch>,
    pub candidates: Vec<ProjectCandidateMatch>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectScanSummary {
    pub scan_id: String,
    pub scanned_dirs: usize,
    pub skipped_reparse: usize,
    pub found_projects: usize,
    pub cancelled: bool,
    pub duration_ms: u64,
    pub projects: Vec<DiscoveredProjectRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectScanProgress {
    pub scan_id: String,
    pub scanned_dirs: usize,
    pub found_projects: usize,
    pub current_path: String,
    pub done: bool,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedUserRoot {
    pub label: String,
    pub canonical_path: String,
    pub source: String,
}

pub fn is_reparse_or_symlink(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return true;
    };
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

fn is_forbidden_broad_root(clean_path: &Path) -> bool {
    let component_count = clean_path.components().count();
    if component_count <= 2 {
        return true;
    }
    if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        if let Ok(canon_home) = fs::canonicalize(&home) {
            let clean_home = strip_win32_verbatim_prefix(&canon_home);
            if clean_home == clean_path {
                return true;
            }
        }
    }
    let clean_temp = fs::canonicalize(std::env::temp_dir())
        .map(|p| strip_win32_verbatim_prefix(&p))
        .ok();
    let in_temp_subfolder = clean_temp
        .as_ref()
        .map(|t| clean_path != t.as_path() && is_same_or_descendant_path(clean_path, t))
        .unwrap_or(false);

    for comp in clean_path.components() {
        if let Component::Normal(part) = comp {
            let lower = part.to_string_lossy().to_ascii_lowercase();
            if matches!(
                lower.as_str(),
                "windows" | "program files" | "program files (x86)" | "programdata" | "$recycle.bin"
            ) {
                return true;
            }
            if lower == "appdata" && !in_temp_subfolder {
                return true;
            }
        }
    }
    false
}

fn should_skip_dir_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    lower.is_empty() || SKIP_DIR_NAMES.contains(&lower.as_str())
}

fn read_git_head_branch(dir: &Path) -> Option<String> {
    let head_path = dir.join(".git").join("HEAD");
    let raw = fs::read_to_string(&head_path).ok()?;
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("ref: refs/heads/") {
        return Some(rest.trim().to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("ref:") {
        return Some(rest.trim().to_string());
    }
    if !trimmed.is_empty() {
        return Some(trimmed.chars().take(12).collect());
    }
    None
}

fn detect_project_markers(dir: &Path) -> Option<(String, Vec<String>, bool, Option<String>)> {
    let mut markers: Vec<String> = Vec::new();
    let mut is_git = false;

    if dir.join(".git").exists() {
        markers.push(".git".to_string());
        is_git = true;
    }
    if dir.join("package.json").is_file() {
        markers.push("package.json".to_string());
    }
    if dir.join("Cargo.toml").is_file() {
        markers.push("Cargo.toml".to_string());
    }
    if dir.join("pyproject.toml").is_file() {
        markers.push("pyproject.toml".to_string());
    }
    if dir.join(".atelier.json").is_file() {
        markers.push(".atelier.json".to_string());
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten().take(128) {
            let fname = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if fname.ends_with(".sln") && !markers.contains(&"*.sln".to_string()) {
                markers.push("*.sln".to_string());
            } else if fname.ends_with(".csproj") && !markers.contains(&"*.csproj".to_string()) {
                markers.push("*.csproj".to_string());
            }
        }
    }

    if markers.is_empty() {
        return None;
    }

    let project_type = if markers.iter().any(|m| m == ".atelier.json") {
        "atelier"
    } else if markers.iter().any(|m| m == "Cargo.toml") {
        "rust_cargo"
    } else if markers.iter().any(|m| m == "pyproject.toml") {
        "python"
    } else if markers.iter().any(|m| m == "*.sln" || m == "*.csproj") {
        "dotnet"
    } else if markers.iter().any(|m| m == "package.json") {
        "node_js"
    } else {
        "git_repo"
    };

    let branch = if is_git { read_git_head_branch(dir) } else { None };
    Some((project_type.to_string(), markers, is_git, branch))
}

pub fn suggest_default_user_roots() -> Vec<SuggestedUserRoot> {
    let mut candidates: Vec<(&str, PathBuf, &str)> = Vec::new();
    if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        candidates.push(("Desktop", home.join("Desktop"), "default_desktop"));
        candidates.push(("Desktop (OneDrive)", home.join("OneDrive").join("Desktop"), "default_desktop"));
        candidates.push(("Documents", home.join("Documents"), "default_documents"));
        candidates.push(("Documents (OneDrive)", home.join("OneDrive").join("Documents"), "default_documents"));
        for sub in ["Projects", "projects", "dev", "src", "workspace", "code"] {
            candidates.push((sub, home.join(sub), "suggested_dev"));
        }
    }

    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for (label, raw_path, source) in candidates {
        if !raw_path.is_dir() || is_reparse_or_symlink(&raw_path) {
            continue;
        }
        if let Ok(ws) = canonicalize_workspace_root(&raw_path.to_string_lossy()) {
            let key = ws.display_root.to_ascii_lowercase();
            if !is_forbidden_broad_root(&ws.canonical_root) && seen.insert(key) {
                out.push(SuggestedUserRoot {
                    label: label.to_string(),
                    canonical_path: ws.display_root,
                    source: source.to_string(),
                });
            }
        }
    }
    out
}

pub fn ensure_default_approved_roots_if_empty(conn: &Connection) -> Result<Vec<ApprovedRootRecord>, String> {
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM approved_roots", [], |r| r.get(0))
        .unwrap_or(0);
    if count == 0 {
        for cand in suggest_default_user_roots() {
            if cand.source == "default_desktop" || cand.source == "default_documents" {
                let _ = upsert_approved_root(conn, &cand.label, &cand.canonical_path, &cand.source, true);
            }
        }
    }
    list_approved_roots(conn)
}

pub fn list_approved_roots(conn: &Connection) -> Result<Vec<ApprovedRootRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, label, canonical_path, source, enabled, last_scanned_at, created_at, updated_at
             FROM approved_roots
             ORDER BY enabled DESC, label ASC",
        )
        .map_err(|e| format!("Failed preparing approved_roots query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ApprovedRootRecord {
                id: row.get(0)?,
                label: row.get(1)?,
                canonical_path: row.get(2)?,
                source: row.get(3)?,
                enabled: row.get::<_, i64>(4)? != 0,
                last_scanned_at: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })
        .map_err(|e| format!("Failed listing approved_roots: {e}"))?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn upsert_approved_root(
    conn: &Connection,
    label: &str,
    raw_path: &str,
    source: &str,
    enabled: bool,
) -> Result<ApprovedRootRecord, String> {
    if is_reparse_or_symlink(Path::new(raw_path.trim())) {
        return Err("Approved root cannot be a symlink or NTFS junction/reparse point".to_string());
    }
    let ws = canonicalize_workspace_root(raw_path)?;
    if is_forbidden_broad_root(&ws.canonical_root) {
        return Err(format!(
            "Refusing overly broad or system directory '{}' as a discovery root; pick a folder such as Desktop, Documents, or a Projects subfolder.",
            ws.display_root
        ));
    }
    let now = current_utc_iso();
    let id = format!("root_{}", fnv1a_64_hex(&ws.display_root.to_ascii_lowercase()));
    let clean_label = if label.trim().is_empty() {
        ws.canonical_root
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Folder")
            .to_string()
    } else {
        label.trim().to_string()
    };

    conn.execute(
        "INSERT INTO approved_roots (
            id, label, canonical_path, source, enabled, last_scanned_at, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?6)
         ON CONFLICT(canonical_path) DO UPDATE SET
            label = excluded.label,
            enabled = excluded.enabled,
            updated_at = excluded.updated_at",
        params![
            id,
            clean_label,
            ws.display_root,
            source.trim(),
            if enabled { 1 } else { 0 },
            now
        ],
    )
    .map_err(|e| format!("Failed saving approved root: {e}"))?;

    list_approved_roots(conn)?
        .into_iter()
        .find(|r| r.canonical_path.eq_ignore_ascii_case(&ws.display_root))
        .ok_or_else(|| "Approved root disappeared after insert".to_string())
}

pub fn remove_approved_root(conn: &Connection, root_id: &str) -> Result<bool, String> {
    let changed = conn
        .execute("DELETE FROM approved_roots WHERE id = ?1", params![root_id.trim()])
        .map_err(|e| format!("Failed deleting approved root: {e}"))?;
    Ok(changed > 0)
}

fn format_location_label(project_path: &Path, root: &ApprovedRootRecord) -> String {
    let root_path = Path::new(&root.canonical_path);
    if let Ok(rel) = project_path.strip_prefix(root_path) {
        let rel_str = rel.to_string_lossy().replace('\\', " / ");
        if rel_str.is_empty() {
            return root.label.clone();
        }
        return format!("{} / {rel_str}", root.label);
    }
    project_path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .map(|p| format!("{p} / {}", project_path.file_name().and_then(|x| x.to_str()).unwrap_or("")))
        .unwrap_or_else(|| root.label.clone())
}

struct ProjectUpsertSpec<'a> {
    display_name: &'a str,
    canon_path: &'a str,
    approved_root_id: Option<&'a str>,
    project_type: &'a str,
    markers: &'a [String],
    is_git_repo: bool,
    git_branch: Option<&'a str>,
    last_used_at: Option<&'a str>,
}

fn upsert_project_row(conn: &Connection, spec: ProjectUpsertSpec<'_>) -> Result<DiscoveredProjectRecord, String> {
    let ProjectUpsertSpec {
        display_name,
        canon_path,
        approved_root_id,
        project_type,
        markers,
        is_git_repo,
        git_branch,
        last_used_at,
    } = spec;
    let now = current_utc_iso();
    let id = format!("proj_{}", fnv1a_64_hex(&canon_path.to_ascii_lowercase()));
    let markers_json = serde_json::to_string(markers).unwrap_or_else(|_| "[]".to_string());

    let existing_last_used: Option<String> = conn
        .query_row(
            "SELECT last_used_at FROM projects WHERE canonical_path = ?1 LIMIT 1",
            params![canon_path],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None)
        .flatten();

    let effective_used = last_used_at.map(str::to_string).or(existing_last_used);
    conn.execute(
        "INSERT INTO projects (
            id, display_name, canonical_path, approved_root_id, project_type,
            markers_json, is_git_repo, git_branch, last_used_at, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
         ON CONFLICT(canonical_path) DO UPDATE SET
            display_name = excluded.display_name,
            approved_root_id = COALESCE(excluded.approved_root_id, projects.approved_root_id),
            project_type = excluded.project_type,
            markers_json = excluded.markers_json,
            is_git_repo = excluded.is_git_repo,
            git_branch = COALESCE(excluded.git_branch, projects.git_branch),
            last_used_at = COALESCE(excluded.last_used_at, projects.last_used_at),
            updated_at = excluded.updated_at",
        params![
            id,
            display_name,
            canon_path,
            approved_root_id,
            project_type,
            markers_json,
            if is_git_repo { 1 } else { 0 },
            git_branch,
            effective_used,
            now
        ],
    )
    .map_err(|e| format!("Failed upserting discovered project: {e}"))?;

    get_project_by_path(conn, canon_path)?
        .ok_or_else(|| "Project missing after upsert".to_string())
}

struct ProjectDbRow {
    id: String,
    display_name: String,
    canonical_path: String,
    approved_root_id: Option<String>,
    project_type: String,
    markers_json: String,
    is_git_repo: bool,
    git_branch: Option<String>,
    last_used_at: Option<String>,
    created_at: String,
    updated_at: String,
}

fn build_project_record(
    row: ProjectDbRow,
    roots_by_id: &std::collections::HashMap<String, ApprovedRootRecord>,
) -> DiscoveredProjectRecord {
    let ProjectDbRow {
        id,
        display_name,
        canonical_path,
        approved_root_id,
        project_type,
        markers_json,
        is_git_repo,
        git_branch,
        last_used_at,
        created_at,
        updated_at,
    } = row;
    let markers: Vec<String> = serde_json::from_str(&markers_json).unwrap_or_default();
    let location_label = approved_root_id
        .as_ref()
        .and_then(|rid| roots_by_id.get(rid))
        .map(|root| format_location_label(Path::new(&canonical_path), root))
        .unwrap_or_else(|| {
            Path::new(&canonical_path)
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .map(|p| format!("{p} / {display_name}"))
                .unwrap_or_else(|| display_name.clone())
        });
    DiscoveredProjectRecord {
        id,
        display_name,
        canonical_path,
        location_label,
        approved_root_id,
        project_type,
        markers,
        is_git_repo,
        git_branch,
        last_used_at,
        created_at,
        updated_at,
    }
}

pub fn list_discovered_projects(conn: &Connection) -> Result<Vec<DiscoveredProjectRecord>, String> {
    let roots = ensure_default_approved_roots_if_empty(conn)?;
    let roots_by_id: std::collections::HashMap<String, ApprovedRootRecord> =
        roots.into_iter().map(|r| (r.id.clone(), r)).collect();

    let mut stmt = conn
        .prepare(
            "SELECT id, display_name, canonical_path, approved_root_id, project_type,
                    markers_json, is_git_repo, git_branch, last_used_at, created_at, updated_at
             FROM projects
             ORDER BY COALESCE(last_used_at, '') DESC, updated_at DESC, display_name ASC",
        )
        .map_err(|e| format!("Failed querying projects: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            Ok(ProjectDbRow {
                id: row.get(0)?,
                display_name: row.get(1)?,
                canonical_path: row.get(2)?,
                approved_root_id: row.get(3)?,
                project_type: row.get(4)?,
                markers_json: row.get(5)?,
                is_git_repo: row.get::<_, i64>(6)? != 0,
                git_branch: row.get(7)?,
                last_used_at: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|e| format!("Failed mapping projects: {e}"))?;

    let mut out = Vec::new();
    for item in rows.flatten() {
        let p = build_project_record(item, &roots_by_id);
        // Only surface existing non-reparse project directories
        let cand_path = Path::new(&p.canonical_path);
        if cand_path.is_dir() && !is_reparse_or_symlink(cand_path) {
            out.push(p);
        }
    }
    Ok(out)
}

pub fn get_project_by_path(
    conn: &Connection,
    canonical_path: &str,
) -> Result<Option<DiscoveredProjectRecord>, String> {
    let items = list_discovered_projects(conn)?;
    Ok(items
        .into_iter()
        .find(|p| p.canonical_path.eq_ignore_ascii_case(canonical_path)))
}

pub fn register_project_explicit(
    conn: &Connection,
    raw_path: &str,
    mark_used_now: bool,
) -> Result<DiscoveredProjectRecord, String> {
    if is_reparse_or_symlink(Path::new(raw_path.trim())) {
        return Err("Refusing symlink or NTFS junction project directory".to_string());
    }
    let ws = canonicalize_workspace_root(raw_path)?;
    if is_forbidden_broad_root(&ws.canonical_root) {
        return Err(format!(
            "Refusing system or root directory '{}' as a workspace",
            ws.display_root
        ));
    }
    let roots = ensure_default_approved_roots_if_empty(conn)?;
    let mut matching_root = roots.iter().find(|r| {
        r.enabled && is_same_or_descendant_path(&ws.canonical_root, Path::new(&r.canonical_path))
    }).cloned();

    if matching_root.is_none() {
        let label = ws
            .canonical_root
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Picked Folder");
        matching_root = Some(upsert_approved_root(
            conn,
            label,
            &ws.display_root,
            "folder_picker",
            true,
        )?);
    }

    let (ptype, markers, is_git, branch) = detect_project_markers(&ws.canonical_root)
        .unwrap_or_else(|| ("folder".to_string(), vec!["folder_picker".to_string()], false, None));
    let display_name = ws
        .canonical_root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Workspace")
        .to_string();
    let now_opt = if mark_used_now { Some(current_utc_iso()) } else { None };

    upsert_project_row(
        conn,
        ProjectUpsertSpec {
            display_name: &display_name,
            canon_path: &ws.display_root,
            approved_root_id: matching_root.as_ref().map(|r| r.id.as_str()),
            project_type: &ptype,
            markers: &markers,
            is_git_repo: is_git,
            git_branch: branch.as_deref(),
            last_used_at: now_opt.as_deref(),
        },
    )
}

pub fn scan_approved_roots_bounded<F>(
    conn: &Connection,
    scan_id: &str,
    root_id: Option<&str>,
    cancel_flag: &AtomicBool,
    mut on_progress: F,
) -> Result<ProjectScanSummary, String>
where
    F: FnMut(ProjectScanProgress),
{
    let started = Instant::now();
    let roots = ensure_default_approved_roots_if_empty(conn)?;
    let targets: Vec<ApprovedRootRecord> = roots
        .into_iter()
        .filter(|r| r.enabled && root_id.map(|id| r.id == id).unwrap_or(true))
        .collect();

    let mut scanned_dirs = 0usize;
    let mut skipped_reparse = 0usize;
    let mut found_projects = Vec::new();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    let mut cancelled = false;

    for root in targets {
        if cancel_flag.load(Ordering::Relaxed)
            || scanned_dirs >= MAX_SCAN_ENTRIES
            || found_projects.len() >= MAX_SCAN_PROJECTS
            || started.elapsed() >= Duration::from_secs(MAX_SCAN_DURATION_SECS)
        {
            cancelled = cancel_flag.load(Ordering::Relaxed);
            break;
        }
        let raw_root = Path::new(&root.canonical_path);
        if !raw_root.is_dir() || is_reparse_or_symlink(raw_root) {
            continue;
        }
        let Ok(root_ws) = canonicalize_workspace_root(&root.canonical_path) else {
            continue;
        };

        let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
        queue.push_back((root_ws.canonical_root.clone(), 0));

        while let Some((dir, depth)) = queue.pop_front() {
            if cancel_flag.load(Ordering::Relaxed) {
                cancelled = true;
                break;
            }
            if scanned_dirs >= MAX_SCAN_ENTRIES
                || found_projects.len() >= MAX_SCAN_PROJECTS
                || started.elapsed() >= Duration::from_secs(MAX_SCAN_DURATION_SECS)
            {
                break;
            }
            if is_reparse_or_symlink(&dir) {
                skipped_reparse += 1;
                continue;
            }
            let Ok(canon_dir_raw) = fs::canonicalize(&dir) else {
                continue;
            };
            let canon_dir = strip_win32_verbatim_prefix(&canon_dir_raw);
            if !is_same_or_descendant_path(&canon_dir, &root_ws.canonical_root) {
                skipped_reparse += 1;
                continue;
            }
            let visit_key = canon_dir.to_string_lossy().to_ascii_lowercase();
            if !visited_dirs.insert(visit_key) {
                continue;
            }

            scanned_dirs += 1;
            if scanned_dirs.is_multiple_of(25) {
                on_progress(ProjectScanProgress {
                    scan_id: scan_id.to_string(),
                    scanned_dirs,
                    found_projects: found_projects.len(),
                    current_path: canon_dir.to_string_lossy().to_string(),
                    done: false,
                    cancelled: false,
                });
            }

            if depth > 0 {
                if let Some((ptype, markers, is_git, branch)) = detect_project_markers(&canon_dir) {
                    let display_name = canon_dir
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("Project")
                        .to_string();
                    if let Ok(rec) = upsert_project_row(
                        conn,
                        ProjectUpsertSpec {
                            display_name: &display_name,
                            canon_path: &canon_dir.to_string_lossy(),
                            approved_root_id: Some(&root.id),
                            project_type: &ptype,
                            markers: &markers,
                            is_git_repo: is_git,
                            git_branch: branch.as_deref(),
                            last_used_at: None,
                        },
                    ) {
                        found_projects.push(rec);
                    }
                    // Stop descending inside an identified project root (avoid nested sample/test subprojects)
                    if is_git {
                        continue;
                    }
                }
            }

            if depth >= MAX_SCAN_DEPTH {
                continue;
            }
            let Ok(entries) = fs::read_dir(&canon_dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().to_string();
                if should_skip_dir_name(&name) {
                    continue;
                }
                if is_reparse_or_symlink(&path) {
                    skipped_reparse += 1;
                    continue;
                }
                if let Ok(ft) = entry.file_type() {
                    if ft.is_dir() {
                        queue.push_back((path, depth + 1));
                    }
                }
            }
        }

        let _ = conn.execute(
            "UPDATE approved_roots SET last_scanned_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![current_utc_iso(), root.id],
        );
    }

    on_progress(ProjectScanProgress {
        scan_id: scan_id.to_string(),
        scanned_dirs,
        found_projects: found_projects.len(),
        current_path: String::new(),
        done: true,
        cancelled,
    });

    Ok(ProjectScanSummary {
        scan_id: scan_id.to_string(),
        scanned_dirs,
        skipped_reparse,
        found_projects: found_projects.len(),
        cancelled,
        duration_ms: started.elapsed().as_millis() as u64,
        projects: found_projects,
    })
}

fn tokenize_query(raw: &str) -> Vec<String> {
    const STOP_WORDS: &[&str] = &[
        "atlas", "open", "go", "to", "my", "on", "in", "the", "project", "named", "called",
        "folder", "repo", "repository", "workspace", "use", "worked", "yesterday", "today",
        "recent", "latest", "this", "run", "coding", "task", "please", "find",
    ];
    raw.to_ascii_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|tok| tok.len() >= 2 && !STOP_WORDS.contains(tok))
        .map(str::to_string)
        .collect()
}

pub fn search_approved_projects(
    conn: &Connection,
    raw_query: &str,
    limit: usize,
) -> Result<ProjectResolutionResult, String> {
    let roots = ensure_default_approved_roots_if_empty(conn)?;
    let projects = list_discovered_projects(conn)?;
    let q_trim = raw_query.trim();
    let q_lower = q_trim.to_ascii_lowercase();
    let recent_intent = q_lower.contains("yesterday")
        || q_lower.contains("recent")
        || q_lower.contains("last worked");
    let tokens = tokenize_query(q_trim);

    let mut matches: Vec<ProjectCandidateMatch> = Vec::new();
    for proj in projects {
        let proj_path = Path::new(&proj.canonical_path);
        if is_reparse_or_symlink(proj_path) {
            continue;
        }
        let Ok(ws) = canonicalize_workspace_root(&proj.canonical_path) else {
            continue;
        };
        let approved_member = roots.iter().any(|r| {
            r.enabled && is_same_or_descendant_path(&ws.canonical_root, Path::new(&r.canonical_path))
        });
        if !approved_member {
            continue;
        }

        let name_lower = proj.display_name.to_ascii_lowercase();
        let name_compact: String = name_lower.chars().filter(|c| c.is_alphanumeric()).collect();
        let loc_lower = proj.location_label.to_ascii_lowercase();
        let path_lower = proj.canonical_path.to_ascii_lowercase();
        let mut metadata_aliases: Vec<String> = Vec::new();
        for rel in [".atelier.json", "package.json", "client/atelier-planner/package.json"] {
            let p = proj_path.join(rel);
            if p.is_file() {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if raw.len() <= 32 * 1024 {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                            for key in ["name", "productName", "displayName"] {
                                if let Some(s) = val.get(key).and_then(|v| v.as_str()) {
                                    metadata_aliases.push(s.to_ascii_lowercase());
                                }
                            }
                        }
                    }
                }
            }
        }
        let readme_path = proj_path.join("README.md");
        if readme_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&readme_path) {
                if let Some(first_h) = raw.lines().take(6).find(|l| l.trim_start().starts_with('#')) {
                    metadata_aliases.push(first_h.trim_start_matches('#').trim().to_ascii_lowercase());
                }
            }
        }

        let mut score = 0.0_f64;
        let mut reasons: Vec<&str> = Vec::new();

        if !q_lower.is_empty() && name_lower == q_lower {
            score += 0.98;
            reasons.push("exact name match");
        } else if !tokens.is_empty() {
            let joined_tok = tokens.join("");
            if !joined_tok.is_empty() && name_compact == joined_tok {
                score += 0.94;
                reasons.push("normalized exact match");
            } else {
                let mut matched_name = 0usize;
                let mut matched_loc = 0usize;
                let mut matched_meta = 0usize;
                for tok in &tokens {
                    if name_lower.contains(tok) {
                        matched_name += 1;
                    } else if metadata_aliases.iter().any(|a| a.contains(tok)) {
                        matched_meta += 1;
                    } else if loc_lower.contains(tok) || path_lower.contains(tok) {
                        matched_loc += 1;
                    }
                }
                if matched_name > 0 {
                    score += 0.50 + 0.35 * (matched_name as f64 / tokens.len() as f64);
                    reasons.push("name token match");
                }
                if matched_meta > 0 {
                    score += 0.45 + 0.35 * (matched_meta as f64 / tokens.len() as f64);
                    reasons.push("project manifest match");
                }
                if matched_loc > 0 {
                    score += 0.15 * (matched_loc as f64 / tokens.len() as f64);
                    reasons.push("location/root match");
                }
            }
        }

        if recent_intent && proj.last_used_at.is_some() {
            score += if tokens.is_empty() { 0.75 } else { 0.15 };
            reasons.push("recently used");
        } else if q_lower.is_empty() && proj.last_used_at.is_some() {
            score += 0.5;
            reasons.push("recent project");
        }

        let clamped = score.min(1.0);
        if clamped >= 0.40 || q_lower.is_empty() {
            matches.push(ProjectCandidateMatch {
                project: proj,
                confidence: clamped,
                match_reason: if reasons.is_empty() {
                    "approved workspace".to_string()
                } else {
                    reasons.join(" · ")
                },
                approved_root_membership: true,
            });
        }
    }

    matches.sort_by(|a, b| {
        b.confidence
            .partial_cmp(&a.confidence)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                b.project
                    .last_used_at
                    .as_deref()
                    .unwrap_or("")
                    .cmp(a.project.last_used_at.as_deref().unwrap_or(""))
            })
    });
    matches.truncate(limit.clamp(1, 50));

    if matches.is_empty() {
        return Ok(ProjectResolutionResult {
            status: "not_found".to_string(),
            query: raw_query.to_string(),
            selected: None,
            candidates: vec![],
            reason: "No matching project found inside user-approved folders. Scan approved roots or browse with the folder picker.".to_string(),
        });
    }

    if q_lower.is_empty() {
        return Ok(ProjectResolutionResult {
            status: "matched".to_string(),
            query: raw_query.to_string(),
            selected: matches.first().cloned(),
            candidates: matches,
            reason: "Listed verified projects from user-approved roots.".to_string(),
        });
    }

    let top = &matches[0];
    let second_conf = matches.get(1).map(|m| m.confidence).unwrap_or(0.0);
    let clear_winner = top.confidence >= 0.72
        && (matches.len() == 1 || (top.confidence - second_conf) >= 0.15);

    if clear_winner || (matches.len() == 1 && top.confidence >= 0.55) {
        let selected = top.clone();
        let reason = format!(
            "Resolved '{}' ({:.0}% match).",
            selected.project.display_name,
            selected.confidence * 100.0
        );
        return Ok(ProjectResolutionResult {
            status: "matched".to_string(),
            query: raw_query.to_string(),
            selected: Some(selected),
            candidates: matches,
            reason,
        });
    }

    Ok(ProjectResolutionResult {
        status: "ambiguous".to_string(),
        query: raw_query.to_string(),
        selected: None,
        candidates: matches,
        reason: "Multiple candidate projects match closely; choose the exact project before running code tools.".to_string(),
    })
}
