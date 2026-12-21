use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter};

pub const GITHUB_REPO: &str = "catowic/Socialess_Social";
pub const MANIFEST_URL: &str =
    "https://github.com/catowic/Socialess_Social/releases/download/latest/latest.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub commit: String,
    #[serde(default)]
    pub published_at: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default = "default_asset_name")]
    pub asset_name: String,
    pub download_url: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub size_bytes: u64,
}

fn default_asset_name() -> String {
    "kordon-p2p.exe".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub current_commit: String,
    pub latest_version: String,
    pub latest_commit: String,
    pub has_update: bool,
    pub release_notes: String,
    pub download_url: String,
    pub asset_name: String,
    pub published_at: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub is_dev_build: bool,
    pub status_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateProgressEvent {
    pub stage: String, // "downloading" | "verifying" | "installing"
    pub downloaded: u64,
    pub total: u64,
    pub percent: u8,
}

pub fn current_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub fn current_commit() -> String {
    option_env!("KORDON_GIT_SHA").unwrap_or("dev").to_string()
}

fn is_dev_executable(path: &PathBuf) -> bool {
    let s = path.to_string_lossy().to_lowercase();
    s.contains("\\target\\debug\\") || s.contains("/target/debug/")
}

fn parse_semver(v: &str) -> (u64, u64, u64, bool) {
    let clean = v.trim().trim_start_matches('v').trim_start_matches('V');
    let is_stable = !clean.contains('-');
    let core = clean.split('-').next().unwrap_or(clean);
    let mut parts = core.split('.');
    let major = parts.next().and_then(|p| p.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|p| p.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|p| p.parse().ok()).unwrap_or(0);
    (major, minor, patch, is_stable)
}

pub fn is_update_available(
    local_ver: &str,
    local_commit: &str,
    remote_ver: &str,
    remote_commit: &str,
) -> bool {
    let lv = parse_semver(local_ver);
    let rv = parse_semver(remote_ver);
    if rv > lv {
        return true;
    }
    if rv == lv {
        let lc = local_commit.trim();
        let rc = remote_commit.trim();
        if !rc.is_empty() && !lc.is_empty() && lc != "dev" && rc != lc {
            return true;
        }
    }
    false
}

pub fn is_allowed_download_url(url: &str) -> bool {
    let trimmed = url.trim();
    trimmed.starts_with("https://github.com/catowic/Socialess_Social/releases/download/")
        || trimmed.starts_with("https://objects.githubusercontent.com/")
        || trimmed.starts_with("https://release-assets.githubusercontent.com/")
}

fn build_http_client() -> Result<reqwest::Client> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent(format!("Kordon-P2P/{}", current_version()))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .context("HTTP istemcisi başlatılamadı")
}

pub async fn check_for_update() -> Result<UpdateCheckResult> {
    let cur_ver = current_version();
    let cur_commit = current_commit();
    let is_dev = std::env::current_exe()
        .map(|p| is_dev_executable(&p))
        .unwrap_or(false);

    let client = build_http_client()?;
    let resp = client
        .get(MANIFEST_URL)
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .context("GitHub güncelleme sunucusuna ulaşılamadı (internet bağlantınızı kontrol edin)")?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateCheckResult {
            current_version: cur_ver.clone(),
            current_commit: cur_commit.clone(),
            latest_version: cur_ver,
            latest_commit: cur_commit,
            has_update: false,
            release_notes: String::new(),
            download_url: String::new(),
            asset_name: default_asset_name(),
            published_at: String::new(),
            sha256: String::new(),
            size_bytes: 0,
            is_dev_build: is_dev,
            status_message: "Henüz yayınlanmış bir GitHub Release paketi bulunamadı.".into(),
        });
    }

    if !resp.status().is_success() {
        return Err(anyhow!(
            "Güncelleme manifesti alınamadı (HTTP {})",
            resp.status()
        ));
    }

    let manifest: UpdateManifest = resp
        .json()
        .await
        .context("Güncelleme manifesti (latest.json) okunamadı")?;

    let has_update = is_update_available(
        &cur_ver,
        &cur_commit,
        &manifest.version,
        &manifest.commit,
    );

    let status_message = if has_update {
        format!(
            "Yeni sürüm hazır: v{} ({})",
            manifest.version,
            if manifest.commit.is_empty() {
                "güncel"
            } else {
                &manifest.commit
            }
        )
    } else {
        format!("En güncel sürümü kullanıyorsunuz (v{}).", cur_ver)
    };

    Ok(UpdateCheckResult {
        current_version: cur_ver,
        current_commit: cur_commit,
        latest_version: manifest.version,
        latest_commit: manifest.commit,
        has_update,
        release_notes: manifest.notes,
        download_url: manifest.download_url,
        asset_name: manifest.asset_name,
        published_at: manifest.published_at,
        sha256: manifest.sha256,
        size_bytes: manifest.size_bytes,
        is_dev_build: is_dev,
        status_message,
    })
}

pub async fn download_and_prepare_update(
    app: &AppHandle,
    download_url: &str,
    expected_sha256: &str,
) -> Result<(PathBuf, PathBuf)> {
    if !is_allowed_download_url(download_url) {
        return Err(anyhow!(
            "Güvenlik engeli: Yalnızca {} GitHub Releases adresinden güncelleme indirilebilir.",
            GITHUB_REPO
        ));
    }

    let current_exe = std::env::current_exe().context("Çalışan uygulama yolu bulunamadı")?;
    if is_dev_executable(&current_exe) {
        return Err(anyhow!(
            "Geliştirme (tauri dev) modunda otomatik .exe değiştirme devre dışıdır. Üretim (.exe) sürümünde tek tıkla çalışır."
        ));
    }

    let staging_path = PathBuf::from(format!("{}.new", current_exe.display()));
    if staging_path.exists() {
        let _ = fs::remove_file(&staging_path);
    }

    let client = build_http_client()?;
    let mut resp = client
        .get(download_url)
        .send()
        .await
        .context("Güncelleme dosyası indirilemedi")?;

    if !resp.status().is_success() {
        return Err(anyhow!(
            "İndirme başarısız oldu (HTTP {})",
            resp.status()
        ));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut file = File::create(&staging_path)
        .context("Geçici güncelleme dosyası (.new) oluşturulamadı (yazma izni gerekli)")?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut first_two_bytes: Vec<u8> = Vec::with_capacity(2);
    let mut last_percent: u8 = 255;

    while let Some(chunk) = resp.chunk().await.context("İndirme akışı kesildi")? {
        if first_two_bytes.len() < 2 {
            let need = 2 - first_two_bytes.len();
            first_two_bytes.extend_from_slice(&chunk[..chunk.len().min(need)]);
        }
        file.write_all(&chunk)
            .context("Güncelleme dosyası diske yazılamadı")?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        let percent = if total > 0 {
            ((downloaded.saturating_mul(100)) / total).min(100) as u8
        } else {
            0
        };
        if percent != last_percent {
            last_percent = percent;
            let _ = app.emit(
                "update-progress",
                UpdateProgressEvent {
                    stage: "downloading".into(),
                    downloaded,
                    total,
                    percent,
                },
            );
        }
    }
    file.flush()?;
    drop(file);

    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            stage: "verifying".into(),
            downloaded,
            total: total.max(downloaded),
            percent: 100,
        },
    );

    // Windows PE executable header check ("MZ")
    if first_two_bytes.as_slice() != b"MZ" {
        let _ = fs::remove_file(&staging_path);
        return Err(anyhow!(
            "İndirilen dosya geçerli bir Windows uygulaması (.exe) değil."
        ));
    }

    // SHA-256 verification
    let actual_sha = hex::encode(hasher.finalize());
    let expected_clean = expected_sha256.trim().to_lowercase();
    if !expected_clean.is_empty() && actual_sha != expected_clean {
        let _ = fs::remove_file(&staging_path);
        return Err(anyhow!(
            "SHA-256 bütünlük doğrulaması başarısız! İndirme iptal edildi."
        ));
    }

    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            stage: "installing".into(),
            downloaded,
            total: total.max(downloaded),
            percent: 100,
        },
    );

    Ok((current_exe, staging_path))
}

#[cfg(target_os = "windows")]
pub fn spawn_windows_self_replace(current_exe: &PathBuf, staging_path: &PathBuf) -> Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let pid = std::process::id();
    let script_path = std::env::temp_dir().join(format!("kordon_updater_{}.cmd", pid));
    let backup_path = PathBuf::from(format!("{}.bak", current_exe.display()));

    let exe_str = current_exe.display().to_string();
    let new_str = staging_path.display().to_string();
    let bak_str = backup_path.display().to_string();

    let script = format!(
        "@echo off\r\n\
         setlocal\r\n\
         set \"TARGET={exe}\"\r\n\
         set \"NEWFILE={newf}\"\r\n\
         set \"BAKFILE={bak}\"\r\n\
         set /a TRIES=0\r\n\
         :waitloop\r\n\
         tasklist /FI \"PID eq {pid}\" 2>NUL | find \"{pid}\" >NUL\r\n\
         if \"%ERRORLEVEL%\"==\"0\" (\r\n\
           set /a TRIES+=1\r\n\
           if %TRIES% GEQ 30 goto replace\r\n\
           ping -n 2 127.0.0.1 >NUL\r\n\
           goto waitloop\r\n\
         )\r\n\
         :replace\r\n\
         if exist \"%BAKFILE%\" del /F /Q \"%BAKFILE%\" >NUL 2>&1\r\n\
         move /Y \"%TARGET%\" \"%BAKFILE%\" >NUL 2>&1\r\n\
         move /Y \"%NEWFILE%\" \"%TARGET%\" >NUL 2>&1\r\n\
         if not exist \"%TARGET%\" (\r\n\
           move /Y \"%BAKFILE%\" \"%TARGET%\" >NUL 2>&1\r\n\
         ) else (\r\n\
           if exist \"%BAKFILE%\" del /F /Q \"%BAKFILE%\" >NUL 2>&1\r\n\
         )\r\n\
         start \"\" \"%TARGET%\"\r\n\
         del /F /Q \"%~f0\" >NUL 2>&1\r\n",
        exe = exe_str,
        newf = new_str,
        bak = bak_str,
        pid = pid
    );

    fs::write(&script_path, script).context("Güncelleme betiği oluşturulamadı")?;

    std::process::Command::new("cmd.exe")
        .args(["/C", &script_path.display().to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .context("Güncelleme betiği başlatılamadı")?;

    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn spawn_windows_self_replace(current_exe: &PathBuf, staging_path: &PathBuf) -> Result<()> {
    fs::rename(staging_path, current_exe).context("Uygulama dosyası güncellenemedi")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_and_commit_comparison() {
        assert!(is_update_available("0.0.1-beta", "aaa1111", "0.0.1", "aaa1111"));
        assert!(is_update_available("0.0.1-beta", "aaa1111", "0.0.1-beta", "bbb2222"));
        assert!(is_update_available("0.1.0", "aaa1111", "0.2.0", "aaa1111"));
        assert!(!is_update_available("0.0.1-beta", "aaa1111", "0.0.1-beta", "aaa1111"));
        assert!(!is_update_available("0.0.1-beta", "dev", "0.0.1-beta", "bbb2222"));
        assert!(!is_update_available("0.3.0", "aaa1111", "0.2.9", "bbb2222"));
    }

    #[test]
    fn download_url_allowlist() {
        assert!(is_allowed_download_url(
            "https://github.com/catowic/Socialess_Social/releases/download/latest/kordon-p2p.exe"
        ));
        assert!(is_allowed_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset-123"
        ));
        assert!(!is_allowed_download_url("https://evil.example.com/kordon-p2p.exe"));
        assert!(!is_allowed_download_url("http://github.com/catowic/Socialess_Social/releases/download/latest/kordon-p2p.exe"));
    }
}
