mod crypto;
mod network;
mod storage;
mod updater;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use network::{
    FeedDeletePayload, FeedEditPayload, FeedPinPayload, FollowSyncPayload, GroupMemberStatus,
    GroupMetaPayload, P2PNode, ProfileSyncPayload, ReactionSyncPayload, RoleSyncPayload,
    VoiceSnapshot,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use storage::{
    AuditEntry, ChatMessage, DashboardStats, Depo, DirectMessage, FeedItem, Group, NetworkUser,
    NotificationItem, StorageUsage, SyncConfig,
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
async fn trigger_test_bot_post(
    state: State<'_, AppState>,
    group_id: Option<String>,
) -> Result<FeedItem, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_else(|| "local".into());
    let mut d = state.depo.lock().await;
    let bot = d.ensure_test_bot().map_err(|e| e.to_string())?;

    let target_group = if let Some(gid) = group_id.filter(|g| !g.trim().is_empty()) {
        d.get_group(&gid).map_err(|e| e.to_string())?
    } else {
        let groups = d.load_groups().map_err(|e| e.to_string())?;
        if let Some(first) = groups.into_iter().next() {
            Some(first)
        } else {
            Some(d.create_group("Arkadaş Grubu").map_err(|e| e.to_string())?)
        }
    };
    let grp = target_group.ok_or_else(|| "Önce bir arkadaş grubu oluşturun".to_string())?;

    let item = FeedItem {
        id: Uuid::new_v4().to_string(),
        group_id: grp.id.clone(),
        kind: "post".to_string(),
        author_id: bot.node_id.clone(),
        author_name: bot.nickname.clone(),
        author_role: bot.role.clone(),
        title: None,
        content: format!(
            "Merhaba **{}** grubu! Ben @{} (Authorized Bot). Bu twit yalnızca bu grup üyelerine özeldir.",
            grp.name, bot.nickname
        ),
        image_url: None,
        pinned: false,
        timestamp: Utc::now().to_rfc3339(),
        reply_to: None,
        liked_by: Vec::new(),
        disliked_by: Vec::new(),
        edited_at: None,
        quoted_item_id: None,
    };
    d.append_feed_item(&item).map_err(|e| e.to_string())?;
    let _ = d.append_audit(&bot.node_id, &bot.nickname, "BOT_TEST_POST", &format!("[{}] TestBot twit attı", grp.name));
    if d.is_following(&my_id, &bot.node_id) {
        let notif = NotificationItem {
            id: Uuid::new_v4().to_string(),
            actor_id: bot.node_id.clone(),
            actor_name: bot.nickname.clone(),
            kind: "post".into(),
            summary: format!("{} ({}) yeni bir twit attı: {}", bot.nickname, grp.name, item.content),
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
        .send_group_reaction(
            &updated.group_id,
            &ReactionSyncPayload {
                item_id,
                user_id: my_id,
                reaction,
            },
        )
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
    let updated = {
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
        updated
    };
    state
        .node
        .send_group_pin(
            &updated.group_id,
            &FeedPinPayload {
                item_id: updated.id.clone(),
                pinned: updated.pinned,
            },
        )
        .await;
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
async fn get_feed(
    state: State<'_, AppState>,
    group_id: Option<String>,
    kind: Option<String>,
) -> Result<Vec<FeedItem>, String> {
    let d = state.depo.lock().await;
    let mut items = d.load_feed().map_err(|e| e.to_string())?;
    let my_group_ids: std::collections::HashSet<String> = d
        .load_groups()
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|g| g.id)
        .collect();

    if let Some(gid) = group_id.filter(|g| !g.trim().is_empty()) {
        items.retain(|i| i.group_id == gid);
    } else {
        // Sadece kullanıcının üye olduğu gruplara ait twitleri göster
        items.retain(|i| i.group_id.is_empty() || my_group_ids.contains(&i.group_id));
    }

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
    group_id: String,
    kind: String,
    title: Option<String>,
    content: String,
    image_url: Option<String>,
    reply_to: Option<String>,
    quoted_item_id: Option<String>,
) -> Result<FeedItem, String> {
    if group_id.trim().is_empty() {
        return Err("Twit paylaşmak için önce bir arkadaş grubu seçin veya oluşturun.".into());
    }
    if content.trim().is_empty() && image_url.as_deref().unwrap_or("").trim().is_empty() {
        return Err("İçerik boş olamaz".into());
    }
    let my_id = state
        .node
        .node_id_string()
        .await
        .unwrap_or_else(|| "local".into());

    let item = {
        let mut d = state.depo.lock().await;
        let grp = d
            .get_group(&group_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Seçili grup bulunamadı veya erişiminiz yok.".to_string())?;
        if kind == "comment" && !d.is_authorized_or_verified(&my_id) {
            return Err("Yalnızca Authorized veya onaylanmış kullanıcılar yorum yapabilir.".into());
        }
        let id = d.load_or_create_identity().map_err(|e| e.to_string())?;

        let item = FeedItem {
            id: Uuid::new_v4().to_string(),
            group_id: grp.id.clone(),
            kind: kind.clone(),
            author_id: my_id.clone(),
            author_name: id.nickname.clone(),
            author_role: id.role.clone(),
            title: title.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()),
            content: content.trim().to_string(),
            image_url: image_url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
            pinned: false,
            timestamp: Utc::now().to_rfc3339(),
            reply_to,
            liked_by: Vec::new(),
            disliked_by: Vec::new(),
            edited_at: None,
            quoted_item_id: quoted_item_id.filter(|q| !q.trim().is_empty()),
        };
        d.append_feed_item(&item).map_err(|e| e.to_string())?;
        let _ = d.append_audit(
            &my_id,
            &id.nickname,
            &format!("PUBLISH_{}", kind.to_uppercase()),
            &format!("[{}] {}", grp.name, item.title.as_deref().unwrap_or(&item.content)),
        );
        item
    };

    state.node.send_group_feed_item(&group_id, &item).await;
    Ok(item)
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
) -> Result<DirectMessage, String> {
    if content.trim().is_empty() {
        return Err("DM mesajı boş olamaz".into());
    }
    let dm = state
        .node
        .send_direct_message(&peer_id, content.trim())
        .await
        .map_err(|e| e.to_string())?;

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
        };
        let _ = d.append_dm(&bot_reply);
    }
    Ok(dm)
}

#[tauri::command]
async fn delete_feed_item(state: State<'_, AppState>, item_id: String) -> Result<bool, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let (deleted, target_group_id) = {
        let d = state.depo.lock().await;
        let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
        let existing = d
            .load_feed()
            .unwrap_or_default()
            .into_iter()
            .find(|it| it.id == item_id);
        let is_author = existing
            .as_ref()
            .map(|it| it.author_id == my_id)
            .unwrap_or(false);
        if !is_author && id.role != "admin" && id.role != "authorized" {
            return Err("Bu işlem için twit sahibi, Admin veya Authorized olmalısın".into());
        }
        let gid = existing.map(|it| it.group_id).unwrap_or_default();
        let deleted = d.delete_feed_item(&item_id).map_err(|e| e.to_string())?;
        if deleted {
            let _ = d.append_audit(&my_id, &id.nickname, "MODERATE_DELETE", &format!("Silinen ID: {item_id}"));
        }
        (deleted, gid)
    };
    if deleted {
        state
            .node
            .send_group_delete(
                &target_group_id,
                &FeedDeletePayload {
                    item_id,
                    actor_id: my_id,
                },
            )
            .await;
    }
    Ok(deleted)
}

#[tauri::command]
async fn edit_feed_item(
    state: State<'_, AppState>,
    item_id: String,
    content: String,
) -> Result<FeedItem, String> {
    if content.trim().is_empty() {
        return Err("Twit içeriği boş olamaz".into());
    }
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let updated = {
        let d = state.depo.lock().await;
        d.edit_feed_item(&item_id, &my_id, &content)
            .map_err(|e| e.to_string())?
    };
    state
        .node
        .send_group_edit(
            &updated.group_id,
            &FeedEditPayload {
                item_id: updated.id.clone(),
                content: updated.content.clone(),
                edited_at: updated.edited_at.clone().unwrap_or_else(|| Utc::now().to_rfc3339()),
            },
        )
        .await;
    Ok(updated)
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
    let now_following = {
        let d = state.depo.lock().await;
        let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
        let now_following = d.toggle_follow(&my_id, &target_id).map_err(|e| e.to_string())?;
        let _ = d.append_audit(
            &my_id,
            &id.nickname,
            if now_following { "FOLLOW_USER" } else { "UNFOLLOW_USER" },
            &format!("Hedef: {target_id}"),
        );
        now_following
    };
    state
        .node
        .broadcast_follow(&FollowSyncPayload {
            follower_id: my_id,
            target_id,
            following: now_following,
        })
        .await;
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
    let (updated, granted_by) = {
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
        (updated, id.nickname)
    };
    state
        .node
        .broadcast_role(&RoleSyncPayload {
            target_id,
            role,
            permissions,
            granted_by,
        })
        .await;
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

#[tauri::command]
async fn check_for_update() -> Result<updater::UpdateCheckResult, String> {
    updater::check_for_update().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    download_url: String,
    expected_sha256: String,
) -> Result<(), String> {
    let (current_exe, staging_path) =
        updater::download_and_prepare_update(&app, &download_url, &expected_sha256)
            .await
            .map_err(|e| e.to_string())?;

    updater::spawn_windows_self_replace(&current_exe, &staging_path)
        .map_err(|e| e.to_string())?;

    state.node.shutdown().await;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn leave_group(state: State<'_, AppState>, group_id: String) -> Result<bool, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    let d = state.depo.lock().await;
    let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
    let left = d.leave_group(&group_id).map_err(|e| e.to_string())?;
    if left {
        let _ = d.append_audit(&my_id, &id.nickname, "LEAVE_GROUP", &format!("Grup ID: {group_id}"));
    }
    Ok(left)
}

#[tauri::command]
async fn update_group_info(
    state: State<'_, AppState>,
    group_id: String,
    name: String,
    description: String,
) -> Result<Group, String> {
    if name.trim().is_empty() {
        return Err("Grup adı boş olamaz".into());
    }
    let updated = {
        let d = state.depo.lock().await;
        d.update_group_info(&group_id, &name, &description)
            .map_err(|e| e.to_string())?
    };
    state
        .node
        .send_group_meta(
            &group_id,
            &GroupMetaPayload {
                group_id: updated.id.clone(),
                name: updated.name.clone(),
                description: updated.description.clone(),
            },
        )
        .await;
    Ok(updated)
}

#[tauri::command]
async fn kick_group_member(
    state: State<'_, AppState>,
    group_id: String,
    target_node_id: String,
) -> Result<Group, String> {
    let my_id = state.node.node_id_string().await.unwrap_or_default();
    if target_node_id == my_id {
        return Err("Kendini gruptan atamazsın; bunun yerine Gruptan Ayrıl seçeneğini kullan.".into());
    }
    let (updated, old_key) = {
        let d = state.depo.lock().await;
        let id = d.load_or_create_identity().map_err(|e| e.to_string())?;
        let res = d
            .kick_peer_and_rotate_key(&group_id, &target_node_id)
            .map_err(|e| e.to_string())?;
        let _ = d.append_audit(
            &my_id,
            &id.nickname,
            "KICK_MEMBER",
            &format!("Grup: {}, Çıkarılan: {} (anahtar yenilendi)", res.0.name, target_node_id),
        );
        res
    };
    state
        .node
        .notify_kick_with_old_key(&updated, &old_key, &target_node_id)
        .await;
    Ok(updated)
}

#[tauri::command]
async fn get_group_members(
    state: State<'_, AppState>,
    group_id: String,
) -> Result<Vec<GroupMemberStatus>, String> {
    state
        .node
        .get_group_members(&group_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_typing(state: State<'_, AppState>, group_id: String) -> Result<(), String> {
    state.node.send_typing(&group_id).await;
    Ok(())
}

#[tauri::command]
async fn get_sync_config(state: State<'_, AppState>) -> Result<SyncConfig, String> {
    let d = state.depo.lock().await;
    d.load_sync_config().map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_sync_server(
    state: State<'_, AppState>,
    server_addr_json: String,
) -> Result<SyncConfig, String> {
    let d = state.depo.lock().await;
    let mut cfg = d.load_sync_config().map_err(|e| e.to_string())?;
    cfg.server_addr_json = server_addr_json.trim().to_string();
    d.save_sync_config(&cfg).map_err(|e| e.to_string())?;
    Ok(cfg)
}

#[tauri::command]
async fn sync_now(state: State<'_, AppState>) -> Result<usize, String> {
    state
        .node
        .sync_with_server()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_storage_usage(state: State<'_, AppState>) -> Result<StorageUsage, String> {
    let d = state.depo.lock().await;
    d.compute_storage_usage().map_err(|e| e.to_string())
}

#[tauri::command]
async fn cleanup_storage(state: State<'_, AppState>, target: String) -> Result<String, String> {
    let d = state.depo.lock().await;
    d.cleanup_storage(&target).map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_voice_state(state: State<'_, AppState>) -> Result<VoiceSnapshot, String> {
    Ok(state.node.get_voice_state().await)
}

#[tauri::command]
async fn join_voice_channel(
    state: State<'_, AppState>,
    group_id: String,
) -> Result<VoiceSnapshot, String> {
    state
        .node
        .join_voice_channel(&group_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn leave_voice_channel(state: State<'_, AppState>) -> Result<VoiceSnapshot, String> {
    state
        .node
        .leave_voice_channel()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_voice_mute_deafen(
    state: State<'_, AppState>,
    muted: bool,
    deafened: bool,
) -> Result<VoiceSnapshot, String> {
    state
        .node
        .set_voice_mute_deafen(muted, deafened)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_voice_frame(
    state: State<'_, AppState>,
    group_id: String,
    pcm_b64: String,
) -> Result<(), String> {
    state
        .node
        .send_voice_frame(&group_id, &pcm_b64)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_windows_mic_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        std::process::Command::new("cmd.exe")
            .args(["/C", "start", "ms-settings:privacy-microphone"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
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
            get_dms,
            send_dm,
            delete_feed_item,
            edit_feed_item,
            list_users,
            toggle_follow,
            get_notifications,
            mark_notifications_read,
            set_user_role,
            get_audit_logs,
            get_dashboard_stats,
            check_for_update,
            install_update,
            leave_group,
            update_group_info,
            kick_group_member,
            get_group_members,
            send_typing,
            get_sync_config,
            set_sync_server,
            sync_now,
            get_storage_usage,
            cleanup_storage,
            get_voice_state,
            join_voice_channel,
            leave_voice_channel,
            set_voice_mute_deafen,
            send_voice_frame,
            open_windows_mic_settings,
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
