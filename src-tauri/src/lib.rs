mod crypto;
mod network;
mod storage;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use network::{P2PNode, ProfileSyncPayload, ReactionSyncPayload};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use storage::{
    AuditEntry, ChatMessage, DashboardStats, Depo, DirectMessage, FeedItem, Group, NetworkUser,
    NotificationItem,
};
use tauri::{Manager, RunEvent, State};
use tokio::sync::Mutex;
use uuid::Uuid;

pub struct AppState {
    pub depo: Arc<Mutex<Depo>>,
    pub node: Arc<P2PNode>,
}

#[derive(Serialize)]
pub struct AppStatus {
    pub node_id: String,
    pub nickname: String,
    pub role: String,
    pub personal_key_hex: String,
    pub depo_path: String,
}

#[tauri::command]
async fn get_status(state: State<'_, AppState>) -> Result<AppStatus, String> {
    let (nickname, role, personal_key_hex, depo_path) = {
        let d = state.depo.lock().await;
        let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
        let _ = d.ensure_test_bot();
        (id.nickname, id.role, id.secret_key_hex, d.root.display().to_string())
    };
    let node_id = state
        .node
        .node_id_string()
        .await
        .unwrap_or_else(|| "bağlanıyor...".into());
    Ok(AppStatus {
        node_id,
        nickname,
        role,
        personal_key_hex,
        depo_path,
    })
}

#[tauri::command]
async fn rotate_personal_key(state: State<'_, AppState>) -> Result<String, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_else(|| "local".into());
    let d = state.depo.lock().await;
    d.rotate_personal_key(&my_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn trigger_test_bot_post(state: State<'_, AppState>) -> Result<FeedItem, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_else(|| "local".into());
    let mut d = state.depo.lock().await;
    let bot = d.ensure_test_bot().map_err(|e| e.to_string())?;
    let item = FeedItem {
        id: Uuid::new_v4().to_string(),
        kind: "post".to_string(),
        author_id: bot.node_id.clone(),
        author_name: bot.nickname.clone(),
        author_role: bot.role.clone(),
        title: None,
        content: format!(
            "Merhaba! Ben @{} (Authorized Bot). Özellikleri ve bildirimleri test etmek için bu gönderiyi paylaştım.",
            bot.nickname
        ),
        video_url: None,
        image_url: None,
        pinned: false,
        highlight_start: None,
        highlight_end: None,
        video_manifest: None,
        timestamp: Utc::now().to_rfc3339(),
        reply_to: None,
        liked_by: Vec::new(),
        disliked_by: Vec::new(),
    };
    d.append_feed_item(&item).map_err(|e| e.to_string())?;
    let _ = d.append_audit(&bot.node_id, &bot.nickname, "BOT_TEST_POST", "TestBot gönderi paylaştı");
    if d.is_following(&my_id, &bot.node_id) {
        let notif = NotificationItem {
            id: Uuid::new_v4().to_string(),
            actor_id: bot.node_id.clone(),
            actor_name: bot.nickname.clone(),
            kind: "post".into(),
            summary: format!("{} yeni bir post paylaştı: {}", bot.nickname, item.content),
            target_id: Some(item.id.clone()),
            timestamp: Utc::now().to_rfc3339(),
            read: false,
        };
        let _ = d.push_notification(notif);
    }
    Ok(item)
}

#[tauri::command]
async fn update_profile(
    state: State<'_, AppState>,
    nickname: String,
    handle: String,
    bio: String,
    avatar_url: String,
    banner_url: String,
) -> Result<NetworkUser, String> {
    let trimmed = nickname.trim().to_string();
    if trimmed.is_empty() {
        return Err("Görünen ad boş olamaz".into());
    }
    let clean_handle = handle.trim().trim_start_matches('@').to_string();
    let my_id = state
        .node
        .node_id_string()
        .await
        .unwrap_or_else(|| "local".into());
    let (user, payload) = {
        let d = state.depo.lock().await;
        let mut id = d.load_or_create_identity().map_err(|e| e.to_string())?;
        id.nickname = trimmed.clone();
        id.handle = clean_handle.clone();
        id.bio = bio.trim().to_string();
        id.avatar_url = avatar_url.trim().to_string();
        id.banner_url = banner_url.trim().to_string();
        d.save_identity(&id).map_err(|e| e.to_string())?;
        let user = d.ensure_local_user(&my_id).map_err(|e| e.to_string())?;
        let _ = d.append_audit(&my_id, &trimmed, "PROFILE_UPDATE", "Profil bilgileri güncellendi");
        let payload = ProfileSyncPayload {
            node_id: my_id,
            nickname: id.nickname,
            handle: id.handle,
            bio: id.bio,
            avatar_url: id.avatar_url,
            banner_url: id.banner_url,
        };
        (user, payload)
    };
    state.node.broadcast_profile(&payload).await;
    Ok(user)
}

#[tauri::command]
async fn react_feed_item(
    state: State<'_, AppState>,
    item_id: String,
    reaction: String,
) -> Result<FeedItem, String> {
    let my_id = state
        .node
        .node_id_string()
        .await
        .unwrap_or_else(|| "local".into());
    let updated = {
        let d = state.depo.lock().await;
        if !d.can_user_react(&my_id) {
            return Err("Yalnızca onaylanmış kullanıcılar (Admin / Authorized / Beğeni yetkili) beğeni veya dislike atabilir.".into());
        }
        let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
        let updated = d
            .react_feed_item(&item_id, &my_id, &reaction)
            .map_err(|e| e.to_string())?;
        let _ = d.append_audit(
            &my_id,
            &id.nickname,
            &format!("REACT_{}", reaction.to_uppercase()),
            &format!("Gönderi ID: {item_id}"),
        );
        updated
    };
    state
        .node
        .broadcast_reaction(&ReactionSyncPayload {
            item_id,
            user_id: my_id,
            reaction,
        })
        .await;
    Ok(updated)
}

#[tauri::command]
async fn set_nickname(state: State<'_, AppState>, nickname: String) -> Result<String, String> {
    let trimmed = nickname.trim().to_string();
    if trimmed.is_empty() {
        return Err("Kullanıcı adı boş olamaz".into());
    }
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    let mut id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    id.nickname = trimmed.clone();
    d.save_identity(&id).map_err(|e| e.to_string())?;
    if !my_id.is_empty() {
        let _ = d.ensure_local_user(&my_id);
        let _ = d.append_audit(&my_id, &trimmed, "NICKNAME_CHANGE", &format!("Yeni ad: {trimmed}"));
    }
    Ok(trimmed)
}

#[tauri::command]
async fn list_groups(state: State<'_, AppState>) -> Result<Vec<Group>, String> {
    let d = state.depo.lock().await;
    d.load_groups().map_err(|e| e.to_string())
}

#[tauri::command]
async fn create_group(state: State<'_, AppState>, name: String) -> Result<Group, String> {
    if name.trim().is_empty() {
        return Err("Grup adı boş olamaz".into());
    }
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    let grp = d.create_group(&name).map_err(|e| e.to_string())?;
    let _ = d.append_audit(&my_id, &id.nickname, "GROUP_CREATE", &format!("Grup: {}", grp.name));
    Ok(grp)
}

#[tauri::command]
async fn rotate_group_key(state: State<'_, AppState>, group_id: String) -> Result<Group, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    let grp = d.rotate_group_key(&group_id).map_err(|e| e.to_string())?;
    let _ = d.append_audit(&my_id, &id.nickname, "KEY_ROTATE", &format!("Grup: {}", grp.name));
    Ok(grp)
}

#[tauri::command]
async fn get_invite_ticket(state: State<'_, AppState>, group_id: String) -> Result<String, String> {
    state
        .node
        .create_invite_ticket(&group_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn join_group_with_ticket(
    state: State<'_, AppState>,
    ticket: String,
) -> Result<Group, String> {
    state
        .node
        .join_with_ticket(&ticket)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_messages(
    state: State<'_, AppState>,
    group_id: String,
) -> Result<Vec<ChatMessage>, String> {
    let d = state.depo.lock().await;
    d.load_messages(&group_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_message(
    state: State<'_, AppState>,
    group_id: String,
    content: String,
    reply_to: Option<String>,
) -> Result<ChatMessage, String> {
    if content.trim().is_empty() {
        return Err("Mesaj boş olamaz".into());
    }
    state
        .node
        .send_group_message(&group_id, content.trim(), reply_to)
        .await
        .map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize)]
struct DevicePairingPayload {
    nickname: String,
    secret_key_hex: String,
    role: String,
    bio: String,
    avatar_url: String,
    banner_url: String,
    source_node_id: String,
}

#[tauri::command]
async fn toggle_pin_feed_item(state: State<'_, AppState>, item_id: String) -> Result<FeedItem, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_else(|| "local".into());
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    if id.role != "authorized" && id.role != "admin" {
        return Err("Yalnızca Authorized veya Admin kullanıcılar post sabitleyebilir (pinleyebilir).".into());
    }
    let updated = d.toggle_pin_feed_item(&item_id).map_err(|e| e.to_string())?;
    let _ = d.append_audit(
        &my_id,
        &id.nickname,
        if updated.pinned { "PIN_POST" } else { "UNPIN_POST" },
        &format!("Post ID: {item_id}"),
    );
    Ok(updated)
}

#[tauri::command]
async fn create_device_pairing_code(state: State<'_, AppState>) -> Result<String, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_else(|| "device-1".into());
    let d = state.depo.lock().await;
    let mut id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    if id.linked_devices.is_empty() {
        id.linked_devices.push(my_id.clone());
    }
    if id.linked_devices.len() >= 2 {
        return Err("Bir hesap aynı anda en fazla 2 cihazda kullanılabilir (limit dolu).".into());
    }
    id.linked_devices.push("device-2-pending".into());
    d.save_identity(&id).map_err(|e| e.to_string())?;

    let payload = DevicePairingPayload {
        nickname: id.nickname.clone(),
        secret_key_hex: id.secret_key_hex.clone(),
        role: id.role.clone(),
        bio: id.bio.clone(),
        avatar_url: id.avatar_url.clone(),
        banner_url: id.banner_url.clone(),
        source_node_id: my_id.clone(),
    };
    let json = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
    let _ = d.append_audit(&my_id, &id.nickname, "DEVICE_PAIR_CODE", "2. cihaz için anahtarlama kodu üretildi");
    Ok(format!("krd-dev1:{}", B64URL.encode(json)))
}

#[tauri::command]
async fn link_second_device(state: State<'_, AppState>, code: String) -> Result<String, String> {
    let cleaned = code.trim();
    let encoded = cleaned.strip_prefix("krd-dev1:").unwrap_or(cleaned);
    let raw = B64URL
        .decode(encoded)
        .map_err(|_| "Geçersiz cihaz anahtarlama kodu".to_string())?;
    let payload: DevicePairingPayload =
        serde_json::from_slice(&raw).map_err(|_| "Cihaz kodu çözülemedi".to_string())?;

    let my_id = state.node.node_id_string().await.unwrap_or_else(|| "device-2".into());
    let d = state.depo.lock().await;
    let mut id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    id.nickname = payload.nickname.clone();
    id.secret_key_hex = payload.secret_key_hex;
    id.role = payload.role;
    id.bio = payload.bio;
    id.avatar_url = payload.avatar_url;
    id.banner_url = payload.banner_url;
    id.linked_devices = vec![payload.source_node_id, my_id.clone()];
    d.save_identity(&id).map_err(|e| e.to_string())?;
    let _ = d.append_audit(&my_id, &id.nickname, "DEVICE_LINKED", "2. cihaz hesaba bağlandı");
    Ok("2. cihaz başarıyla bağlandı! Anahtarın senkronize olması için uygulamayı yeniden başlatın.".into())
}

#[tauri::command]
async fn get_feed(state: State<'_, AppState>, kind: Option<String>) -> Result<Vec<FeedItem>, String> {
    let d = state.depo.lock().await;
    let mut items = d.load_feed().map_err(|e| e.to_string())?;
    if let Some(k) = kind {
        if k != "all" {
            items.retain(|i| i.kind == k);
        }
    }
    items.reverse();
    Ok(items)
}

#[tauri::command]
async fn publish_feed_item(
    state: State<'_, AppState>,
    kind: String,
    title: Option<String>,
    content: String,
    video_url: Option<String>,
    image_url: Option<String>,
    local_video_path: Option<String>,
    highlight_start: Option<u32>,
    highlight_end: Option<u32>,
    reply_to: Option<String>,
) -> Result<FeedItem, String> {
    if content.trim().is_empty()
        && video_url.as_deref().unwrap_or("").trim().is_empty()
        && image_url.as_deref().unwrap_or("").trim().is_empty()
        && local_video_path.as_deref().unwrap_or("").trim().is_empty()
    {
        return Err("İçerik boş olamaz".into());
    }
    let my_id = state
        .node
        .node_id_string()
        .await
        .unwrap_or_else(|| "local".into());

    let item = {
        let mut d = state.depo.lock().await;
        if kind == "comment" && !d.is_authorized_or_verified(&my_id) {
            return Err("Yalnızca Authorized veya onaylanmış kullanıcılar yorum yapabilir.".into());
        }
        let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
        let manifest = if let Some(path) = local_video_path.as_deref().filter(|p| !p.trim().is_empty()) {
            Some(d.split_file_into_100mb_chunks(path).map_err(|e| e.to_string())?)
        } else {
            None
        };

        let item = FeedItem {
            id: Uuid::new_v4().to_string(),
            kind: kind.clone(),
            author_id: my_id.clone(),
            author_name: id.nickname.clone(),
            author_role: id.role.clone(),
            title: title.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()),
            content: content.trim().to_string(),
            video_url: video_url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
            image_url: image_url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
            pinned: false,
            highlight_start,
            highlight_end,
            video_manifest: manifest,
            timestamp: Utc::now().to_rfc3339(),
            reply_to,
            liked_by: Vec::new(),
            disliked_by: Vec::new(),
        };
        d.append_feed_item(&item).map_err(|e| e.to_string())?;
        let _ = d.append_audit(
            &my_id,
            &id.nickname,
            &format!("PUBLISH_{}", kind.to_uppercase()),
            item.title.as_deref().unwrap_or(&item.content),
        );
        item
    };

    state.node.broadcast_feed_item(&item).await;
    Ok(item)
}

#[tauri::command]
async fn download_video_chunks(state: State<'_, AppState>, item_id: String) -> Result<FeedItem, String> {
    let d = state.depo.lock().await;
    d.mark_video_downloaded(&item_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_dms(state: State<'_, AppState>, peer_id: String) -> Result<Vec<DirectMessage>, String> {
    let d = state.depo.lock().await;
    d.load_dms(&peer_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_dm(
    state: State<'_, AppState>,
    peer_id: String,
    content: String,
    local_video_path: Option<String>,
) -> Result<DirectMessage, String> {
    if content.trim().is_empty() && local_video_path.as_deref().unwrap_or("").trim().is_empty() {
        return Err("DM mesajı veya dosya boş olamaz".into());
    }
    let attachment = if let Some(path) = local_video_path.as_deref().filter(|p| !p.trim().is_empty()) {
        let d = state.depo.lock().await;
        Some(d.split_file_into_100mb_chunks(path).map_err(|e| e.to_string())?)
    } else {
        None
    };

    let dm = state
        .node
        .send_direct_message(&peer_id, content.trim(), attachment)
        .await
        .map_err(|e| e.to_string())?;

    // Eğer mesaj TestBot'a gönderildiyse otomatik cevap üret
    if peer_id == "bot-authorized-test" {
        let mut d = state.depo.lock().await;
        let bot_reply = DirectMessage {
            id: Uuid::new_v4().to_string(),
            peer_id: peer_id.clone(),
            sender_id: peer_id.clone(),
            sender_name: "TestBot".to_string(),
            content: format!("TestBot otomatik yanıtı: '{}' mesajını aldım!", content.trim()),
            timestamp: Utc::now().to_rfc3339(),
            is_mine: false,
            attachment: None,
        };
        let _ = d.append_dm(&bot_reply);
    }
    Ok(dm)
}

#[tauri::command]
async fn download_dm_attachment(
    state: State<'_, AppState>,
    peer_id: String,
    msg_id: String,
) -> Result<DirectMessage, String> {
    let d = state.depo.lock().await;
    d.mark_dm_attachment_downloaded(&peer_id, &msg_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_feed_item(state: State<'_, AppState>, item_id: String) -> Result<bool, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    if id.role != "admin" && id.role != "authorized" {
        return Err("Bu işlem için Admin veya Authorized yetkisi gerekir".into());
    }
    let deleted = d.delete_feed_item(&item_id).map_err(|e| e.to_string())?;
    if deleted {
        let _ = d.append_audit(&my_id, &id.nickname, "MODERATE_DELETE", &format!("Silinen ID: {item_id}"));
    }
    Ok(deleted)
}

#[tauri::command]
async fn list_users(state: State<'_, AppState>) -> Result<Vec<NetworkUser>, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    if !my_id.is_empty() {
        let _ = d.ensure_local_user(&my_id);
    }
    d.load_users().map_err(|e| e.to_string())
}

#[tauri::command]
async fn toggle_follow(state: State<'_, AppState>, target_id: String) -> Result<bool, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    let now_following = d.toggle_follow(&my_id, &target_id).map_err(|e| e.to_string())?;
    let _ = d.append_audit(
        &my_id,
        &id.nickname,
        if now_following { "FOLLOW_USER" } else { "UNFOLLOW_USER" },
        &format!("Hedef: {target_id}"),
    );
    Ok(now_following)
}

#[tauri::command]
async fn get_notifications(state: State<'_, AppState>) -> Result<Vec<NotificationItem>, String> {
    let d = state.depo.lock().await;
    d.load_notifications().map_err(|e| e.to_string())
}

#[tauri::command]
async fn mark_notifications_read(state: State<'_, AppState>) -> Result<(), String> {
    let d = state.depo.lock().await;
    d.mark_notifications_read().map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_user_role(
    state: State<'_, AppState>,
    target_id: String,
    role: String,
    permissions: Vec<String>,
) -> Result<NetworkUser, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    if id.role != "admin" {
        return Err("Yalnızca Admin rol ve yetki değiştirebilir".into());
    }
    if target_id == my_id && role != "admin" {
        return Err("Admin olan kullanıcı kendi admin rolünden çıkamaz!".into());
    }
    let updated = d
        .set_user_role(&target_id, &role, permissions.clone(), &id.nickname)
        .map_err(|e| e.to_string())?;
    if target_id == my_id {
        let mut my_id_file = id.clone();
        my_id_file.role = role.clone();
        let _ = d.save_identity(&my_id_file);
    }
    let _ = d.append_audit(
        &my_id,
        &id.nickname,
        "ROLE_GRANTED",
        &format!("{} -> {} ({})", updated.nickname, role, permissions.join(", ")),
    );
    Ok(updated)
}

#[tauri::command]
async fn get_audit_logs(state: State<'_, AppState>) -> Result<Vec<AuditEntry>, String> {
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    if id.role != "admin" && id.role != "authorized" {
        return Err("Denetim kayıtları sadece Admin ve Authorized kullanıcılar içindir".into());
    }
    d.load_audit_logs().map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_dashboard_stats(state: State<'_, AppState>) -> Result<DashboardStats, String> {
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    if id.role != "admin" && id.role != "authorized" {
        return Err("Dashboard sadece Admin ve Authorized kullanıcılar içindir".into());
    }
    d.dashboard_stats().map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let depo = Arc::new(Mutex::new(
        Depo::init().expect("Yerel depo klasörü başlatılamadı"),
    ));

    let app = tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            let depo_clone = depo.clone();
            let node = tauri::async_runtime::block_on(async move {
                P2PNode::start(depo_clone.clone(), handle).await
            })?;
            app.manage(AppState { depo, node });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_status,
            rotate_personal_key,
            trigger_test_bot_post,
            update_profile,
            set_nickname,
            react_feed_item,
            list_groups,
            create_group,
            rotate_group_key,
            get_invite_ticket,
            join_group_with_ticket,
            get_messages,
            send_message,
            get_feed,
            publish_feed_item,
            toggle_pin_feed_item,
            create_device_pairing_code,
            link_second_device,
            download_video_chunks,
            get_dms,
            send_dm,
            download_dm_attachment,
            delete_feed_item,
            list_users,
            toggle_follow,
            get_notifications,
            mark_notifications_read,
            set_user_role,
            get_audit_logs,
            get_dashboard_stats,
        ])
        .build(tauri::generate_context!())
        .expect("Tauri uygulaması oluşturulamadı");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            tauri::async_runtime::block_on(async {
                state.node.shutdown().await;
            });
        }
    });
}
