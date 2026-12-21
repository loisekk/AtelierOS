use std::fmt;
use std::ptr;

use serde::{Deserialize, Serialize};

use crate::migrations::{sanitize_provider_id, validate_secret_ref};

const MAX_SECRET_BYTES: usize = 2048;

pub struct ZeroizingSecret {
    inner: String,
}

impl ZeroizingSecret {
    pub fn new(value: String) -> Self {
        Self { inner: value }
    }

    pub fn as_str(&self) -> &str {
        &self.inner
    }
}

impl Drop for ZeroizingSecret {
    fn drop(&mut self) {
        let bytes = unsafe { self.inner.as_mut_vec() };
        for b in bytes.iter_mut() {
            unsafe {
                ptr::write_volatile(b, 0);
            }
        }
        bytes.clear();
    }
}

impl fmt::Debug for ZeroizingSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ZeroizingSecret([REDACTED])")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VaultSecretStatus {
    pub provider_id: String,
    pub secret_ref: String,
    pub has_secret: bool,
    pub masked_hint: Option<String>,
}

pub fn build_secret_ref(provider_id: &str) -> Result<String, String> {
    let safe_id = sanitize_provider_id(provider_id)?;
    Ok(format!("atelier:provider:{safe_id}"))
}

pub fn build_mcp_secret_ref(server_id: &str) -> Result<String, String> {
    let safe_id = sanitize_provider_id(server_id)?;
    Ok(format!("atelier:mcp:{safe_id}"))
}

pub fn make_mcp_env_vault_id(server_id: &str, env_key: &str) -> Result<String, String> {
    let safe_srv = sanitize_provider_id(server_id)?;
    let safe_key = sanitize_provider_id(env_key)?;
    let combined = format!("{safe_srv}__{safe_key}");
    if combined.len() > 64 {
        return Err("MCP env secret vault identifier exceeds 64 characters".to_string());
    }
    Ok(combined)
}

pub fn build_mcp_env_secret_ref(server_id: &str, env_key: &str) -> Result<String, String> {
    let id = make_mcp_env_vault_id(server_id, env_key)?;
    Ok(format!("atelier:mcp_env:{id}"))
}

pub fn build_integration_secret_ref(integration_id: &str) -> Result<String, String> {
    let safe_id = sanitize_provider_id(integration_id)?;
    Ok(format!("atelier:integration:{safe_id}"))
}

pub fn build_integration_refresh_secret_ref(integration_id: &str) -> Result<String, String> {
    let safe_id = sanitize_provider_id(integration_id)?;
    Ok(format!("atelier:integration_refresh:{safe_id}"))
}

pub fn build_webhook_secret_ref(automation_id: &str) -> Result<String, String> {
    let safe_id = sanitize_provider_id(automation_id)?;
    Ok(format!("atelier:webhook:{safe_id}"))
}

pub fn build_tts_secret_ref(provider_id: &str) -> Result<String, String> {
    let safe_id = sanitize_provider_id(provider_id)?;
    Ok(format!("atelier:voice_tts:{safe_id}"))
}

pub fn mask_secret_hint(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() >= 8 {
        let suffix: String = chars[chars.len() - 4..].iter().collect();
        format!("••••{suffix}")
    } else if chars.len() >= 4 {
        let suffix: String = chars[chars.len() - 2..].iter().collect();
        format!("••••{suffix}")
    } else {
        "••••".to_string()
    }
}

fn validate_secret_input(raw: &str) -> Result<ZeroizingSecret, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("API secret cannot be empty".to_string());
    }
    if trimmed.len() > MAX_SECRET_BYTES {
        return Err(format!(
            "API secret exceeds maximum supported length ({MAX_SECRET_BYTES} bytes)"
        ));
    }
    Ok(ZeroizingSecret::new(trimmed.to_string()))
}

#[cfg(target_os = "windows")]
mod wincred {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    use super::{ZeroizingSecret, sanitize_provider_id};

    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const ERROR_NOT_FOUND: u32 = 1168;

    #[repr(C)]
    struct WinFiletime {
        dw_low_date_time: u32,
        dw_high_date_time: u32,
    }

    #[repr(C)]
    struct WinCredentialW {
        flags: u32,
        r#type: u32,
        target_name: *mut u16,
        comment: *mut u16,
        last_written: WinFiletime,
        credential_blob_size: u32,
        credential_blob: *mut u8,
        persist: u32,
        attribute_count: u32,
        attributes: *mut c_void,
        target_alias: *mut u16,
        user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn CredWriteW(credential: *const WinCredentialW, flags: u32) -> i32;
        fn CredReadW(
            target_name: *const u16,
            r#type: u32,
            flags: u32,
            credential: *mut *mut WinCredentialW,
        ) -> i32;
        fn CredDeleteW(target_name: *const u16, r#type: u32, flags: u32) -> i32;
        fn CredFree(buffer: *const c_void);
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLastError() -> u32;
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn target_name_for_kind(kind: &str, id: &str) -> Result<String, String> {
        let safe_id = sanitize_provider_id(id)?;
        Ok(format!("AtelierOS/{kind}/{safe_id}"))
    }

    pub fn write_secret(kind: &str, id: &str, comment: &str, user_name: &str, secret: &ZeroizingSecret) -> Result<(), String> {
        let target = target_name_for_kind(kind, id)?;
        let mut target_w = to_wide_null(&target);
        let mut comment_w = to_wide_null(comment);
        let mut user_w = to_wide_null(user_name);

        let mut blob_bytes = secret.as_str().as_bytes().to_vec();
        let blob_size = u32::try_from(blob_bytes.len())
            .map_err(|_| "API secret length overflow".to_string())?;

        let cred = WinCredentialW {
            flags: 0,
            r#type: CRED_TYPE_GENERIC,
            target_name: target_w.as_mut_ptr(),
            comment: comment_w.as_mut_ptr(),
            last_written: WinFiletime {
                dw_low_date_time: 0,
                dw_high_date_time: 0,
            },
            credential_blob_size: blob_size,
            credential_blob: blob_bytes.as_mut_ptr(),
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: ptr::null_mut(),
            target_alias: ptr::null_mut(),
            user_name: user_w.as_mut_ptr(),
        };

        let ok = unsafe { CredWriteW(&cred, 0) };
        for b in blob_bytes.iter_mut() {
            unsafe {
                ptr::write_volatile(b, 0);
            }
        }

        if ok == 0 {
            let err = unsafe { GetLastError() };
            return Err(format!(
                "Windows Credential Manager failed storing secret (Win32 error {err})"
            ));
        }
        Ok(())
    }

    pub fn read_secret(kind: &str, id: &str) -> Result<Option<ZeroizingSecret>, String> {
        let target = target_name_for_kind(kind, id)?;
        let target_w = to_wide_null(&target);
        let mut cred_ptr: *mut WinCredentialW = ptr::null_mut();

        let ok = unsafe { CredReadW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred_ptr) };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            if err == ERROR_NOT_FOUND {
                return Ok(None);
            }
            return Err(format!(
                "Windows Credential Manager failed reading secret (Win32 error {err})"
            ));
        }

        if cred_ptr.is_null() {
            return Ok(None);
        }

        let res = unsafe {
            let cred = &*cred_ptr;
            if cred.credential_blob.is_null() || cred.credential_blob_size == 0 {
                Ok(None)
            } else {
                let slice =
                    std::slice::from_raw_parts(cred.credential_blob, cred.credential_blob_size as usize);
                let mut copied = slice.to_vec();
                let decoded = String::from_utf8(copied.clone())
                    .map_err(|_| "Stored credential blob is not valid UTF-8".to_string());
                for b in copied.iter_mut() {
                    ptr::write_volatile(b, 0);
                }
                decoded.map(|s| Some(ZeroizingSecret::new(s)))
            }
        };

        unsafe { CredFree(cred_ptr as *const c_void) };
        res
    }

    pub fn delete_secret(kind: &str, id: &str) -> Result<(), String> {
        let target = target_name_for_kind(kind, id)?;
        let target_w = to_wide_null(&target);
        let ok = unsafe { CredDeleteW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            if err == ERROR_NOT_FOUND {
                return Ok(());
            }
            return Err(format!(
                "Windows Credential Manager failed deleting secret (Win32 error {err})"
            ));
        }
        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
mod wincred {
    use super::ZeroizingSecret;

    pub fn write_secret(_kind: &str, _id: &str, _comment: &str, _user_name: &str, _secret: &ZeroizingSecret) -> Result<(), String> {
        Err("OS credential vault requires Windows Credential Manager on Windows hosts".to_string())
    }

    pub fn read_secret(_kind: &str, _id: &str) -> Result<Option<ZeroizingSecret>, String> {
        Err("OS credential vault requires Windows Credential Manager on Windows hosts".to_string())
    }

    pub fn delete_secret(_kind: &str, _id: &str) -> Result<(), String> {
        Err("OS credential vault requires Windows Credential Manager on Windows hosts".to_string())
    }
}

pub fn set_provider_secret(provider_id: &str, raw_secret: &str) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(provider_id)?;
    let secret_ref = build_secret_ref(&safe_id)?;
    let _ = validate_secret_ref(Some(&secret_ref))?;
    let secret = validate_secret_input(raw_secret)?;

    wincred::write_secret("provider", &safe_id, "AtelierOS Provider API Key", "atelier-provider-vault", &secret)?;
    let masked_hint = mask_secret_hint(secret.as_str());

    Ok(VaultSecretStatus {
        provider_id: safe_id,
        secret_ref,
        has_secret: true,
        masked_hint: Some(masked_hint),
    })
}

pub fn get_provider_secret_status(provider_id: &str) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(provider_id)?;
    let secret_ref = build_secret_ref(&safe_id)?;
    match wincred::read_secret("provider", &safe_id)? {
        Some(secret) => Ok(VaultSecretStatus {
            provider_id: safe_id,
            secret_ref,
            has_secret: true,
            masked_hint: Some(mask_secret_hint(secret.as_str())),
        }),
        None => Ok(VaultSecretStatus {
            provider_id: safe_id,
            secret_ref,
            has_secret: false,
            masked_hint: None,
        }),
    }
}

pub fn delete_provider_secret(provider_id: &str) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(provider_id)?;
    let secret_ref = build_secret_ref(&safe_id)?;
    wincred::delete_secret("provider", &safe_id)?;
    Ok(VaultSecretStatus {
        provider_id: safe_id,
        secret_ref,
        has_secret: false,
        masked_hint: None,
    })
}

/// Strictly internal Rust-to-sidecar resolver. Never expose through Tauri IPC to JS.
#[allow(dead_code)] // Wired to authenticated sidecar bridge in P1-04
pub(crate) fn read_provider_secret_internal(
    provider_id: &str,
) -> Result<Option<ZeroizingSecret>, String> {
    let safe_id = sanitize_provider_id(provider_id)?;
    wincred::read_secret("provider", &safe_id)
}

pub fn set_mcp_secret(server_id: &str, raw_secret: &str) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(server_id)?;
    let secret_ref = build_mcp_secret_ref(&safe_id)?;
    let secret = validate_secret_input(raw_secret)?;
    wincred::write_secret("mcp", &safe_id, "AtelierOS MCP Server Token", "atelier-mcp-vault", &secret)?;
    let masked_hint = mask_secret_hint(secret.as_str());
    Ok(VaultSecretStatus {
        provider_id: safe_id,
        secret_ref,
        has_secret: true,
        masked_hint: Some(masked_hint),
    })
}

pub fn get_mcp_secret_status(server_id: &str) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(server_id)?;
    let secret_ref = build_mcp_secret_ref(&safe_id)?;
    match wincred::read_secret("mcp", &safe_id)? {
        Some(secret) => Ok(VaultSecretStatus {
            provider_id: safe_id,
            secret_ref,
            has_secret: true,
            masked_hint: Some(mask_secret_hint(secret.as_str())),
        }),
        None => Ok(VaultSecretStatus {
            provider_id: safe_id,
            secret_ref,
            has_secret: false,
            masked_hint: None,
        }),
    }
}

pub fn delete_mcp_secret(server_id: &str) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(server_id)?;
    let secret_ref = build_mcp_secret_ref(&safe_id)?;
    wincred::delete_secret("mcp", &safe_id)?;
    Ok(VaultSecretStatus {
        provider_id: safe_id,
        secret_ref,
        has_secret: false,
        masked_hint: None,
    })
}

/// Strictly internal Rust supervisor resolver for trusted enabled MCP servers.
pub(crate) fn read_mcp_secret_internal(
    server_id: &str,
) -> Result<Option<ZeroizingSecret>, String> {
    let safe_id = sanitize_provider_id(server_id)?;
    wincred::read_secret("mcp", &safe_id)
}

fn set_scoped_secret(
    kind: &str,
    ref_prefix: &str,
    comment: &str,
    user_name: &str,
    id: &str,
    raw_secret: &str,
) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(id)?;
    let secret_ref = format!("{ref_prefix}{safe_id}");
    let secret = validate_secret_input(raw_secret)?;
    wincred::write_secret(kind, &safe_id, comment, user_name, &secret)?;
    Ok(VaultSecretStatus {
        provider_id: safe_id,
        secret_ref,
        has_secret: true,
        masked_hint: Some(mask_secret_hint(secret.as_str())),
    })
}

fn get_scoped_secret_status(
    kind: &str,
    ref_prefix: &str,
    id: &str,
) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(id)?;
    let secret_ref = format!("{ref_prefix}{safe_id}");
    match wincred::read_secret(kind, &safe_id)? {
        Some(secret) => Ok(VaultSecretStatus {
            provider_id: safe_id,
            secret_ref,
            has_secret: true,
            masked_hint: Some(mask_secret_hint(secret.as_str())),
        }),
        None => Ok(VaultSecretStatus {
            provider_id: safe_id,
            secret_ref,
            has_secret: false,
            masked_hint: None,
        }),
    }
}

fn delete_scoped_secret(kind: &str, ref_prefix: &str, id: &str) -> Result<VaultSecretStatus, String> {
    let safe_id = sanitize_provider_id(id)?;
    let secret_ref = format!("{ref_prefix}{safe_id}");
    wincred::delete_secret(kind, &safe_id)?;
    Ok(VaultSecretStatus {
        provider_id: safe_id,
        secret_ref,
        has_secret: false,
        masked_hint: None,
    })
}

pub fn set_mcp_env_secret(
    server_id: &str,
    env_key: &str,
    raw_secret: &str,
) -> Result<VaultSecretStatus, String> {
    let id = make_mcp_env_vault_id(server_id, env_key)?;
    set_scoped_secret(
        "mcp_env",
        "atelier:mcp_env:",
        "AtelierOS MCP Env Secret",
        "atelier-mcp-env-vault",
        &id,
        raw_secret,
    )
}

pub fn get_mcp_env_secret_status(
    server_id: &str,
    env_key: &str,
) -> Result<VaultSecretStatus, String> {
    let id = make_mcp_env_vault_id(server_id, env_key)?;
    get_scoped_secret_status("mcp_env", "atelier:mcp_env:", &id)
}

pub fn delete_mcp_env_secret(server_id: &str, env_key: &str) -> Result<VaultSecretStatus, String> {
    let id = make_mcp_env_vault_id(server_id, env_key)?;
    delete_scoped_secret("mcp_env", "atelier:mcp_env:", &id)
}

pub(crate) fn read_mcp_env_secret_internal(
    vault_id: &str,
) -> Result<Option<ZeroizingSecret>, String> {
    let safe_id = sanitize_provider_id(vault_id)?;
    wincred::read_secret("mcp_env", &safe_id)
}

pub fn set_integration_secret(
    integration_id: &str,
    raw_secret: &str,
) -> Result<VaultSecretStatus, String> {
    let _ = build_integration_secret_ref(integration_id)?;
    set_scoped_secret(
        "integration",
        "atelier:integration:",
        "AtelierOS Integration Credential",
        "atelier-integration-vault",
        integration_id,
        raw_secret,
    )
}

pub fn get_integration_secret_status(integration_id: &str) -> Result<VaultSecretStatus, String> {
    get_scoped_secret_status("integration", "atelier:integration:", integration_id)
}

pub fn delete_integration_secret(integration_id: &str) -> Result<VaultSecretStatus, String> {
    delete_scoped_secret("integration", "atelier:integration:", integration_id)
}

pub(crate) fn read_integration_secret_internal(
    integration_id: &str,
) -> Result<Option<ZeroizingSecret>, String> {
    let safe_id = sanitize_provider_id(integration_id)?;
    wincred::read_secret("integration", &safe_id)
}

pub fn set_integration_refresh_secret(
    integration_id: &str,
    raw_secret: &str,
) -> Result<VaultSecretStatus, String> {
    let _ = build_integration_refresh_secret_ref(integration_id)?;
    set_scoped_secret(
        "integration_refresh",
        "atelier:integration_refresh:",
        "AtelierOS Integration Refresh/Client Secret",
        "atelier-integration-refresh-vault",
        integration_id,
        raw_secret,
    )
}

#[allow(dead_code)]
pub fn get_integration_refresh_secret_status(
    integration_id: &str,
) -> Result<VaultSecretStatus, String> {
    get_scoped_secret_status(
        "integration_refresh",
        "atelier:integration_refresh:",
        integration_id,
    )
}

pub fn delete_integration_refresh_secret(
    integration_id: &str,
) -> Result<VaultSecretStatus, String> {
    delete_scoped_secret(
        "integration_refresh",
        "atelier:integration_refresh:",
        integration_id,
    )
}

pub(crate) fn read_integration_refresh_secret_internal(
    integration_id: &str,
) -> Result<Option<ZeroizingSecret>, String> {
    let safe_id = sanitize_provider_id(integration_id)?;
    wincred::read_secret("integration_refresh", &safe_id)
}

pub fn set_webhook_secret(
    automation_id: &str,
    raw_secret: &str,
) -> Result<VaultSecretStatus, String> {
    let _ = build_webhook_secret_ref(automation_id)?;
    set_scoped_secret(
        "webhook",
        "atelier:webhook:",
        "AtelierOS Automation Webhook HMAC Secret",
        "atelier-webhook-vault",
        automation_id,
        raw_secret,
    )
}

pub fn get_webhook_secret_status(automation_id: &str) -> Result<VaultSecretStatus, String> {
    get_scoped_secret_status("webhook", "atelier:webhook:", automation_id)
}

pub fn delete_webhook_secret(automation_id: &str) -> Result<VaultSecretStatus, String> {
    delete_scoped_secret("webhook", "atelier:webhook:", automation_id)
}

pub(crate) fn read_webhook_secret_internal(
    automation_id: &str,
) -> Result<Option<ZeroizingSecret>, String> {
    let safe_id = sanitize_provider_id(automation_id)?;
    wincred::read_secret("webhook", &safe_id)
}

pub fn set_tts_secret(provider_id: &str, raw_secret: &str) -> Result<VaultSecretStatus, String> {
    let _ = build_tts_secret_ref(provider_id)?;
    set_scoped_secret(
        "voice_tts",
        "atelier:voice_tts:",
        "AtelierOS Voice TTS API Key",
        "atelier-voice-tts-vault",
        provider_id,
        raw_secret,
    )
}

pub fn get_tts_secret_status(provider_id: &str) -> Result<VaultSecretStatus, String> {
    get_scoped_secret_status("voice_tts", "atelier:voice_tts:", provider_id)
}

pub fn delete_tts_secret(provider_id: &str) -> Result<VaultSecretStatus, String> {
    delete_scoped_secret("voice_tts", "atelier:voice_tts:", provider_id)
}

pub(crate) fn read_tts_secret_internal(
    provider_id: &str,
) -> Result<Option<ZeroizingSecret>, String> {
    let safe_id = sanitize_provider_id(provider_id)?;
    wincred::read_secret("voice_tts", &safe_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestVaultCleanup(String);

    impl Drop for TestVaultCleanup {
        fn drop(&mut self) {
            let _ = delete_provider_secret(&self.0);
        }
    }

    #[test]
    fn vault_masks_hints_without_exposing_prefix_or_full_key() {
        assert_eq!(mask_secret_hint("sk-proj-1234567890abcd"), "••••abcd");
        assert_eq!(mask_secret_hint("abcdef"), "••••ef");
        assert_eq!(mask_secret_hint("abc"), "••••");
        assert!(format!("{:?}", ZeroizingSecret::new("sk-topsecret".to_string())).contains("REDACTED"));
        assert!(!format!("{:?}", ZeroizingSecret::new("sk-topsecret".to_string())).contains("sk-topsecret"));
    }

    #[test]
    fn vault_rejects_empty_and_oversized_secrets() {
        assert!(set_provider_secret("openai_test", "   ").is_err());
        let huge = "x".repeat(MAX_SECRET_BYTES + 1);
        assert!(set_provider_secret("openai_test", &huge).is_err());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_credential_manager_roundtrip_replace_delete_and_redaction() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let test_provider = format!("atelier_vault_test_{}_{}", std::process::id(), nanos);
        let _cleanup = TestVaultCleanup(test_provider.clone());

        // Initially absent
        let initial = get_provider_secret_status(&test_provider).expect("status before insert");
        assert!(!initial.has_secret);
        assert!(initial.masked_hint.is_none());
        assert_eq!(initial.secret_ref, format!("atelier:provider:{test_provider}"));

        // Save first secret
        let raw_v1 = "sk-atelier-test-9876543210-zyxw";
        let stored = set_provider_secret(&test_provider, raw_v1).expect("store credential");
        assert!(stored.has_secret);
        assert_eq!(stored.masked_hint.as_deref(), Some("••••zyxw"));
        let serialized_status = serde_json::to_string(&stored).expect("serialize status");
        assert!(!serialized_status.contains(raw_v1));
        assert!(!serialized_status.contains("sk-atelier"));

        let checked = get_provider_secret_status(&test_provider).expect("status after store");
        assert!(checked.has_secret);
        assert_eq!(checked.masked_hint.as_deref(), Some("••••zyxw"));

        // Internal Rust resolver recovers exact secret in memory only
        let internal = read_provider_secret_internal(&test_provider)
            .expect("internal read")
            .expect("secret present");
        assert_eq!(internal.as_str(), raw_v1);
        drop(internal);

        // Replace existing key
        let raw_v2 = "sk-atelier-rotated-11223344-abcd";
        let replaced = set_provider_secret(&test_provider, raw_v2).expect("replace credential");
        assert!(replaced.has_secret);
        assert_eq!(replaced.masked_hint.as_deref(), Some("••••abcd"));
        let internal2 = read_provider_secret_internal(&test_provider)
            .expect("internal read replaced")
            .expect("replaced secret present");
        assert_eq!(internal2.as_str(), raw_v2);

        // Delete credential and confirm unretrievable + idempotent delete
        let deleted = delete_provider_secret(&test_provider).expect("delete credential");
        assert!(!deleted.has_secret);
        assert!(deleted.masked_hint.is_none());
        assert!(read_provider_secret_internal(&test_provider)
            .expect("read after delete")
            .is_none());
        let after_delete = get_provider_secret_status(&test_provider).expect("status after delete");
        assert!(!after_delete.has_secret);
        assert!(delete_provider_secret(&test_provider).is_ok());
    }

    #[test]
    fn windows_credential_manager_tts_secret_roundtrip_and_redaction() {
        let test_provider = format!(
            "fish_audio_p10_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(1)
        );
        let _cleanup = crate::vault::delete_tts_secret(&test_provider);
        let raw_key = "fish_live_test_secret_token_9876";
        let stored = set_tts_secret(&test_provider, raw_key).expect("store tts secret");
        assert!(stored.has_secret);
        assert_eq!(stored.masked_hint.as_deref(), Some("••••9876"));
        let json_status = serde_json::to_string(&stored).expect("serialize status");
        assert!(!json_status.contains("fish_live_test"));

        let internal = read_tts_secret_internal(&test_provider)
            .expect("read tts internal")
            .expect("tts secret present");
        assert_eq!(internal.as_str(), raw_key);
        drop(internal);

        let deleted = delete_tts_secret(&test_provider).expect("delete tts secret");
        assert!(!deleted.has_secret);
        assert!(read_tts_secret_internal(&test_provider)
            .expect("after delete")
            .is_none());
    }
}
