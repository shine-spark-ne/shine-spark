/* Spark standalone runtime: provides the same claude.use("db" | "user" | "sample") interface
   the app was written against, backed by the spark-api Supabase Edge Function.
   Anyone with the link can use it; an editor passcode unlocks framework editing. */
(function () {
  const CFG = { url: "__SUPABASE_URL__", key: "__SUPABASE_PUBLISHABLE_KEY__", env: "__SPARK_ENV__" };
  window.SPARK_ENV = CFG.env;
  const FN = CFG.url + "/functions/v1/spark-api";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  let code = store.get("spark-code");
  let level = null;

  async function call(action, payload) {
    const r = await fetch(FN, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: CFG.key, "x-spark-code": code || "", "x-spark-env": CFG.env },
      body: JSON.stringify(Object.assign({ action }, payload || {})),
    });
    let j = {};
    try { j = await r.json(); } catch (e) {}
    if (!r.ok) {
      const err = new Error(j.error || "Request failed (" + r.status + ")");
      err.code = j.code || (r.status === 401 || r.status === 403 ? "not_granted" : r.status === 429 ? "rate_limited" : "unavailable");
      throw err;
    }
    return j;
  }

  /* ---------- editor sign-in (members need no passcode) ---------- */
  function gate() {
    const o = document.createElement("div");
    o.className = "gate";
    o.innerHTML =
      '<form class="gatebox" novalidate>' +
      '<div class="eyebrow" style="color:#A6A6A6">SHINE · Spark</div>' +
      '<h1><span class="foil">Editor</span> sign-in</h1>' +
      '<p>Editors can change the scoring frameworks and remove ideas. Everyone else can use Spark without signing in.</p>' +
      '<label for="gate-code" class="gatelbl">Editor passcode</label>' +
      '<input id="gate-code" type="password" autocomplete="current-password" required>' +
      '<p class="gateerr" role="alert"></p>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn light" type="submit">Sign in</button>' +
      '<button class="btn gatecancel" type="button" style="background:transparent;color:#FFFFFF;border:1px solid #6B6B6B">Cancel</button></div>' +
      "</form>";
    document.body.appendChild(o);
    const logo = document.querySelector(".brand img");
    if (logo) { const l = logo.cloneNode(); l.style.cssText = "height:44px;width:auto;align-self:flex-start"; o.querySelector("form").prepend(l); }
    const input = o.querySelector("input"), errEl = o.querySelector(".gateerr"), btn = o.querySelector("button[type=submit]");
    o.querySelector(".gatecancel").addEventListener("click", () => o.remove());
    setTimeout(() => input.focus(), 50);
    o.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const prev = code;
      code = input.value.trim();
      if (!code) { errEl.textContent = "Enter the passcode first."; return; }
      btn.disabled = true; errEl.textContent = "";
      try {
        const lv = (await call("auth")).level;
        if (lv !== "admin") throw Object.assign(new Error("x"), { code: "not_granted" });
        store.set("spark-code", code);
        location.reload();
      } catch (err) {
        code = prev;
        errEl.textContent = err.code === "not_granted"
          ? "That isn't the editor passcode."
          : "Spark can't be reached right now. Check your connection and try again.";
      }
      btn.disabled = false;
    });
  }
  const ready = (async () => {
    if (code) {
      try { level = (await call("auth")).level; return; }
      catch (e) { if (e.code === "not_granted") { store.del("spark-code"); code = null; } }
    }
    level = "member";
  })();

  /* ---------- db: Firestore-style shape over spark-api ---------- */
  const cache = {}, subs = {}, loading = {};
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  function emit(col, s) {
    const rows = cache[col] || [];
    if (s.doc) {
      const d = rows.find((x) => x.id === s.doc);
      s.next({ id: s.doc, exists: !!d, data: () => (d ? clone(d.data) : undefined), metadata: { fromCache: false, hasPendingWrites: false } });
    } else {
      const docs = rows.map((d) => ({ id: d.id, exists: true, data: () => clone(d.data), metadata: {} }));
      s.next({ docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } });
    }
  }
  function loadCol(col) {
    if (loading[col]) return loading[col];
    loading[col] = call("list", { collection: col })
      .then((j) => { cache[col] = j.docs || []; (subs[col] || []).forEach((s) => emit(col, s)); })
      .catch((e) => { (subs[col] || []).forEach((s) => s.err && s.err({ code: e.code, message: e.message })); })
      .finally(() => { delete loading[col]; });
    return loading[col];
  }
  function subscribe(col, entry) {
    (subs[col] = subs[col] || []).push(entry);
    if (cache[col]) emit(col, entry); else loadCol(col);
    return () => { subs[col] = (subs[col] || []).filter((x) => x !== entry); };
  }
  function docRef(path) {
    const [col, id] = String(path).split("/");
    return {
      id, path,
      async get() { await loadCol(col); const d = (cache[col] || []).find((x) => x.id === id); return { id, exists: !!d, data: () => (d ? clone(d.data) : undefined), metadata: {} }; },
      async set(data) { await call("set", { collection: col, id, data }); await loadCol(col); },
      async update(data) { await call("update", { collection: col, id, data }); await loadCol(col); },
      async delete() { await call("delete", { collection: col, id }); await loadCol(col); },
      onSnapshot(next, err) { return subscribe(col, { doc: id, next, err }); },
    };
  }
  const db = {
    doc: docRef,
    collection(col) {
      return {
        path: col,
        doc: (id) => docRef(col + "/" + id),
        onSnapshot(next, err) { return subscribe(col, { next, err }); },
        async get() { await loadCol(col); const docs = (cache[col] || []).map((d) => ({ id: d.id, exists: true, data: () => clone(d.data) })); return { docs, size: docs.length, empty: !docs.length }; },
      };
    },
  };
  // Pick up other members' changes.
  setInterval(() => { if (!document.hidden) Object.keys(subs).forEach(loadCol); }, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) Object.keys(subs).forEach(loadCol); });

  /* ---------- user: anonymous per-browser id; editors hold the editor passcode ---------- */
  let me = store.get("spark-me");
  if (!me) { me = "b_" + Math.random().toString(36).slice(2, 12); store.set("spark-me", me); }
  const user = {
    id: async () => me,
    me: async () => ({ id: me, name: "" }),
    isOwner: () => level === "admin",
    canEdit: () => level === "admin",
    can: (n) => (n === "data.write" ? true : null),
  };

  /* ---------- sample: Claude through the server function ---------- */
  async function sample(input) {
    const j = await call("ai", { prompt: typeof input === "string" ? input : JSON.stringify(input), mode: "text" });
    return { text: j.text || "", truncated: false };
  }
  sample.json = async function (input) {
    const j = await call("ai", { prompt: typeof input === "string" ? input : JSON.stringify(input), mode: "json" });
    return j.json;
  };

  // Spark-only: Claude reads an uploaded Spark file (PDF, .docx, .pptx, text) and answers in JSON.
  sample.doc = async function (input, url) {
    const j = await call("ai", { prompt: typeof input === "string" ? input : JSON.stringify(input), mode: "json", doc_url: url });
    return j.json;
  };
  // Spark-only: Claude with web search. Returns { json, sources: [{url,title}] }.
  sample.web = async function (input) {
    const j = await call("ai", { prompt: typeof input === "string" ? input : JSON.stringify(input), mode: "json", web: true });
    return { json: j.json, sources: j.sources || [] };
  };

  // Spark-only: share a file. Returns { name, url, size, type }.
  async function upload(file) {
    const t = await call("upload", { filename: file.name, type: file.type, size: file.size });
    const r = await fetch(t.uploadUrl, { method: "PUT", headers: { "content-type": file.type, "x-upsert": "false" }, body: file });
    if (!r.ok) { const e = new Error("Upload failed (" + r.status + ")"); e.code = "unavailable"; throw e; }
    return { name: file.name, url: t.url, size: file.size, type: file.type, path: t.path };
  }
  window.sparkUpload = upload;

  window.claude = {
    use: async (name) => {
      await ready;
      return name === "db" ? db : name === "user" ? user : name === "sample" ? sample : null;
    },
  };

  /* ---------- footer: editor sign-in / sign-out ---------- */
  document.addEventListener("DOMContentLoaded", async () => {
    const f = document.querySelector("footer");
    if (!f) return;
    await ready;
    const b = document.createElement("button");
    b.type = "button"; b.className = "linkbtn";
    if (level === "admin") {
      b.textContent = "Sign out of editing";
      b.addEventListener("click", () => { store.del("spark-code"); location.reload(); });
    } else {
      b.textContent = "Editor sign-in";
      b.addEventListener("click", gate);
    }
    f.appendChild(document.createTextNode(" · "));
    f.appendChild(b);
  });
})();
