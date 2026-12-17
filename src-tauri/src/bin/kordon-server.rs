use anyhow::{Context, Result};
use iroh::{endpoint::presets, Endpoint, SecretKey};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::Mutex;
use tokio::time::{timeout, Duration};

const ALPN: &[u8] = b"kordon-sync/1.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
enum SyncRequest {
    Push {
        group_id: String,
        encrypted_blob: String,
    },
    Pull {
        group_id: String,
        since_index: usize,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
enum SyncResponse {
    Ack { total: usize },
    Items { items: Vec<String>, next_index: usize },
    Err(String),
}

#[tokio::main]
async fn main() -> Result<()> {
    let depo_dir = PathBuf::from("server_depo");
    fs::create_dir_all(&depo_dir)?;

    let secret_key = load_or_create_server_key(&depo_dir)?;
    let ep = Endpoint::builder(presets::N0)
        .secret_key(secret_key)
        .alpns(vec![ALPN.to_vec()])
        .bind()
        .await
        .context("kordon-server Iroh uç noktası başlatılamadı")?;

    println!("[kordon-server] Çevrimiçi olunuyor...");
    ep.online().await;
    let addr_json = serde_json::to_string(&ep.addr())?;
    println!("====================================================");
    println!("[kordon-server] AKTİF! Node ID: {}", ep.id());
    println!("[kordon-server] Adres (JSON): {}", addr_json);
    println!("[kordon-server] Durdurmak için Ctrl+C basın (portlar temiz kapanır).");
    println!("====================================================");

    let store: Arc<Mutex<HashMap<String, Vec<String>>>> = Arc::new(Mutex::new(HashMap::new()));
    let ep_accept = ep.clone();

    let server_task = tokio::spawn(async move {
        while let Some(incoming) = ep_accept.accept().await {
            let store_c = store.clone();
            tokio::spawn(async move {
                if let Err(e) = handle_client(incoming, store_c).await {
                    eprintln!("[kordon-server] İstek hatası: {e}");
                }
            });
        }
    });

    tokio::signal::ctrl_c().await?;
    println!("\n[kordon-server] Kapatılıyor, portlar temizleniyor...");
    server_task.abort();
    ep.close().await;
    println!("[kordon-server] Güvenle kapatıldı.");
    Ok(())
}

fn load_or_create_server_key(dir: &PathBuf) -> Result<SecretKey> {
    let path = dir.join("server.key");
    if path.exists() {
        let hex_str = fs::read_to_string(&path)?;
        let bytes = hex::decode(hex_str.trim())?;
        if bytes.len() == 32 {
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&bytes);
            return Ok(SecretKey::from_bytes(&arr));
        }
    }
    let mut bytes = [0u8; 32];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut bytes);
    fs::write(path, hex::encode(bytes))?;
    Ok(SecretKey::from_bytes(&bytes))
}

async fn handle_client(
    incoming: iroh::endpoint::Incoming,
    store: Arc<Mutex<HashMap<String, Vec<String>>>>,
) -> Result<()> {
    let conn = timeout(Duration::from_secs(8), incoming).await??;
    let (mut send, mut recv) = timeout(Duration::from_secs(5), conn.accept_bi()).await??;

    let mut len_buf = [0u8; 4];
    recv.read_exact(&mut len_buf).await?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > 10 * 1024 * 1024 {
        anyhow::bail!("Paket boyutu çok büyük");
    }
    let mut buf = vec![0u8; len];
    recv.read_exact(&mut buf).await?;

    let req: SyncRequest = serde_json::from_slice(&buf)?;
    let resp = match req {
        SyncRequest::Push {
            group_id,
            encrypted_blob,
        } => {
            let mut map = store.lock().await;
            let list = map.entry(group_id).or_default();
            list.push(encrypted_blob);
            SyncResponse::Ack { total: list.len() }
        }
        SyncRequest::Pull {
            group_id,
            since_index,
        } => {
            let map = store.lock().await;
            let list = map.get(&group_id);
            match list {
                Some(items) if since_index < items.len() => SyncResponse::Items {
                    items: items[since_index..].to_vec(),
                    next_index: items.len(),
                },
                Some(items) => SyncResponse::Items {
                    items: Vec::new(),
                    next_index: items.len(),
                },
                None => SyncResponse::Items {
                    items: Vec::new(),
                    next_index: 0,
                },
            }
        }
    };

    let out = serde_json::to_vec(&resp)?;
    let out_len = u32::try_from(out.len())?;
    send.write_all(&out_len.to_be_bytes()).await?;
    send.write_all(&out).await?;
    let _ = send.finish();
    Ok(())
}
