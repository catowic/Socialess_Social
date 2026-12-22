use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use uuid::Uuid;

use crate::crypto;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Identity {
    pub nickname: String,
    #[serde(default)]
    pub handle: String,
    pub secret_key_hex: String,
    #[serde(default = "default_admin_role")]
    pub role: String,
    #[serde(default)]
    pub bio: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub banner_url: String,
    #[serde(default)]
    pub linked_devices: Vec<String>,
}

fn default_admin_role() -> String {
    "admin".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerInfo {
    pub node_id: String,
    pub addr_json: String,
    pub nickname: String,
    pub last_seen: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Group {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub key_hex: String,
    pub peers: Vec<PeerInfo>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub group_id: String,
    pub sender_id: String,
    pub sender_name: String,
    pub content: String,
    pub timestamp: String,
    pub reply_to: Option<String>,
    pub is_mine: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedItem {
    pub id: String,
    #[serde(default)]
    pub group_id: String,
    pub kind: String, // "post" | "bildiri" | "comment"
    pub author_id: String,
    pub author_name: String,
    pub author_role: String,
    pub title: Option<String>,
    pub content: String,
    #[serde(default)]
    pub image_url: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub timestamp: String,
    pub reply_to: Option<String>,
    #[serde(default)]
    pub liked_by: Vec<String>,
    #[serde(default)]
    pub disliked_by: Vec<String>,
    #[serde(default)]
    pub edited_at: Option<String>,
    #[serde(default)]
    pub quoted_item_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SyncConfig {
    #[serde(default)]
    pub server_addr_json: String,
    #[serde(default)]
    pub cursors: HashMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageUsage {
    pub total_bytes: u64,
    pub feed_bytes: u64,
    pub dms_bytes: u64,
    pub chats_bytes: u64,
    pub audit_bytes: u64,
    pub dm_file_count: usize,
    pub feed_item_count: usize,
    pub suggestions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirectMessage {
    pub id: String,
    pub peer_id: String,
    pub sender_id: String,
    pub sender_name: String,
    pub content: String,
    pub timestamp: String,
    pub is_mine: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkUser {
    pub node_id: String,
    pub nickname: String,
    #[serde(default)]
    pub handle: String,
    pub role: String, // "admin" | "authorized" | "member"
    pub permissions: Vec<String>,
    pub followers: Vec<String>,
    pub following: Vec<String>,
    #[serde(default)]
    pub bio: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub banner_url: String,
    pub granted_by: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationItem {
    pub id: String,
    pub actor_id: String,
    pub actor_name: String,
    pub kind: String,
    pub summary: String,
    pub target_id: Option<String>,
    pub timestamp: String,
    pub read: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEntry {
    pub id: String,
    pub actor_id: String,
    pub actor_name: String,
    pub action: String,
    pub details: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardStats {
    pub total_posts: usize,
    pub total_comments: usize,
    pub total_bildiri: usize,
    pub total_users: usize,
    pub total_groups: usize,
    pub total_audit_events: usize,
    pub unread_notifications: usize,
}

pub struct Depo {
    pub root: PathBuf,
    seen_ids: HashSet<String>,
}

impl Depo {
    pub fn init() -> Result<Self> {
        let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        let exe_path = std::env::current_exe().ok();
        let is_dev = cwd.file_name().and_then(|n| n.to_str()) == Some("src-tauri")
            || exe_path
                .as_ref()
                .map(|p| {
                    let s = p.to_string_lossy().to_lowercase();
                    s.contains("\\target\\debug\\") || s.contains("/target/debug/")
                })
                .unwrap_or(false);

        let root = if is_dev {
            let base = if cwd.file_name().and_then(|n| n.to_str()) == Some("src-tauri") {
                cwd.parent().map(|p| p.to_path_buf()).unwrap_or(cwd)
            } else {
                cwd
            };
            base.join("depo")
        } else if let Some(portable_depo) = exe_path
            .as_ref()
            .and_then(|p| p.parent())
            .map(|dir| dir.join("depo"))
            .filter(|d| d.exists())
        {
            // Taşınabilir (portable) mod: .exe yanında depo/ zaten varsa onu kullan
            portable_depo
        } else if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            // Windows NSIS kurulum modu: %LOCALAPPDATA%\KordonP2P\depo
            PathBuf::from(local_app_data).join("KordonP2P").join("depo")
        } else if let Ok(home) = std::env::var("HOME") {
            // macOS / Linux modu
            PathBuf::from(home).join(".kordon-p2p").join("depo")
        } else {
            cwd.join("depo")
        };
        fs::create_dir_all(root.join("chats"))?;
        fs::create_dir_all(root.join("dms"))?;

        let mut depo = Self {
            root,
            seen_ids: HashSet::new(),
        };
        depo.preload_seen_ids()?;
        Ok(depo)
    }

    fn preload_seen_ids(&mut self) -> Result<()> {
        for group in self.load_groups()? {
            for msg in self.load_messages(&group.id)? {
                self.seen_ids.insert(msg.id);
            }
        }
        for item in self.load_feed()? {
            self.seen_ids.insert(item.id);
        }
        Ok(())
    }

    pub fn load_or_create_identity(&self) -> Result<Identity> {
        let path = self.root.join("identity.json");
        if path.exists() {
            let text = fs::read_to_string(&path)?;
            if let Ok(id) = serde_json::from_str::<Identity>(&text) {
                return Ok(id);
            }
        }
        let id = Identity {
            nickname: format!("Kullanici-{}", &Uuid::new_v4().to_string()[..4]),
            handle: format!("kullanici_{}", &Uuid::new_v4().to_string()[..4]),
            secret_key_hex: crypto::generate_random_hex_key(),
            role: "admin".to_string(),
            bio: "Kordon P2P kullanıcısı".to_string(),
            avatar_url: String::new(),
            banner_url: String::new(),
            linked_devices: Vec::new(),
        };
        self.save_identity(&id)?;
        Ok(id)
    }

    pub fn save_identity(&self, id: &Identity) -> Result<()> {
        let path = self.root.join("identity.json");
        fs::write(path, serde_json::to_string_pretty(id)?)?;
        Ok(())
    }

    pub fn ensure_local_user(&self, node_id: &str) -> Result<NetworkUser> {
        let id = self.load_or_create_identity()?;
        let mut users = self.load_users()?;
        if let Some(u) = users.iter_mut().find(|u| u.node_id == node_id) {
            u.nickname = id.nickname.clone();
            u.handle = id.handle.clone();
            u.role = id.role.clone();
            u.bio = id.bio.clone();
            u.avatar_url = id.avatar_url.clone();
            u.banner_url = id.banner_url.clone();
            let cloned = u.clone();
            self.save_users(&users)?;
            return Ok(cloned);
        }
        let perms = default_permissions_for_role(&id.role);
        let user = NetworkUser {
            node_id: node_id.to_string(),
            nickname: id.nickname,
            handle: id.handle,
            role: id.role,
            permissions: perms,
            followers: Vec::new(),
            following: Vec::new(),
            bio: id.bio,
            avatar_url: id.avatar_url,
            banner_url: id.banner_url,
            granted_by: Some("Sistem (Kurucu)".into()),
            updated_at: Utc::now().to_rfc3339(),
        };
        users.push(user.clone());
        self.save_users(&users)?;
        Ok(user)
    }

    pub fn ensure_test_bot(&self) -> Result<NetworkUser> {
        let mut users = self.load_users()?;
        let bot_id = "bot-authorized-test";
        if let Some(existing) = users.iter().find(|u| u.node_id == bot_id) {
            return Ok(existing.clone());
        }
        let bot = NetworkUser {
            node_id: bot_id.to_string(),
            nickname: "TestBot".to_string(),
            handle: "testbot".to_string(),
            role: "authorized".to_string(),
            permissions: default_permissions_for_role("authorized"),
            followers: Vec::new(),
            following: Vec::new(),
            bio: "Otomatik Authorized Test Botu • Grup twitleri ve DM testleri için hazır.".to_string(),
            avatar_url: String::new(),
            banner_url: String::new(),
            granted_by: Some("Sistem".into()),
            updated_at: Utc::now().to_rfc3339(),
        };
        users.push(bot.clone());
        self.save_users(&users)?;
        Ok(bot)
    }

    pub fn rotate_personal_key(&self, my_id: &str) -> Result<String> {
        let mut id = self.load_or_create_identity()?;
        id.secret_key_hex = crypto::generate_random_hex_key();
        self.save_identity(&id)?;
        if let Ok(mut users) = self.load_users() {
            users.retain(|u| u.node_id != my_id);
            let _ = self.save_users(&users);
        }
        let _ = self.append_audit(
            my_id,
            &id.nickname,
            "EMERGENCY_KEY_ROTATE",
            "Acil durum: Kişisel kimlik anahtarı yenilendi",
        );
        Ok(id.secret_key_hex)
    }

    pub fn toggle_pin_feed_item(&self, item_id: &str) -> Result<FeedItem> {
        let mut items = self.load_feed()?;
        let item = items
            .iter_mut()
            .find(|i| i.id == item_id)
            .ok_or_else(|| anyhow!("Gönderi bulunamadı"))?;
        item.pinned = !item.pinned;
        let updated = item.clone();
        self.rewrite_feed(&items)?;
        Ok(updated)
    }

    pub fn load_users(&self) -> Result<Vec<NetworkUser>> {
        let path = self.root.join("users.json");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let text = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&text).unwrap_or_default())
    }

    pub fn save_users(&self, users: &[NetworkUser]) -> Result<()> {
        fs::write(self.root.join("users.json"), serde_json::to_string_pretty(users)?)?;
        Ok(())
    }

    pub fn upsert_remote_user(&self, node_id: &str, nickname: &str) -> Result<NetworkUser> {
        let mut users = self.load_users()?;
        if let Some(u) = users.iter_mut().find(|u| u.node_id == node_id) {
            u.nickname = nickname.to_string();
            u.updated_at = Utc::now().to_rfc3339();
            let cloned = u.clone();
            self.save_users(&users)?;
            return Ok(cloned);
        }
        let user = NetworkUser {
            node_id: node_id.to_string(),
            nickname: nickname.to_string(),
            handle: String::new(),
            role: "member".to_string(),
            permissions: default_permissions_for_role("member"),
            followers: Vec::new(),
            following: Vec::new(),
            bio: String::new(),
            avatar_url: String::new(),
            banner_url: String::new(),
            granted_by: None,
            updated_at: Utc::now().to_rfc3339(),
        };
        users.push(user.clone());
        self.save_users(&users)?;
        Ok(user)
    }

    pub fn apply_remote_profile(
        &self,
        node_id: &str,
        nickname: &str,
        handle: &str,
        bio: &str,
        avatar_url: &str,
        banner_url: &str,
    ) -> Result<()> {
        let mut users = self.load_users()?;
        if let Some(u) = users.iter_mut().find(|u| u.node_id == node_id) {
            u.nickname = nickname.to_string();
            u.handle = handle.to_string();
            u.bio = bio.to_string();
            u.avatar_url = avatar_url.to_string();
            u.banner_url = banner_url.to_string();
            u.updated_at = Utc::now().to_rfc3339();
        } else {
            users.push(NetworkUser {
                node_id: node_id.to_string(),
                nickname: nickname.to_string(),
                handle: handle.to_string(),
                role: "member".to_string(),
                permissions: default_permissions_for_role("member"),
                followers: Vec::new(),
                following: Vec::new(),
                bio: bio.to_string(),
                avatar_url: avatar_url.to_string(),
                banner_url: banner_url.to_string(),
                granted_by: None,
                updated_at: Utc::now().to_rfc3339(),
            });
        }
        self.save_users(&users)
    }

    pub fn set_user_role(
        &self,
        target_id: &str,
        role: &str,
        permissions: Vec<String>,
        granted_by_name: &str,
    ) -> Result<NetworkUser> {
        let mut users = self.load_users()?;
        let user = users
            .iter_mut()
            .find(|u| u.node_id == target_id)
            .context("Kullanıcı bulunamadı")?;
        user.role = role.to_string();
        user.permissions = permissions;
        user.granted_by = Some(granted_by_name.to_string());
        user.updated_at = Utc::now().to_rfc3339();
        let cloned = user.clone();
        self.save_users(&users)?;
        Ok(cloned)
    }

    pub fn is_authorized_or_verified(&self, node_id: &str) -> bool {
        if let Ok(users) = self.load_users() {
            if let Some(u) = users.into_iter().find(|u| u.node_id == node_id) {
                return u.role == "admin"
                    || u.role == "authorized"
                    || u.permissions.iter().any(|p| p == "react" || p == "verified" || p == "comment");
            }
        }
        if let Ok(id) = self.load_or_create_identity() {
            return id.role == "admin" || id.role == "authorized";
        }
        false
    }

    pub fn can_user_react(&self, node_id: &str) -> bool {
        self.is_authorized_or_verified(node_id)
    }

    pub fn react_feed_item(&self, item_id: &str, user_id: &str, reaction: &str) -> Result<FeedItem> {
        let mut items = self.load_feed()?;
        let item = items
            .iter_mut()
            .find(|i| i.id == item_id)
            .ok_or_else(|| anyhow!("Gönderi bulunamadı"))?;

        match reaction {
            "like" => {
                item.disliked_by.retain(|id| id != user_id);
                if item.liked_by.contains(&user_id.to_string()) {
                    item.liked_by.retain(|id| id != user_id);
                } else {
                    item.liked_by.push(user_id.to_string());
                }
            }
            "dislike" => {
                item.liked_by.retain(|id| id != user_id);
                if item.disliked_by.contains(&user_id.to_string()) {
                    item.disliked_by.retain(|id| id != user_id);
                } else {
                    item.disliked_by.push(user_id.to_string());
                }
            }
            _ => return Err(anyhow!("Geçersiz tepki türü")),
        }

        let updated = item.clone();
        self.rewrite_feed(&items)?;
        Ok(updated)
    }

    pub fn apply_remote_reaction(&self, item_id: &str, user_id: &str, reaction: &str) -> Result<Option<FeedItem>> {
        let mut items = self.load_feed()?;
        let Some(item) = items.iter_mut().find(|i| i.id == item_id) else {
            return Ok(None);
        };
        match reaction {
            "like" => {
                item.disliked_by.retain(|id| id != user_id);
                if item.liked_by.contains(&user_id.to_string()) {
                    item.liked_by.retain(|id| id != user_id);
                } else {
                    item.liked_by.push(user_id.to_string());
                }
            }
            "dislike" => {
                item.liked_by.retain(|id| id != user_id);
                if item.disliked_by.contains(&user_id.to_string()) {
                    item.disliked_by.retain(|id| id != user_id);
                } else {
                    item.disliked_by.push(user_id.to_string());
                }
            }
            _ => return Ok(None),
        }
        let updated = item.clone();
        self.rewrite_feed(&items)?;
        Ok(Some(updated))
    }

    fn rewrite_feed(&self, items: &[FeedItem]) -> Result<()> {
        let path = self.root.join("feed.jsonl");
        let mut file = fs::File::create(path)?;
        for it in items {
            writeln!(file, "{}", serde_json::to_string(it)?)?;
        }
        Ok(())
    }

    pub fn append_dm(&mut self, msg: &DirectMessage) -> Result<bool> {
        if !self.seen_ids.insert(msg.id.clone()) {
            return Ok(false);
        }
        let path = self.root.join("dms").join(format!("{}.jsonl", msg.peer_id));
        let mut file = OpenOptions::new().create(true).append(true).open(path)?;
        writeln!(file, "{}", serde_json::to_string(msg)?)?;
        Ok(true)
    }

    pub fn load_dms(&self, peer_id: &str) -> Result<Vec<DirectMessage>> {
        let path = self.root.join("dms").join(format!("{peer_id}.jsonl"));
        if !path.exists() {
            return Ok(Vec::new());
        }
        let file = fs::File::open(path)?;
        let reader = BufReader::new(file);
        let mut out = Vec::new();
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(dm) = serde_json::from_str::<DirectMessage>(&line) {
                out.push(dm);
            }
        }
        Ok(out)
    }

    pub fn toggle_follow(&self, my_id: &str, target_id: &str) -> Result<bool> {
        if my_id == target_id {
            return Err(anyhow!("Kendinizi takip edemezsiniz"));
        }
        let mut users = self.load_users()?;
        let currently_following = users
            .iter()
            .find(|u| u.node_id == my_id)
            .map(|u| u.following.contains(&target_id.to_string()))
            .unwrap_or(false);

        if let Some(me) = users.iter_mut().find(|u| u.node_id == my_id) {
            if currently_following {
                me.following.retain(|id| id != target_id);
            } else if !me.following.contains(&target_id.to_string()) {
                me.following.push(target_id.to_string());
            }
        }
        if let Some(target) = users.iter_mut().find(|u| u.node_id == target_id) {
            if currently_following {
                target.followers.retain(|id| id != my_id);
            } else if !target.followers.contains(&my_id.to_string()) {
                target.followers.push(my_id.to_string());
            }
        }
        self.save_users(&users)?;
        Ok(!currently_following)
    }

    pub fn is_following(&self, my_id: &str, target_id: &str) -> bool {
        self.load_users()
            .ok()
            .and_then(|users| users.into_iter().find(|u| u.node_id == my_id))
            .map(|u| u.following.contains(&target_id.to_string()))
            .unwrap_or(false)
    }

    pub fn append_feed_item(&mut self, item: &FeedItem) -> Result<bool> {
        if !self.seen_ids.insert(item.id.clone()) {
            return Ok(false);
        }
        let path = self.root.join("feed.jsonl");
        let mut file = OpenOptions::new().create(true).append(true).open(path)?;
        writeln!(file, "{}", serde_json::to_string(item)?)?;
        Ok(true)
    }

    pub fn load_feed(&self) -> Result<Vec<FeedItem>> {
        let path = self.root.join("feed.jsonl");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let file = fs::File::open(path)?;
        let reader = BufReader::new(file);
        let mut out = Vec::new();
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(item) = serde_json::from_str::<FeedItem>(&line) {
                if item.kind != "video" {
                    out.push(item);
                }
            }
        }
        Ok(out)
    }

    pub fn delete_feed_item(&self, item_id: &str) -> Result<bool> {
        let items = self.load_feed()?;
        let before = items.len();
        let filtered: Vec<FeedItem> = items.into_iter().filter(|i| i.id != item_id).collect();
        if filtered.len() == before {
            return Ok(false);
        }
        self.rewrite_feed(&filtered)?;
        Ok(true)
    }

    pub fn load_notifications(&self) -> Result<Vec<NotificationItem>> {
        let path = self.root.join("notifications.json");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let text = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&text).unwrap_or_default())
    }

    pub fn push_notification(&self, notif: NotificationItem) -> Result<()> {
        let mut list = self.load_notifications()?;
        list.insert(0, notif);
        if list.len() > 100 {
            list.truncate(100);
        }
        fs::write(
            self.root.join("notifications.json"),
            serde_json::to_string_pretty(&list)?,
        )?;
        Ok(())
    }

    pub fn mark_notifications_read(&self) -> Result<()> {
        let mut list = self.load_notifications()?;
        for n in &mut list {
            n.read = true;
        }
        fs::write(
            self.root.join("notifications.json"),
            serde_json::to_string_pretty(&list)?,
        )?;
        Ok(())
    }

    pub fn append_audit(&self, actor_id: &str, actor_name: &str, action: &str, details: &str) -> Result<AuditEntry> {
        let entry = AuditEntry {
            id: Uuid::new_v4().to_string(),
            actor_id: actor_id.to_string(),
            actor_name: actor_name.to_string(),
            action: action.to_string(),
            details: details.to_string(),
            timestamp: Utc::now().to_rfc3339(),
        };
        let path = self.root.join("audit.jsonl");
        let mut file = OpenOptions::new().create(true).append(true).open(path)?;
        writeln!(file, "{}", serde_json::to_string(&entry)?)?;
        Ok(entry)
    }

    pub fn load_audit_logs(&self) -> Result<Vec<AuditEntry>> {
        let path = self.root.join("audit.jsonl");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let file = fs::File::open(path)?;
        let reader = BufReader::new(file);
        let mut out = Vec::new();
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(entry) = serde_json::from_str::<AuditEntry>(&line) {
                out.push(entry);
            }
        }
        out.reverse();
        Ok(out)
    }

    pub fn dashboard_stats(&self) -> Result<DashboardStats> {
        let feed = self.load_feed()?;
        let total_posts = feed.iter().filter(|i| i.kind == "post").count();
        let total_comments = feed.iter().filter(|i| i.kind == "comment").count();
        let total_bildiri = feed.iter().filter(|i| i.kind == "bildiri").count();
        let total_users = self.load_users()?.len();
        let total_groups = self.load_groups()?.len();
        let total_audit_events = self.load_audit_logs()?.len();
        let unread_notifications = self.load_notifications()?.iter().filter(|n| !n.read).count();

        Ok(DashboardStats {
            total_posts,
            total_comments,
            total_bildiri,
            total_users,
            total_groups,
            total_audit_events,
            unread_notifications,
        })
    }

    pub fn load_groups(&self) -> Result<Vec<Group>> {
        let path = self.root.join("groups.json");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let text = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&text).unwrap_or_default())
    }

    pub fn save_groups(&self, groups: &[Group]) -> Result<()> {
        fs::write(self.root.join("groups.json"), serde_json::to_string_pretty(groups)?)?;
        Ok(())
    }

    pub fn create_group(&self, name: &str) -> Result<Group> {
        let mut groups = self.load_groups()?;
        let group = Group {
            id: Uuid::new_v4().to_string(),
            name: name.trim().to_string(),
            description: String::new(),
            key_hex: crypto::generate_random_hex_key(),
            peers: Vec::new(),
            created_at: Utc::now().to_rfc3339(),
        };
        groups.push(group.clone());
        self.save_groups(&groups)?;
        Ok(group)
    }

    pub fn upsert_group_with_peer(
        &self,
        id: &str,
        name: &str,
        key_hex: &str,
        peer: Option<PeerInfo>,
    ) -> Result<Group> {
        let mut groups = self.load_groups()?;
        if let Some(existing) = groups.iter_mut().find(|g| g.id == id) {
            if !name.trim().is_empty() {
                existing.name = name.trim().to_string();
            }
            existing.key_hex = key_hex.trim().to_string();
            if let Some(p) = peer {
                Self::merge_peer(&mut existing.peers, p);
            }
            let cloned = existing.clone();
            self.save_groups(&groups)?;
            return Ok(cloned);
        }

        let mut peers = Vec::new();
        if let Some(p) = peer {
            peers.push(p);
        }
        let group = Group {
            id: id.to_string(),
            name: name.trim().to_string(),
            description: String::new(),
            key_hex: key_hex.trim().to_string(),
            peers,
            created_at: Utc::now().to_rfc3339(),
        };
        groups.push(group.clone());
        self.save_groups(&groups)?;
        Ok(group)
    }

    pub fn add_or_update_peer(&self, group_id: &str, peer: PeerInfo) -> Result<()> {
        let mut groups = self.load_groups()?;
        if let Some(group) = groups.iter_mut().find(|g| g.id == group_id) {
            Self::merge_peer(&mut group.peers, peer);
            self.save_groups(&groups)?;
        }
        Ok(())
    }

    fn merge_peer(peers: &mut Vec<PeerInfo>, peer: PeerInfo) {
        if let Some(existing) = peers.iter_mut().find(|p| p.node_id == peer.node_id) {
            existing.addr_json = peer.addr_json;
            existing.nickname = peer.nickname;
            existing.last_seen = peer.last_seen;
        } else {
            peers.push(peer);
        }
    }

    pub fn rotate_group_key(&self, group_id: &str) -> Result<Group> {
        let mut groups = self.load_groups()?;
        let group = groups
            .iter_mut()
            .find(|g| g.id == group_id)
            .context("Grup bulunamadı")?;
        group.key_hex = crypto::generate_random_hex_key();
        let cloned = group.clone();
        self.save_groups(&groups)?;
        Ok(cloned)
    }

    pub fn get_group(&self, group_id: &str) -> Result<Option<Group>> {
        Ok(self.load_groups()?.into_iter().find(|g| g.id == group_id))
    }

    pub fn leave_group(&self, group_id: &str) -> Result<bool> {
        let mut groups = self.load_groups()?;
        let before = groups.len();
        groups.retain(|g| g.id != group_id);
        if groups.len() == before {
            return Ok(false);
        }
        self.save_groups(&groups)?;
        Ok(true)
    }

    pub fn update_group_info(
        &self,
        group_id: &str,
        name: &str,
        description: &str,
    ) -> Result<Group> {
        let mut groups = self.load_groups()?;
        let group = groups
            .iter_mut()
            .find(|g| g.id == group_id)
            .context("Grup bulunamadı")?;
        if !name.trim().is_empty() {
            group.name = name.trim().to_string();
        }
        group.description = description.trim().to_string();
        let cloned = group.clone();
        self.save_groups(&groups)?;
        Ok(cloned)
    }

    pub fn kick_peer_and_rotate_key(
        &self,
        group_id: &str,
        target_node_id: &str,
    ) -> Result<(Group, String)> {
        let mut groups = self.load_groups()?;
        let group = groups
            .iter_mut()
            .find(|g| g.id == group_id)
            .context("Grup bulunamadı")?;
        let old_key = group.key_hex.clone();
        group.peers.retain(|p| p.node_id != target_node_id);
        group.key_hex = crypto::generate_random_hex_key();
        let cloned = group.clone();
        self.save_groups(&groups)?;
        Ok((cloned, old_key))
    }

    pub fn apply_remote_key_rotation(
        &self,
        group_id: &str,
        new_key_hex: &str,
        removed_node_id: &str,
        my_node_id: &str,
    ) -> Result<bool> {
        let mut groups = self.load_groups()?;
        if removed_node_id == my_node_id {
            groups.retain(|g| g.id != group_id);
            self.save_groups(&groups)?;
            return Ok(true);
        }
        if let Some(group) = groups.iter_mut().find(|g| g.id == group_id) {
            group.peers.retain(|p| p.node_id != removed_node_id);
            if !new_key_hex.trim().is_empty() {
                group.key_hex = new_key_hex.trim().to_string();
            }
            self.save_groups(&groups)?;
            return Ok(true);
        }
        Ok(false)
    }

    fn save_feed(&self, items: &[FeedItem]) -> Result<()> {
        let path = self.root.join("feed.jsonl");
        let mut out = String::new();
        for it in items {
            out.push_str(&serde_json::to_string(it)?);
            out.push('\n');
        }
        fs::write(path, out)?;
        Ok(())
    }

    pub fn edit_feed_item(
        &self,
        item_id: &str,
        actor_id: &str,
        new_content: &str,
    ) -> Result<FeedItem> {
        let mut items = self.load_feed()?;
        let mut updated = None;
        for it in &mut items {
            if it.id == item_id {
                if it.author_id != actor_id {
                    return Err(anyhow!("Yalnızca kendi twitini düzenleyebilirsin"));
                }
                it.content = new_content.trim().to_string();
                it.edited_at = Some(Utc::now().to_rfc3339());
                updated = Some(it.clone());
                break;
            }
        }
        let item = updated.context("Twit bulunamadı")?;
        self.save_feed(&items)?;
        Ok(item)
    }

    pub fn apply_remote_edit(
        &self,
        item_id: &str,
        new_content: &str,
        edited_at: &str,
    ) -> Result<Option<FeedItem>> {
        let mut items = self.load_feed()?;
        let mut updated = None;
        for it in &mut items {
            if it.id == item_id {
                it.content = new_content.to_string();
                it.edited_at = Some(edited_at.to_string());
                updated = Some(it.clone());
                break;
            }
        }
        if updated.is_some() {
            self.save_feed(&items)?;
        }
        Ok(updated)
    }

    pub fn apply_remote_pin(&self, item_id: &str, pinned: bool) -> Result<Option<FeedItem>> {
        let mut items = self.load_feed()?;
        let mut updated = None;
        for it in &mut items {
            if it.id == item_id {
                it.pinned = pinned;
                updated = Some(it.clone());
                break;
            }
        }
        if updated.is_some() {
            self.save_feed(&items)?;
        }
        Ok(updated)
    }

    pub fn apply_remote_delete(&self, item_id: &str) -> Result<bool> {
        let mut items = self.load_feed()?;
        let before = items.len();
        items.retain(|it| it.id != item_id && it.reply_to.as_deref() != Some(item_id));
        if items.len() == before {
            return Ok(false);
        }
        self.save_feed(&items)?;
        Ok(true)
    }

    pub fn apply_remote_follow(
        &self,
        follower_id: &str,
        target_id: &str,
        following: bool,
    ) -> Result<()> {
        let mut users = self.load_users()?;
        if let Some(follower) = users.iter_mut().find(|u| u.node_id == follower_id) {
            if following {
                if !follower.following.contains(&target_id.to_string()) {
                    follower.following.push(target_id.to_string());
                }
            } else {
                follower.following.retain(|id| id != target_id);
            }
        }
        if let Some(target) = users.iter_mut().find(|u| u.node_id == target_id) {
            if following {
                if !target.followers.contains(&follower_id.to_string()) {
                    target.followers.push(follower_id.to_string());
                }
            } else {
                target.followers.retain(|id| id != follower_id);
            }
        }
        self.save_users(&users)?;
        Ok(())
    }

    pub fn load_sync_config(&self) -> Result<SyncConfig> {
        let path = self.root.join("sync.json");
        if !path.exists() {
            return Ok(SyncConfig::default());
        }
        let text = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&text).unwrap_or_default())
    }

    pub fn save_sync_config(&self, cfg: &SyncConfig) -> Result<()> {
        fs::write(
            self.root.join("sync.json"),
            serde_json::to_string_pretty(cfg)?,
        )?;
        Ok(())
    }

    pub fn compute_storage_usage(&self) -> Result<StorageUsage> {
        let file_size = |p: PathBuf| -> u64 { fs::metadata(p).map(|m| m.len()).unwrap_or(0) };
        let dir_stats = |dir: PathBuf| -> (u64, usize) {
            let mut bytes = 0u64;
            let mut count = 0usize;
            if let Ok(rd) = fs::read_dir(dir) {
                for entry in rd.flatten() {
                    if let Ok(meta) = entry.metadata() {
                        if meta.is_file() {
                            bytes += meta.len();
                            count += 1;
                        }
                    }
                }
            }
            (bytes, count)
        };

        let feed_bytes = file_size(self.root.join("feed.jsonl"));
        let audit_bytes = file_size(self.root.join("audit.jsonl"));
        let (dms_bytes, dm_file_count) = dir_stats(self.root.join("dms"));
        let (chats_bytes, _) = dir_stats(self.root.join("chats"));
        let meta_bytes = file_size(self.root.join("identity.json"))
            + file_size(self.root.join("users.json"))
            + file_size(self.root.join("groups.json"))
            + file_size(self.root.join("notifications.json"))
            + file_size(self.root.join("sync.json"));
        let total_bytes = feed_bytes + audit_bytes + dms_bytes + chats_bytes + meta_bytes;
        let feed_item_count = self.load_feed().map(|f| f.len()).unwrap_or(0);

        let mut suggestions = Vec::new();
        if dms_bytes > 5 * 1024 * 1024 {
            suggestions.push(format!(
                "Özel mesaj (DM) arşivi {:.1} MB boyutuna ulaştı — eski DM geçmişini temizleyebilirsin.",
                dms_bytes as f64 / (1024.0 * 1024.0)
            ));
        }
        if feed_bytes > 10 * 1024 * 1024 || feed_item_count > 500 {
            suggestions.push(format!(
                "Twit arşivi {} kayıt ({:.1} MB) — en eski twitleri budayarak yer açabilirsin.",
                feed_item_count,
                feed_bytes as f64 / (1024.0 * 1024.0)
            ));
        }
        if audit_bytes > 2 * 1024 * 1024 {
            suggestions.push("Denetim kayıtları (audit.jsonl) büyümüş — temizleyebilirsin.".into());
        }
        if suggestions.is_empty() {
            suggestions.push("Depo kullanımın sağlıklı ve hafif durumda.".into());
        }

        Ok(StorageUsage {
            total_bytes,
            feed_bytes,
            dms_bytes,
            chats_bytes,
            audit_bytes,
            dm_file_count,
            feed_item_count,
            suggestions,
        })
    }

    pub fn cleanup_storage(&self, target: &str) -> Result<String> {
        match target {
            "dms" => {
                let dms_dir = self.root.join("dms");
                let mut removed = 0usize;
                if let Ok(rd) = fs::read_dir(&dms_dir) {
                    for entry in rd.flatten() {
                        if fs::remove_file(entry.path()).is_ok() {
                            removed += 1;
                        }
                    }
                }
                Ok(format!("{} adet DM geçmiş dosyası temizlendi.", removed))
            }
            "old_feed" => {
                let mut items = self.load_feed()?;
                if items.len() <= 100 {
                    return Ok("Zaten 100 veya daha az twit var, silinecek eski kayıt yok.".into());
                }
                let removed = items.len() - 100;
                let keep = items.split_off(removed);
                self.save_feed(&keep)?;
                Ok(format!("En eski {} twit kaydı temizlendi (son 100 korundu).", removed))
            }
            "audit" => {
                let path = self.root.join("audit.jsonl");
                if path.exists() {
                    fs::write(path, "")?;
                }
                Ok("Denetim kayıtları (audit.jsonl) temizlendi.".into())
            }
            _ => Err(anyhow!("Geçersiz temizleme hedefi: {}", target)),
        }
    }

    pub fn append_message(&mut self, msg: &ChatMessage) -> Result<bool> {
        if !self.seen_ids.insert(msg.id.clone()) {
            return Ok(false);
        }
        let path = self.root.join("chats").join(format!("{}.jsonl", msg.group_id));
        let mut file = OpenOptions::new().create(true).append(true).open(path)?;
        writeln!(file, "{}", serde_json::to_string(msg)?)?;
        Ok(true)
    }

    pub fn load_messages(&self, group_id: &str) -> Result<Vec<ChatMessage>> {
        let path = self.root.join("chats").join(format!("{}.jsonl", group_id));
        if !path.exists() {
            return Ok(Vec::new());
        }
        let file = fs::File::open(path)?;
        let reader = BufReader::new(file);
        let mut out = Vec::new();
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(msg) = serde_json::from_str::<ChatMessage>(&line) {
                out.push(msg);
            }
        }
        Ok(out)
    }
}

pub fn default_permissions_for_role(role: &str) -> Vec<String> {
    match role {
        "admin" => vec![
            "post".into(),
            "bildiri".into(),
            "comment".into(),
            "react".into(),
            "moderate".into(),
            "manage_roles".into(),
            "view_dashboard".into(),
        ],
        "authorized" => vec![
            "post".into(),
            "bildiri".into(),
            "comment".into(),
            "react".into(),
            "moderate".into(),
            "view_dashboard".into(),
        ],
        _ => vec!["post".into()],
    }
}
