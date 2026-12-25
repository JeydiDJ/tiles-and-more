// Isolated integration harness. Supabase HTTP fixtures delegate sales RPCs to a disposable PostgreSQL instance.
import { createRequire } from "node:module";
import http from "node:http";
import assert from "node:assert/strict";
import fs from "node:fs";
import { emptySales } from "../src/lib/sales-data.mjs";
import { changesSince } from "../src/lib/sales-changes.mjs";
const require = createRequire(import.meta.url);
const { Client } = require("pg");
export async function startTestServer() {
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, "http://127.0.0.1:57842");
  assert.equal(process.env.SUPABASE_SERVICE_ROLE_KEY, "isolated-server");
  const db = new Client({
    host: "127.0.0.1",
    port: 57613,
    user: "sales_test",
    database: "postgres",
    ssl: false,
  });
  await db.connect();
  await db.query("set role service_role");
  const actor = crypto.randomUUID();
  const user = {
    id: actor,
    email: "demo@example.test",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
  };
  const sources = {
    products: [
      {
        name: "Tile",
        product_code: "T-1",
        id: "sku",
        slug: "tile",
        brand_id: "Test",
        category_id: "Italian tiles",
      },
    ],
    crm_accounts: [{ id: "a1", name: "Builder" }],
    crm_contacts: [
      {
        id: "c1",
        account_id: "a1",
        full_name: "Test contact",
        phone_numbers: [],
        emails: [],
      },
    ],
    crm_opportunities: [
      {
        id: "op1",
        name: "Test project",
        account_id: "a1",
        account: { name: "Builder" },
        primary_contact_id: "c1",
        stage: "bidding",
      },
    ],
    crm_opportunity_attachments: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        opportunity_id: "op1",
        file_name: "Existing quotation.pdf",
        file_type: "application/pdf",
        storage_path: "opportunities/op1/quotation.pdf",
      },
    ],
    accounting_periods: [
      { id: "period", label: "Integration period", sales_collected: 123 },
    ],
  };
  const log = [];
  const requests = [];
  await db.query(
    "select public.project_sales_commit(1,$1,$2,array[$1::uuid])",
    [actor, changesSince(null, emptySales())],
  );
  const read = async () =>
    (await db.query("select public.project_sales_read($1) as result", [actor]))
      .rows[0].result;
  const serve = async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    requests.push(path.split("/").at(-1));
    if (process.env.TEST_DELAY_MS)
      await new Promise((resolve) =>
        setTimeout(resolve, Number(process.env.TEST_DELAY_MS)),
      );
    const send = (x, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(x));
    };
    try {
      if (path === "/auth/v1/token")
        return send({
          access_token: "isolated-test-session",
          token_type: "bearer",
          expires_in: 3600,
          refresh_token: "local-fixture",
          user,
        });
      if (path === "/auth/v1/user")
        return req.headers.authorization === "Bearer isolated-test-session"
          ? send(user)
          : send({ message: "No session" }, 401);
      if (path.startsWith("/storage/v1/object/") && req.method === "POST") {
        if (path.includes("/sign/")) {
          assert.ok(["isolated-server", "isolated-public"].includes(req.headers.apikey));
          return send({ signedURL: "/storage/v1/object/sign/crm-files/opportunities/op1/quotation.pdf?token=fixture" });
        }
        assert.equal(req.headers.authorization, "Bearer isolated-test-session");
        for await (const chunk of req) assert.ok(chunk.length);
        return send({ Key: path });
      }
      if (path === "/rest/v1/crm_opportunity_attachments" && new URL(req.url, "http://localhost").searchParams.has("id"))
        return send(sources.crm_opportunity_attachments[0]);
      if (path === "/rest/v1/website_content") {
        if (req.method === "POST") {
          assert.equal(req.headers.apikey, "isolated-server");
          const body = [];
          for await (const b of req) body.push(b);
          const x = JSON.parse(Buffer.concat(body).toString());
          await db.query(
            "insert into public.website_content(kind,id,title,description,highlight,image) values($1,$2,$3,$4,$5,$6) on conflict(kind,id) do update set title=excluded.title,description=excluded.description,image=excluded.image,highlight=excluded.highlight",
            [x.kind, x.id, x.title, x.description, x.highlight, x.image],
          );
          return send(null, 201);
        }
        const kind = new URL(req.url, "http://localhost").searchParams
          .get("kind")
          .slice(3);
        return send(
          (
            await db.query(
              "select * from public.website_content where kind=$1 order by created_at desc",
              [kind],
            )
          ).rows,
        );
      }
      if (!path.startsWith("/rest/v1/rpc/"))
        return send(
          (sources[path.split("/").at(-1)] ?? []).map((x) => ({
            ...x,
            created_at: "2026-01-01",
            updated_at: "2026-01-01",
          })),
        );
      assert.equal(req.headers.apikey, "isolated-server");
      const body = [];
      for await (const b of req) body.push(b);
      const input = JSON.parse(Buffer.concat(body).toString());
      assert.equal(input.actor, actor);
      if (path.endsWith("/admin_sales_summary")) {
        const result = await db.query(
          "select public.admin_sales_summary($1,$2,$3) as result",
          [actor, input.scope, input.section],
        );
        return send(result.rows[0].result);
      }
      if (path.endsWith("/project_sales_read")) return send(await read());
      if (path.endsWith("/project_sales_part")) {
        const { token, seq, chunk, finish } = input;
        return send(
          (
            await db.query(
              "select public.project_sales_part($1,$2,$3,$4,$5) as result",
              [actor, token, seq, chunk, finish],
            )
          ).rows[0].result,
        );
      }
      assert.ok(path.endsWith("/project_sales_commit"));
      const result = await db.query(
        "select public.project_sales_commit($1,$2,$3) as revision",
        [input.expected, actor, input.changes],
      );
      const revision = result.rows[0].revision;
      if (revision) log.push(input.changes);
      // pg returns int8 as text, PostgREST encodes it as a JSON number.
      send(revision === null ? null : Number(revision));
    } catch (e) {
      console.error(path, e.message);
      send({ code: e.code, message: e.message }, 400);
    }
  };
  const start = async (handler, port) => {
    const server = http.createServer(handler);
    await new Promise((ok, fail) =>
      server.once("error", fail).listen(port, "127.0.0.1", ok),
    );
    return server;
  };
  const stub = await start(serve, 57842);
  const app = require("next")({
    dev: false,
    dir: ".next/test-console",
    hostname: "127.0.0.1",
    port: 57843,
  });
  await app.prepare();
  const web = await start(app.getRequestHandler(), 57843);
  return {
    user,
    requests,
    read,
    seedLegacy: async () => {
      const { data, revision } = await read();
      const followup = {
        ...data.followups[0],
        id: "old-link",
        branchId: "uae",
        title: "Legacy",
      };
      const changes = changesSince(data, {
        ...data,
        followups: [followup, ...data.followups],
      });
      await db.query("select public.project_sales_commit($1,$2,$3)", [
        revision,
        actor,
        changes,
      ]);
    },
    close: async () => {
      if (process.env.SALES_REPLAY)
        fs.writeFileSync(".next/sales-replay.json", JSON.stringify(log));
      console.log("PostgreSQL transactions:", log.length);
      for (const server of [web, stub]) {
        server.close();
        server.closeAllConnections();
      }
      await app.close();
      await db.end();
    },
  };
}
