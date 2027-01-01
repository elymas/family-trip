// 빌드(Node)와 브라우저가 같이 쓰는 암호화 모듈. 둘 다 표준 WebCrypto를 쓴다.
const ITERATIONS = 600_000;
// salt는 비밀이 아니다. 고정값이라야 재배포 후에도 "이 기기 기억"이 유지된다.
const SALT = "family-trip/9f1c6e0b7a5d43e2b8c4d1f07e26a93b";

const utf8 = new TextEncoder();
const toB64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** 휴대폰 입력 차이(대문자, 공백, 하이픈)를 없앤다. */
export const normalize = (passphrase) =>
  passphrase.normalize("NFKC").toLowerCase().replace(/[\s-]/g, "");

export async function deriveKey(passphrase) {
  const base = await crypto.subtle.importKey(
    "raw", utf8.encode(normalize(passphrase)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: utf8.encode(SALT), iterations: ITERATIONS },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, utf8.encode(JSON.stringify(value)));
  return { v: 1, iv: toB64(iv), data: toB64(new Uint8Array(data)) };
}

/** 비밀번호가 틀리거나 파일이 변조되면 OperationError를 던진다. */
export async function open(key, vault) {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(vault.iv) }, key, fromB64(vault.data));
  return JSON.parse(new TextDecoder().decode(plain));
}
