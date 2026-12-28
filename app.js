"use strict";
const MasarUnits = (() => {
  const ROLES = ["owner", "admin", "pending"];
  const canEdit = role => role === "owner" || role === "admin";
  const canManageUsers = role => role === "owner";
  const clone = value => JSON.parse(JSON.stringify(value));
  const cleanEmail = email => String(email || "").trim().toLowerCase();

  function normalizeUnit(input) {
    const u = input || {};
    return {
      code: Number(u.code),
      type: String(u.type || "").trim(),
      deal: String(u.deal || "").trim(),
      area: String(u.area || "").trim(),
      size: String(u.size || "").trim(),
      price: String(u.price || "").trim(),
      deposit: String(u.deposit || "").trim(),
      details: String(u.details || "").trim(),
      status: u.status === "unavailable" ? "unavailable" : "available",
      photo_url: String(u.photo_url || u.photo || "").trim(),
      photo_path: String(u.photo_path || "").trim()
    };
  }
  function validateUnit(input) {
    const u = normalizeUnit(input);
    if (!Number.isInteger(u.code) || u.code <= 0) throw new Error("الكود لازم يكون رقمًا صحيحًا أكبر من صفر");
    if (!u.type || !u.deal || !u.area) throw new Error("النوع والإيجار/البيع والمنطقة لازمين");
    return u;
  }
  function assertCanEdit(profile) {
    if (!profile || !canEdit(profile.role)) throw new Error("الحساب لسه مش معتمد كمشرف");
  }
  function assertOwner(profile) {
    if (!profile || !canManageUsers(profile.role)) throw new Error("المالك فقط يقدر يدير المشرفين");
  }
  function videoUrl(code) {
    return "https://wa.me/201507735506?text=" + encodeURIComponent("عاوز فيديو كود " + code);
  }
  function copyText(u) {
    return `${u.type} ${u.deal}\n📍 ${u.area}\n${u.size ? "المساحة: " + u.size + "\n" : ""}متاح فيديو\n📞 تواصل واتساب: 01507735506 / 01507736488\n🔢 الكود: ${u.code}`;
  }
  async function sha256(text) {
    if (globalThis.crypto && crypto.subtle) {
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
    }
    let h = 2166136261;
    for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return "test-" + (h >>> 0).toString(16);
  }
  function memoryStorage() {
    const map = new Map();
    return { getItem: k => map.has(k) ? map.get(k) : null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) };
  }

  class LocalBackend {
    constructor({ units = [], storage = memoryStorage(), hashFn = sha256 } = {}) {
      this.storage = storage; this.hashFn = hashFn; this.key = "masar_units_localtest_v1";
      let saved = null;
      try { saved = JSON.parse(storage.getItem(this.key)); } catch (_) {}
      this.state = saved && Array.isArray(saved.users) && Array.isArray(saved.units)
        ? saved : { users: [], units: clone(units).map(normalizeUnit), sessionUserId: null };
    }
    save() { this.storage.setItem(this.key, JSON.stringify(this.state)); }
    publicProfile(user) { return user ? { id: user.id, email: user.email, role: user.role } : null; }
    currentUser() { return this.state.users.find(u => u.id === this.state.sessionUserId) || null; }
    async signup(email, password) {
      email = cleanEmail(email);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("الإيميل مش صحيح");
      if (String(password || "").length < 8) throw new Error("كلمة السر 8 حروف على الأقل");
      if (this.state.users.some(u => u.email === email)) throw new Error("الحساب موجود، سجل دخول");
      const user = { id: "local-" + Date.now() + "-" + Math.random().toString(16).slice(2), email, passwordHash: await this.hashFn(password), role: "pending" };
      this.state.users.push(user); this.state.sessionUserId = user.id; this.save();
      return { profile: this.publicProfile(user), needsConfirmation: false };
    }
    async login(email, password) {
      email = cleanEmail(email);
      const user = this.state.users.find(u => u.email === email);
      if (!user || user.passwordHash !== await this.hashFn(password)) throw new Error("الإيميل أو كلمة السر غلط");
      this.state.sessionUserId = user.id; this.save();
      return { profile: this.publicProfile(user) };
    }
    async logout() { this.state.sessionUserId = null; this.save(); }
    async changePassword(password) {
      const user = this.currentUser(); if (!user) throw new Error("سجل دخول الأول");
      if (String(password || "").length < 8) throw new Error("كلمة السر 8 حروف على الأقل");
      user.passwordHash = await this.hashFn(password); this.save();
    }
    async currentProfile() { return this.publicProfile(this.currentUser()); }
    async claimFirstOwner() {
      const user = this.currentUser();
      if (!user) throw new Error("سجل دخول الأول");
      if (this.state.users.some(u => u.role === "owner")) throw new Error("في مالك متفعّل بالفعل");
      user.role = "owner"; this.save(); return this.publicProfile(user);
    }
    async listProfiles() { assertOwner(await this.currentProfile()); return this.state.users.map(u => this.publicProfile(u)); }
    async setRole(id, role) {
      assertOwner(await this.currentProfile());
      if (!ROLES.includes(role)) throw new Error("صلاحية غير صحيحة");
      const user = this.state.users.find(u => u.id === id); if (!user) throw new Error("المستخدم غير موجود");
      user.role = role; this.save(); return this.publicProfile(user);
    }
    async revokeProfile(id) {
      const me = await this.currentProfile(); assertOwner(me);
      if (me.id === id) throw new Error("ما تقدرش تلغي حسابك");
      this.state.users = this.state.users.filter(u => u.id !== id); this.save();
    }
    async listUnits() { return clone(this.state.units).sort((a, b) => b.code - a.code); }
    async createUnit(input) {
      assertCanEdit(await this.currentProfile()); const u = validateUnit(input);
      if (this.state.units.some(x => x.code === u.code)) throw new Error("الكود موجود قبل كده");
      this.state.units.push(u); this.save(); return clone(u);
    }
    async updateUnit(originalCode, input) {
      assertCanEdit(await this.currentProfile()); const u = validateUnit(input);
      const index = this.state.units.findIndex(x => x.code === Number(originalCode));
      if (index < 0) throw new Error("الوحدة غير موجودة");
      if (this.state.units.some(x => x.code === u.code && x.code !== Number(originalCode))) throw new Error("الكود موجود قبل كده");
      this.state.units[index] = u; this.save(); return clone(u);
    }
    async deleteUnit(code) {
      assertCanEdit(await this.currentProfile());
      this.state.units = this.state.units.filter(x => x.code !== Number(code)); this.save();
    }
    async savePhoto(code, fileOrDataUrl) {
      assertCanEdit(await this.currentProfile());
      if (typeof fileOrDataUrl !== "string") throw new Error("صورة الاختبار المحلي لازم تكون Data URL");
      return { photo_url: fileOrDataUrl, photo_path: "local/" + code };
    }
    async deletePhoto() { assertCanEdit(await this.currentProfile()); }
  }

  class SupabaseBackend {
    constructor(config = {}, fetchFn = globalThis.fetch, storage = globalThis.localStorage || memoryStorage()) {
      this.url = String(config.supabaseUrl || "").replace(/\/$/, "");
      this.anonKey = String(config.supabaseAnonKey || "");
      this.bucket = String(config.photoBucket || "unit-photos");
      this.fetchFn = fetchFn; this.storage = storage; this.sessionKey = "masar_supabase_session_v1";
    }
    get configured() { return Boolean(this.url && this.anonKey); }
    session() { try { return JSON.parse(this.storage.getItem(this.sessionKey)); } catch (_) { return null; } }
    saveSession(session) {
      if (!session) { this.storage.removeItem(this.sessionKey); return; }
      const expiresAt = session.expires_at || Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600);
      this.storage.setItem(this.sessionKey, JSON.stringify({ ...session, expires_at: expiresAt }));
    }
    async request(path, options = {}, useAuth = true) {
      if (!this.configured) throw new Error("ربط قاعدة البيانات لسه مش مفعّل");
      if (useAuth) await this.refreshIfNeeded();
      const session = this.session();
      const headers = { apikey: this.anonKey, Authorization: "Bearer " + this.anonKey, ...(options.headers || {}) };
      if (useAuth && session && session.access_token) headers.Authorization = "Bearer " + session.access_token;
      if (options.body && typeof options.body === "string" && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
      const response = await this.fetchFn(this.url + path, { ...options, headers });
      const text = await response.text();
      let data = null; try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
      if (!response.ok) {
        const message = (data && (data.msg || data.message || data.error_description || data.error)) || text || ("HTTP " + response.status);
        throw new Error(message);
      }
      return data;
    }
    async refreshIfNeeded() {
      const session = this.session();
      if (!session || !session.refresh_token || !session.expires_at) return;
      if (session.expires_at > Math.floor(Date.now() / 1000) + 60) return;
      const refreshed = await this.request("/auth/v1/token?grant_type=refresh_token", {
        method: "POST", body: JSON.stringify({ refresh_token: session.refresh_token })
      }, false);
      this.saveSession(refreshed);
    }
    async signup(email, password) {
      email = cleanEmail(email);
      if (String(password || "").length < 8) throw new Error("كلمة السر 8 حروف على الأقل");
      const data = await this.request("/auth/v1/signup", { method: "POST", body: JSON.stringify({ email, password }) }, false);
      if (data && data.access_token) { this.saveSession(data); return { profile: await this.currentProfile(), needsConfirmation: false }; }
      return { profile: null, needsConfirmation: true };
    }
    async login(email, password) {
      const data = await this.request("/auth/v1/token?grant_type=password", {
        method: "POST", body: JSON.stringify({ email: cleanEmail(email), password })
      }, false);
      this.saveSession(data);
      return { profile: await this.currentProfile() };
    }
    async logout() {
      try { if (this.session()) await this.request("/auth/v1/logout", { method: "POST" }); }
      finally { this.saveSession(null); }
    }
    async changePassword(password) {
      if (String(password || "").length < 8) throw new Error("كلمة السر 8 حروف على الأقل");
      await this.request("/auth/v1/user", { method: "PUT", body: JSON.stringify({ password }) });
    }
    async currentProfile() {
      if (!this.session()) return null;
      const user = await this.request("/auth/v1/user");
      const rows = await this.request("/rest/v1/profiles?select=id,email,role&id=eq." + encodeURIComponent(user.id));
      if (rows && rows[0]) return rows[0];
      const created = await this.request("/rest/v1/profiles", {
        method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ id: user.id, email: cleanEmail(user.email), role: "pending" })
      });
      return created && created[0];
    }
    async claimFirstOwner() {
      await this.request("/rest/v1/rpc/claim_first_owner", { method: "POST", body: "{}" });
      return this.currentProfile();
    }
    async listProfiles() {
      assertOwner(await this.currentProfile());
      return this.request("/rest/v1/profiles?select=id,email,role&order=created_at.asc");
    }
    async setRole(id, role) {
      assertOwner(await this.currentProfile());
      if (!ROLES.includes(role)) throw new Error("صلاحية غير صحيحة");
      const rows = await this.request("/rest/v1/profiles?id=eq." + encodeURIComponent(id), {
        method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ role })
      });
      return rows && rows[0];
    }
    async revokeProfile(id) {
      const me = await this.currentProfile(); assertOwner(me);
      if (me.id === id) throw new Error("ما تقدرش تلغي حسابك");
      await this.request("/rest/v1/profiles?id=eq." + encodeURIComponent(id), { method: "DELETE" });
    }
    async listUnits() {
      const rows = await this.request("/rest/v1/units?select=code,type,deal,area,size,price,deposit,details,status,photo_url,photo_path&order=code.desc", {}, false);
      return (rows || []).map(normalizeUnit);
    }
    unitPayload(input, profile) {
      const u = validateUnit(input);
      return { ...u, photo_url: u.photo_url || null, photo_path: u.photo_path || null, updated_by: profile.id };
    }
    async createUnit(input) {
      const profile = await this.currentProfile(); assertCanEdit(profile);
      const rows = await this.request("/rest/v1/units", {
        method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ ...this.unitPayload(input, profile), created_by: profile.id })
      });
      return normalizeUnit(rows[0]);
    }
    async updateUnit(originalCode, input) {
      const profile = await this.currentProfile(); assertCanEdit(profile);
      const rows = await this.request("/rest/v1/units?code=eq." + encodeURIComponent(originalCode), {
        method: "PATCH", headers: { Prefer: "return=representation" },
        body: JSON.stringify(this.unitPayload(input, profile))
      });
      if (!rows || !rows[0]) throw new Error("الوحدة غير موجودة أو الصلاحية اتلغت");
      return normalizeUnit(rows[0]);
    }
    async deleteUnit(code) {
      assertCanEdit(await this.currentProfile());
      await this.request("/rest/v1/units?code=eq." + encodeURIComponent(code), { method: "DELETE" });
    }
    async savePhoto(code, file) {
      assertCanEdit(await this.currentProfile());
      const path = `${Number(code)}/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`;
      await this.request(`/storage/v1/object/${encodeURIComponent(this.bucket)}/${path}`, {
        method: "POST", headers: { "Content-Type": file.type || "image/jpeg", "x-upsert": "false" }, body: file
      });
      return { photo_url: `${this.url}/storage/v1/object/public/${encodeURIComponent(this.bucket)}/${path}`, photo_path: path };
    }
    async deletePhoto(path) {
      if (!path) return;
      assertCanEdit(await this.currentProfile());
      await this.request(`/storage/v1/object/${encodeURIComponent(this.bucket)}`, {
        method: "DELETE", body: JSON.stringify({ prefixes: [path] })
      });
    }
  }

  return { ROLES, canEdit, canManageUsers, normalizeUnit, validateUnit, videoUrl, copyText, memoryStorage, LocalBackend, SupabaseBackend };
})();

if (typeof module !== "undefined" && module.exports) module.exports = MasarUnits;

if (typeof document !== "undefined") {
  const $ = id => document.getElementById(id);
  const config = window.MASAR_CONFIG || {};
  const defaults = (window.MASAR_DEFAULT_UNITS || []).map(MasarUnits.normalizeUnit);
  const params = new URLSearchParams(location.search);
  const localHost = ["localhost", "127.0.0.1", ""].includes(location.hostname);
  const localTest = localHost && params.get("localtest") === "1";
  const backend = localTest
    ? new MasarUnits.LocalBackend({ units: defaults, storage: localStorage })
    : new MasarUnits.SupabaseBackend(config, fetch.bind(window), localStorage);
  const configured = localTest || backend.configured;
  let units = [...defaults], profile = null, filter = "الكل", editing = null;
  let currentPhotoUrl = "", currentPhotoPath = "", pendingPhoto = null, photoRemoved = false;
  const FILTERS = ["الكل", "إيجار", "بيع", "شقق", "محلات", "كافيهات", "المتاح"];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = p => { if (!p) return "—"; const n = Number(String(p).replace(/,/g, "")); return isNaN(n) ? p : n.toLocaleString("en-US"); };
  const roleLabel = role => ({ owner: "المالك", admin: "مشرف", pending: "في انتظار موافقة المالك" }[role] || role);
  function status(message, kind = "info") {
    const box = $("status"); box.textContent = message || ""; box.className = "status" + (message ? " show " + kind : "");
  }
  function busy(button, value) { if (button) button.disabled = value; }
  function matches(u) {
    if (filter === "إيجار" && u.deal !== "إيجار") return false;
    if (filter === "بيع" && u.deal !== "بيع") return false;
    if (filter === "شقق" && u.type !== "شقة") return false;
    if (filter === "محلات" && u.type !== "محل") return false;
    if (filter === "كافيهات" && u.type !== "كافيه") return false;
    if (filter === "المتاح" && u.status !== "available") return false;
    const q = $("q").value.trim();
    return !q || JSON.stringify(u).includes(q);
  }
  function render() {
    const editable = MasarUnits.canEdit(profile && profile.role);
    $("filters").innerHTML = FILTERS.map(f => `<button class="${f === filter ? "active" : ""}" data-filter="${esc(f)}">${esc(f)}</button>`).join("");
    document.querySelectorAll("[data-filter]").forEach(btn => btn.onclick = () => { filter = btn.dataset.filter; render(); });
    const list = [...units].sort((a, b) => b.code - a.code).filter(matches);
    $("count").textContent = `${list.length} وحدة`;
    $("accountInfo").textContent = profile ? `الحساب: ${profile.email} — ${roleLabel(profile.role)}` : "";
    $("adminBtn").textContent = profile ? "👤 " + roleLabel(profile.role) : "🔐 دخول الأدمن";
    $("addBtn").style.display = editable ? "" : "none";
    $("exportBtn").style.display = editable ? "" : "none";
    $("usersBtn").style.display = MasarUnits.canManageUsers(profile && profile.role) ? "" : "none";
    $("lockBtn").style.display = profile ? "" : "none";
    $("changePasswordBtn").style.display = profile ? "" : "none";
    $("claimOwnerBtn").style.display = profile && profile.role === "pending" && $("authPanel").dataset.mode !== "supervisors" && (localTest || profile.email === String(config.ownerEmail || "").toLowerCase()) ? "" : "none";
    $("grid").innerHTML = list.map(u => `
      <article class="card ${u.status !== "available" ? "unavailable" : ""}">
        ${u.photo_url ? `<img class="unit-photo" src="${esc(u.photo_url)}" alt="صورة كود ${esc(u.code)}" loading="lazy">` : ""}
        <div class="code">${esc(u.code)}</div>
        <div class="badges"><span class="badge">${esc(u.type)}</span><span class="badge">${esc(u.deal)}</span>
        <span class="badge ${u.status === "available" ? "ok" : "no"}">${u.status === "available" ? "متاح" : "🌟 غير متاح"}</span></div>
        <div class="area">📍 ${esc(u.area)}</div>
        <div class="meta">${u.size ? `المساحة: ${esc(u.size)}<br>` : ""}${u.price ? `<span class="price">${esc(fmt(u.price))}</span><br>` : ""}${u.deposit ? `التأمين: ${esc(fmt(u.deposit))}<br>` : ""}${u.details ? esc(u.details) : ""}</div>
        <div class="actions">
          <a class="wa" target="_blank" rel="noopener" href="https://wa.me/201507735506?text=${encodeURIComponent("بسال عن كود " + u.code)}">واتساب</a>
          <a class="wa" target="_blank" rel="noopener" href="${MasarUnits.videoUrl(u.code)}">🎬 طلب فيديو</a>
          <button class="copy" data-copy="${u.code}">نسخ إعلان</button>
          ${editable ? `<button data-edit="${u.code}">تعديل</button><button data-toggle="${u.code}">${u.status === "available" ? "🌟 غير متاح" : "رجّعها متاحة"}</button><button class="danger" data-delete="${u.code}">حذف</button>` : ""}
        </div>
      </article>`).join("") || "<p>لا توجد وحدات مطابقة.</p>";
    document.querySelectorAll("[data-copy]").forEach(btn => btn.onclick = () => copyAd(Number(btn.dataset.copy)));
    document.querySelectorAll("[data-edit]").forEach(btn => btn.onclick = () => editUnit(Number(btn.dataset.edit)));
    document.querySelectorAll("[data-toggle]").forEach(btn => btn.onclick = () => toggleUnit(Number(btn.dataset.toggle), btn));
    document.querySelectorAll("[data-delete]").forEach(btn => btn.onclick = () => deleteUnit(Number(btn.dataset.delete), btn));
  }
  async function loadUnits(showMessage = false) {
    if (!configured) { units = [...defaults]; render(); status("النسخة جاهزة محليًا. النشر والتعديل المشترك هيشتغلوا بعد ربط قاعدة البيانات.", "info"); return; }
    try {
      units = await backend.listUnits(); render();
      if (localTest) status("وضع اختبار محلي فقط — التعديلات على الجهاز ده ومش منشورة.", "info");
      else if (showMessage) status("اتحدثت الوحدات.", "ok");
    } catch (error) {
      units = [...defaults]; render(); status("تعذر تحميل النسخة المشتركة، معروضة آخر نسخة محفوظة: " + error.message, "err");
    }
  }
  async function loadProfile() {
    if (!configured) { profile = null; render(); return; }
    try { profile = await backend.currentProfile(); } catch (_) { profile = null; }
    render();
  }
  async function copyAd(code) {
    const u = units.find(x => x.code === code); if (!u) return;
    await navigator.clipboard.writeText(MasarUnits.copyText(u)); status("اتنسخ الإعلان.", "ok");
  }
  function showPhotoPreview() {
    const img = $("photoPreview");
    if (currentPhotoUrl) { img.src = currentPhotoUrl; img.style.display = "block"; $("removePhotoBtn").style.display = ""; }
    else { img.removeAttribute("src"); img.style.display = "none"; $("removePhotoBtn").style.display = "none"; }
  }
  function openForm(unit) {
    editing = unit ? unit.code : null;
    $("formTitle").textContent = unit ? "تعديل كود " + unit.code : "إضافة وحدة";
    $("f_code").value = unit ? unit.code : Math.max(0, ...units.map(u => u.code)) + 1;
    $("f_type").value = unit ? unit.type : "شقة"; $("f_deal").value = unit ? unit.deal : "إيجار";
    $("f_status").value = unit ? unit.status : "available"; $("f_area").value = unit ? unit.area : "";
    $("f_size").value = unit ? unit.size : ""; $("f_price").value = unit ? unit.price : "";
    $("f_deposit").value = unit ? unit.deposit : ""; $("f_details").value = unit ? unit.details : "";
    $("f_photo").value = ""; currentPhotoUrl = unit ? unit.photo_url : ""; currentPhotoPath = unit ? unit.photo_path : "";
    pendingPhoto = null; photoRemoved = false; showPhotoPreview();
    $("formPanel").classList.add("open"); scrollTo({ top: 0, behavior: "smooth" });
  }
  function editUnit(code) { const u = units.find(x => x.code === code); if (u) openForm(u); }
  async function toggleUnit(code, button) {
    const u = units.find(x => x.code === code); if (!u) return;
    busy(button, true);
    try {
      await backend.updateUnit(code, { ...u, status: u.status === "available" ? "unavailable" : "available" });
      await loadUnits(); status("اتغيرت الحالة وظهرت للكل.", "ok");
    } catch (error) { status(error.message, "err"); } finally { busy(button, false); }
  }
  async function deleteUnit(code, button) {
    const u = units.find(x => x.code === code);
    if (!confirm("حذف كود " + code + " نهائيًا من الموقع المشترك؟")) return;
    busy(button, true);
    try {
      await backend.deleteUnit(code);
      if (u && u.photo_path) { try { await backend.deletePhoto(u.photo_path); } catch (_) {} }
      await loadUnits(); status("اتحذفت الوحدة من الموقع المشترك.", "ok");
    } catch (error) { status(error.message, "err"); } finally { busy(button, false); }
  }
  async function loadUsers() {
    const list = $("usersList"); list.innerHTML = "<p class='muted'>جارٍ التحميل...</p>";
    try {
      const profiles = await backend.listProfiles();
      list.innerHTML = profiles.map(p => `
        <div class="user-row">
          <div class="email">${esc(p.email)}</div>
          <select data-role="${esc(p.id)}" ${profile && profile.id === p.id ? "disabled" : ""}>
            <option value="pending" ${p.role === "pending" ? "selected" : ""}>في الانتظار</option>
            <option value="admin" ${p.role === "admin" ? "selected" : ""}>مشرف</option>
            <option value="owner" ${p.role === "owner" ? "selected" : ""}>مالك</option>
          </select>
          <button class="danger" data-revoke="${esc(p.id)}" ${profile && profile.id === p.id ? "disabled" : ""}>إلغاء</button>
        </div>`).join("") || "<p>لا يوجد مستخدمون.</p>";
      document.querySelectorAll("[data-role]").forEach(select => select.onchange = async () => {
        try { await backend.setRole(select.dataset.role, select.value); status("اتحدثت الصلاحية.", "ok"); await loadUsers(); }
        catch (error) { status(error.message, "err"); }
      });
      document.querySelectorAll("[data-revoke]").forEach(btn => btn.onclick = async () => {
        if (!confirm("إلغاء صلاحية المستخدم ده؟")) return;
        try { await backend.revokeProfile(btn.dataset.revoke); status("اتلغت الصلاحية.", "ok"); await loadUsers(); }
        catch (error) { status(error.message, "err"); }
      });
    } catch (error) { list.innerHTML = ""; status(error.message, "err"); }
  }

  $("q").addEventListener("input", render);
  function openAuth(mode) {
    const panel = $("authPanel");
    const sameMode = panel.classList.contains("open") && panel.dataset.mode === mode;
    panel.dataset.mode = mode;
    $("authTitle").textContent = mode === "admin" ? "دخول الأدمن" : "دخول المشرفين";
    $("authHint").textContent = mode === "admin"
      ? "دخول الأدمن صاحب الموقع. أول مرة اعمل حساب بإيميلك وبعدين اضغط «تفعيل حساب المالك»."
      : "المشرف الجديد يعمل حسابًا أولًا، ثم الأدمن يوافق عليه من «المشرفون». بعد الموافقة يقدر ينشر ويعدل بنفسه، والتعديل يظهر لكل الزوار.";
    $("signupBtn").textContent = mode === "admin" ? "إنشاء حساب الأدمن" : "إنشاء حساب مشرف";
    render();
    panel.classList.toggle("open", !sameMode);
    if (!configured) status("لسه محتاجين ربط قاعدة البيانات عشان الحسابات تشتغل.", "info");
    if (!sameMode) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  $("menuBtn").onclick = event => {
    event.stopPropagation();
    const menu = $("sideMenu");
    menu.classList.toggle("open");
    $("menuBtn").setAttribute("aria-expanded", menu.classList.contains("open") ? "true" : "false");
  };
  document.addEventListener("click", event => {
    if (!$("sideMenu").contains(event.target)) { $("sideMenu").classList.remove("open"); $("menuBtn").setAttribute("aria-expanded", "false"); }
  });
  $("adminBtn").onclick = () => { $("sideMenu").classList.remove("open"); openAuth("admin"); };
  $("supervisorsBtn").onclick = () => { $("sideMenu").classList.remove("open"); openAuth("supervisors"); };
  $("closeAuthBtn").onclick = () => $("authPanel").classList.remove("open");
  $("loginBtn").onclick = async event => {
    if (!configured) return status("ربط قاعدة البيانات لسه مش مفعّل.", "err");
    busy(event.currentTarget, true);
    try {
      const result = await backend.login($("auth_email").value, $("auth_password").value);
      profile = result.profile; $("authPanel").classList.remove("open"); render(); await loadUnits();
      status(profile.role === "pending" ? "دخلت، وحسابك في انتظار موافقة المالك." : "تم الدخول كـ" + roleLabel(profile.role) + ".", "ok");
    } catch (error) { status(error.message, "err"); } finally { busy(event.currentTarget, false); }
  };
  $("signupBtn").onclick = async event => {
    if (!configured) return status("ربط قاعدة البيانات لسه مش مفعّل.", "err");
    busy(event.currentTarget, true);
    try {
      const result = await backend.signup($("auth_email").value, $("auth_password").value);
      profile = result.profile; render();
      status(result.needsConfirmation ? "اتعمل الحساب. أكد الإيميل من الرسالة اللي وصلتك، وبعدين سجل دخول." : "اتعمل الحساب وهو في انتظار موافقة المالك.", "ok");
    } catch (error) { status(error.message, "err"); } finally { busy(event.currentTarget, false); }
  };
  $("claimOwnerBtn").onclick = async event => {
    busy(event.currentTarget, true);
    try { profile = await backend.claimFirstOwner(); render(); status("اتفعّل حساب المالك.", "ok"); }
    catch (error) { status(error.message, "err"); } finally { busy(event.currentTarget, false); }
  };
  $("changePasswordBtn").onclick = async event => {
    busy(event.currentTarget, true);
    try { await backend.changePassword($("auth_password").value); $("auth_password").value = ""; status("اتغيرت كلمة السر.", "ok"); }
    catch (error) { status(error.message, "err"); } finally { busy(event.currentTarget, false); }
  };
  $("lockBtn").onclick = async () => { await backend.logout(); profile = null; $("formPanel").classList.remove("open"); $("usersPanel").classList.remove("open"); render(); status("تم تسجيل الخروج.", "ok"); };
  $("addBtn").onclick = () => openForm(null);
  $("usersBtn").onclick = async () => { $("usersPanel").classList.add("open"); await loadUsers(); };
  $("closeUsersBtn").onclick = () => $("usersPanel").classList.remove("open");
  $("refreshBtn").onclick = async () => { await loadProfile(); await loadUnits(true); };
  $("cancelBtn").onclick = () => $("formPanel").classList.remove("open");
  $("removePhotoBtn").onclick = () => { currentPhotoUrl = ""; pendingPhoto = null; photoRemoved = true; $("f_photo").value = ""; showPhotoPreview(); };
  $("f_photo").addEventListener("change", event => {
    const file = event.target.files[0]; if (!file) return;
    if (!file.type.startsWith("image/")) return status("اختار صورة.", "err");
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1200, scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        currentPhotoUrl = canvas.toDataURL("image/jpeg", 0.78); photoRemoved = false;
        if (localTest) pendingPhoto = currentPhotoUrl;
        else canvas.toBlob(blob => { pendingPhoto = blob; }, "image/jpeg", 0.78);
        showPhotoPreview();
      };
      img.onerror = () => status("الصورة مش شغالة.", "err");
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  $("saveBtn").onclick = async event => {
    const button = event.currentTarget; busy(button, true);
    const oldUnit = editing === null ? null : units.find(u => u.code === editing);
    let uploaded = null;
    try {
      let unit = MasarUnits.validateUnit({
        code: $("f_code").value, type: $("f_type").value, deal: $("f_deal").value, status: $("f_status").value,
        area: $("f_area").value, size: $("f_size").value, price: $("f_price").value,
        deposit: $("f_deposit").value, details: $("f_details").value,
        photo_url: photoRemoved ? "" : currentPhotoUrl, photo_path: photoRemoved ? "" : currentPhotoPath
      });
      if (units.some(u => u.code === unit.code && u.code !== editing)) throw new Error("الكود موجود قبل كده");
      if (pendingPhoto) { uploaded = await backend.savePhoto(unit.code, pendingPhoto); unit = { ...unit, ...uploaded }; }
      if (editing === null) await backend.createUnit(unit); else await backend.updateUnit(editing, unit);
      if (oldUnit && oldUnit.photo_path && oldUnit.photo_path !== unit.photo_path) {
        try { await backend.deletePhoto(oldUnit.photo_path); } catch (_) {}
      }
      $("formPanel").classList.remove("open"); await loadUnits();
      status(editing === null ? "اتنشرت الوحدة وظهرت للكل." : "اتحفظ التعديل وظهر للكل.", "ok");
    } catch (error) {
      if (uploaded && uploaded.photo_path) { try { await backend.deletePhoto(uploaded.photo_path); } catch (_) {} }
      status(error.message, "err");
    } finally { busy(button, false); }
  };
  $("exportBtn").onclick = () => {
    const safe = units.map(MasarUnits.normalizeUnit);
    const blob = new Blob([JSON.stringify(safe, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "masar-units.json"; a.click();
    URL.revokeObjectURL(a.href);
  };
  window.addEventListener("focus", async () => { if (configured && !$("formPanel").classList.contains("open")) { await loadProfile(); await loadUnits(); } });
  setInterval(async () => { if (configured && !document.hidden && !$("formPanel").classList.contains("open")) { await loadProfile(); await loadUnits(); } }, 30000);
  (async () => { await loadProfile(); await loadUnits(); })();
}
