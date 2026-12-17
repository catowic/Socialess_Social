use anyhow::{anyhow, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    ChaCha20Poly1305, Nonce,
};
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

pub fn generate_random_hex_key() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn generate_nonce_hex(len: usize) -> String {
    let mut bytes = vec![0u8; len];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn decode_key_32(key_hex: &str) -> Result<[u8; 32]> {
    let raw = hex::decode(key_hex.trim()).map_err(|_| anyhow!("Geçersiz anahtar biçimi (hex)"))?;
    if raw.len() != 32 {
        return Err(anyhow!("Anahtar tam 32 bayt (64 hex karakter) olmalıdır"));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&raw);
    Ok(out)
}

pub fn compute_auth_hmac(
    key_hex: &str,
    group_id: &str,
    nonce_hex: &str,
    sender_id: &str,
) -> Result<String> {
    let key = decode_key_32(key_hex)?;
    let mut mac = <HmacSha256 as Mac>::new_from_slice(&key)
        .map_err(|e| anyhow!("HMAC başlatılamadı: {e}"))?;
    mac.update(b"kordon-auth-v1|");
    mac.update(group_id.as_bytes());
    mac.update(b"|");
    mac.update(nonce_hex.as_bytes());
    mac.update(b"|");
    mac.update(sender_id.as_bytes());
    Ok(hex::encode(mac.finalize().into_bytes()))
}

pub fn verify_auth_hmac(
    key_hex: &str,
    group_id: &str,
    nonce_hex: &str,
    sender_id: &str,
    provided_hmac_hex: &str,
) -> bool {
    let Ok(key) = decode_key_32(key_hex) else {
        return false;
    };
    let Ok(provided_bytes) = hex::decode(provided_hmac_hex.trim()) else {
        return false;
    };
    let Ok(mut mac) = <HmacSha256 as Mac>::new_from_slice(&key) else {
        return false;
    };
    mac.update(b"kordon-auth-v1|");
    mac.update(group_id.as_bytes());
    mac.update(b"|");
    mac.update(nonce_hex.as_bytes());
    mac.update(b"|");
    mac.update(sender_id.as_bytes());
    mac.verify_slice(&provided_bytes).is_ok()
}

pub fn encrypt_message(key_hex: &str, group_id: &str, plaintext: &[u8]) -> Result<String> {
    let key = decode_key_32(key_hex)?;
    let cipher = ChaCha20Poly1305::new_from_slice(&key)
        .map_err(|e| anyhow!("Şifreleme başlatılamadı: {e}"))?;

    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad: group_id.as_bytes(),
            },
        )
        .map_err(|_| anyhow!("Şifreleme başarısız"))?;

    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&ciphertext);
    Ok(B64.encode(combined))
}

pub fn decrypt_message(key_hex: &str, group_id: &str, b64_data: &str) -> Result<Vec<u8>> {
    let key = decode_key_32(key_hex)?;
    let combined = B64
        .decode(b64_data.trim())
        .map_err(|_| anyhow!("Bozuk Base64 verisi"))?;
    if combined.len() < 13 {
        return Err(anyhow!("Şifreli paket çok kısa"));
    }

    let (nonce_bytes, ciphertext) = combined.split_at(12);
    let cipher = ChaCha20Poly1305::new_from_slice(&key)
        .map_err(|e| anyhow!("Şifre çözücü başlatılamadı: {e}"))?;
    let nonce = Nonce::from_slice(nonce_bytes);

    cipher
        .decrypt(
            nonce,
            Payload {
                msg: ciphertext,
                aad: group_id.as_bytes(),
            },
        )
        .map_err(|_| anyhow!("Şifre çözülemedi (anahtar uyuşmuyor veya veri bozuk)"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_and_cipher_roundtrip() {
        let key = generate_random_hex_key();
        let nonce = generate_nonce_hex(16);
        let group_id = "grp-test-1";
        let sender = "node-abc";

        let tag = compute_auth_hmac(&key, group_id, &nonce, sender).unwrap();
        assert!(verify_auth_hmac(&key, group_id, &nonce, sender, &tag));

        let wrong_key = generate_random_hex_key();
        assert!(!verify_auth_hmac(&wrong_key, group_id, &nonce, sender, &tag));

        let msg = "Merhaba Türkçe karakterler: ğüşiöç!".as_bytes();
        let enc = encrypt_message(&key, group_id, msg).unwrap();
        let dec = decrypt_message(&key, group_id, &enc).unwrap();
        assert_eq!(dec, msg);
        assert!(decrypt_message(&wrong_key, group_id, &enc).is_err());
    }
}
