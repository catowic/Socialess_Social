use anyhow::{anyhow, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use iroh::{endpoint::presets, Endpoint, EndpointAddr, SecretKey};
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{AppHandle, Emitter};
use tokio::sync::{Mutex, RwLock};
use tokio::time::{timeout, Duration};

use crate::crypto;
use crate::storage::{
    ChatMessage, Depo, DirectMessage, FeedItem, Group, NotificationItem, PeerInfo,
};

pub const ALPN: &[u8] = b"kordon-p2p/1.0";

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

pub struct P2PNode {
    pub depo: Arc<Mutex<Depo>>,
    pub endpoint: Arc<RwLock<Option<Endpoint>>>,
    pub running: Arc<AtomicBool>,
    pub app: AppHandle,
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
            .alpns(vec![ALPN.to_vec()])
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
            let d = self.depo.lock().await;
            d.add_or_update_peer(&group.id, peer_info)?;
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
        let action = WireAction::FeedPublish { ciphertext_b64 };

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
