import { createDecipheriv, createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

export const bucketName = "project-sales-private";
export function legacySalesStore(client) {
  const bucket = client.storage.from(bucketName);
  const key = createHash("sha256")
    .update("project-sales/v1/")
    .update(
      process.env.SALES_STORAGE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
    )
    .digest();
  async function read(path) {
    const { data, error } = await bucket.download(path);
    if (error) throw error;
    const raw = Buffer.from(await data.arrayBuffer());
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(path));
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(
      gunzipSync(
        Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]),
      ).toString(),
    );
  }
  async function latest() {
    const { data, error } = await bucket.list("history", {
      sortBy: { column: "name", order: "desc" },
      limit: 1,
    });
    if (error) throw error;
    if (!data.length) return { revision: 0, data: null };
    const name = data[0].name;
    if (!/^\d{12}\.bin$/.test(name)) throw Error("Unexpected history object");
    return read("history/" + name);
  }
  return { latest, read };
}
