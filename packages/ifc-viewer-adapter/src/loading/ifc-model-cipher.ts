/**
 * Encrypts and decrypts the parts of one copy, each under its own number, so
 * that a copy is written and read one part at a time.
 */
export type CopyCipher = {
  /** Random salt that derives this copy's key from the member's secret. */
  salt: ArrayBuffer;
  seal(part: number, data: BufferSource): Promise<ArrayBuffer>;
  /** Rejects when the secret changed or the part was altered or moved. */
  open(part: number, data: ArrayBuffer): Promise<ArrayBuffer>;
};

const encoder = new TextEncoder();

function decodeBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * AES-256-GCM key for one copy, derived with HKDF-SHA-256 from the member's
 * secret, a random salt and the asset: one key per copy, never reused.
 */
async function copyKey(secret: string, assetId: string, salt: ArrayBuffer) {
  const base = await crypto.subtle.importKey(
    "raw",
    decodeBase64(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: encoder.encode(`mnemo-ifc-cache/1/${assetId}`),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** 96-bit IV: the number of the part, never used twice under a copy's key. */
function iv(part: number) {
  const bytes = new Uint8Array(12);
  new DataView(bytes.buffer).setUint32(8, part);
  return bytes;
}

/** The cipher of a new copy, or of a stored one when given its salt. */
export async function createCopyCipher(
  secret: string,
  assetId: string,
  salt: ArrayBuffer = crypto.getRandomValues(new Uint8Array(16)).buffer,
): Promise<CopyCipher> {
  const key = await copyKey(secret, assetId, salt);
  return {
    salt,
    seal: (part, data) =>
      crypto.subtle.encrypt({ name: "AES-GCM", iv: iv(part) }, key, data),
    open: (part, data) =>
      crypto.subtle.decrypt({ name: "AES-GCM", iv: iv(part) }, key, data),
  };
}
