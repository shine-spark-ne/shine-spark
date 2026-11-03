/* Spark standalone runtime: provides the same claude.use("db" | "user" | "sample") interface
   the app was written against, backed by the spark-api Supabase Edge Function.
   Access is a shared member passcode (or an editor passcode), not a login. */
(function () {
  const CFG = { url: "__SUPABASE_URL__", key: "__SUPABASE_PUBLISHABLE_KEY__" };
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
      headers: { "content-type": "application/json", apikey: CFG.key, "x-spark-code": code || "" },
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

  /* ---------- passcode gate ---------- */
  function gate() {
    return new Promise((resolve) => {
      const o = document.createElement("div");
      o.className = "gate";
      o.innerHTML =
        '<form class="gatebox" novalidate>' +
        '<div class="eyebrow" style="color:#A6A6A6">SHINE · Spark</div>' +
        '<h1><span class="foil">Every good idea</span><br>deserves a start.</h1>' +
        '<p>Spark is for SHINE members. Enter the member passcode you were given to open it.</p>' +
        '<label for="gate-code" class="gatelbl">Member passcode</label>' +
        '<input id="gate-code" type="password" autocomplete="current-password" required>' +
        '<p class="gateerr" role="alert"></p>' +
        '<button class="btn light" type="submit">Open Spark</button>' +
        "</form>";
      document.body.appendChild(o);
      const logo = document.querySelector(".brand img");
      if (logo) { const l = logo.cloneNode(); l.style.cssText = "height:44px;width:auto;align-self:flex-start"; o.querySelector("form").prepend(l); }
      const input = o.querySelector("input"), errEl = o.querySelector(".gateerr"), btn = o.querySelector("button");
      setTimeout(() => input.focus(), 50);
      o.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        code = input.value.trim();
        if (!code) { errEl.textContent = "Enter the passcode first."; return; }
        btn.disabled = true; errEl.textContent = "";
        try {
          level = (await call("auth")).level;
          store.set("spark-code", code);
          o.remove();
          resolve();
        } catch (err) {
          errEl.textContent = err.code === "not_granted"
            ? "That passcode didn't work. Check it with your SHINE contact."
            : "Spark can't be reached right now. Check your connection and try again.";
        }
        btn.disabled = false;
      });
    });
  }
  const ready = (async () => {
    if (code) {
      try { level = (await call("auth")).level; return; } catch (e) { if (e.code === "not_granted") store.del("spark-code"); }
    }
    await gate();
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

  window.claude = {
    use: async (name) => {
      await ready;
      return name === "db" ? db : name === "user" ? user : name === "sample" ? sample : null;
    },
  };

  /* ---------- footer: switch passcode (members ↔ editors) ---------- */
  document.addEventListener("DOMContentLoaded", () => {
    const f = document.querySelector("footer");
    if (!f) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "linkbtn"; b.textContent = "Change passcode";
    b.addEventListener("click", () => { store.del("spark-code"); location.reload(); });
    f.appendChild(document.createTextNode(" · "));
    f.appendChild(b);
  });
})();
