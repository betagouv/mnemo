import type { IfcServerRecording } from "./ifc-model-cache";

/** A recording as stored: every part encrypted under a key of its own. */
export type SealedRecording = {
  /** Random salt that derives this copy's key from the member's secret. */
  salt: ArrayBuffer;
  /** Stream metadata, as JSON. */
  header: ArrayBuffer;
  dataModel: ArrayBuffer;
  batches: ArrayBuffer[];
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

/** 96-bit IV: a counter of the parts encrypted under the copy's own key. */
function iv(part: number) {
  const bytes = new Uint8Array(12);
  new DataView(bytes.buffer).setUint32(8, part);
  return bytes;
}

export async function sealRecording(
  secret: string,
  assetId: string,
  { batches, dataModel, ...header }: IfcServerRecording,
): Promise<SealedRecording> {
  const salt = crypto.getRandomValues(new Uint8Array(16)).buffer;
  const key = await copyKey(secret, assetId, salt);
  const seal = (part: number, data: BufferSource) =>
    crypto.subtle.encrypt({ name: "AES-GCM", iv: iv(part) }, key, data);
  return {
    salt,
    header: await seal(0, encoder.encode(JSON.stringify(header))),
    dataModel: await seal(1, dataModel),
    batches: await Promise.all(
      batches.map((batch, index) => seal(index + 2, batch)),
    ),
  };
}

/** Rejects when the secret changed or the copy was altered. */
export async function openRecording(
  secret: string,
  assetId: string,
  sealed: SealedRecording,
): Promise<IfcServerRecording> {
  const key = await copyKey(secret, assetId, sealed.salt);
  const open = (part: number, data: ArrayBuffer) =>
    crypto.subtle.decrypt({ name: "AES-GCM", iv: iv(part) }, key, data);
  const header = JSON.parse(
    decoder.decode(await open(0, sealed.header)),
  ) as Omit<IfcServerRecording, "batches" | "dataModel">;
  return {
    ...header,
    dataModel: await open(1, sealed.dataModel),
    batches: await Promise.all(
      sealed.batches.map((batch, index) => open(index + 2, batch)),
    ),
  };
}
