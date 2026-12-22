use anyhow::{anyhow, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use iroh::{endpoint::presets, Endpoint, EndpointAddr, SecretKey};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, Mutex, RwLock};
use tokio::time::{timeout, Duration};

use crate::crypto;
use crate::storage::{
    ChatMessage, Depo, DirectMessage, FeedItem, Group, NotificationItem, PeerInfo,
};

pub const ALPN: &[u8] = b"kordon-p2p/1.0";
pub const SYNC_ALPN: &[u8] = b"kordon-sync/1.0";
pub const VOICE_ALPN: &[u8] = b"kordon-voice/1.0";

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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InviteTicket {
    pub group_id: String,
    pub group_name: String,
    pub key_hex: String,
    pub host_node_id: String,
    pub host_name: String,
    pub host_addr: EndpointAddr,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Handshake {
    pub group_id: String,
    pub sender_id: String,
    pub sender_name: String,
    pub sender_addr_json: String,
    pub nonce_hex: String,
    pub hmac_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum WireAction {
    JoinPing,
    Message {
        msg_id: String,
        ciphertext_b64: String,
    },
    FeedPublish {
        ciphertext_b64: String,
    },
    ProfileUpdate {
        ciphertext_b64: String,
    },
    FeedReaction {
        ciphertext_b64: String,
    },
    DirectMessage {
        ciphertext_b64: String,
    },
    FollowSync {
        ciphertext_b64: String,
    },
    RoleSync {
        ciphertext_b64: String,
    },
    FeedDelete {
        ciphertext_b64: String,
    },
    FeedPin {
        ciphertext_b64: String,
    },
    FeedEdit {
        ciphertext_b64: String,
    },
    GroupMetaUpdate {
        ciphertext_b64: String,
    },
    GroupMemberKick {
        ciphertext_b64: String,
    },
    Typing {
        group_id: String,
        sender_id: String,
        sender_name: String,
    },
    VoiceState {
        ciphertext_b64: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WirePacket {
    pub handshake: Handshake,
    pub action: WireAction,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WireAck {
    pub ok: bool,
    pub reason: Option<String>,
    pub responder_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DecryptedBody {
    id: String,
    sender_id: String,
    sender_name: String,
    content: String,
    timestamp: String,
    reply_to: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileSyncPayload {
    pub node_id: String,
    pub nickname: String,
    #[serde(default)]
    pub handle: String,
    pub bio: String,
    pub avatar_url: String,
    pub banner_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReactionSyncPayload {
    pub item_id: String,
    pub user_id: String,
    pub reaction: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmSyncPayload {
    pub id: String,
    pub sender_id: String,
    pub sender_name: String,
    pub content: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FollowSyncPayload {
    pub follower_id: String,
    pub target_id: String,
    pub following: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoleSyncPayload {
    pub target_id: String,
    pub role: String,
    pub permissions: Vec<String>,
    pub granted_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedDeletePayload {
    pub item_id: String,
    pub actor_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedPinPayload {
    pub item_id: String,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedEditPayload {
    pub item_id: String,
    pub content: String,
    pub edited_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GroupMetaPayload {
    pub group_id: String,
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GroupKickPayload {
    pub group_id: String,
    pub removed_node_id: String,
    pub new_key_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TypingEvent {
    pub group_id: String,
    pub sender_id: String,
    pub sender_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GroupMemberStatus {
    pub node_id: String,
    pub nickname: String,
    pub online: bool,
    pub last_seen: String,
    pub is_me: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceParticipant {
    pub node_id: String,
    pub nickname: String,
    pub muted: bool,
    pub deafened: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceStatePayload {
    pub group_id: String,
    pub node_id: String,
    pub nickname: String,
    pub joined: bool,
    pub muted: bool,
    pub deafened: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceAudioEvent {
    pub group_id: String,
    pub sender_id: String,
    pub sender_name: String,
    pub pcm_b64: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VoiceSnapshot {
    pub active_group_id: Option<String>,
    pub muted: bool,
    pub deafened: bool,
    pub rooms: HashMap<String, Vec<VoiceParticipant>>,
}

pub struct P2PNode {
    pub depo: Arc<Mutex<Depo>>,
    pub endpoint: Arc<RwLock<Option<Endpoint>>>,
    pub running: Arc<AtomicBool>,
    pub app: AppHandle,
    pub peer_last_seen: Arc<RwLock<HashMap<String, i64>>>,
    pub voice_state: Arc<RwLock<VoiceSnapshot>>,
    pub voice_senders: Arc<RwLock<HashMap<String, mpsc::Sender<String>>>>,
}

impl P2PNode {
    pub async fn start(depo: Arc<Mutex<Depo>>, app: AppHandle) -> Result<Arc<Self>> {
        let secret_key = {
            let d = depo.lock().await;
            let id = d.load_or_create_identity()?;
            let key_bytes = hex::decode(&id.secret_key_hex)
                .map_err(|_| anyhow!("Kimlik gizli anahtarı okunamadı"))?;
            let mut arr = [0u8; 32];
            if key_bytes.len() != 32 {
                return Err(anyhow!("Kimlik gizli anahtarı 32 bayt değil"));
            }
            arr.copy_from_slice(&key_bytes);
            SecretKey::from_bytes(&arr)
        };

        let ep = Endpoint::builder(presets::N0)
            .secret_key(secret_key)
            .alpns(vec![ALPN.to_vec(), VOICE_ALPN.to_vec()])
            .bind()
            .await
            .context("Iroh P2P uç noktası başlatılamadı")?;

        {
            let d = depo.lock().await;
            let _ = d.ensure_local_user(&ep.id().to_string());
        }

        let node = Arc::new(Self {
            depo,
            endpoint: Arc::new(RwLock::new(Some(ep.clone()))),
            running: Arc::new(AtomicBool::new(true)),
            app,
            peer_last_seen: Arc::new(RwLock::new(HashMap::new())),
            voice_state: Arc::new(RwLock::new(VoiceSnapshot::default())),
            voice_senders: Arc::new(RwLock::new(HashMap::new())),
        });

        let node_online = node.clone();
        tokio::spawn(async move {
            ep.online().await;
            let _ = node_online.app.emit("network-online", true);
        });

        let node_accept = node.clone();
        tokio::spawn(async move {
            node_accept.accept_loop().await;
        });

        Ok(node)
    }

    pub async fn node_id_string(&self) -> Option<String> {
        let guard = self.endpoint.read().await;
        guard.as_ref().map(|ep| ep.id().to_string())
    }

    pub async fn current_addr(&self) -> Result<EndpointAddr> {
        let guard = self.endpoint.read().await;
        let ep = guard
            .as_ref()
            .ok_or_else(|| anyhow!("P2P uç noktası kapalı"))?;
        Ok(ep.addr())
    }

    pub async fn shutdown(&self) {
        self.running.store(false, Ordering::SeqCst);
        let ep_opt = {
            let mut guard = self.endpoint.write().await;
            guard.take()
        };
        if let Some(ep) = ep_opt {
            ep.close().await;
        }
    }

    async fn accept_loop(self: Arc<Self>) {
        loop {
            if !self.running.load(Ordering::SeqCst) {
                break;
            }
            let ep = {
                let guard = self.endpoint.read().await;
                guard.clone()
            };
            let Some(ep) = ep else {
                break;
            };

            let incoming = tokio::select! {
                inc = ep.accept() => inc,
                _ = tokio::time::sleep(Duration::from_millis(250)) => {
                    if !self.running.load(Ordering::SeqCst) { break; }
                    continue;
                }
            };

            let Some(incoming) = incoming else {
                break;
            };

            let this = self.clone();
            tokio::spawn(async move {
                if let Err(e) = this.handle_incoming(incoming).await {
                    eprintln!("[Kordon] Gelen bağlantı reddedildi/hata: {e}");
                }
            });
        }
    }

    async fn handle_incoming(&self, incoming: iroh::endpoint::Incoming) -> Result<()> {
        let conn = timeout(Duration::from_secs(8), incoming)
            .await
            .map_err(|_| anyhow!("El sıkışma zaman aşımı"))??;

        if conn.alpn() == VOICE_ALPN {
            return self.handle_voice_incoming(conn).await;
        }

        let (mut send, mut recv) = timeout(Duration::from_secs(5), conn.accept_bi())
            .await
            .map_err(|_| anyhow!("Stream açma zaman aşımı"))??;

        let raw_bytes = timeout(Duration::from_secs(5), read_framed(&mut recv))
            .await
            .map_err(|_| anyhow!("Veri okuma zaman aşımı"))??;

        let packet: WirePacket = serde_json::from_slice(&raw_bytes)
            .map_err(|_| anyhow!("Geçersiz paket biçimi"))?;

        let (group_opt, my_name, my_id) = {
            let d = self.depo.lock().await;
            let id = d.load_or_create_identity()?;
            let g = d.get_group(&packet.handshake.group_id)?;
            let my_id = self.node_id_string().await.unwrap_or_default();
            (g, id.nickname, my_id)
        };

        let Some(group) = group_opt else {
            let ack = WireAck {
                ok: false,
                reason: Some("Bilinmeyen grup veya yetkisiz erişim".into()),
                responder_name: my_name,
            };
            let _ = write_framed(&mut send, &serde_json::to_vec(&ack)?).await;
            let _ = send.finish();
            return Err(anyhow!("Bilinmeyen grup: {}", packet.handshake.group_id));
        };

        let auth_ok = crypto::verify_auth_hmac(
            &group.key_hex,
            &packet.handshake.group_id,
            &packet.handshake.nonce_hex,
            &packet.handshake.sender_id,
            &packet.handshake.hmac_hex,
        );

        if !auth_ok {
            let ack = WireAck {
                ok: false,
                reason: Some("Anahtar doğrulaması başarısız! Erişim reddedildi.".into()),
                responder_name: my_name,
            };
            let _ = write_framed(&mut send, &serde_json::to_vec(&ack)?).await;
            let _ = send.finish();
            return Err(anyhow!("Geçersiz anahtar ile bağlantı denemesi engellendi"));
        }

        let peer_info = PeerInfo {
            node_id: packet.handshake.sender_id.clone(),
            addr_json: packet.handshake.sender_addr_json.clone(),
            nickname: packet.handshake.sender_name.clone(),
            last_seen: Utc::now().to_rfc3339(),
        };
        {
            let mut seen = self.peer_last_seen.write().await;
            seen.insert(packet.handshake.sender_id.clone(), Utc::now().timestamp());
        }
        {
            let d = self.depo.lock().await;
            d.add_or_update_peer(&group.id, peer_info.clone())?;
            let _ = d.upsert_remote_user(&packet.handshake.sender_id, &packet.handshake.sender_name);
        }

        match packet.action {
            WireAction::JoinPing => {
                let _ = self.app.emit("groups-updated", &group.id);
                let _ = self.app.emit("users-updated", true);
            }
            WireAction::Message {
                msg_id: _,
                ciphertext_b64,
            } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let body: DecryptedBody = serde_json::from_slice(&plain)?;
                let msg = ChatMessage {
                    id: body.id,
                    group_id: group.id.clone(),
                    sender_id: body.sender_id,
                    sender_name: body.sender_name,
                    content: body.content,
                    timestamp: body.timestamp,
                    reply_to: body.reply_to,
                    is_mine: false,
                };
                let inserted = {
                    let mut d = self.depo.lock().await;
                    d.append_message(&msg)?
                };
                if inserted {
                    let _ = self.app.emit("new-message", &msg);
                }
                let _ = self.app.emit("groups-updated", &group.id);
            }
            WireAction::FeedPublish { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let mut item: FeedItem = serde_json::from_slice(&plain)?;
                // Sıkı grup izolasyonu: gelen twit yalnızca el sıkışılan gruba aittir
                item.group_id = group.id.clone();
                let inserted = {
                    let mut d = self.depo.lock().await;
                    let ins = d.append_feed_item(&item)?;
                    let fol = d.is_following(&my_id, &item.author_id);
                    if ins {
                        let _ = d.append_audit(
                            &item.author_id,
                            &item.author_name,
                            &format!("P2P_{}", item.kind.to_uppercase()),
                            &format!("[{}] {}", group.name, item.title.as_deref().unwrap_or(&item.content)),
                        );
                        if fol {
                            let notif = NotificationItem {
                                id: uuid::Uuid::new_v4().to_string(),
                                actor_id: item.author_id.clone(),
                                actor_name: item.author_name.clone(),
                                kind: item.kind.clone(),
                                summary: format!(
                                    "{} ({}) yeni bir {} paylaştı: {}",
                                    item.author_name,
                                    group.name,
                                    item.kind,
                                    item.title.as_deref().unwrap_or(&item.content)
                                ),
                                target_id: Some(item.id.clone()),
                                timestamp: Utc::now().to_rfc3339(),
                                read: false,
                            };
                            let _ = d.push_notification(notif.clone());
                            let _ = self.app.emit("new-notification", &notif);
                        }
                    }
                    ins
                };
                if inserted {
                    let _ = self.app.emit("feed-updated", &item);
                }
            }
            WireAction::ProfileUpdate { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: ProfileSyncPayload = serde_json::from_slice(&plain)?;
                {
                    let d = self.depo.lock().await;
                    d.apply_remote_profile(&p.node_id, &p.nickname, &p.handle, &p.bio, &p.avatar_url, &p.banner_url)?;
                }
                let _ = self.app.emit("users-updated", true);
            }
            WireAction::FeedReaction { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let r: ReactionSyncPayload = serde_json::from_slice(&plain)?;
                let updated = {
                    let d = self.depo.lock().await;
                    d.apply_remote_reaction(&r.item_id, &r.user_id, &r.reaction)?
                };
                if let Some(it) = updated {
                    let _ = self.app.emit("feed-updated", &it);
                }
            }
            WireAction::DirectMessage { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let payload: DmSyncPayload = serde_json::from_slice(&plain)?;
                let dm = DirectMessage {
                    id: payload.id,
                    peer_id: payload.sender_id.clone(),
                    sender_id: payload.sender_id.clone(),
                    sender_name: payload.sender_name.clone(),
                    content: payload.content.clone(),
                    timestamp: payload.timestamp,
                    is_mine: false,
                };
                let inserted = {
                    let mut d = self.depo.lock().await;
                    let ins = d.append_dm(&dm)?;
                    if ins {
                        let notif = NotificationItem {
                            id: uuid::Uuid::new_v4().to_string(),
                            actor_id: dm.sender_id.clone(),
                            actor_name: dm.sender_name.clone(),
                            kind: "dm".into(),
                            summary: format!("{} sana özel mesaj (DM) gönderdi", dm.sender_name),
                            target_id: Some(dm.peer_id.clone()),
                            timestamp: Utc::now().to_rfc3339(),
                            read: false,
                        };
                        let _ = d.push_notification(notif.clone());
                        let _ = self.app.emit("new-notification", &notif);
                    }
                    ins
                };
                if inserted {
                    let _ = self.app.emit("new-dm", &dm);
                }
            }
            WireAction::FollowSync { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: FollowSyncPayload = serde_json::from_slice(&plain)?;
                {
                    let d = self.depo.lock().await;
                    let _ = d.apply_remote_follow(&p.follower_id, &p.target_id, p.following);
                }
                let _ = self.app.emit("users-updated", true);
            }
            WireAction::RoleSync { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: RoleSyncPayload = serde_json::from_slice(&plain)?;
                {
                    let d = self.depo.lock().await;
                    let _ = d.set_user_role(&p.target_id, &p.role, p.permissions, &p.granted_by);
                }
                let _ = self.app.emit("users-updated", true);
            }
            WireAction::FeedDelete { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: FeedDeletePayload = serde_json::from_slice(&plain)?;
                let deleted = {
                    let d = self.depo.lock().await;
                    d.apply_remote_delete(&p.item_id)?
                };
                if deleted {
                    let _ = self.app.emit("feed-updated", true);
                }
            }
            WireAction::FeedPin { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: FeedPinPayload = serde_json::from_slice(&plain)?;
                let updated = {
                    let d = self.depo.lock().await;
                    d.apply_remote_pin(&p.item_id, p.pinned)?
                };
                if let Some(it) = updated {
                    let _ = self.app.emit("feed-updated", &it);
                }
            }
            WireAction::FeedEdit { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: FeedEditPayload = serde_json::from_slice(&plain)?;
                let updated = {
                    let d = self.depo.lock().await;
                    d.apply_remote_edit(&p.item_id, &p.content, &p.edited_at)?
                };
                if let Some(it) = updated {
                    let _ = self.app.emit("feed-updated", &it);
                }
            }
            WireAction::GroupMetaUpdate { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: GroupMetaPayload = serde_json::from_slice(&plain)?;
                {
                    let d = self.depo.lock().await;
                    let _ = d.update_group_info(&p.group_id, &p.name, &p.description);
                }
                let _ = self.app.emit("groups-updated", &group.id);
            }
            WireAction::GroupMemberKick { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: GroupKickPayload = serde_json::from_slice(&plain)?;
                {
                    let d = self.depo.lock().await;
                    let _ = d.apply_remote_key_rotation(
                        &p.group_id,
                        &p.new_key_hex,
                        &p.removed_node_id,
                        &my_id,
                    );
                }
                let _ = self.app.emit("groups-updated", &group.id);
            }
            WireAction::Typing {
                group_id,
                sender_id,
                sender_name,
            } => {
                let _ = self.app.emit(
                    "peer-typing",
                    TypingEvent {
                        group_id,
                        sender_id,
                        sender_name,
                    },
                );
            }
            WireAction::VoiceState { ciphertext_b64 } => {
                let plain = crypto::decrypt_message(&group.key_hex, &group.id, &ciphertext_b64)?;
                let p: VoiceStatePayload = serde_json::from_slice(&plain)?;
                let should_connect = {
                    let mut vs = self.voice_state.write().await;
                    let room = vs.rooms.entry(group.id.clone()).or_default();
                    room.retain(|u| u.node_id != p.node_id);
                    if p.joined {
                        room.push(VoiceParticipant {
                            node_id: p.node_id.clone(),
                            nickname: p.nickname.clone(),
                            muted: p.muted,
                            deafened: p.deafened,
                        });
                    }
                    let snap = vs.clone();
                    let _ = self.app.emit("voice-state-updated", &snap);
                    p.joined && vs.active_group_id.as_deref() == Some(group.id.as_str())
                };
                if should_connect {
                    self.ensure_voice_stream_to_peer(&group, &peer_info).await;
                }
            }
        }

        let ack = WireAck {
            ok: true,
            reason: None,
            responder_name: my_name,
        };
        write_framed(&mut send, &serde_json::to_vec(&ack)?).await?;
        let _ = send.finish();
        Ok(())
    }

    pub async fn create_invite_ticket(&self, group_id: &str) -> Result<String> {
        let (group, my_id, my_name) = {
            let d = self.depo.lock().await;
            let id = d.load_or_create_identity()?;
            let g = d
                .get_group(group_id)?
                .ok_or_else(|| anyhow!("Grup bulunamadı"))?;
            let node_id = self
                .node_id_string()
                .await
                .unwrap_or_else(|| "offline".into());
            (g, node_id, id.nickname)
        };
        let host_addr = self.current_addr().await?;
        let ticket = InviteTicket {
            group_id: group.id,
            group_name: group.name,
            key_hex: group.key_hex,
            host_node_id: my_id,
            host_name: my_name,
            host_addr,
        };
        let json = serde_json::to_vec(&ticket)?;
        Ok(format!("krd1:{}", B64URL.encode(json)))
    }

    pub async fn join_with_ticket(&self, ticket_str: &str) -> Result<Group> {
        let cleaned = ticket_str.trim();
        let encoded = cleaned.strip_prefix("krd1:").unwrap_or(cleaned);
        let raw = B64URL
            .decode(encoded)
            .map_err(|_| anyhow!("Davet bileti çözülemedi (geçersiz format)"))?;
        let ticket: InviteTicket = serde_json::from_slice(&raw)
            .map_err(|_| anyhow!("Davet bileti verisi bozuk"))?;

        let host_addr_json = serde_json::to_string(&ticket.host_addr)?;
        let peer = PeerInfo {
            node_id: ticket.host_node_id.clone(),
            addr_json: host_addr_json,
            nickname: ticket.host_name.clone(),
            last_seen: Utc::now().to_rfc3339(),
        };

        let group = {
            let d = self.depo.lock().await;
            let _ = d.upsert_remote_user(&ticket.host_node_id, &ticket.host_name);
            d.upsert_group_with_peer(&ticket.group_id, &ticket.group_name, &ticket.key_hex, Some(peer.clone()))?
        };

        let _ = self.send_action_to_peer(&group, &peer, WireAction::JoinPing).await;
        Ok(group)
    }

    async fn broadcast_encrypted_json<T: Serialize>(&self, payload: &T, make_action: fn(String) -> WireAction) {
        let Some(my_node_id) = self.node_id_string().await else {
            return;
        };
        let (groups, my_name) = {
            let d = self.depo.lock().await;
            let gs = d.load_groups().unwrap_or_default();
            let id = d.load_or_create_identity().ok();
            (gs, id.map(|i| i.nickname).unwrap_or_default())
        };
        let Ok(plain) = serde_json::to_vec(payload) else {
            return;
        };

        for group in groups {
            let Ok(ciphertext_b64) = crypto::encrypt_message(&group.key_hex, &group.id, &plain) else {
                continue;
            };
            let action = make_action(ciphertext_b64);
            for peer in group.peers.clone() {
                if peer.node_id == my_node_id {
                    continue;
                }
                let ep_opt = self.endpoint.read().await.clone();
                let grp = group.clone();
                let act = action.clone();
                let my_id_c = my_node_id.clone();
                let my_name_c = my_name.clone();
                tokio::spawn(async move {
                    if let Some(ep) = ep_opt {
                        let _ = send_to_peer_with_ep(&ep, &grp, &peer, &my_id_c, &my_name_c, act).await;
                    }
                });
            }
        }
    }

    pub async fn send_group_feed_item(&self, group_id: &str, item: &FeedItem) {
        let Some(my_node_id) = self.node_id_string().await else {
            return;
        };
        let (group_opt, my_name) = {
            let d = self.depo.lock().await;
            let g = d.get_group(group_id).ok().flatten();
            let id = d.load_or_create_identity().ok();
            (g, id.map(|i| i.nickname).unwrap_or_default())
        };
        let Some(group) = group_opt else {
            return;
        };
        let Ok(plain) = serde_json::to_vec(item) else {
            return;
        };
        let Ok(ciphertext_b64) = crypto::encrypt_message(&group.key_hex, &group.id, &plain) else {
            return;
        };
        let action = WireAction::FeedPublish {
            ciphertext_b64: ciphertext_b64.clone(),
        };

        // Çevrimdışı eşler için yapılandırılmış kordon-server varsa şifreli paketi yedekle
        let sync_addr = {
            let d = self.depo.lock().await;
            d.load_sync_config()
                .ok()
                .map(|c| c.server_addr_json)
                .unwrap_or_default()
        };
        if !sync_addr.trim().is_empty() {
            if let Some(ep) = self.endpoint.read().await.clone() {
                let gid = group.id.clone();
                let blob = ciphertext_b64;
                tokio::spawn(async move {
                    let _ = push_blob_to_sync_server(&ep, &sync_addr, &gid, &blob).await;
                });
            }
        }

        for peer in group.peers.clone() {
            if peer.node_id == my_node_id {
                continue;
            }
            let ep_opt = self.endpoint.read().await.clone();
            let grp = group.clone();
            let act = action.clone();
            let my_id_c = my_node_id.clone();
            let my_name_c = my_name.clone();
            tokio::spawn(async move {
                if let Some(ep) = ep_opt {
                    let _ = send_to_peer_with_ep(&ep, &grp, &peer, &my_id_c, &my_name_c, act).await;
                }
            });
        }
    }

    pub async fn broadcast_profile(&self, profile: &ProfileSyncPayload) {
        self.broadcast_encrypted_json(profile, |c| WireAction::ProfileUpdate { ciphertext_b64: c })
            .await;
    }

    pub async fn send_group_reaction(&self, group_id: &str, reaction: &ReactionSyncPayload) {
        if group_id.is_empty() {
            self.broadcast_encrypted_json(reaction, |c| WireAction::FeedReaction { ciphertext_b64: c })
                .await;
            return;
        }
        let Some(my_node_id) = self.node_id_string().await else {
            return;
        };
        let (group_opt, my_name) = {
            let d = self.depo.lock().await;
            let g = d.get_group(group_id).ok().flatten();
            let id = d.load_or_create_identity().ok();
            (g, id.map(|i| i.nickname).unwrap_or_default())
        };
        let Some(group) = group_opt else {
            return;
        };
        let Ok(plain) = serde_json::to_vec(reaction) else {
            return;
        };
        let Ok(ciphertext_b64) = crypto::encrypt_message(&group.key_hex, &group.id, &plain) else {
            return;
        };
        let action = WireAction::FeedReaction { ciphertext_b64 };
        for peer in group.peers.clone() {
            if peer.node_id == my_node_id {
                continue;
            }
            let ep_opt = self.endpoint.read().await.clone();
            let grp = group.clone();
            let act = action.clone();
            let my_id_c = my_node_id.clone();
            let my_name_c = my_name.clone();
            tokio::spawn(async move {
                if let Some(ep) = ep_opt {
                    let _ = send_to_peer_with_ep(&ep, &grp, &peer, &my_id_c, &my_name_c, act).await;
                }
            });
        }
    }

    pub async fn send_direct_message(
        &self,
        target_peer_id: &str,
        content: &str,
    ) -> Result<DirectMessage> {
        let my_id = self
            .node_id_string()
            .await
            .unwrap_or_else(|| "local".into());
        let (my_name, groups) = {
            let d = self.depo.lock().await;
            let id = d.load_or_create_identity()?;
            let gs = d.load_groups()?;
            (id.nickname, gs)
        };

        let dm = DirectMessage {
            id: uuid::Uuid::new_v4().to_string(),
            peer_id: target_peer_id.to_string(),
            sender_id: my_id.clone(),
            sender_name: my_name.clone(),
            content: content.to_string(),
            timestamp: Utc::now().to_rfc3339(),
            is_mine: true,
        };

        {
            let mut d = self.depo.lock().await;
            d.append_dm(&dm)?;
            let _ = d.append_audit(&my_id, &my_name, "DM_SEND", &format!("Alıcı: {target_peer_id}"));
        }

        let payload = DmSyncPayload {
            id: dm.id.clone(),
            sender_id: my_id.clone(),
            sender_name: my_name.clone(),
            content: dm.content.clone(),
            timestamp: dm.timestamp.clone(),
        };
        let plain = serde_json::to_vec(&payload)?;

        for grp in groups {
            if let Some(peer) = grp.peers.iter().find(|p| p.node_id == target_peer_id) {
                let ciphertext_b64 = crypto::encrypt_message(&grp.key_hex, &grp.id, &plain)?;
                let ep = {
                    let guard = self.endpoint.read().await;
                    guard.clone()
                };
                if let Some(ep) = ep {
                    let peer_c = peer.clone();
                    let grp_c = grp.clone();
                    let my_id_c = my_id.clone();
                    let my_name_c = my_name.clone();
                    tokio::spawn(async move {
                        let _ = send_to_peer_with_ep(
                            &ep,
                            &grp_c,
                            &peer_c,
                            &my_id_c,
                            &my_name_c,
                            WireAction::DirectMessage { ciphertext_b64 },
                        )
                        .await;
                    });
                }
                break;
            }
        }

        Ok(dm)
    }

    pub async fn send_group_message(
        &self,
        group_id: &str,
        content: &str,
        reply_to: Option<String>,
    ) -> Result<ChatMessage> {
        let my_node_id = self
            .node_id_string()
            .await
            .ok_or_else(|| anyhow!("Ağ düğümü hazır değil"))?;

        let (group, my_name) = {
            let d = self.depo.lock().await;
            let id = d.load_or_create_identity()?;
            let g = d
                .get_group(group_id)?
                .ok_or_else(|| anyhow!("Grup bulunamadı"))?;
            (g, id.nickname)
        };

        let msg = ChatMessage {
            id: uuid::Uuid::new_v4().to_string(),
            group_id: group.id.clone(),
            sender_id: my_node_id.clone(),
            sender_name: my_name.clone(),
            content: content.to_string(),
            timestamp: Utc::now().to_rfc3339(),
            reply_to: reply_to.clone(),
            is_mine: true,
        };

        {
            let mut d = self.depo.lock().await;
            d.append_message(&msg)?;
            let _ = d.append_audit(&my_node_id, &my_name, "GROUP_MESSAGE", &format!("Grup: {}", group.name));
        }

        let body = DecryptedBody {
            id: msg.id.clone(),
            sender_id: msg.sender_id.clone(),
            sender_name: msg.sender_name.clone(),
            content: msg.content.clone(),
            timestamp: msg.timestamp.clone(),
            reply_to,
        };
        let plain_bytes = serde_json::to_vec(&body)?;
        let ciphertext_b64 = crypto::encrypt_message(&group.key_hex, &group.id, &plain_bytes)?;

        let action = WireAction::Message {
            msg_id: msg.id.clone(),
            ciphertext_b64,
        };

        let mut tasks = Vec::new();
        for peer in group.peers.clone() {
            if peer.node_id == my_node_id {
                continue;
            }
            let this_ep = self.endpoint.read().await.clone();
            let grp = group.clone();
            let act = action.clone();
            let my_id_c = my_node_id.clone();
            let my_name_c = my_name.clone();
            tasks.push(tokio::spawn(async move {
                if let Some(ep) = this_ep {
                    let _ = send_to_peer_with_ep(&ep, &grp, &peer, &my_id_c, &my_name_c, act).await;
                }
            }));
        }
        for t in tasks {
            let _ = t.await;
        }

        Ok(msg)
    }

    async fn send_action_to_peer(
        &self,
        group: &Group,
        peer: &PeerInfo,
        action: WireAction,
    ) -> Result<()> {
        let ep = {
            let guard = self.endpoint.read().await;
            guard
                .clone()
                .ok_or_else(|| anyhow!("P2P uç noktası kapalı"))?
        };
        let my_id = ep.id().to_string();
        let my_name = {
            let d = self.depo.lock().await;
            d.load_or_create_identity()?.nickname
        };
        send_to_peer_with_ep(&ep, group, peer, &my_id, &my_name, action).await
    }

    pub async fn send_group_encrypted_json<T: Serialize>(
        &self,
        group_id: &str,
        payload: &T,
        make_action: fn(String) -> WireAction,
    ) {
        let Some(my_node_id) = self.node_id_string().await else {
            return;
        };
        let (group_opt, my_name) = {
            let d = self.depo.lock().await;
            let g = d.get_group(group_id).ok().flatten();
            let id = d.load_or_create_identity().ok();
            (g, id.map(|i| i.nickname).unwrap_or_default())
        };
        let Some(group) = group_opt else {
            return;
        };
        let Ok(plain) = serde_json::to_vec(payload) else {
            return;
        };
        let Ok(ciphertext_b64) = crypto::encrypt_message(&group.key_hex, &group.id, &plain) else {
            return;
        };
        let action = make_action(ciphertext_b64);
        for peer in group.peers.clone() {
            if peer.node_id == my_node_id {
                continue;
            }
            let ep_opt = self.endpoint.read().await.clone();
            let grp = group.clone();
            let act = action.clone();
            let my_id_c = my_node_id.clone();
            let my_name_c = my_name.clone();
            tokio::spawn(async move {
                if let Some(ep) = ep_opt {
                    let _ = send_to_peer_with_ep(&ep, &grp, &peer, &my_id_c, &my_name_c, act).await;
                }
            });
        }
    }

    pub async fn broadcast_follow(&self, payload: &FollowSyncPayload) {
        self.broadcast_encrypted_json(payload, |c| WireAction::FollowSync { ciphertext_b64: c })
            .await;
    }

    pub async fn broadcast_role(&self, payload: &RoleSyncPayload) {
        self.broadcast_encrypted_json(payload, |c| WireAction::RoleSync { ciphertext_b64: c })
            .await;
    }

    pub async fn send_group_delete(&self, group_id: &str, payload: &FeedDeletePayload) {
        if group_id.is_empty() {
            self.broadcast_encrypted_json(payload, |c| WireAction::FeedDelete { ciphertext_b64: c })
                .await;
        } else {
            self.send_group_encrypted_json(group_id, payload, |c| WireAction::FeedDelete {
                ciphertext_b64: c,
            })
            .await;
        }
    }

    pub async fn send_group_pin(&self, group_id: &str, payload: &FeedPinPayload) {
        if group_id.is_empty() {
            self.broadcast_encrypted_json(payload, |c| WireAction::FeedPin { ciphertext_b64: c })
                .await;
        } else {
            self.send_group_encrypted_json(group_id, payload, |c| WireAction::FeedPin {
                ciphertext_b64: c,
            })
            .await;
        }
    }

    pub async fn send_group_edit(&self, group_id: &str, payload: &FeedEditPayload) {
        if group_id.is_empty() {
            self.broadcast_encrypted_json(payload, |c| WireAction::FeedEdit { ciphertext_b64: c })
                .await;
        } else {
            self.send_group_encrypted_json(group_id, payload, |c| WireAction::FeedEdit {
                ciphertext_b64: c,
            })
            .await;
        }
    }

    pub async fn send_group_meta(&self, group_id: &str, payload: &GroupMetaPayload) {
        self.send_group_encrypted_json(group_id, payload, |c| WireAction::GroupMetaUpdate {
            ciphertext_b64: c,
        })
        .await;
    }

    pub async fn notify_kick_with_old_key(
        &self,
        group: &Group,
        old_key_hex: &str,
        removed_node_id: &str,
    ) {
        let Some(my_node_id) = self.node_id_string().await else {
            return;
        };
        let my_name = {
            let d = self.depo.lock().await;
            d.load_or_create_identity()
                .map(|i| i.nickname)
                .unwrap_or_default()
        };
        let payload = GroupKickPayload {
            group_id: group.id.clone(),
            removed_node_id: removed_node_id.to_string(),
            new_key_hex: group.key_hex.clone(),
        };
        let Ok(plain) = serde_json::to_vec(&payload) else {
            return;
        };
        let Ok(ciphertext_b64) = crypto::encrypt_message(old_key_hex, &group.id, &plain) else {
            return;
        };
        let mut old_key_group = group.clone();
        old_key_group.key_hex = old_key_hex.to_string();
        let action = WireAction::GroupMemberKick { ciphertext_b64 };

        for peer in group.peers.clone() {
            if peer.node_id == my_node_id {
                continue;
            }
            let ep_opt = self.endpoint.read().await.clone();
            let grp = old_key_group.clone();
            let act = action.clone();
            let my_id_c = my_node_id.clone();
            let my_name_c = my_name.clone();
            tokio::spawn(async move {
                if let Some(ep) = ep_opt {
                    let _ = send_to_peer_with_ep(&ep, &grp, &peer, &my_id_c, &my_name_c, act).await;
                }
            });
        }
    }

    pub async fn send_typing(&self, group_id: &str) {
        let Some(my_node_id) = self.node_id_string().await else {
            return;
        };
        let (group_opt, my_name) = {
            let d = self.depo.lock().await;
            let g = d.get_group(group_id).ok().flatten();
            let id = d.load_or_create_identity().ok();
            (g, id.map(|i| i.nickname).unwrap_or_default())
        };
        let Some(group) = group_opt else {
            return;
        };
        let action = WireAction::Typing {
            group_id: group.id.clone(),
            sender_id: my_node_id.clone(),
            sender_name: my_name.clone(),
        };
        for peer in group.peers.clone() {
            if peer.node_id == my_node_id {
                continue;
            }
            let ep_opt = self.endpoint.read().await.clone();
            let grp = group.clone();
            let act = action.clone();
            let my_id_c = my_node_id.clone();
            let my_name_c = my_name.clone();
            tokio::spawn(async move {
                if let Some(ep) = ep_opt {
                    let _ = send_to_peer_with_ep(&ep, &grp, &peer, &my_id_c, &my_name_c, act).await;
                }
            });
        }
    }

    pub async fn get_group_members(&self, group_id: &str) -> Result<Vec<GroupMemberStatus>> {
        let my_id = self.node_id_string().await.unwrap_or_else(|| "local".into());
        let (group, my_name) = {
            let d = self.depo.lock().await;
            let id = d.load_or_create_identity()?;
            let g = d
                .get_group(group_id)?
                .ok_or_else(|| anyhow!("Grup bulunamadı"))?;
            (g, id.nickname)
        };
        let seen_map = self.peer_last_seen.read().await;
        let now = Utc::now().timestamp();

        let mut out = vec![GroupMemberStatus {
            node_id: my_id.clone(),
            nickname: my_name,
            online: true,
            last_seen: Utc::now().to_rfc3339(),
            is_me: true,
        }];

        for peer in group.peers {
            if peer.node_id == my_id {
                continue;
            }
            let is_online = seen_map
                .get(&peer.node_id)
                .map(|ts| now - *ts <= 180)
                .unwrap_or(false);
            out.push(GroupMemberStatus {
                node_id: peer.node_id,
                nickname: peer.nickname,
                online: is_online,
                last_seen: peer.last_seen,
                is_me: false,
            });
        }
        Ok(out)
    }

    pub async fn sync_with_server(&self) -> Result<usize> {
        let ep = {
            let guard = self.endpoint.read().await;
            guard
                .clone()
                .ok_or_else(|| anyhow!("P2P uç noktası hazır değil"))?
        };
        let (mut cfg, groups) = {
            let d = self.depo.lock().await;
            (d.load_sync_config()?, d.load_groups()?)
        };
        if cfg.server_addr_json.trim().is_empty() {
            return Err(anyhow!("Önce bir kordon-server adresi kaydetmelisin."));
        }
        let server_addr: EndpointAddr = serde_json::from_str(cfg.server_addr_json.trim())
            .context("Geçersiz kordon-server adresi (JSON formatında olmalı)")?;

        let mut total_new = 0usize;
        for group in groups {
            let since = *cfg.cursors.get(&group.id).unwrap_or(&0);
            let conn = timeout(Duration::from_secs(10), ep.connect(server_addr.clone(), SYNC_ALPN))
                .await
                .map_err(|_| anyhow!("kordon-server bağlantısı zaman aşımına uğradı"))??;
            let (mut send, mut recv) = conn.open_bi().await?;
            let req = SyncRequest::Pull {
                group_id: group.id.clone(),
                since_index: since,
            };
            write_framed(&mut send, &serde_json::to_vec(&req)?).await?;
            let _ = send.finish();

            let resp_bytes = timeout(Duration::from_secs(8), read_framed(&mut recv))
                .await
                .map_err(|_| anyhow!("kordon-server yanıtı zaman aşımına uğradı"))??;
            let resp: SyncResponse = serde_json::from_slice(&resp_bytes)?;
            if let SyncResponse::Items { items, next_index } = resp {
                for blob in items {
                    if let Ok(plain) = crypto::decrypt_message(&group.key_hex, &group.id, &blob) {
                        if let Ok(mut item) = serde_json::from_slice::<FeedItem>(&plain) {
                            item.group_id = group.id.clone();
                            let inserted = {
                                let mut d = self.depo.lock().await;
                                d.append_feed_item(&item).unwrap_or(false)
                            };
                            if inserted {
                                total_new += 1;
                            }
                        }
                    }
                }
                cfg.cursors.insert(group.id.clone(), next_index);
            }
        }

        {
            let d = self.depo.lock().await;
            d.save_sync_config(&cfg)?;
        }
        if total_new > 0 {
            let _ = self.app.emit("feed-updated", true);
        }
        Ok(total_new)
    }

    async fn handle_voice_incoming(&self, conn: iroh::endpoint::Connection) -> Result<()> {
        let mut recv = timeout(Duration::from_secs(8), conn.accept_uni())
            .await
            .map_err(|_| anyhow!("Ses akışı açma zaman aşımı"))??;

        let hs_bytes = timeout(Duration::from_secs(5), read_framed(&mut recv))
            .await
            .map_err(|_| anyhow!("Ses el sıkışması zaman aşımı"))??;
        let hs: Handshake = serde_json::from_slice(&hs_bytes)?;

        let group = {
            let d = self.depo.lock().await;
            d.get_group(&hs.group_id)?
        }
        .ok_or_else(|| anyhow!("Ses kanalı: bilinmeyen grup"))?;

        if !crypto::verify_auth_hmac(
            &group.key_hex,
            &hs.group_id,
            &hs.nonce_hex,
            &hs.sender_id,
            &hs.hmac_hex,
        ) {
            return Err(anyhow!("Ses kanalı anahtar doğrulaması başarısız"));
        }

        loop {
            if !self.running.load(Ordering::SeqCst) {
                break;
            }
            let frame_bytes = match read_framed(&mut recv).await {
                Ok(b) => b,
                Err(_) => break,
            };
            let enc_str = match String::from_utf8(frame_bytes) {
                Ok(s) => s,
                Err(_) => continue,
            };

            let (in_same_room, deafened) = {
                let vs = self.voice_state.read().await;
                (
                    vs.active_group_id.as_deref() == Some(group.id.as_str()),
                    vs.deafened,
                )
            };
            if !in_same_room || deafened {
                continue;
            }

            if let Ok(plain) = crypto::decrypt_message(&group.key_hex, &group.id, &enc_str) {
                if let Ok(pcm_b64) = String::from_utf8(plain) {
                    let _ = self.app.emit(
                        "voice-audio",
                        VoiceAudioEvent {
                            group_id: group.id.clone(),
                            sender_id: hs.sender_id.clone(),
                            sender_name: hs.sender_name.clone(),
                            pcm_b64,
                        },
                    );
                }
            }
        }
        Ok(())
    }

    async fn ensure_voice_stream_to_peer(&self, group: &Group, peer: &PeerInfo) {
        let Some(my_id) = self.node_id_string().await else {
            return;
        };
        if peer.node_id == my_id {
            return;
        }
        {
            let senders = self.voice_senders.read().await;
            if senders.contains_key(&peer.node_id) {
                return;
            }
        }
        let Some(ep) = self.endpoint.read().await.clone() else {
            return;
        };
        let my_name = {
            let d = self.depo.lock().await;
            d.load_or_create_identity()
                .map(|i| i.nickname)
                .unwrap_or_default()
        };

        let (tx, mut rx) = mpsc::channel::<String>(8);
        {
            let mut senders = self.voice_senders.write().await;
            senders.insert(peer.node_id.clone(), tx);
        }

        let peer_c = peer.clone();
        let group_c = group.clone();
        let senders_arc = self.voice_senders.clone();
        tokio::spawn(async move {
            let res: Result<()> = async {
                let peer_addr: EndpointAddr = serde_json::from_str(&peer_c.addr_json)?;
                let conn = timeout(Duration::from_secs(10), ep.connect(peer_addr, VOICE_ALPN))
                    .await
                    .map_err(|_| anyhow!("Ses bağlantısı zaman aşımı"))??;
                let mut send = conn.open_uni().await?;

                let nonce_hex = crypto::generate_nonce_hex(16);
                let hmac_hex =
                    crypto::compute_auth_hmac(&group_c.key_hex, &group_c.id, &nonce_hex, &my_id)?;
                let hs = Handshake {
                    group_id: group_c.id.clone(),
                    sender_id: my_id.clone(),
                    sender_name: my_name.clone(),
                    sender_addr_json: serde_json::to_string(&ep.addr())?,
                    nonce_hex,
                    hmac_hex,
                };
                write_framed(&mut send, &serde_json::to_vec(&hs)?).await?;

                while let Some(enc_frame) = rx.recv().await {
                    if write_framed(&mut send, enc_frame.as_bytes()).await.is_err() {
                        break;
                    }
                }
                let _ = send.finish();
                Ok(())
            }
            .await;

            if res.is_err() {
                let mut senders = senders_arc.write().await;
                senders.remove(&peer_c.node_id);
            }
        });
    }

    pub async fn get_voice_state(&self) -> VoiceSnapshot {
        self.voice_state.read().await.clone()
    }

    pub async fn join_voice_channel(&self, group_id: &str) -> Result<VoiceSnapshot> {
        let my_id = self
            .node_id_string()
            .await
            .unwrap_or_else(|| "local".into());
        let (group, my_name) = {
            let d = self.depo.lock().await;
            let id = d.load_or_create_identity()?;
            let g = d
                .get_group(group_id)?
                .ok_or_else(|| anyhow!("Ses kanalı için grup bulunamadı"))?;
            (g, id.nickname)
        };

        // Önceki sesli odadan çık
        let prev_group = { self.voice_state.read().await.active_group_id.clone() };
        if let Some(prev) = prev_group {
            if prev != group.id {
                let _ = self.leave_voice_channel().await;
            }
        }

        let snap = {
            let mut vs = self.voice_state.write().await;
            vs.active_group_id = Some(group.id.clone());
            let muted = vs.muted;
            let deafened = vs.deafened;
            let room = vs.rooms.entry(group.id.clone()).or_default();
            room.retain(|u| u.node_id != my_id);
            room.push(VoiceParticipant {
                node_id: my_id.clone(),
                nickname: my_name.clone(),
                muted,
                deafened,
            });
            vs.clone()
        };

        let _ = self.app.emit("voice-state-updated", &snap);

        let payload = VoiceStatePayload {
            group_id: group.id.clone(),
            node_id: my_id,
            nickname: my_name,
            joined: true,
            muted: snap.muted,
            deafened: snap.deafened,
        };
        self.send_group_encrypted_json(&group.id, &payload, |c| WireAction::VoiceState {
            ciphertext_b64: c,
        })
        .await;

        for peer in &group.peers {
            self.ensure_voice_stream_to_peer(&group, peer).await;
        }

        Ok(snap)
    }

    pub async fn leave_voice_channel(&self) -> Result<VoiceSnapshot> {
        let my_id = self
            .node_id_string()
            .await
            .unwrap_or_else(|| "local".into());
        let my_name = {
            let d = self.depo.lock().await;
            d.load_or_create_identity()
                .map(|i| i.nickname)
                .unwrap_or_default()
        };

        {
            let mut senders = self.voice_senders.write().await;
            senders.clear();
        }

        let (left_group_id, snap) = {
            let mut vs = self.voice_state.write().await;
            let prev = vs.active_group_id.take();
            if let Some(ref gid) = prev {
                if let Some(room) = vs.rooms.get_mut(gid) {
                    room.retain(|u| u.node_id != my_id);
                }
            }
            (prev, vs.clone())
        };

        let _ = self.app.emit("voice-state-updated", &snap);

        if let Some(gid) = left_group_id {
            let payload = VoiceStatePayload {
                group_id: gid.clone(),
                node_id: my_id,
                nickname: my_name,
                joined: false,
                muted: snap.muted,
                deafened: snap.deafened,
            };
            self.send_group_encrypted_json(&gid, &payload, |c| WireAction::VoiceState {
                ciphertext_b64: c,
            })
            .await;
        }

        Ok(snap)
    }

    pub async fn set_voice_mute_deafen(&self, muted: bool, deafened: bool) -> Result<VoiceSnapshot> {
        let my_id = self
            .node_id_string()
            .await
            .unwrap_or_else(|| "local".into());
        let my_name = {
            let d = self.depo.lock().await;
            d.load_or_create_identity()
                .map(|i| i.nickname)
                .unwrap_or_default()
        };

        let (active_gid, snap) = {
            let mut vs = self.voice_state.write().await;
            vs.muted = muted;
            vs.deafened = deafened;
            let active = vs.active_group_id.clone();
            if let Some(ref gid) = active {
                if let Some(room) = vs.rooms.get_mut(gid) {
                    if let Some(me) = room.iter_mut().find(|u| u.node_id == my_id) {
                        me.muted = muted;
                        me.deafened = deafened;
                    }
                }
            }
            (active, vs.clone())
        };

        let _ = self.app.emit("voice-state-updated", &snap);

        if let Some(gid) = active_gid {
            let payload = VoiceStatePayload {
                group_id: gid.clone(),
                node_id: my_id,
                nickname: my_name,
                joined: true,
                muted,
                deafened,
            };
            self.send_group_encrypted_json(&gid, &payload, |c| WireAction::VoiceState {
                ciphertext_b64: c,
            })
            .await;
        }

        Ok(snap)
    }

    pub async fn send_voice_frame(&self, group_id: &str, pcm_b64: &str) -> Result<()> {
        let (active_ok, muted) = {
            let vs = self.voice_state.read().await;
            (vs.active_group_id.as_deref() == Some(group_id), vs.muted)
        };
        if !active_ok || muted {
            return Ok(());
        }

        let group = {
            let d = self.depo.lock().await;
            d.get_group(group_id)?
        }
        .ok_or_else(|| anyhow!("Ses grubu bulunamadı"))?;

        let enc = crypto::encrypt_message(&group.key_hex, &group.id, pcm_b64.as_bytes())?;
        let senders: Vec<mpsc::Sender<String>> = {
            let map = self.voice_senders.read().await;
            map.values().cloned().collect()
        };
        for tx in senders {
            let _ = tx.try_send(enc.clone());
        }
        Ok(())
    }
}

async fn push_blob_to_sync_server(
    ep: &Endpoint,
    server_addr_json: &str,
    group_id: &str,
    encrypted_blob: &str,
) -> Result<()> {
    let server_addr: EndpointAddr = serde_json::from_str(server_addr_json.trim())?;
    let conn = timeout(Duration::from_secs(8), ep.connect(server_addr, SYNC_ALPN))
        .await
        .map_err(|_| anyhow!("Sync sunucusu zaman aşımı"))??;
    let (mut send, mut recv) = conn.open_bi().await?;
    let req = SyncRequest::Push {
        group_id: group_id.to_string(),
        encrypted_blob: encrypted_blob.to_string(),
    };
    write_framed(&mut send, &serde_json::to_vec(&req)?).await?;
    let _ = send.finish();
    let _ = timeout(Duration::from_secs(5), read_framed(&mut recv)).await;
    Ok(())
}

async fn send_to_peer_with_ep(
    ep: &Endpoint,
    group: &Group,
    peer: &PeerInfo,
    my_id: &str,
    my_name: &str,
    action: WireAction,
) -> Result<()> {
    let peer_addr: EndpointAddr = serde_json::from_str(&peer.addr_json)?;
    let conn = timeout(Duration::from_secs(12), ep.connect(peer_addr, ALPN))
        .await
        .map_err(|_| anyhow!("Eşe bağlanma zaman aşımı"))??;

    let (mut send, mut recv) = conn.open_bi().await?;

    let nonce_hex = crypto::generate_nonce_hex(16);
    let hmac_hex = crypto::compute_auth_hmac(&group.key_hex, &group.id, &nonce_hex, my_id)?;
    let my_addr_json = serde_json::to_string(&ep.addr())?;

    let packet = WirePacket {
        handshake: Handshake {
            group_id: group.id.clone(),
            sender_id: my_id.to_string(),
            sender_name: my_name.to_string(),
            sender_addr_json: my_addr_json,
            nonce_hex,
            hmac_hex,
        },
        action,
    };

    write_framed(&mut send, &serde_json::to_vec(&packet)?).await?;
    let _ = send.finish();

    let ack_bytes = timeout(Duration::from_secs(5), read_framed(&mut recv))
        .await
        .map_err(|_| anyhow!("Onay zaman aşımı"))??;
    let ack: WireAck = serde_json::from_slice(&ack_bytes)?;
    if !ack.ok {
        return Err(anyhow!(
            ack.reason.unwrap_or_else(|| "Bağlantı reddedildi".into())
        ));
    }
    Ok(())
}

async fn write_framed(send: &mut iroh::endpoint::SendStream, data: &[u8]) -> Result<()> {
    let len = u32::try_from(data.len()).map_err(|_| anyhow!("Veri çok büyük"))?;
    send.write_all(&len.to_be_bytes()).await?;
    send.write_all(data).await?;
    Ok(())
}

async fn read_framed(recv: &mut iroh::endpoint::RecvStream) -> Result<Vec<u8>> {
    let mut len_buf = [0u8; 4];
    recv.read_exact(&mut len_buf).await?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > 10 * 1024 * 1024 {
        return Err(anyhow!("Paket boyutu sınırı aşıldı"));
    }
    let mut buf = vec![0u8; len];
    recv.read_exact(&mut buf).await?;
    Ok(buf)
}
