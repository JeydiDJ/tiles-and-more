import { collections } from "./sales-data.mjs";

export function changesSince(previous, next) {
  const changes = {};
  for (const k of collections) {
    const before = new Map((previous?.[k] ?? []).map((r) => [r.id, r]));
    const upsert = [];
    for (const row of next[k]) {
      const old = before.get(row.id);
      if (old !== row && JSON.stringify(old) !== JSON.stringify(row))
        upsert.push(row);
      before.delete(row.id);
    }
    if (before.size || upsert.length)
      changes[k] = { upsert, remove: [...before.keys()] };
  }
  return changes;
}

export function applyChanges(previous, changes) {
  const next = { ...previous };
  for (const [key, { upsert, remove }] of Object.entries(changes)) {
    if (
      !collections.includes(key) ||
      !Array.isArray(upsert) ||
      !Array.isArray(remove)
    )
      throw Error("Invalid changes");
    const ids = new Set([...remove, ...upsert.map((x) => x.id)]);
    next[key] = [...upsert, ...previous[key].filter((r) => !ids.has(r.id))];
  }
  return next;
}

// Keep individual HTTP requests small even for a full offline restore.
export async function submitChanges(revision, changes) {
  const body = JSON.stringify({ revision, changes });
  const send = (payload) =>
    fetch("/api/project-sales", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
  if (body.length <= 400000) return send(body);
  const token = crypto.randomUUID();
  let response;
  for (let offset = 0, seq = 0; offset < body.length; seq++) {
    let end = Math.min(offset + 400000, body.length);
    if (/[\uD800-\uDBFF]/.test(body[end - 1])) end--;
    response = await send(
      JSON.stringify({
        revision,
        token,
        seq,
        chunk: body.slice(offset, end),
        finish: end === body.length,
      }),
    );
    if (!response.ok) return response;
    offset = end;
  }
  return response;
}
