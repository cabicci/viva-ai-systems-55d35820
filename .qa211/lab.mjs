// Offline only. The caller supplies a fresh in-memory copy of the synthetic seed.
import { session } from "./session.mjs";

const plan = { package: "pro", market: "EG", billing_interval: "month", code: "", renewal: false };
const mime = "image/png";
const uuid = value => typeof value === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
function requireLab(ok) {
  if (!ok) throw Error("MONTH_TRIAL_UNAVAILABLE");
}

export async function createLab(db, people, free = false) {
  const { user } = people;
  requireLab(uuid(user) && uuid(people.admin) && user !== people.admin && typeof free === "boolean");
  const ctx = session(db, people);
  let orderId = null, requestKey, proof, payment, windowId = null;
  // Keep a whole click together (including its private image and the switches
  // between student and admin). Each session operation has its own transaction.
  let tail = Promise.resolve();
  function serialize(fn) {
    return (...args) => {
      const next = tail.then(() => fn(...args));
      tail = next.then(() => {}, () => {});
      return next;
    };
  }

  if (free) {
    windowId = await ctx.run("admin", "authenticated", async conn => {
      const { rows: [r] } = await conn.query(`SELECT public.free_access_window_command('create',
        jsonb_build_object('key',$1::text,'title','Synthetic platform window','enabled',true,
          'targets',jsonb_build_array('platform'),'assistant_questions',100,'email_notices',false,
          'starts_at',date_trunc('milliseconds',now()),
          'ends_at',date_trunc('milliseconds',now())+interval '3 days')) ->> 'id' AS id`,
        [crypto.randomUUID()]);
      requireLab(uuid(r.id));
      return r.id;
    });
  }

  async function command(action, data = {}) {
    requireLab(data && typeof data === "object" && !Array.isArray(data));
    const keys = Object.keys(data);
    if (["methods", "my_list", "my_mail_preferences"].includes(action)) {
      requireLab(!keys.length);
      const rows = await ctx.command("user", action);
      return action === "methods" ? rows.filter(row => row.code === "instapay") : rows;
    }
    if (action === "order") {
      requireLab(keys.length === 1 && uuid(data.id) && data.id === orderId);
      return ctx.command("user", "order", { id: orderId });
    }
    const buying = action === "create_order";
    requireLab((buying || action === "quote") &&
      keys.every(k => Object.hasOwn(plan, k) || (buying && (k === "method" || k === "key"))) &&
      data.package === plan.package && data.market === plan.market &&
      data.billing_interval === plan.billing_interval &&
      (data.code === undefined || data.code === "") &&
      (data.renewal === undefined || data.renewal === false));
    if (!buying) return ctx.command("user", "quote", plan);
    requireLab(data.method === "instapay" && uuid(data.key) && (!requestKey || data.key === requestKey));
    const order = await ctx.command("user", "create_order", {
      ...plan, method: "instapay", key: data.key,
    });
    requireLab(order.user_id === user && uuid(order.id) && (!orderId || order.id === orderId) &&
      order.currency === "EGP" && order.final_minor > 0);
    orderId = order.id;
    requestKey = data.key;
    return order;
  }

  async function receipt(conn, action, data) {
    const { rows: [r] } = await conn.query(
      "SELECT public.commerce_receipt($1,$2,$3::jsonb) AS result",
      [user, action, JSON.stringify(data)]);
    return r.result;
  }

  // The UI has already matched the built-in sample and run validateReceipt.
  async function upload(id, base64) {
    requireLab(orderId && id === orderId && typeof base64 === "string" && base64.length <= 7000000);
    if (proof) {
      requireLab(proof.base64 === base64);
      return { ...proof.row };
    }
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    requireLab(bytes.length <= 5242880 &&
      [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const digest = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
    const receiptId = crypto.randomUUID();
    const path = orderId + "/" + receiptId;
    const row = await ctx.run("user", "service_role", async conn => {
      await receipt(conn, "authorize", { order_id: orderId });
      return receipt(conn, "attach", {
        id: receiptId, order_id: orderId, storage_path: path, mime, size_bytes: bytes.length, digest,
      });
    });
    proof = { row, path, digest, base64, size: bytes.length };
    return { ...row };
  }

  async function read(id) {
    requireLab(uuid(id));
    const row = await ctx.run("user", "service_role", conn => receipt(conn, "read", { id }));
    requireLab(proof && row.id === proof.row.id && row.user_id === user && row.order_id === orderId &&
      row.storage_path === proof.path && row.digest === proof.digest &&
      row.mime === mime && row.size_bytes === proof.size);
    return { mime, base64: proof.base64 };
  }

  async function confirm() {
    requireLab(orderId && proof);
    if (!payment) {
      const order = await ctx.command("user", "order", { id: orderId });
      requireLab(order.id === orderId && order.user_id === user && order.review_status === "pending" &&
        order.receipts.some(r => r.id === proof.row.id) && order.method === "instapay" &&
        order.currency === "EGP" && order.final_minor > 0);
      const { rows: [clock] } = await db.query("SELECT now() AS received");
      payment = {
        key: crypto.randomUUID(), transaction_reference: crypto.randomUUID(), funds_verified: true,
        received_at: clock.received.toISOString(), method: order.method, currency: order.currency,
        amount_minor: order.final_minor, allocations: [{ order_id: order.id, amount_minor: order.final_minor }],
      };
    }
    // Keep the same key and payload on replay. The real RPC checks expiry.
    await ctx.command("admin", "confirm", payment);
  }

  async function state() {
    const { rows: [r] } = await db.query(`SELECT o.review_status, o.expires_at<=now() AS late,
      e.id AS entitlement,e.starts_at,e.ends_at,e.ends_at<=now() AS ended,w.ends_at AS free_end
      FROM (SELECT $1::uuid AS buyer) p
      LEFT JOIN billing.commerce_orders o ON o.id=$2 AND o.user_id=p.buyer
      LEFT JOIN billing.commerce_entitlements e ON e.order_id=o.id AND e.user_id=p.buyer AND e.revoked_at IS NULL
      LEFT JOIN billing.free_access_windows w ON w.id=$3 AND w.enabled`, [user, orderId, windowId]);
    const { decision, sources } = await ctx.lessonAccess();
    requireLab(typeof decision?.allowed === "boolean" && Array.isArray(sources));
    const paid = r.review_status === "confirmed";
    const paidSource = !!r.entitlement && sources.includes("commerce:" + r.entitlement);
    requireLab(sources.filter(k => k.startsWith("commerce:")).length === Number(paidSource));
    const expired = paid ? r.ended === true : r.late === true;
    return {
      orderId, pending: !expired && r.review_status === "pending", paid, expired,
      allowed: decision.allowed, paidSource,
      free: decision.source === "scheduled_free_access", freeEnd: r.free_end?.toISOString() ?? null,
      start: r.starts_at?.toISOString() ?? null, end: r.ends_at?.toISOString() ?? null,
    };
  }

  async function advance() {
    requireLab(orderId && !windowId);
    const { rows } = await db.query(`UPDATE billing.commerce_entitlements e
      SET starts_at=now()-(e.ends_at-e.starts_at),ends_at=now()
      FROM billing.commerce_orders o WHERE o.id=$1 AND o.user_id=$2 AND e.order_id=o.id
        AND e.user_id=o.user_id AND e.revoked_at IS NULL AND e.package='pro'
        AND o.billing_interval='month' AND o.review_status='confirmed' AND o.final_minor>0
        AND e.starts_at<=now() AND now()<e.ends_at
        AND (SELECT count(*) FROM billing.commerce_entitlements WHERE user_id=$2)=1
      RETURNING e.id`, [orderId, user]);
    requireLab(rows.length === 1);
  }

  return {
    command: serialize(command), upload: serialize(upload), read: serialize(read),
    confirm: serialize(confirm), state: serialize(state), advance: serialize(advance),
  };
}
