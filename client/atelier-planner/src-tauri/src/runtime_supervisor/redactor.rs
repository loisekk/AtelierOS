use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::PathBuf;

use crate::vault::ZeroizingSecret;

pub const DEFAULT_MAX_TRANSCRIPT_FILE_BYTES: usize = 1024 * 1024; // 1 MiB per file
pub const DEFAULT_MAX_ROTATED_FILES: usize = 3;
const REDACTED_MARKER: &str = "[REDACTED]";
const MAX_PENDING_BYTES: usize = 256;

const TOKEN_PREFIXES: &[&str] = &[
    "sk-",
    "AIza",
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "github_pat_",
    "xoxb-",
    "xoxp-",
    "xoxa-",
    "AKIA",
    "ATELIER_GATEWAY_TOKEN=",
    "ATELIER_SUPERVISOR_TOKEN=",
    "ATELIER_UI_WS_TOKEN=",
];

const BEARER_PREFIX: &str = "Bearer ";

fn is_token_body_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'~' | b'+' | b'/' | b'=')
}

fn is_token_delimiter(b: u8) -> bool {
    !is_token_body_byte(b)
}

fn min_body_len_for_prefix(prefix: &str) -> usize {
    match prefix {
        "AKIA" => 16,
        "Bearer " => 16,
        _ if prefix.starts_with("ATELIER_") => 12,
        _ => 12,
    }
}

/// Cross-chunk streaming secret redactor + bounded rotated transcript writer.
pub struct StreamRedactor {
    known_secrets: Vec<ZeroizingSecret>,
    pending: String,
    suppress_line_values: bool,
}

impl StreamRedactor {
    pub fn new(raw_secrets: Vec<String>) -> Self {
        let mut known_secrets: Vec<ZeroizingSecret> = raw_secrets
            .into_iter()
            .filter(|s| s.trim().len() >= 6)
            .map(ZeroizingSecret::new)
            .collect();
        known_secrets.sort_by_key(|s| std::cmp::Reverse(s.as_str().len()));
        Self {
            known_secrets,
            pending: String::new(),
            suppress_line_values: false,
        }
    }

    pub fn suppress_until_newline(&mut self) {
        self.suppress_line_values = true;
    }

    /// Processes the next UTF-8 text chunk, holding back only the shortest trailing slice
    /// that could form the start of a split secret before the next chunk arrives.
    pub fn push_chunk(&mut self, incoming: &str) -> String {
        if incoming.is_empty() && self.pending.is_empty() {
            return String::new();
        }
        self.pending.push_str(incoming);
        self.process_buffer(false)
    }

    /// Redacts complete secrets, known vault tokens, and active no-echo lines immediately
    /// WITHOUT holding back trailing partial prefixes (such as `'s'`, `'g'`, `'x'`, `'A'`, `'B'`),
    /// which would otherwise swallow interactive ConPTY keystroke echo.
    pub fn redact_live_chunk(&mut self, incoming: &str) -> String {
        if incoming.is_empty() {
            return String::new();
        }
        let mut buf = incoming.to_string();
        if self.suppress_line_values {
            buf = self.apply_no_echo_line_suppression(&buf);
        }
        for secret in &self.known_secrets {
            let needle = secret.as_str();
            if buf.contains(needle) {
                buf = buf.replace(needle, REDACTED_MARKER);
            }
        }
        // Pass is_eof=true only for complete token/assignment matching without mutating suppress_line_values.
        let saved_suppress = self.suppress_line_values;
        let out = self.redact_structured_tokens(&buf, true);
        self.suppress_line_values = saved_suppress;
        out
    }

    /// Flushes and redacts all remaining buffered text on stream EOF.
    pub fn finish(&mut self) -> String {
        if self.pending.is_empty() {
            return String::new();
        }
        self.process_buffer(true)
    }

    fn process_buffer(&mut self, is_eof: bool) -> String {
        let mut buf = std::mem::take(&mut self.pending);

        if self.suppress_line_values {
            buf = self.apply_no_echo_line_suppression(&buf);
        }

        // 1. Replace exact literal vault / supervisor secrets completely present in buffer.
        for secret in &self.known_secrets {
            let needle = secret.as_str();
            if buf.contains(needle) {
                buf = buf.replace(needle, REDACTED_MARKER);
            }
        }

        // 2. Replace recognized key/token formats and sensitive `key=value` / `password: ...` prompts.
        buf = self.redact_structured_tokens(&buf, is_eof);

        if is_eof {
            self.suppress_line_values = false;
            return buf;
        }

        // 3. Determine if the trailing tail could be a secret split across chunk boundaries.
        let hold_from = self.compute_split_hold_index(&buf);
        if hold_from < buf.len() {
            let tail = buf[hold_from..].to_string();
            if tail.len() <= MAX_PENDING_BYTES {
                self.pending = tail;
                return buf[..hold_from].to_string();
            }
        }

        buf
    }

    fn apply_no_echo_line_suppression(&mut self, text: &str) -> String {
        let mut out = String::with_capacity(text.len());
        let mut chars = text.chars().peekable();
        while let Some(c) = chars.next() {
            if !self.suppress_line_values {
                out.push(c);
                out.extend(chars);
                break;
            }
            if c == '\n' {
                self.suppress_line_values = false;
                out.push(c);
                out.extend(chars);
                break;
            } else if c == '\r' {
                out.push(c);
            } else if !c.is_control() {
                // Drain non-control characters on suppressed echo line up to newline.
                let mut saw_newline = false;
                while let Some(&next_c) = chars.peek() {
                    if next_c == '\n' {
                        saw_newline = true;
                        break;
                    }
                    chars.next();
                }
                out.push_str(REDACTED_MARKER);
                if saw_newline {
                    self.suppress_line_values = false;
                }
            } else {
                out.push(c);
            }
        }
        out
    }

    fn redact_structured_tokens(&self, input: &str, is_eof: bool) -> String {
        let bytes = input.as_bytes();
        let mut out = String::with_capacity(input.len());
        let mut i = 0usize;

        while i < bytes.len() {
            // Check inline prompt assignments like `password: xyz`, `api_key=xyz`, `secret: xyz`
            if let Some((label_end, val_end, terminated)) = match_credential_assignment(input, i) {
                if terminated || is_eof {
                    out.push_str(&input[i..label_end]);
                    out.push_str(REDACTED_MARKER);
                    i = val_end;
                    continue;
                }
            }

            if bytes[i..].starts_with(BEARER_PREFIX.as_bytes()) {
                let tok_start = i + BEARER_PREFIX.len();
                let tok_end = scan_token_end(bytes, tok_start);
                if (tok_end < bytes.len() || is_eof)
                    && tok_end.saturating_sub(tok_start) >= min_body_len_for_prefix(BEARER_PREFIX)
                {
                    out.push_str(BEARER_PREFIX);
                    out.push_str(REDACTED_MARKER);
                    i = tok_end;
                    continue;
                }
            }

            let mut matched_prefix: Option<&str> = None;
            for &prefix in TOKEN_PREFIXES {
                if bytes[i..].starts_with(prefix.as_bytes()) {
                    matched_prefix = Some(prefix);
                    break;
                }
            }

            if let Some(prefix) = matched_prefix {
                let boundary_ok = i == 0 || is_token_delimiter(bytes[i - 1]);
                if boundary_ok {
                    let body_start = i + prefix.len();
                    let tok_end = scan_token_end(bytes, body_start);
                    if (tok_end < bytes.len() || is_eof)
                        && tok_end.saturating_sub(body_start) >= min_body_len_for_prefix(prefix)
                    {
                        if prefix.ends_with('=') {
                            out.push_str(prefix);
                        }
                        out.push_str(REDACTED_MARKER);
                        i = tok_end;
                        continue;
                    }
                }
            }

            // Advance one valid UTF-8 character.
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }

        out
    }

    fn compute_split_hold_index(&self, buf: &str) -> usize {
        if buf.is_empty() {
            return 0;
        }
        let tail_search_start = floor_char_boundary(buf, buf.len().saturating_sub(MAX_PENDING_BYTES));
        let mut hold_at = buf.len();

        // Check partial prefixes of registered literal secrets at the end of buffer.
        for secret in &self.known_secrets {
            let s = secret.as_str();
            let max_prefix = s.len().saturating_sub(1);
            for k in (1..=max_prefix).rev() {
                if buf.len() >= k && buf.ends_with(&s[..k]) {
                    let cand = buf.len() - k;
                    if cand < hold_at {
                        hold_at = cand;
                    }
                    break;
                }
            }
        }

        // Check unterminated token prefix/body at end of buffer (e.g. `sk-proj-abc` split mid-token).
        let bytes = buf.as_bytes();
        let mut idx = tail_search_start;
        while idx < buf.len() {
            if !buf.is_char_boundary(idx) {
                idx += 1;
                continue;
            }
            for &prefix in TOKEN_PREFIXES.iter().chain(std::iter::once(&BEARER_PREFIX)) {
                let rem = &buf[idx..];
                if rem.starts_with(prefix) {
                    let body_end = scan_token_end(bytes, idx + prefix.len());
                    if body_end == buf.len() && idx < hold_at {
                        hold_at = idx;
                    }
                } else if prefix.starts_with(rem) && !rem.is_empty() && idx < hold_at {
                    hold_at = idx;
                }
            }
            if let Some((_, val_end, terminated)) = match_credential_assignment(buf, idx) {
                if !terminated && val_end == buf.len() && idx < hold_at {
                    hold_at = idx;
                }
            }
            idx += buf[idx..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        }

        hold_at
    }
}

fn scan_token_end(bytes: &[u8], start: usize) -> usize {
    let mut pos = start;
    while pos < bytes.len() && is_token_body_byte(bytes[pos]) {
        pos += 1;
    }
    pos
}

fn floor_char_boundary(s: &str, mut index: usize) -> usize {
    if index >= s.len() {
        return s.len();
    }
    while index > 0 && !s.is_char_boundary(index) {
        index -= 1;
    }
    index
}

/// Detects `password: <value>`, `passphrase=<value>`, `api_key: <value>` assignments.
/// Returns `Some((label_including_sep_end, value_end, ends_with_newline_or_delim))`.
fn match_credential_assignment(input: &str, pos: usize) -> Option<(usize, usize, bool)> {
    const LABELS: &[&str] = &["password", "passphrase", "api_key", "apikey", "client_secret"];
    if pos > 0 {
        let prev = input.as_bytes()[pos - 1];
        if prev.is_ascii_alphanumeric() || prev == b'_' {
            return None;
        }
    }
    let slice = &input[pos..];
    let lower_head: String = slice.chars().take(20).collect::<String>().to_ascii_lowercase();
    let matched_label = LABELS.iter().find(|&&lbl| lower_head.starts_with(lbl))?;
    let mut cursor = matched_label.len();
    let bytes = slice.as_bytes();
    while cursor < bytes.len() && bytes[cursor] == b' ' {
        cursor += 1;
    }
    if cursor >= bytes.len() || !matches!(bytes[cursor], b':' | b'=') {
        return None;
    }
    cursor += 1;
    while cursor < bytes.len() && bytes[cursor] == b' ' {
        cursor += 1;
    }
    let label_end = pos + cursor;
    let mut val_cursor = cursor;
    let mut terminated = false;
    while val_cursor < bytes.len() {
        let b = bytes[val_cursor];
        if matches!(b, b'\r' | b'\n' | b'\x1b' | b' ' | b'\t') {
            terminated = true;
            break;
        }
        val_cursor += 1;
    }
    if val_cursor == cursor {
        return None;
    }
    Some((label_end, pos + val_cursor, terminated))
}

/// Bounded rotated log writer persisting ONLY pre-redacted text batches.
pub struct TranscriptWriter {
    base_path: PathBuf,
    max_file_bytes: usize,
    max_rotations: usize,
    current_bytes: usize,
    writer: BufWriter<File>,
}

impl TranscriptWriter {
    pub fn open(base_path: PathBuf) -> Result<Self, String> {
        Self::open_with_limits(
            base_path,
            DEFAULT_MAX_TRANSCRIPT_FILE_BYTES,
            DEFAULT_MAX_ROTATED_FILES,
        )
    }

    pub fn open_with_limits(
        base_path: PathBuf,
        max_file_bytes: usize,
        max_rotations: usize,
    ) -> Result<Self, String> {
        if let Some(parent) = base_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating transcript directory '{}': {e}", parent.display()))?;
        }
        let existing_len = fs::metadata(&base_path).map(|m| m.len() as usize).unwrap_or(0);
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&base_path)
            .map_err(|e| format!("Failed opening transcript '{}': {e}", base_path.display()))?;
        Ok(Self {
            base_path,
            max_file_bytes: max_file_bytes.max(1024),
            max_rotations: max_rotations.max(1),
            current_bytes: existing_len,
            writer: BufWriter::new(file),
        })
    }

    pub fn write_redacted(&mut self, text: &str) -> Result<(), String> {
        if text.is_empty() {
            return Ok(());
        }
        let bytes = text.as_bytes();
        if self.current_bytes > 0 && self.current_bytes + bytes.len() > self.max_file_bytes {
            self.rotate()?;
        }
        self.writer
            .write_all(bytes)
            .map_err(|e| format!("Failed writing transcript chunk: {e}"))?;
        self.writer
            .flush()
            .map_err(|e| format!("Failed flushing transcript chunk: {e}"))?;
        self.current_bytes += bytes.len();
        Ok(())
    }

    fn rotate(&mut self) -> Result<(), String> {
        self.writer
            .flush()
            .map_err(|e| format!("Failed flushing transcript before rotation: {e}"))?;

        for idx in (1..=self.max_rotations).rev() {
            let dst = PathBuf::from(format!("{}.{}", self.base_path.display(), idx));
            if idx == self.max_rotations {
                let _ = fs::remove_file(&dst);
            }
            if idx == 1 {
                if self.base_path.exists() {
                    let _ = fs::rename(&self.base_path, &dst);
                }
            } else {
                let src = PathBuf::from(format!("{}.{}", self.base_path.display(), idx - 1));
                if src.exists() {
                    let _ = fs::rename(&src, &dst);
                }
            }
        }

        let new_file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&self.base_path)
            .map_err(|e| format!("Failed reopening rotated transcript '{}': {e}", self.base_path.display()))?;
        self.writer = BufWriter::new(new_file);
        self.current_bytes = 0;
        Ok(())
    }
}
