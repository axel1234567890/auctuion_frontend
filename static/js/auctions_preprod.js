/* ════════════════════════════════════════════════════════════════
   SALLE DES ENCHÈRES · PALADIUM — preprod controller
   Complete auction-house UX: auth, lot modal, bids, buy-now,
   favorites, my bids drawer. Currency: $. No link to /auctions.
   ════════════════════════════════════════════════════════════════ */

const API = "/api/auctions";
const AUCTION_GUILD_ID = "1468577981868937258";
const POLL = {
  feed:  8000,
  stats: 18000,
  sold:  30000,
  modal: 6000,
};

/* ───────────── formatters ───────────── */

const CURR_PB = "PB";
const normCurrency = (c) => (c === "PB" || c === "pb" || c === "P$" ? CURR_PB : "$");

const fmtMoney = (n, currency = "$") => {
  if (n == null || isNaN(n)) return "—";
  const cur = normCurrency(currency);
  n = Number(n);
  let c;
  if (n >= 1e9) c = (n / 1e9).toFixed(2) + "\u00A0Md";
  else if (n >= 1e6) c = (n / 1e6).toFixed(2) + "\u00A0M";
  else if (n >= 1e3) c = (n / 1e3).toFixed(1) + "\u00A0k";
  else c = String(Math.round(n));
  return cur === CURR_PB ? `${c}\u00A0PB` : `$\u00A0${c}`;
};

const fmtMoneyFull = (n, currency = "$") => {
  if (n == null || isNaN(n)) return "—";
  const cur = normCurrency(currency);
  const full = new Intl.NumberFormat("fr-FR").format(Math.round(n));
  return cur === CURR_PB ? `${full}\u00A0PB` : `$\u00A0${full}`;
};

const fmtInt = (n) => {
  if (n == null || isNaN(n)) return "—";
  return new Intl.NumberFormat("fr-FR").format(Math.round(n));
};

const fmtRemain = (sec) => {
  if (sec == null || sec < 0) return "terminé";
  const s = Math.round(sec);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (d > 0) return `${d}j ${h}h`;
  if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${ss.toString().padStart(2, "0")}s`;
  return `${ss}s`;
};

const fmtClock = (d) => {
  const p = (n) => n.toString().padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const fmtRelTime = (sec) => {
  const now = Date.now() / 1000;
  const delta = now - sec;
  if (delta < 60) return "à l'instant";
  if (delta < 3600) return `il y a ${Math.round(delta / 60)} min`;
  if (delta < 86400) return `il y a ${Math.round(delta / 3600)} h`;
  return `il y a ${Math.round(delta / 86400)} j`;
};

const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

// Global name cache: user_id (string) -> readable pseudo
const nameCache = new Map();

// Record a user seen at runtime so we can resolve names later
const seenUser = (id, name) => {
  if (!id) return;
  const sid = String(id);
  if (!name || String(name).trim() === "" || /^\d{8,}$/.test(String(name).trim())) return;
  nameCache.set(sid, String(name));
};

// Get a display name for an id, preferring cache, then fallback readable
const displayNameFor = (id, name) => {
  const sid = id ? String(id) : "";
  const raw = (name == null ? "" : String(name)).trim();
  // If name is missing OR is a numeric id-fallback, use cache or short tag
  const looksLikeId = !raw || (/^\d{8,}$/.test(raw));
  if (looksLikeId) {
    if (sid && nameCache.has(sid)) return nameCache.get(sid);
    if (sid) return `anonyme · #${sid.slice(-4)}`;
    return "anonyme";
  }
  // Good name — cache it
  if (sid) nameCache.set(sid, raw);
  return raw;
};

// Render a clickable pseudo link that opens the profile view on click
const userLink = (userId, name, opts = {}) => {
  const pretty = displayNameFor(userId, name);
  const safeName = escapeHtml(pretty);
  if (!userId || userId === "???") return `<span>${safeName}</span>`;
  const cls = opts.bare ? "px-u px-u--bare" : "px-u";
  return `<a class="${cls}" data-profile-uid="${escapeHtml(String(userId))}" data-profile-name="${safeName}">${safeName}</a>`;
};

// Refresh every already-rendered pseudo whose name got resolved later
const refreshRenderedPseudos = () => {
  document.querySelectorAll("[data-profile-uid]").forEach((el) => {
    const uid = el.dataset.profileUid;
    if (!uid || !nameCache.has(uid)) return;
    const good = nameCache.get(uid);
    if (el.textContent !== good) {
      el.textContent = good;
      el.dataset.profileName = good;
    }
  });
};

/* ───────────── DOM helpers ───────────── */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const getCsrf = () => {
  const m = document.cookie.match(/(?:^|; )csrf_token=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
};

/* ───────────── HTTP helpers ───────────── */

async function getJSON(url) {
  const r = await fetch(url, { cache: "no-store", credentials: "same-origin" });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return await r.json();
}

async function postJSON(url, body = {}) {
  const r = await fetch(url, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": getCsrf(),
    },
    body: JSON.stringify(body),
  });
  let data = {};
  try { data = await r.json(); } catch (_) {}
  if (r.status === 401) {
    const err = new Error("login_required");
    err.code = "login_required";
    throw err;
  }
  if (!r.ok) {
    const err = new Error(data.error || `erreur ${r.status}`);
    err.code = data.error || "http_error";
    err.status = r.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ───────────── minimum bid logic ───────────── */

function minBidFor(current) {
  current = Number(current || 0);
  if (current < 10000) return current + 100;
  if (current < 100000) return current + 1000;
  if (current < 1000000) return current + 10000;
  if (current < 10000000) return current + 100000;
  return Math.ceil((current * 1.01) / 10000) * 10000;
}

/* ───────────── toasts ───────────── */

const toast = (() => {
  const root = () => $("[data-toasts]");
  return (kind, title, msg = "", ttl = 4200) => {
    const host = root();
    if (!host) return;
    const el = document.createElement("div");
    el.className = `px-toast px-toast--${kind}`;
    const icon = kind === "error" ? "✕" : kind === "success" ? "✓" : "·";
    el.innerHTML = `
      <div class="px-toast__icon">${icon}</div>
      <div class="px-toast__body">
        <span class="px-toast__title">${escapeHtml(title)}</span>
        ${msg ? `<span class="px-toast__msg">${escapeHtml(msg)}</span>` : ""}
      </div>
    `;
    host.appendChild(el);
    setTimeout(() => {
      el.classList.add("is-out");
      setTimeout(() => el.remove(), 400);
    }, ttl);
  };
})();

/* ───────────── House controller ───────────── */

class House {
  constructor() {
    this.session = { logged_in: false };
    this.feedRaw = [];
    this.sold = [];
    this.featured = [];       // up to 3 featured lots, sorted by slot_position
    this.heroIndex = 0;       // currently displayed featured slot
    this.heroRotateHandle = null;
    this.heroRotateMs = 9500;
    this.heroId = null;
    this.heroInitial = null;
    this.activeFilter = "soon";
    this.seenBids = new Set();
    this.feedItems = [];
    this.favorites = new Set();
    this.modal = {
      open: false,
      auctionId: null,
      data: null,
      pollHandle: null,
      timerHandle: null,
      initialRemain: 0,
      lastPrice: null,
    };
  }

  async start() {
    this.bindUI();
    this.bindNav();
    this.startClock();
    this.setEdition();

    await this.refreshSession();

    await Promise.all([
      this.refreshFeatured(),
      this.refreshAuctions(),
      this.refreshStats(),
      this.refreshSold(),
    ]);

    this.tickHeroCountdown();
    setInterval(() => this.tickHeroCountdown(), 1000);
    setInterval(() => this.refreshFeatured().catch(() => {}), POLL.feed);
    setInterval(() => this.refreshAuctions().catch(() => {}), POLL.feed);
    setInterval(() => this.refreshStats().catch(() => {}),    POLL.stats);
    setInterval(() => this.refreshSold().catch(() => {}),     POLL.sold);

    this.startHeroRotation();

    // Initial view from URL hash
    const hash = (location.hash || "").replace(/^#/, "");
    if (hash && this.VIEWS.includes(hash)) {
      this.setView(hash);
    }
  }

  /* ---------- View router ---------- */
  get VIEWS() {
    return ["salle", "prices", "pending", "archive", "flash", "loteries", "demandes", "tickets", "reglement", "profil", "admin"];
  }

  bindNav() {
    $$("[data-view-btn]").forEach((btn) => {
      btn.addEventListener("click", () => this.setView(btn.dataset.viewBtn));
    });
    const burger = $("[data-nav-toggle]");
    const navEl = document.querySelector(".px-nav");
    if (burger && navEl) {
      burger.addEventListener("click", (e) => {
        e.stopPropagation();
        const open = !navEl.classList.contains("px-nav--open");
        navEl.classList.toggle("px-nav--open", open);
        burger.setAttribute("aria-expanded", open ? "true" : "false");
      });
      document.addEventListener("click", (e) => {
        if (!navEl.classList.contains("px-nav--open")) return;
        if (e.target.closest(".px-nav")) return;
        navEl.classList.remove("px-nav--open");
        burger.setAttribute("aria-expanded", "false");
      });
    }
    window.addEventListener("hashchange", () => {
      const h = (location.hash || "").replace(/^#/, "");
      if (h && this.VIEWS.includes(h)) this.setView(h, false);
    });
    window.addEventListener("popstate", (e) => {
      const name = (e.state && e.state.view) || (location.hash || "").replace(/^#/, "") || "salle";
      if (this.VIEWS.includes(name)) this.setView(name, false);
    });

    // Delegated click handler: clickable pseudos + feed auction openers
    document.addEventListener("click", (e) => {
      const u = e.target.closest("[data-profile-uid]");
      if (u) {
        e.preventDefault();
        e.stopPropagation();
        this.openProfile(u.dataset.profileUid);
        return;
      }
      const openAuct = e.target.closest("[data-open-auction]");
      if (openAuct && openAuct.dataset.openAuction) {
        e.preventDefault();
        this.openModal(openAuct.dataset.openAuction);
        return;
      }
    });
  }

  setView(name, updateHash = true) {
    if (!this.VIEWS.includes(name)) name = "salle";
    // Block access to restricted views based on session
    const targetBtn = document.querySelector(`[data-view-btn="${name}"]`);
    if (targetBtn) {
      const auth = targetBtn.dataset.navAuth;
      const isLogged = !!(this.session && this.session.logged_in);
      const isManager = !!(this.session && (this.session.is_manager || this.session.is_owner));
      if ((auth === "logged" && !isLogged) || (auth === "manager" && !isManager)) {
        name = "salle";
      }
    }
    $$(".px-view").forEach((v) => {
      v.hidden = v.dataset.view !== name;
    });
    $$("[data-view-btn]").forEach((b) => {
      b.classList.toggle("px-nav__btn--active", b.dataset.viewBtn === name);
    });
    const navEl = document.querySelector(".px-nav");
    if (navEl) navEl.classList.remove("px-nav--open");
    const burger = $("[data-nav-toggle]");
    if (burger) burger.setAttribute("aria-expanded", "false");
    if (updateHash) {
      const url = name === "salle" ? location.pathname : `${location.pathname}#${name}`;
      history.pushState({ view: name }, "", url);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    this.loadView(name);
  }

  loadView(name) {
    const loader = {
      prices:    () => this.loadPrices(),
      pending:   () => this.loadPending(),
      archive:   () => this.loadArchive(),
      flash:     () => this.loadFlash(),
      loteries:  () => this.loadGiveaways(),
      demandes:  () => this.loadRequests(),
      tickets:   () => this.loadTickets(),
      profil:    () => this.loadProfile(),
      admin:     () => this.loadAdmin(),
      reglement: () => this.loadReglement(),
      salle:     () => {},
    }[name];
    if (loader) loader();
  }

  /* ---------- UI binding ---------- */
  bindUI() {
    // Filters
    $$("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$("[data-filter]").forEach((b) => b.classList.remove("px-tab--active"));
        btn.classList.add("px-tab--active");
        this.activeFilter = btn.dataset.filter;
        this.renderCatalog();
      });
    });

    // Hero actions
    $("[data-hero-bid]")?.addEventListener("click", () => {
      if (this.heroId) this.openModal(this.heroId);
    });
    $("[data-hero-fav]")?.addEventListener("click", () => {
      if (this.heroId) this.toggleFavorite(this.heroId);
    });

    // Drawer
    $$("[data-open-drawer]").forEach((btn) => {
      btn.addEventListener("click", () => this.openDrawer());
    });
    $$("[data-drawer-close]").forEach((el) => {
      el.addEventListener("click", () => this.closeDrawer());
    });

    // Modal close
    $$("[data-modal-close]").forEach((el) => {
      el.addEventListener("click", () => this.closeModal());
    });

    // Modal form submit (bid)
    $("[data-modal-form]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      this.submitBid();
    });

    // Modal buy-now
    $("[data-modal-buynow]")?.addEventListener("click", () => this.submitBuyNow());

    // Modal favorite
    $("[data-modal-fav]")?.addEventListener("click", () => {
      if (this.modal.auctionId) this.toggleFavorite(this.modal.auctionId, true);
    });

    // Quick bid buttons
    $$("[data-quick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.quick;
        this.applyQuickBid(kind);
      });
    });

    // Bid input validation
    $("[data-modal-bid-input]")?.addEventListener("input", () => this.validateBidInput());

    // Keyboard
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (this.modal.open) this.closeModal();
        else if ($('[data-drawer]:not([hidden])')) this.closeDrawer();
      }
    });
  }

  setEdition() {
    const el = $("[data-edition]");
    if (!el) return;
    const months = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];
    const d = new Date();
    el.textContent = `édition du ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  }

  startClock() {
    const el = $("[data-clock]");
    if (!el) return;
    const tick = () => el.textContent = fmtClock(new Date());
    tick();
    setInterval(tick, 1000);
  }

  /* ---------- Session / auth ---------- */
  async refreshSession() {
    try {
      this.session = await getJSON(`${API}/session`);
    } catch (e) {
      this.session = { logged_in: false };
    }
    this.renderAuthSlot();

    if (this.session.logged_in) {
      this.loadFavorites().catch(() => {});
    }
  }

  renderAuthSlot() {
    // Nav visibility — gate each button by its data-nav-auth level
    const isLogged = !!this.session.logged_in;
    const isManager = !!(this.session.is_manager || this.session.is_owner);
    $$("[data-nav-auth]").forEach((btn) => {
      const auth = btn.dataset.navAuth;
      let canSee = true;
      if (auth === "logged") canSee = isLogged;
      else if (auth === "manager") canSee = isManager;
      btn.hidden = !canSee;
    });
    // Fallback current view if it just got hidden
    const activeBtn = document.querySelector(".px-nav__btn--active");
    if (activeBtn && activeBtn.hidden) this.setView("salle");

    const slot = $("[data-auth-slot]");
    if (!slot) return;
    if (this.session.logged_in) {
      const name = this.session.global_name || this.session.username || "anonyme";
      const avatar = this.session.avatar && this.session.user_id
        ? `https://cdn.discordapp.com/avatars/${this.session.user_id}/${this.session.avatar}.${this.session.avatar.startsWith("a_") ? "gif" : "png"}?size=64`
        : null;
      const initial = (name || "?").slice(0, 1).toUpperCase();
      slot.innerHTML = `
        <div class="px-user" title="${escapeHtml(name)}">
          <div class="px-user__avatar">
            ${avatar ? `<img src="${avatar}" alt="">` : `<span class="px-user__avatar-initial">${escapeHtml(initial)}</span>`}
          </div>
          <span class="px-user__name">${escapeHtml(name)}</span>
          <a class="px-user__logout" href="/logout" title="Se déconnecter">sortir</a>
        </div>
      `;
    } else {
      slot.innerHTML = `
        <a class="px-mast__auth" href="/login?next=/auctions">
          <span>Prendre part</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg>
        </a>
      `;
    }
  }

  async loadFavorites() {
    try {
      const data = await getJSON(`${API}/my-favorites`);
      this.favorites = new Set(data.favorite_ids || []);
      this.syncFavoriteUI();
    } catch (_) {}
  }

  syncFavoriteUI() {
    if (this.modal.open && this.modal.auctionId) {
      const btn = $("[data-modal-fav]");
      const lbl = $("[data-modal-fav-lbl]");
      const on = this.favorites.has(this.modal.auctionId);
      if (btn) btn.setAttribute("aria-pressed", on ? "true" : "false");
      if (lbl) lbl.textContent = on ? "Retirer" : "Favori";
    }
  }

  /* ---------- Featured lots ---------- */
  async refreshFeatured() {
    let data;
    try {
      data = await getJSON(`${API}/featured`);
    } catch (e) { return; }

    const list = (data.featured || [])
      .filter((f) => f.active === 1 && f.payment_confirmed === 1 && f.relegated !== 1 && f.status === "ACTIVE")
      .sort((a, b) => (a.slot_position || 99) - (b.slot_position || 99))
      .slice(0, 3);

    this.featured = list;
    this.featured.forEach((a) => seenUser(a.creator_id, a.creator_name));
    refreshRenderedPseudos();

    // If the current hero is no longer in the featured list, reset to 0
    if (this.heroIndex >= this.featured.length) this.heroIndex = 0;

    this.renderFeaturedTabs();
    this.applyHero();
  }

  renderFeaturedTabs() {
    const root = $("[data-hero-tabs]");
    if (!root) return;
    if (!this.featured.length) {
      root.innerHTML = "";
      return;
    }
    root.innerHTML = "";
    this.featured.forEach((f, i) => {
      const slot = (f.slot_position || (i + 1)).toString().padStart(2, "0");
      const btn = document.createElement("button");
      btn.className = "px-hero__tab" + (i === this.heroIndex ? " px-hero__tab--active" : "");
      btn.type = "button";
      btn.role = "tab";
      btn.setAttribute("aria-selected", i === this.heroIndex ? "true" : "false");
      btn.dataset.heroTab = String(i);
      btn.innerHTML = `
        <span class="px-hero__tab-slot">${slot}</span>
        <span class="px-hero__tab-body">
          <span class="px-hero__tab-title">${escapeHtml(f.title || "Vedette")}</span>
          <span class="px-hero__tab-meta">${escapeHtml(f.creator_name || "anonyme")} · ${f.total_bids || 0} enchères</span>
        </span>
        <span class="px-hero__tab-price">
          ${fmtMoney(f.current_bid || f.starting_price, f.currency || "$")}
          <small>mise actuelle</small>
        </span>
      `;
      btn.addEventListener("click", () => this.setHero(i));
      root.appendChild(btn);
    });
  }

  applyHero() {
    const target = this.featured[this.heroIndex];
    if (target) {
      // Use a featured lot
      if (target.auction_id !== this.heroId) {
        this.heroId = target.auction_id;
        this.heroInitial = target.remaining_seconds || ((target.end_time || 0) - Date.now() / 1000);
        if (this.heroInitial < 1) this.heroInitial = 3600;
      }
      // Ensure _lastSync is set so countdown works
      target._lastSync = target._lastSync || Date.now() / 1000;
      this.renderHero(target);
    } else {
      // Fallback: closing-soon-with-bids from feedRaw
      const withBids = this.feedRaw.filter((a) => (a.total_bids || 0) > 0 && a.remaining_seconds > 0);
      const pool = withBids.length ? withBids : this.feedRaw.filter((a) => a.remaining_seconds > 0);
      pool.sort((a, b) => a.remaining_seconds - b.remaining_seconds);
      const hero = pool[0] || this.feedRaw[0];
      if (hero) {
        if (hero.auction_id !== this.heroId) {
          this.heroId = hero.auction_id;
          this.heroInitial = hero.remaining_seconds;
        }
        this.renderHero(hero);
      }
    }
  }

  setHero(idx) {
    if (idx < 0 || idx >= this.featured.length) return;
    this.heroIndex = idx;
    this.renderFeaturedTabs();
    this.applyHero();
    this.restartHeroRotation();
  }

  startHeroRotation() {
    if (this.heroRotateHandle) clearInterval(this.heroRotateHandle);
    this.heroRotateHandle = setInterval(() => {
      if (this.featured.length > 1) {
        this.heroIndex = (this.heroIndex + 1) % this.featured.length;
        this.renderFeaturedTabs();
        this.applyHero();
      }
    }, this.heroRotateMs);
  }

  restartHeroRotation() {
    this.startHeroRotation();
  }

  /* ---------- Auctions feed (catalog) ---------- */
  async refreshAuctions() {
    let data;
    try {
      data = await getJSON(`${API}?limit=48&guild_id=${AUCTION_GUILD_ID}`);
    } catch (e) { return; }

    this.feedRaw = (data.auctions || []).filter((a) => a.status === "ACTIVE");
    // Feed the name cache from what we just received
    this.feedRaw.forEach((a) => {
      seenUser(a.creator_id, a.creator_name);
      if (a.bidder_name && a.bidder_name !== "???") seenUser(a.current_bidder_id, a.bidder_name);
    });
    refreshRenderedPseudos();

    // Hero logic lives in refreshFeatured/applyHero now. But if we don't have
    // any featured yet, still pick a fallback from feedRaw so the hero isn't empty.
    if (!this.featured.length) this.applyHero();

    this.emitBidEvents(this.feedRaw);
    this.renderCatalog();

    const cnt = $("[data-catalog-count]");
    if (cnt) cnt.textContent = fmtInt(this.feedRaw.length);
  }

  /* ---------- HERO ---------- */
  renderHero(a) {
    const setTxt = (sel, val) => { const el = $(sel); if (el) el.textContent = val; };
    setTxt("[data-hero-title]", a.title || "Sans titre");
    setTxt("[data-hero-desc]", a.description && a.description.length > 3 ? a.description : "Un objet à saisir sur le plateau. Placez votre enchère avant la chute du marteau.");
    setTxt("[data-hero-category]", (a.category_name || "divers").replace(/[^\p{L}\p{N} ·&'-]/gu, "").trim() || "divers");
    setTxt("[data-hero-seller]", a.creator_name || "anonyme");
    setTxt("[data-hero-bids-count]", a.total_bids ?? 0);

    const cur = a.currency || "$";
    const priceEl = $("[data-hero-price]");
    if (priceEl) {
      const next = fmtMoneyFull(a.current_bid || a.starting_price, cur);
      if (priceEl.textContent !== next && priceEl.textContent !== "—") {
        priceEl.classList.remove("is-flash");
        void priceEl.offsetWidth;
        priceEl.classList.add("is-flash");
      }
      priceEl.textContent = next;
    }

    // Seller pseudo (clickable)
    const sellerSlot = $("[data-hero-seller]");
    if (sellerSlot) {
      sellerSlot.innerHTML = a.creator_id
        ? userLink(a.creator_id, a.creator_name || "anonyme", { bare: true })
        : escapeHtml(a.creator_name || "anonyme");
    }

    const bidder = $("[data-hero-bidder]");
    if (bidder) {
      if (a.bidder_name && a.bidder_name !== "???") {
        bidder.innerHTML = a.current_bidder_id
          ? userLink(a.current_bidder_id, a.bidder_name, { bare: true })
          : escapeHtml(a.bidder_name);
        bidder.style.color = "";
      } else {
        bidder.textContent = "en attente d'une première mise";
        bidder.style.color = "var(--ink-3)";
      }
    }

    setTxt("[data-hero-start]", fmtMoney(a.starting_price, cur));
    setTxt("[data-hero-autoext]", a.auto_extend ? "activée" : "—");

    const buyRow = $("[data-hero-buy-row]");
    const buyEl = $("[data-hero-buy]");
    if (a.buy_now_price) {
      if (buyRow) buyRow.style.display = "";
      if (buyEl) buyEl.textContent = fmtMoney(a.buy_now_price, cur);
    } else {
      if (buyRow) buyRow.style.display = "none";
    }

    // Update plate: show item image when available, fallback icon otherwise
    const plateImg = $("[data-hero-plate-img]");
    const plateFallback = $("[data-hero-plate-fallback]");
    const plate = plateImg?.closest(".px-hero__plate");
    if (a.image_filename) {
      const imgSrc = `/api/auctions/${encodeURIComponent(a.auction_id)}/image`;
      if (plateImg && plateImg.dataset.src !== imgSrc) {
        plateImg.dataset.src = imgSrc;
        plateImg.classList.remove("is-loaded");
        plateImg.style.display = "";
        plateImg.onload = () => plateImg.classList.add("is-loaded");
        plateImg.onerror = () => {
          plateImg.style.display = "none";
          if (plateFallback) plateFallback.style.display = "";
          if (plate) plate.classList.remove("px-hero__plate--has-img");
        };
        plateImg.src = imgSrc;
        if (plate) plate.classList.add("px-hero__plate--has-img");
      }
      if (plateFallback) plateFallback.style.display = "none";
    } else {
      if (plateImg) { plateImg.style.display = "none"; plateImg.dataset.src = ""; }
      if (plateFallback) plateFallback.style.display = "";
      if (plate) plate.classList.remove("px-hero__plate--has-img");
    }
  }

  tickHeroCountdown() {
    if (!this.heroId) return;
    // Find in featured first (the hero source of truth), fall back to feedRaw
    const a = this.featured.find((x) => x.auction_id === this.heroId)
           || this.feedRaw.find((x) => x.auction_id === this.heroId);
    if (!a) return;
    if (!a._lastSync) a._lastSync = Date.now() / 1000;
    const elapsed = (Date.now() / 1000) - a._lastSync;
    const baseRemain = a.remaining_seconds != null
      ? a.remaining_seconds
      : ((a.end_time || 0) - a._lastSync);
    const remain = Math.max(0, baseRemain - elapsed);

    const cEl = $("[data-hero-countdown]");
    if (cEl) cEl.textContent = fmtRemain(remain);

    const total = this.heroInitial || Math.max(remain, 1);
    const pct = Math.max(0, Math.min(1, 1 - (remain / total)));
    const fill = $("[data-hero-fill]");
    if (fill) fill.style.transform = `scaleX(${1 - pct})`;

    const status = $("[data-hero-status]");
    if (status) {
      status.classList.remove("is-warn", "is-hot");
      if (remain <= 0) {
        status.textContent = "ADJUGÉ — vente clôturée";
        status.classList.add("is-hot");
      } else if (remain < 60) {
        status.textContent = `DERNIÈRES SECONDES · ${fmtRemain(remain)}`;
        status.classList.add("is-hot");
      } else if (remain < 600) {
        status.textContent = `Le marteau s'approche · ${fmtRemain(remain)}`;
        status.classList.add("is-warn");
      } else if (remain < 3600) {
        status.textContent = `Clôture imminente · ${fmtRemain(remain)}`;
      } else {
        status.textContent = `Plateau en cours · ${fmtRemain(remain)} avant adjudication`;
      }
    }
  }

  /* ---------- CATALOG ---------- */
  renderCatalog() {
    const root = $("[data-catalog]");
    if (!root) return;

    const featuredIds = new Set(this.featured.map((f) => f.auction_id));
    let list = this.feedRaw.filter((a) => !featuredIds.has(a.auction_id) && a.auction_id !== this.heroId);

    if (this.activeFilter === "soon") {
      list.sort((a, b) => (a.remaining_seconds || 0) - (b.remaining_seconds || 0));
    } else if (this.activeFilter === "hot") {
      list.sort((a, b) => (b.total_bids || 0) - (a.total_bids || 0));
    } else if (this.activeFilter === "new") {
      list.sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
    }

    list = list.slice(0, 24);

    if (!list.length) {
      root.innerHTML = `<div class="px-catalog__empty">Aucun objet en vitrine pour l'instant.</div>`;
      return;
    }

    // Group by category while preserving the active sort order inside each group
    const cleanCat = (name) => (name || "Divers").replace(/[^\p{L}\p{N} ·&'-]/gu, "").trim() || "Divers";
    const groups = new Map();
    list.forEach((a) => {
      const key = cleanCat(a.category_name);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a);
    });
    // Sort groups: largest first, "Divers" always last
    const ordered = [...groups.entries()].sort((a, b) => {
      if (a[0] === "Divers") return 1;
      if (b[0] === "Divers") return -1;
      return b[1].length - a[1].length;
    });

    if (!this.catCollapsed) this.catCollapsed = new Set();
    root.innerHTML = "";
    ordered.forEach(([catName, items]) => {
      const isCollapsed = this.catCollapsed.has(catName);

      const head = document.createElement("header");
      head.className = "px-catalog__cat-head";
      head.dataset.catToggle = catName;
      if (isCollapsed) head.classList.add("is-collapsed");
      head.innerHTML = `
        <span class="px-catalog__cat-line"></span>
        <h3 class="px-catalog__cat-name">${escapeHtml(catName)}</h3>
        <span class="px-catalog__cat-count">${items.length} objet${items.length > 1 ? "s" : ""}</span>
        <span class="px-catalog__cat-toggle" aria-hidden="true"></span>
        <span class="px-catalog__cat-line"></span>
      `;
      head.addEventListener("click", () => {
        if (this.catCollapsed.has(catName)) this.catCollapsed.delete(catName);
        else this.catCollapsed.add(catName);
        this.renderCatalog();
      });
      root.appendChild(head);

      if (!isCollapsed) items.forEach((a) => {
        const remain = a.remaining_seconds || 0;
        let remainCls = "";
        if (remain < 600) remainCls = "is-very-soon";
        else if (remain < 3600) remainCls = "is-soon";

        const card = document.createElement("article");
        card.className = "px-card";
        card.dataset.auction = a.auction_id;
        card.innerHTML = `
          <div class="px-card__top">
            <div class="px-card__remaining ${remainCls}">${fmtRemain(remain)}</div>
          </div>
          <div class="px-card__title">${escapeHtml(a.title || "Sans titre")}</div>
          <div class="px-card__meta">
            <span class="px-card__seller">${userLink(a.creator_id, a.creator_name || "anonyme", { bare: true })}</span>
          </div>
          <div class="px-card__foot">
            <div>
              <span class="px-card__foot-lbl">Mise actuelle</span>
              <div class="px-card__price">${fmtMoney(a.current_bid || a.starting_price, a.currency || "$")}</div>
            </div>
            <div class="px-card__bids">
              <span class="px-card__bids-lbl">Enchères</span>
              ${a.total_bids ?? 0}
            </div>
          </div>
        `;
        card.addEventListener("click", () => this.openModal(a.auction_id));
        root.appendChild(card);
      });
    });
  }

  /* ---------- LIVE FEED — real events only ---------- */
  emitBidEvents(feed) {
    // Prime seenBids silently on the very first pass so we don't dump
    // a backlog of "now"-timestamped events for bids that happened ages ago.
    if (!this._primedSeenBids) {
      this._primedSeenBids = true;
      feed.forEach((a) => {
        if (a.bidder_name && a.bidder_name !== "???") {
          this.seenBids.add(`${a.auction_id}|${a.total_bids}|${a.current_bid}`);
        }
      });
      this.renderFeed();
      return;
    }

    // On subsequent passes, only push genuinely new bids.
    feed.forEach((a) => {
      if (!a.bidder_name || a.bidder_name === "???") return;
      const key = `${a.auction_id}|${a.total_bids}|${a.current_bid}`;
      if (this.seenBids.has(key)) return;
      this.seenBids.add(key);
      if (this.seenBids.size > 400) {
        this.seenBids = new Set([...this.seenBids].slice(-250));
      }
      this.pushFeed({
        time: new Date(),
        who: a.bidder_name,
        whoId: a.current_bidder_id,
        what: a.title,
        amount: a.current_bid,
        currency: a.currency || "$",
        auctionId: a.auction_id,
      });
    });
  }

  pushFeed(entry) {
    this.feedItems.unshift(entry);
    if (this.feedItems.length > 40) this.feedItems.length = 40;
    this.renderFeed();
  }

  renderFeed() {
    const root = $("[data-feed]");
    if (!root) return;
    const cnt = $("[data-feed-cnt]");
    if (cnt) cnt.textContent = this.feedItems.length
      ? `${this.feedItems.length} évènement${this.feedItems.length > 1 ? "s" : ""}`
      : "en veille";

    if (!this.feedItems.length) {
      root.innerHTML = `
        <li class="px-feed__empty">
          <span class="px-feed__empty-dot"></span>
          <div>
            <b>En attente du prochain coup de marteau.</b>
            Le flux se remplira dès qu'un enchérisseur lèvera la paume.
          </div>
        </li>`;
      return;
    }

    root.innerHTML = "";
    this.feedItems.slice(0, 20).forEach((e, i) => {
      const li = document.createElement("li");
      li.className = "px-feed__item";
      if (i === 0) li.classList.add("is-new");
      li.innerHTML = `
        <span class="px-feed__time">${fmtClock(e.time)}</span>
        <div class="px-feed__body">
          <span class="px-feed__who">${userLink(e.whoId, e.who, { bare: true })} <em>enchérit sur</em></span>
          <span class="px-feed__what" data-open-auction="${escapeHtml(e.auctionId || "")}">${escapeHtml((e.what || "—").slice(0, 48))}</span>
          <span class="px-feed__amt">${fmtMoney(e.amount, e.currency || "$")}</span>
        </div>
      `;
      root.appendChild(li);
    });
  }

  /* ---------- STATS ---------- */
  async refreshStats() {
    let stats;
    try { stats = await getJSON(`${API}/stats`); } catch (e) { return; }

    const setStat = (k, v, tip) => {
      const el = $(`[data-stat="${k}"]`);
      if (!el) return;
      el.textContent = v;
      if (tip) { el.title = tip; el.style.cursor = "help"; }
    };
    setStat("active", fmtInt(stats.active_auctions));
    setStat("volume", fmtMoney(stats.total_volume),
      stats.total_volume != null ? fmtMoneyFull(stats.total_volume) : null);
    setStat("bids",   fmtInt(stats.total_bids));
    setStat("ended",  fmtInt(stats.ended_auctions));
    setStat("avg",    fmtMoney(stats.average_price),
      stats.average_price != null ? fmtMoneyFull(stats.average_price) : null);

    const pa = $("[data-pulse-active]");
    const pb = $("[data-pulse-bids]");
    if (pa) pa.textContent = fmtInt(stats.active_auctions);
    if (pb) pb.textContent = fmtInt(stats.recent_24h);

    (stats.top_sellers || []).forEach((r) => seenUser(r.creator_id || r.user_id, r.name));
    (stats.top_buyers  || []).forEach((r) => seenUser(r.bidder_id  || r.user_id, r.name || r.bidder_name));

    this.renderBoard("sellers", stats.top_sellers || []);
    this.renderBoard("buyers",  stats.top_buyers  || []);
    refreshRenderedPseudos();
  }

  renderBoard(kind, list) {
    const root = $(`[data-board="${kind}"]`);
    if (!root) return;
    root.innerHTML = "";
    list.slice(0, 5).forEach((row) => {
      const li = document.createElement("li");
      const name = row.name || row.bidder_name || "—";
      const id   = row.creator_id || row.bidder_id || row.user_id;
      const val  = row.total_volume || row.total_spent || 0;
      li.innerHTML = `
        <span class="px-board__name">${userLink(id, name, { bare: true })}</span>
        <span class="px-board__val">${fmtMoney(val)}</span>
      `;
      root.appendChild(li);
    });
    if (!list.length) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="px-board__name" style="color:var(--px-ink-3);font-style:italic">—</span><span></span>`;
      root.appendChild(li);
    }
  }

  /* ---------- SOLD strip ---------- */
  async refreshSold() {
    let data;
    try { data = await getJSON(`${API}?limit=8&status=ENDED&guild_id=${AUCTION_GUILD_ID}`); } catch (e) { return; }

    const sold = (data.auctions || []).filter((a) => a.status === "ENDED" && (a.total_bids || 0) > 0).slice(0, 8);
    sold.forEach((a) => {
      seenUser(a.creator_id, a.creator_name);
      if (a.bidder_name && a.bidder_name !== "???") seenUser(a.current_bidder_id || a.winner_id, a.bidder_name);
    });
    const root = $("[data-sold]");
    if (!root) return;

    if (!sold.length) {
      root.innerHTML = `<div class="px-catalog__empty" style="grid-column:1/-1">Aucune vente adjugée récemment.</div>`;
      return;
    }

    root.innerHTML = "";
    sold.forEach((a) => {
      const el = document.createElement("div");
      el.className = "px-sold__item";
      const cat = (a.category_name || "divers").replace(/[^\p{L}\p{N} ·&'-]/gu, "").trim() || "divers";
      el.innerHTML = `
        <div class="px-sold__title">${escapeHtml(a.title || "Sans titre")}</div>
        <div class="px-sold__meta">
          ${userLink(a.creator_id, a.creator_name || "anonyme", { bare: true })} · ${a.total_bids || 0} enchères · ${escapeHtml(cat).slice(0, 16)}
        </div>
        <div class="px-sold__price">${fmtMoney(a.current_bid || 0, a.currency || "$")}</div>
      `;
      root.appendChild(el);
    });
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Archive
     ══════════════════════════════════════════════════════════ */
  async loadArchive() {
    const root = $("[data-archive]");
    if (!root) return;
    root.innerHTML = `
      <div class="px-card px-card--skel"></div>
      <div class="px-card px-card--skel"></div>
      <div class="px-card px-card--skel"></div>
      <div class="px-card px-card--skel"></div>
      <div class="px-card px-card--skel"></div>
      <div class="px-card px-card--skel"></div>`;
    let data;
    try {
      data = await getJSON(`${API}?limit=48&status=ENDED&guild_id=${AUCTION_GUILD_ID}`);
    } catch (e) {
      root.innerHTML = `<div class="px-catalog__empty">Impossible de charger l'archive.</div>`;
      return;
    }
    const list = (data.auctions || []).filter((a) => a.status === "ENDED");
    this._archiveList = list;

    const cnt = $("[data-archive-count]");
    if (cnt) cnt.textContent = fmtInt(list.length);

    // Bind filter buttons (once)
    $$("[data-archive-filter]").forEach((btn) => {
      if (btn.__bound) return;
      btn.__bound = true;
      btn.addEventListener("click", () => {
        $$("[data-archive-filter]").forEach((b) => b.classList.remove("px-tab--active"));
        btn.classList.add("px-tab--active");
        this._renderArchiveCards(this._archiveList || [], btn.dataset.archiveFilter);
      });
    });

    this._renderArchiveCards(list, "all");
  }

  _renderArchiveCards(list, filter) {
    const root = $("[data-archive]");
    if (!root) return;
    const filtered = filter === "sold"   ? list.filter((a) => !!a.winner_id)
                   : filter === "unsold" ? list.filter((a) => !a.winner_id)
                   : list;
    const cnt = $("[data-archive-count]");
    if (cnt) cnt.textContent = fmtInt(filtered.length);
    if (!filtered.length) {
      root.innerHTML = `<div class="px-catalog__empty">Aucune vente dans cette catégorie.</div>`;
      return;
    }
    root.innerHTML = "";
    filtered.slice(0, 36).forEach((a) => {
      const cat = (a.category_name || "divers").replace(/[^\p{L}\p{N} ·&'-]/gu, "").trim() || "divers";
      const card = document.createElement("article");
      card.className = "px-card";
      card.dataset.auction = a.auction_id;
      card.innerHTML = `
        <div class="px-card__top">
          <div class="px-card__remaining">${a.winner_id ? "Adjugé" : "Invendu"}</div>
        </div>
        <div class="px-card__title">${escapeHtml(a.title || "Sans titre")}</div>
        <div class="px-card__meta">
          <span class="px-card__seller">${userLink(a.creator_id, a.creator_name || "anonyme", { bare: true })}</span>
          <span>·</span>
          <span>${escapeHtml(cat).slice(0, 20)}</span>
          ${a.winner_id ? `<span>·</span><span>→ ${userLink(a.winner_id, a.bidder_name || "—", { bare: true })}</span>` : ""}
        </div>
        <div class="px-card__foot">
          <div>
            <span class="px-card__foot-lbl">${a.winner_id ? "Adjugé" : "Prix final"}</span>
            <div class="px-card__price">${a.winner_id ? fmtMoney(a.current_bid || 0, a.currency || "$") : "—"}</div>
          </div>
          <div class="px-card__bids">
            <span class="px-card__bids-lbl">Enchères</span>
            ${a.total_bids ?? 0}
          </div>
        </div>`;
      card.addEventListener("click", () => this.openModal(a.auction_id));
      root.appendChild(card);
    });
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Pending finalizations
     ══════════════════════════════════════════════════════════ */
  async loadPending() {
    const root = $("[data-pending]");
    if (!root) return;
    root.innerHTML = `<div class="px-card px-card--skel"></div><div class="px-card px-card--skel"></div><div class="px-card px-card--skel"></div>`;
    let rows = [];
    try {
      const d = await getJSON(`${API}/pending`);
      rows = d.pending || [];
    } catch (e) {
      root.innerHTML = `<div class="px-catalog__empty">Impossible de charger les enchères en attente.</div>`;
      return;
    }
    rows.forEach((p) => {
      seenUser(p.seller_id, p.seller_name);
      seenUser(p.buyer_id, p.buyer_name);
    });

    const filterBtn = $('[data-pending-filter].px-tab--active');
    const filter = filterBtn ? filterBtn.dataset.pendingFilter : "all";
    let filtered = rows;
    if (filter === "seller") filtered = rows.filter((r) => !r.seller_confirmed);
    if (filter === "tax")    filtered = rows.filter((r) => r.seller_confirmed && !r.tax_paid);

    $$("[data-pending-filter]").forEach((btn) => {
      if (btn.__bound) return;
      btn.__bound = true;
      btn.addEventListener("click", () => {
        $$("[data-pending-filter]").forEach((b) => b.classList.remove("px-tab--active"));
        btn.classList.add("px-tab--active");
        this.loadPending();
      });
    });

    if (!filtered.length) {
      root.innerHTML = `<div class="px-catalog__empty">Aucune enchère en attente pour ce filtre.</div>`;
      return;
    }

    root.innerHTML = "";
    const isMe = (id) => this.session.logged_in && String(this.session.user_id) === String(id);
    const isMgr = !!(this.session.is_manager || this.session.is_owner);

    filtered.forEach((p) => {
      const when = p.created_at
        ? new Date((typeof p.created_at === "number" ? p.created_at : Date.parse(p.created_at) / 1000) * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })
        : "—";
      const status = !p.seller_confirmed ? "Attente confirmation vendeur" : !p.tax_paid ? "Attente paiement taxe" : "Finalisée";
      const canConfirmSeller = !p.seller_confirmed && (isMe(p.seller_id) || isMgr);
      const canConfirmTax = p.seller_confirmed && !p.tax_paid && isMgr;
      const card = document.createElement("article");
      card.className = "px-pending__card";
      card.innerHTML = `
        <header class="px-pending__head">
          <div class="px-pending__head-txt">
            <div class="px-pending__title">${escapeHtml(p.title || "Objet")}</div>
            <div class="px-pending__meta">${userLink(p.seller_id, p.seller_name, { bare: true })} <em style="color:var(--ink-4);font-style:normal">→</em> ${userLink(p.buyer_id, p.buyer_name, { bare: true })}</div>
          </div>
          <div class="px-pending__price">${fmtMoney(p.current_bid || p.starting_price || 0)}</div>
        </header>
        <div class="px-pending__status">
          <span class="px-pending__status-lbl">État</span>
          <span class="px-pending__status-val">${escapeHtml(status)}</span>
          <span class="px-pending__status-lbl">Taxe</span>
          <span class="px-pending__status-val">${p.tax_amount != null ? fmtMoney(p.tax_amount) : "—"}</span>
          <span class="px-pending__status-lbl">Clôture</span>
          <span class="px-pending__status-val">${escapeHtml(when)}</span>
        </div>
        <footer class="px-pending__actions">
          ${canConfirmSeller ? `<button class="px-btn px-btn--primary" data-confirm-seller="${escapeHtml(p.auction_id)}">Confirmer la vente</button>` : ""}
          ${canConfirmTax ? `<button class="px-btn px-btn--gold-outline" data-confirm-tax="${escapeHtml(p.auction_id)}">Valider la taxe</button>` : ""}
          <button class="px-btn px-btn--ghost" data-open-auction="${escapeHtml(p.auction_id)}">Voir l'objet</button>
        </footer>`;
      root.appendChild(card);
    });

    root.querySelectorAll("[data-confirm-seller]").forEach((b) =>
      b.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          await postJSON(`${API}/${encodeURIComponent(b.dataset.confirmSeller)}/confirm-seller`, {});
          toast("success", "Vente confirmée");
          this.loadPending();
        } catch (err) { toast("error", "Confirmation refusée", err.message); }
      })
    );
    root.querySelectorAll("[data-confirm-tax]").forEach((b) =>
      b.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          await postJSON(`${API}/${encodeURIComponent(b.dataset.confirmTax)}/confirm-tax`, {});
          toast("success", "Taxe validée");
          this.loadPending();
        } catch (err) { toast("error", "Validation refusée", err.message); }
      })
    );
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Flash
     ══════════════════════════════════════════════════════════ */
  async loadFlash() {
    const live = $("[data-flash]");
    const history = $("[data-flash-history]");

    // Live session
    if (live) {
      try {
        const d = await getJSON(`/api/flash/live`);
        if (d.session) {
          live.innerHTML = `
            <div class="px-flash__session" style="grid-column:1/-1">
              <div class="px-flash__session-title">${escapeHtml(d.session.title || "Session flash")}</div>
              <div class="px-flash__session-meta">Ouverte · ${d.session.item_count || 0} objets · démarré par ${escapeHtml(d.session.creator_name || "—")}</div>
            </div>`;
        } else {
          live.innerHTML = `
            <div class="px-flash__empty">
              <span class="px-flash__empty-mark">◈</span>
              <h3>Aucune session flash en cours.</h3>
              <p>Les ventes flash sont annoncées sur Discord avant leur ouverture. Cette zone s'activera dès qu'une session démarre.</p>
            </div>`;
        }
      } catch (e) {
        live.innerHTML = `<div class="px-flash__empty"><h3>Impossible de joindre la maison flash.</h3><p>Réessayez dans quelques instants.</p></div>`;
      }
    }

    // History
    if (history) {
      try {
        const d = await getJSON(`/api/flash/sessions`);
        const sessions = (d.sessions || []).slice(0, 12);
        if (!sessions.length) {
          history.innerHTML = `<div class="px-catalog__empty" style="grid-column:1/-1">Aucune session passée.</div>`;
          return;
        }
        history.innerHTML = "";
        sessions.forEach((s) => {
          const started = s.started_at ? new Date(s.started_at * 1000).toLocaleDateString("fr-FR") : "—";
          const el = document.createElement("div");
          el.className = "px-flash__session";
          el.innerHTML = `
            <div class="px-flash__session-title">${escapeHtml(s.title || "Session")}</div>
            <div class="px-flash__session-meta">${started} · ${s.status || "—"}</div>
            <div class="px-flash__session-stats">
              <span>Objets <b>${s.item_count || 0}</b></span>
              <span>Adjugés <b>${s.sold_count || 0}</b></span>
              <span>Volume <b>${fmtMoney(s.total_revenue || 0)}</b></span>
            </div>`;
          history.appendChild(el);
        });
      } catch (e) {
        history.innerHTML = `<div class="px-catalog__empty" style="grid-column:1/-1">Impossible de charger l'historique.</div>`;
      }
    }
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Giveaways
     ══════════════════════════════════════════════════════════ */
  async loadGiveaways() {
    const active = $("[data-gw-active]");
    const ended = $("[data-gw-ended]");
    let d;
    try { d = await getJSON(`${API}/giveaways`); }
    catch (e) {
      if (active) active.innerHTML = `<div class="px-gw__empty">Impossible de charger les loteries.</div>`;
      return;
    }
    const act = d.active || [];
    const end = d.ended || [];

    if (active) {
      if (!act.length) {
        active.innerHTML = `<div class="px-gw__empty">Aucune loterie ouverte pour l'instant.</div>`;
      } else {
        active.innerHTML = "";
        act.forEach((g) => active.appendChild(this.renderGiveaway(g, false)));
      }
    }

    if (ended) {
      if (!end.length) {
        ended.innerHTML = `<div class="px-gw__empty">L'historique est vide.</div>`;
      } else {
        ended.innerHTML = "";
        end.slice(0, 12).forEach((g) => ended.appendChild(this.renderGiveaway(g, true)));
      }
    }
  }

  renderGiveaway(g, isEnded) {
    const el = document.createElement("div");
    el.className = "px-gw__card" + (isEnded ? " px-gw__card--ended" : "");
    el.innerHTML = `
      <div class="px-gw__card-title">${escapeHtml(g.title || "Loterie")}</div>
      <div class="px-gw__card-prize">${escapeHtml(g.prize || "—")}</div>
      <div class="px-gw__card-host">organisée par ${escapeHtml(g.host_name || "—")}</div>
      <div class="px-gw__card-foot">
        <span>Participants · <b>${fmtInt(g.participant_count || 0)}</b></span>
        ${isEnded && g.winner_name
          ? `<span class="px-gw__card-winner">★ ${escapeHtml(g.winner_name)}</span>`
          : `<span>${isEnded ? "—" : "en cours"}</span>`}
      </div>`;
    return el;
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Requests (demandes)
     ══════════════════════════════════════════════════════════ */
  async loadRequests() {
    const wall = $("[data-demandes-wall]");
    const form = $("[data-demandes-form]");
    const list = $("[data-demandes-list]");

    if (!this.session.logged_in) {
      if (wall) wall.style.display = "";
      if (form) form.style.display = "none";
      if (list) list.innerHTML = `<div class="px-req__empty">Connectez-vous pour voir les demandes ouvertes.</div>`;
      return;
    }
    if (wall) wall.style.display = "none";
    if (form) form.style.display = "";

    // Load list
    if (list) {
      list.innerHTML = `<div class="px-req__empty">Chargement…</div>`;
      try {
        const d = await getJSON(`${API}/requests?limit=20`);
        const rows = d.requests || [];
        if (!rows.length) {
          list.innerHTML = `<div class="px-req__empty">Aucune demande en attente pour l'instant.</div>`;
        } else {
          list.innerHTML = "";
          rows.slice(0, 20).forEach((r) => {
            const el = document.createElement("div");
            el.className = "px-req__item";
            const status = (r.status || "pending").toLowerCase();
            const statusLbl = status === "approved" ? "approuvée" : status === "denied" ? "refusée" : "en attente";
            el.innerHTML = `
              <div>
                <div class="px-req__item-title">${escapeHtml(r.title || "Demande")}</div>
                <span class="px-req__item-meta">${escapeHtml(r.author_name || "—")} · ${r.duration_hours || 24} h</span>
              </div>
              <span class="px-req__item-price">${fmtMoney(r.starting_price || 0)}</span>
              <span class="px-req__item-status px-req__item-status--${status}">${statusLbl}</span>`;
            list.appendChild(el);
          });
        }
      } catch (e) {
        list.innerHTML = `<div class="px-req__empty">Impossible de charger les demandes.</div>`;
      }
    }

    // Bind form once
    if (form && !form.__bound) {
      form.__bound = true;
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await this.submitRequest(form);
      });
    }
  }

  async submitRequest(form) {
    const err = $("[data-form-error]");
    if (err) { err.style.display = "none"; err.textContent = ""; }
    const data = new FormData(form);
    const body = {
      title: (data.get("title") || "").toString().trim(),
      starting_price: parseInt((data.get("starting_price") || "0").toString().replace(/[^\d]/g, ""), 10),
      duration_hours: parseInt((data.get("duration_hours") || "24").toString().replace(/[^\d]/g, ""), 10),
      buy_now_price: (data.get("buy_now_price") || "").toString().replace(/[^\d]/g, ""),
      currency: "$",
    };
    if (!body.buy_now_price) delete body.buy_now_price;
    else body.buy_now_price = parseInt(body.buy_now_price, 10);
    if (!body.title || !body.starting_price || !body.duration_hours) {
      if (err) { err.style.display = ""; err.textContent = "Tous les champs requis doivent être remplis."; }
      return;
    }
    try {
      await postJSON(`${API}/requests`, body);
      toast("success", "Demande déposée", "Elle sera examinée par un modérateur dans les 24 h.");
      form.reset();
      await this.loadRequests();
    } catch (e) {
      if (err) { err.style.display = ""; err.textContent = e.message || "Impossible de déposer la demande."; }
      toast("error", "Demande refusée", e.message || "Erreur inconnue.");
    }
  }

  /* Single auction guild for both prod and preprod sites. */
  getGuildId() {
    return AUCTION_GUILD_ID;
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Tickets
     ══════════════════════════════════════════════════════════ */
  async loadTickets() {
    const wall = $("[data-tickets-wall]");
    const form = $("[data-tickets-form]");
    const list = $("[data-tickets-list]");

    if (!this.session.logged_in) {
      if (wall) wall.style.display = "";
      if (form) form.style.display = "none";
      if (list) list.innerHTML = `<div class="px-req__empty">Connectez-vous pour ouvrir un ticket.</div>`;
      return;
    }
    if (wall) wall.style.display = "none";
    if (form) form.style.display = "";

    if (list) {
      list.innerHTML = `<div class="px-req__empty">Chargement…</div>`;
      try {
        const gid = this.getGuildId();
        const d = await getJSON(`${API}/tickets?limit=20&guild_id=${gid}`);
        const rows = d.tickets || [];
        if (!rows.length) {
          list.innerHTML = `<div class="px-req__empty">Aucun ticket ouvert. Bonne nouvelle.</div>`;
        } else {
          list.innerHTML = "";
          rows.forEach((t) => {
            const el = document.createElement("div");
            el.className = "px-tkt__item";
            const status = (t.status || "open").toLowerCase();
            const when = t.created_at ? new Date(t.created_at * 1000).toLocaleDateString("fr-FR") : "—";
            const typeMap = { technical: "Tech", sale: "Vente", giveaway: "Loterie" };
            el.innerHTML = `
              <span class="px-tkt__item-type">${escapeHtml(typeMap[t.type] || t.type || "—")}</span>
              <div>
                <div class="px-tkt__item-subject">${escapeHtml(t.subject || "Ticket")}</div>
                <span class="px-tkt__item-meta">№ ${escapeHtml((t.ticket_id || "").slice(0, 8))} · ${when}</span>
              </div>
              <span class="px-tkt__item-status px-tkt__item-status--${status}">${status === "open" ? "ouvert" : "clôturé"}</span>`;
            el.addEventListener("click", () => this.openTicketDetail(t.ticket_id, t));
            list.appendChild(el);
          });
        }
      } catch (e) {
        list.innerHTML = `<div class="px-req__empty">Impossible de charger vos tickets.</div>`;
      }
    }

    if (form && !form.__bound) {
      form.__bound = true;
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await this.submitTicket(form);
      });
    }
  }

  async submitTicket(form) {
    const err = $("[data-ticket-error]");
    if (err) { err.style.display = "none"; err.textContent = ""; }
    const data = new FormData(form);
    const body = {
      type: (data.get("type") || "technical").toString(),
      subject: (data.get("subject") || "").toString().trim(),
      description: (data.get("description") || "").toString().trim(),
      guild_id: this.getGuildId(),
    };
    if (!body.subject) {
      if (err) { err.style.display = ""; err.textContent = "Veuillez préciser un sujet."; }
      return;
    }
    try {
      await postJSON(`${API}/tickets`, body);
      toast("success", "Ticket ouvert", "Un modérateur vous répondra prochainement.");
      form.reset();
      await this.loadTickets();
    } catch (e) {
      if (err) { err.style.display = ""; err.textContent = e.message || "Impossible d'ouvrir le ticket."; }
      toast("error", "Ticket refusé", e.message || "Erreur inconnue.");
    }
  }

  async openTicketDetail(ticketId, ticketMeta) {
    if (!ticketId) return;
    const list = $("[data-tickets-list]");
    if (!list) return;

    // Remove any previous detail
    $$(".px-tkt__detail").forEach((el) => el.remove());

    const detail = document.createElement("div");
    detail.className = "px-tkt__detail";
    detail.innerHTML = `
      <header class="px-tkt__detail-head">
        <div>
          <div class="px-tkt__detail-title">${escapeHtml(ticketMeta?.subject || "Ticket")}</div>
          <span class="px-tkt__item-meta">№ ${escapeHtml((ticketId || "").slice(0, 12))}</span>
        </div>
        <button class="px-tkt__detail-close" type="button" data-close-ticket-detail>Fermer</button>
      </header>
      <ul class="px-tkt__detail-messages" data-ticket-messages>
        <li class="px-chat__empty">Chargement des messages…</li>
      </ul>
      <form class="px-tkt__detail-form" data-ticket-message-form>
        <div class="px-tkt__detail-form-row">
          <input type="text" name="content" placeholder="Écrire une réponse…" autocomplete="off">
          <label>
            Image
            <input type="file" name="image" accept="image/*">
          </label>
          <button type="submit" class="px-btn px-btn--primary">Envoyer</button>
        </div>
        <div class="px-tkt__detail-form-preview" data-ticket-preview hidden>
          <img alt="aperçu">
          <span data-ticket-preview-name>—</span>
          <button type="button" data-ticket-preview-remove>✕</button>
        </div>
      </form>`;
    if (typeof list.after === "function") {
      list.after(detail);
    } else if (list.parentNode) {
      list.parentNode.insertBefore(detail, list.nextSibling);
    }
    requestAnimationFrame(() => {
      detail.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    detail.querySelector("[data-close-ticket-detail]").addEventListener("click", () => detail.remove());

    const msgBox = detail.querySelector("[data-ticket-messages]");
    // Helper: format a created_at date (ISO string from server)
    const fmtDate = (v) => {
      if (!v) return "";
      const d = new Date(v);
      if (isNaN(d.getTime())) return "";
      return d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
    };
    // Helper: escape + replace Discord <@userid> mentions with clickable names
    const renderBody = (raw) => {
      const safe = escapeHtml(raw || "");
      return safe.replace(/&lt;@!?(\d+)&gt;/g, (_, uid) => {
        const name = displayNameFor(uid, null);
        return `<a class="px-u px-u--bare" data-profile-uid="${escapeHtml(uid)}">@${escapeHtml(name)}</a>`;
      });
    };
    // Fetch both ticket detail (for opening card) and messages in parallel
    let ticketData = null;
    let msgs = [];
    try {
      const [td, md] = await Promise.all([
        getJSON(`${API}/tickets/${encodeURIComponent(ticketId)}`).catch(() => null),
        getJSON(`${API}/tickets/${encodeURIComponent(ticketId)}/messages?limit=50`),
      ]);
      ticketData = td && td.ticket ? td.ticket : null;
      msgs = md && md.messages ? md.messages : [];
    } catch (e) {
      msgBox.innerHTML = `<li class="px-chat__empty">Impossible de charger les messages.</li>`;
      return;
    }
    msgBox.innerHTML = "";
    // Opening card: original problem description submitted with the ticket
    if (ticketData && (ticketData.description || ticketData.subject)) {
      const openInit = (ticketData.author_name || "?").slice(0, 1).toUpperCase();
      const openDate = fmtDate(ticketData.created_at);
      const descHtml = ticketData.description
        ? renderBody(ticketData.description)
        : `<em style="opacity:.6">Aucune description fournie</em>`;
      const openingLi = document.createElement("li");
      openingLi.className = "px-chat__msg px-chat__msg--opening";
      openingLi.innerHTML = `
        <div class="px-chat__msg-avatar"><span>${escapeHtml(openInit)}</span></div>
        <div class="px-chat__msg-body">
          <div class="px-chat__msg-head">
            <span class="px-chat__msg-who">${userLink(ticketData.author_id, ticketData.author_name || "anonyme", { bare: true })}</span>
            <span class="px-chat__msg-pin">&#9733; Problème initial</span>
            <span class="px-chat__msg-time">${escapeHtml(openDate)}</span>
          </div>
          ${ticketData.subject ? `<div class="px-chat__msg-subject">${escapeHtml(ticketData.subject)}</div>` : ""}
          <div class="px-chat__msg-text">${descHtml}</div>
        </div>`;
      msgBox.appendChild(openingLi);
    }
    if (!msgs.length && !ticketData) {
      msgBox.innerHTML = `<li class="px-chat__empty">Aucun message pour l'instant.</li>`;
    } else {
      msgs.forEach((m) => {
        const initial = (m.username || "?").slice(0, 1).toUpperCase();
        const when = fmtDate(m.created_at);
        const img = m.image_filename
          ? `<img src="/api/auctions/chat/image/${escapeHtml(m.image_filename)}" alt="" style="max-width:260px;margin-top:6px;border:1px solid var(--line-2)">`
          : "";
        const li = document.createElement("li");
        li.className = "px-chat__msg";
        li.innerHTML = `
          <div class="px-chat__msg-avatar"><span>${escapeHtml(initial)}</span></div>
          <div class="px-chat__msg-body">
            <div class="px-chat__msg-head">
              <span class="px-chat__msg-who">${userLink(m.user_id, m.username || "anonyme", { bare: true })}</span>
              <span class="px-chat__msg-time">${escapeHtml(when)}</span>
            </div>
            <div class="px-chat__msg-text">${renderBody(m.content)}</div>
            ${img}
          </div>`;
        msgBox.appendChild(li);
      });
      msgBox.scrollTop = msgBox.scrollHeight;
    }

    // Bind form
    const form = detail.querySelector("[data-ticket-message-form]");
    const input = form.querySelector("input[name='content']");
    const fileInput = form.querySelector("input[name='image']");
    const preview = detail.querySelector("[data-ticket-preview]");
    const previewName = detail.querySelector("[data-ticket-preview-name]");
    const previewImg = preview.querySelector("img");
    const previewRm = detail.querySelector("[data-ticket-preview-remove]");

    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) {
        preview.hidden = false;
        previewName.textContent = file.name;
        previewImg.src = URL.createObjectURL(file);
      } else {
        preview.hidden = true;
      }
    });
    previewRm.addEventListener("click", () => {
      fileInput.value = "";
      preview.hidden = true;
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = input.value.trim();
      const file = fileInput.files?.[0];
      if (!text && !file) return;

      const fd = new FormData();
      if (text) fd.append("content", text);
      if (file) fd.append("image", file);

      try {
        const r = await fetch(`${API}/tickets/${encodeURIComponent(ticketId)}/messages`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-CSRF-Token": getCsrf() },
          body: fd,
        });
        if (!r.ok) throw new Error(`${r.status}`);
        input.value = "";
        fileInput.value = "";
        preview.hidden = true;
        await this.openTicketDetail(ticketId, ticketMeta);
      } catch (err) {
        toast("error", "Message non envoyé", err.message || "Erreur.");
      }
    });
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Profile (search any user + view)
     ══════════════════════════════════════════════════════════ */
  async loadProfile() {
    const root = $("[data-profile]");
    if (!root) return;

    // Bind search once
    this.bindProfileSearch();

    // Restore placeholder if no active profile selected
    if (!this.activeProfileUid) {
      if (!root.querySelector("[data-profile-view]")) {
        root.innerHTML = `
          <div class="px-profile__placeholder">
            <b>Aucun profil affiché</b>
            Recherchez un joueur dans la barre ci-dessus, cliquez sur un pseudo dans le catalogue ou affichez votre propre profil.
          </div>`;
      }
      return;
    }

    this.renderProfileView(this.activeProfileUid);
  }

  bindProfileSearch() {
    const input = $("[data-profile-search]");
    const sug   = $("[data-profile-suggestions]");
    if (!input || input.__bound) {
      // Rebind "mon profil" button each time (it's short)
    } else {
      input.__bound = true;
      let timer;
      input.addEventListener("input", () => {
        const q = input.value.trim().toLowerCase();
        clearTimeout(timer);
        timer = setTimeout(() => this.runProfileSuggestions(q), 160);
      });
      input.addEventListener("focus", () => {
        if (input.value.trim()) this.runProfileSuggestions(input.value.trim().toLowerCase());
      });
      document.addEventListener("click", (e) => {
        if (!e.target.closest("[data-profile-search]") && !e.target.closest("[data-profile-suggestions]")) {
          if (sug) sug.hidden = true;
        }
      });
    }

    const meBtn = $("[data-profile-me]");
    if (meBtn && !meBtn.__bound) {
      meBtn.__bound = true;
      meBtn.addEventListener("click", () => {
        if (!this.session.logged_in) {
          toast("error", "Connexion requise", "Connectez-vous pour voir votre profil.");
          return;
        }
        this.openProfile(this.session.user_id);
      });
    }
  }

  async runProfileSuggestions(q) {
    const sug = $("[data-profile-suggestions]");
    if (!sug) return;
    if (!q || q.length < 2) { sug.hidden = true; sug.innerHTML = ""; return; }

    // If the query is a raw user id, jump straight to it
    if (/^\d{15,}$/.test(q)) {
      sug.innerHTML = `
        <div class="px-profile__suggestion" data-open-uid="${escapeHtml(q)}">
          <div class="px-profile__suggestion-avatar"><span>#</span></div>
          <div class="px-profile__suggestion-name">Ouvrir profil par ID</div>
          <div class="px-profile__suggestion-stat">${escapeHtml(q.slice(0, 8))}…</div>
        </div>`;
      sug.hidden = false;
      sug.querySelector("[data-open-uid]").addEventListener("click", () => {
        sug.hidden = true;
        this.openProfile(q);
      });
      return;
    }

    // Server-side search
    let rows = [];
    let authError = false;
    try {
      const d = await getJSON(`${API}/users/search?q=${encodeURIComponent(q)}`);
      rows = d.results || [];
    } catch (e) {
      if (e.code === "login_required") authError = true;
    }

    // Merge with local candidates for offline / unauth fallback
    const merged = new Map();
    rows.forEach((r) => {
      if (!r.user_id) return;
      merged.set(String(r.user_id), { id: r.user_id, name: r.name, avatar: r.avatar, activity: r.auction_activity });
      seenUser(r.user_id, r.name);
    });
    const addLocal = (id, name) => {
      if (!id || !name || name === "???") return;
      const sid = String(id);
      if (merged.has(sid)) return;
      if (!String(name).toLowerCase().includes(q.toLowerCase())) return;
      merged.set(sid, { id: sid, name });
    };
    this.feedRaw.forEach((a) => {
      addLocal(a.creator_id, a.creator_name);
      addLocal(a.current_bidder_id, a.bidder_name);
    });
    this.featured.forEach((a) => addLocal(a.creator_id, a.creator_name));

    const matches = [...merged.values()].slice(0, 10);

    if (!matches.length) {
      const msg = authError
        ? `<a class="px-profile__suggestion" href="/login?next=/auctions" style="color:var(--acc)"><span></span><span>Connectez-vous pour rechercher des profils</span><span></span></a>`
        : `<div class="px-profile__suggestion" style="cursor:default;color:var(--ink-4);font-style:italic">Aucun joueur trouvé.</div>`;
      sug.innerHTML = msg;
      sug.hidden = false;
      return;
    }

    sug.innerHTML = "";
    matches.forEach((m) => {
      const pretty = displayNameFor(m.id, m.name);
      const initial = (pretty || "?").slice(0, 1).toUpperCase();
      const avatarUrl = m.avatar
        ? `https://cdn.discordapp.com/avatars/${m.id}/${m.avatar}.${String(m.avatar).startsWith("a_") ? "gif" : "png"}?size=32`
        : null;
      const el = document.createElement("div");
      el.className = "px-profile__suggestion";
      el.innerHTML = `
        <div class="px-profile__suggestion-avatar">
          ${avatarUrl ? `<img src="${avatarUrl}" alt="">` : `<span>${escapeHtml(initial)}</span>`}
        </div>
        <div class="px-profile__suggestion-name">${escapeHtml(pretty)}</div>
        <div class="px-profile__suggestion-stat">${m.activity ? fmtInt(m.activity) + " activités" : "→"}</div>`;
      el.addEventListener("click", () => {
        sug.hidden = true;
        const input = $("[data-profile-search]");
        if (input) input.value = pretty;
        this.openProfile(m.id);
      });
      sug.appendChild(el);
    });
    sug.hidden = false;
  }

  openProfile(uid) {
    if (!uid) return;
    this.activeProfileUid = String(uid);
    if (!$('[data-view="profil"]') || $('[data-view="profil"]').hidden) {
      this.setView("profil", true);
    } else {
      this.renderProfileView(this.activeProfileUid);
    }
  }

  async renderProfileView(uid) {
    const root = $("[data-profile]");
    if (!root) return;
    root.innerHTML = `<div class="px-profile__placeholder"><b>Chargement…</b>Récupération du profil de ce joueur.</div>`;

    let p;
    try {
      p = await getJSON(`${API}/users/${encodeURIComponent(uid)}/profile`);
    } catch (e) {
      if (e.code === "login_required") {
        root.innerHTML = `
          <div class="px-form-wall">
            <p><b>Connexion requise.</b>Les profils des joueurs sont réservés aux membres authentifiés.</p>
            <a class="px-btn px-btn--primary" href="/login?next=/auctions">Se connecter</a>
          </div>`;
      } else {
        root.innerHTML = `<div class="px-profile__placeholder"><b>Profil introuvable.</b>Cet utilisateur n'a pas encore d'activité publique dans la maison.</div>`;
      }
      return;
    }

    seenUser(uid, p.name || p.username);
    refreshRenderedPseudos();
    const name = displayNameFor(uid, p.name || p.username);
    const avatar = p.avatar
      ? `https://cdn.discordapp.com/avatars/${uid}/${p.avatar}.${String(p.avatar).startsWith("a_") ? "gif" : "png"}?size=128`
      : null;
    const initial = (name || "?").slice(0, 1).toUpperCase();
    const sell = p.selling || {};
    const buy  = p.buying  || {};
    const isSelf = this.session.logged_in && String(this.session.user_id) === String(uid);

    root.innerHTML = `
      <aside class="px-profile__view-head">
        <div class="px-profile__view-avatar">
          ${avatar ? `<img src="${avatar}" alt="">` : `<span class="px-profile__view-initial">${escapeHtml(initial)}</span>`}
        </div>
        <div>
          <div class="px-profile__view-name">${escapeHtml(name)}</div>
          <div class="px-profile__view-handle">ID · ${escapeHtml(String(uid).slice(0, 12))}</div>
          ${p.is_manager ? `<div class="px-profile__view-badge">${escapeHtml(p.manager_role || "modérateur")}</div>` : ""}
        </div>
        <div class="px-profile__view-quickstats">
          <div class="px-profile__view-quickstat">
            <div class="px-profile__view-quickstat-lbl">Ventes</div>
            <div class="px-profile__view-quickstat-val">${fmtInt(sell.sold || 0)}</div>
          </div>
          <div class="px-profile__view-quickstat">
            <div class="px-profile__view-quickstat-lbl">Achats</div>
            <div class="px-profile__view-quickstat-val">${fmtInt(buy.wins || 0)}</div>
          </div>
          <div class="px-profile__view-quickstat">
            <div class="px-profile__view-quickstat-lbl">Volume vendu</div>
            <div class="px-profile__view-quickstat-val px-profile__view-quickstat-val--acc">${fmtMoney(sell.total_volume || 0)}</div>
          </div>
          <div class="px-profile__view-quickstat">
            <div class="px-profile__view-quickstat-lbl">Volume dépensé</div>
            <div class="px-profile__view-quickstat-val">${fmtMoney(buy.total_spent || 0)}</div>
          </div>
        </div>
        ${isSelf ? `<a class="px-profile__logout" href="/logout">Se déconnecter</a>` : ""}
      </aside>
      <div class="px-profile__view-panels">
        <section class="px-profile__view-panel">
          <header class="px-profile__view-panel-head">
            <h3 class="px-profile__view-panel-title">Côté vendeur</h3>
            <span class="px-profile__view-panel-sub">Activité publique</span>
          </header>
          <div class="px-profile__view-grid">
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Ouverts</span><div class="px-profile__view-stat-val">${fmtInt(sell.total || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Actifs</span><div class="px-profile__view-stat-val">${fmtInt(sell.active || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Adjugés</span><div class="px-profile__view-stat-val">${fmtInt(sell.sold || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Invendus</span><div class="px-profile__view-stat-val">${fmtInt(sell.unsold || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Annulés</span><div class="px-profile__view-stat-val">${fmtInt(sell.cancelled || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Mise moyenne</span><div class="px-profile__view-stat-val px-profile__view-stat-val--gold">${fmtMoney(sell.avg_price || 0)}</div></div>
          </div>
        </section>
        <section class="px-profile__view-panel">
          <header class="px-profile__view-panel-head">
            <h3 class="px-profile__view-panel-title">Côté acheteur</h3>
            <span class="px-profile__view-panel-sub">Activité publique</span>
          </header>
          <div class="px-profile__view-grid">
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Victoires</span><div class="px-profile__view-stat-val">${fmtInt(buy.wins || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Total dépensé</span><div class="px-profile__view-stat-val px-profile__view-stat-val--gold">${fmtMoney(buy.total_spent || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Mise moyenne</span><div class="px-profile__view-stat-val">${fmtMoney(buy.avg_price || 0)}</div></div>
            <div class="px-profile__view-stat"><span class="px-profile__view-stat-lbl">Participations</span><div class="px-profile__view-stat-val">${fmtInt(p.bidding_count || p.participations || 0)}</div></div>
          </div>
        </section>
        ${this.renderProfileRatings(p.ratings)}
        ${isSelf ? this.renderProfileMySections() : ""}
      </div>
      <div data-profile-view></div>`;

    if (isSelf) this.fillMyProfileSections();
  }

  renderProfileRatings(rat) {
    if (!rat || !rat.count) return "";
    const full = Math.max(0, Math.min(5, Math.round(Number(rat.avg) || 0)));
    const starsVis = "\u2b50".repeat(full) + "\u2606".repeat(5 - full);
    const reviews = (rat.reviews || []).map((r) => {
      const rn = Math.max(0, Math.min(5, Number(r.rating) || 0));
      const rs = "\u2b50".repeat(rn) + "\u2606".repeat(5 - rn);
      const dt = r.created_at ? new Date(r.created_at).toLocaleDateString("fr-FR") : "";
      const cmt = r.comment
        ? `<div class="px-profile__review-comment">“${escapeHtml(r.comment)}”</div>`
        : "";
      return `
        <li class="px-profile__review">
          <div class="px-profile__review-head">
            <span class="px-profile__review-stars">${rs}</span>
            <span class="px-profile__review-by">par ${escapeHtml(r.rater_name || "—")}</span>
            ${dt ? `<span class="px-profile__review-date">${escapeHtml(dt)}</span>` : ""}
          </div>
          ${cmt}
        </li>`;
    }).join("");
    return `
      <section class="px-profile__view-panel">
        <header class="px-profile__view-panel-head">
          <h3 class="px-profile__view-panel-title">Avis reçus</h3>
          <span class="px-profile__view-panel-sub">${fmtInt(rat.count)} avis · ${escapeHtml(String(rat.avg))}/5</span>
        </header>
        <div class="px-profile__ratings-summary">
          <span class="px-profile__ratings-stars">${starsVis}</span>
          <span class="px-profile__ratings-avg"><b>${escapeHtml(String(rat.avg))}</b>/5</span>
          <span class="px-profile__ratings-count">(${fmtInt(rat.count)} avis)</span>
        </div>
        <ul class="px-profile__reviews">${reviews}</ul>
      </section>`;
  }

  renderProfileMySections() {
    return `
      <section class="px-profile__view-panel">
        <header class="px-profile__view-panel-head">
          <h3 class="px-profile__view-panel-title">Mes enchères en cours</h3>
          <span class="px-profile__view-panel-sub" data-profile-bids-cnt>—</span>
        </header>
        <ul class="px-profile__view-panel-list" data-profile-bids>
          <li class="px-profile__placeholder" style="padding:var(--s-4);border:0">Chargement…</li>
        </ul>
      </section>
      <section class="px-profile__view-panel">
        <header class="px-profile__view-panel-head">
          <h3 class="px-profile__view-panel-title">Mes favoris</h3>
          <span class="px-profile__view-panel-sub" data-profile-favs-cnt>—</span>
        </header>
        <ul class="px-profile__view-panel-list" data-profile-favs>
          <li class="px-profile__placeholder" style="padding:var(--s-4);border:0">Chargement…</li>
        </ul>
      </section>`;
  }

  async fillMyProfileSections() {
    try {
      const [bids, favs] = await Promise.all([
        getJSON(`${API}/my-bids`).catch(() => ({ auctions: [] })),
        getJSON(`${API}/favorites`).catch(() => ({ auctions: [] })),
      ]);
      this.fillProfileList("[data-profile-bids]", "[data-profile-bids-cnt]", bids.auctions || []);
      this.fillProfileList("[data-profile-favs]", "[data-profile-favs-cnt]", favs.auctions || []);
    } catch (_) {}
  }

  fillProfileList(listSel, cntSel, rows) {
    const list = $(listSel);
    const cnt  = $(cntSel);
    if (!list) return;
    if (cnt) cnt.textContent = `${rows.length}`;
    if (!rows.length) {
      list.innerHTML = `<li class="px-profile__placeholder" style="padding:var(--s-4);border:0">Aucune entrée.</li>`;
      return;
    }
    list.innerHTML = "";
    rows.slice(0, 12).forEach((a) => {
      const li = document.createElement("li");
      const cat = (a.category_name || "—").replace(/[^\p{L}\p{N} ·&'-]/gu, "").trim() || "—";
      li.innerHTML = `
        <div>
          <div class="title">${escapeHtml(a.title || "Sans titre")}</div>
          <span class="meta">${escapeHtml(cat).slice(0, 24)} · ${a.status === "ACTIVE" ? fmtRemain(a.remaining_seconds || 0) : "clôturé"}</span>
        </div>
        <span class="amt">${fmtMoney(a.current_bid || 0, a.currency || "$")}</span>`;
      li.addEventListener("click", () => this.openModal(a.auction_id));
      list.appendChild(li);
    });
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Prices (Cours)
     ══════════════════════════════════════════════════════════ */
  async loadPrices() {
    this.bindPriceSearch();
    // Load popular items
    const pop = $("[data-prices-popular]");
    if (pop) {
      try {
        const d = await getJSON(`${API}/items?limit=18`);
        const rows = d.items || [];
        if (!rows.length) {
          pop.innerHTML = `<div class="px-catalog__empty">Aucune donnée pour le moment.</div>`;
        } else {
          pop.innerHTML = "";
          rows.slice(0, 18).forEach((it) => {
            const el = document.createElement("div");
            el.className = "px-prices__popular-item";
            el.innerHTML = `
              <div class="px-prices__popular-name">${escapeHtml(it.item)}</div>
              <div class="px-prices__popular-meta">${it.sales || 0} ventes · plage ${fmtMoney(it.min_price || 0)} → ${fmtMoney(it.max_price || 0)}</div>
              <div class="px-prices__popular-foot">
                <span class="avg">${fmtMoney(it.avg_price || 0)}</span>
                <span class="count">moyenne</span>
              </div>`;
            el.addEventListener("click", () => this.loadPriceItem(it.item));
            pop.appendChild(el);
          });
        }
      } catch (e) {
        pop.innerHTML = `<div class="px-catalog__empty">Impossible de charger les objets populaires.</div>`;
      }
    }
  }

  bindPriceSearch() {
    const input = $("[data-price-search]");
    const sug = $("[data-price-suggestions]");
    if (!input || input.__bound) return;
    input.__bound = true;

    let timer;
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      clearTimeout(timer);
      timer = setTimeout(() => this.runPriceSuggestions(q), 200);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const q = input.value.trim();
        if (q) this.loadPriceItem(q);
      }
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest("[data-price-search]") && !e.target.closest("[data-price-suggestions]")) {
        if (sug) sug.hidden = true;
      }
    });
  }

  async runPriceSuggestions(q) {
    const sug = $("[data-price-suggestions]");
    if (!sug) return;
    if (!q || q.length < 2) { sug.hidden = true; sug.innerHTML = ""; return; }
    try {
      const d = await getJSON(`${API}/items?q=${encodeURIComponent(q)}&limit=8`);
      const rows = d.items || [];
      if (!rows.length) {
        sug.innerHTML = `<div class="px-prices__suggestion" style="cursor:default;color:var(--ink-4);font-style:italic">Aucun objet trouvé.</div>`;
      } else {
        sug.innerHTML = "";
        rows.forEach((it) => {
          const el = document.createElement("div");
          el.className = "px-prices__suggestion";
          el.innerHTML = `
            <span class="px-prices__suggestion-name">${escapeHtml(it.item)}</span>
            <span class="px-prices__suggestion-sales">${it.sales} ventes</span>
            <span class="px-prices__suggestion-avg">${fmtMoney(it.avg_price || 0)}</span>`;
          el.addEventListener("click", () => {
            sug.hidden = true;
            const input = $("[data-price-search]");
            if (input) input.value = it.item;
            this.loadPriceItem(it.item);
          });
          sug.appendChild(el);
        });
      }
      sug.hidden = false;
    } catch (_) {
      sug.hidden = true;
    }
  }

  async loadPriceItem(item) {
    const body = $("[data-price-body]");
    if (!body) return;
    body.innerHTML = `<div class="px-prices__empty"><b>Chargement…</b>Récupération de l'historique pour "${escapeHtml(item)}".</div>`;

    let d;
    try {
      d = await getJSON(`${API}/price-history?q=${encodeURIComponent(item)}`);
    } catch (e) {
      body.innerHTML = `<div class="px-prices__empty"><b>Objet introuvable.</b>Aucun historique pour cet objet.</div>`;
      return;
    }
    const points = d.points || [];
    if (!points.length) {
      body.innerHTML = `<div class="px-prices__empty"><b>Aucune vente archivée.</b>Cet objet n'a pas encore d'historique public.</div>`;
      return;
    }

    const prices = points.map((p) => Number(p.price) || 0);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
    const totalVol = points.reduce((a, p) => a + (Number(p.total_price) || 0), 0);

    const tableRows = points.slice().sort((a,b) => (b.date||0)-(a.date||0)).slice(0,30).map((p) => `
              <tr>
                <td>${escapeHtml(p.title || "—")}</td>
                <td class="num">${new Date((p.date || 0) * 1000).toLocaleDateString("fr-FR")}</td>
                <td class="num">${fmtInt(p.quantity || 1)}</td>
                <td class="num gold">${fmtMoney(p.price)}</td>
                <td class="num">${fmtMoney(p.total_price)}</td>
                <td class="num">${fmtInt(p.bids || 0)}</td>
              </tr>`).join("");
    body.innerHTML = `
      <section class="px-prices__detail">
        <header class="px-prices__detail-head">
          <div>
            <div class="px-prices__detail-title">${escapeHtml(d.item || item)}</div>
            <span class="px-prices__detail-sub">${points.length} ventes échantillonnées</span>
          </div>
        </header>
        <div class="px-prices__stats">
          <div class="px-prices__stat">
            <span class="px-prices__stat-lbl">Prix moyen</span>
            <div class="px-prices__stat-val px-prices__stat-val--gold">${fmtMoney(avg)}</div>
          </div>
          <div class="px-prices__stat">
            <span class="px-prices__stat-lbl">Minimum</span>
            <div class="px-prices__stat-val">${fmtMoney(min)}</div>
          </div>
          <div class="px-prices__stat">
            <span class="px-prices__stat-lbl">Maximum</span>
            <div class="px-prices__stat-val">${fmtMoney(max)}</div>
          </div>
          <div class="px-prices__stat">
            <span class="px-prices__stat-lbl">Volume cumulé</span>
            <div class="px-prices__stat-val">${fmtMoney(totalVol)}</div>
          </div>
        </div>
        ${this.renderPriceChart(points)}
        <div style="overflow-x:auto">
          <table class="px-prices__table">
            <thead>
              <tr>
                <th>Titre</th>
                <th class="num">Date</th>
                <th class="num">Qté</th>
                <th class="num">Unitaire</th>
                <th class="num">Total</th>
                <th class="num">Bids</th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>
      </section>`;
    this._bindPriceChartHover(body);
  }

  renderPriceChart(points) {
    // Simple inline SVG line chart (no external lib)
    const sorted = [...points].sort((a, b) => (a.date || 0) - (b.date || 0));
    const n = sorted.length;
    if (n < 2) return "";
    const W = 800, H = 180, padX = 20, padY = 14;
    const prices = sorted.map((p) => Number(p.price) || 0);
    const min = Math.min(...prices), max = Math.max(...prices);
    const range = Math.max(max - min, 1);
    const stepX = (W - padX * 2) / (n - 1);
    const toY = (v) => padY + (1 - (v - min) / range) * (H - padY * 2);

    const areaPts = [`${padX},${H - padY}`];
    sorted.forEach((p, i) => areaPts.push(`${padX + i * stepX},${toY(p.price)}`));
    areaPts.push(`${padX + (n - 1) * stepX},${H - padY}`);

    const linePts = sorted.map((p, i) => `${padX + i * stepX},${toY(p.price)}`).join(" ");

    // Moving average line (simple 5-point)
    const mavg = sorted.map((_, i) => {
      const s = Math.max(0, i - 2);
      const e = Math.min(n - 1, i + 2);
      const slice = prices.slice(s, e + 1);
      return slice.reduce((a, b) => a + b, 0) / slice.length;
    });
    const mavgPts = mavg.map((v, i) => `${padX + i * stepX},${toY(v)}`).join(" ");

    // Grid lines + price labels
    const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const y = padY + f * (H - padY * 2);
      const val = max - f * range;
      return `<line x1="${padX}" y1="${y}" x2="${W - padX}" y2="${y}" stroke="rgba(244,236,212,0.06)" stroke-width="1"/>
              <text x="${padX - 4}" y="${y + 3}" fill="rgba(244,236,212,0.22)" font-size="9" text-anchor="end">${fmtMoney(val)}</text>`;
    }).join("");

    // Hover hit areas (invisible large circles) + visible dots
    const dots = sorted.map((p, i) => {
      const x = Math.round(padX + i * stepX);
      const y = Math.round(toY(p.price));
      const date = new Date((p.date || 0) * 1000).toLocaleDateString("fr-FR");
      return `<circle class="px-chart-hit" cx="${x}" cy="${y}" r="14" fill="transparent" cursor="crosshair"
        data-price="${Number(p.price)||0}" data-date="${date}" data-bids="${p.bids||0}"
        data-qty="${p.quantity||1}" data-total="${Number(p.total_price)||0}" data-title="${escapeHtml(p.title||'')}"/>
      <circle cx="${x}" cy="${y}" r="3.5" fill="var(--acc)" opacity="0.75" pointer-events="none"/>`;
    }).join("");

    // Store sorted for external binding
    this._chartPoints = sorted;

    return `
      <div class="px-prices__chart-wrap" style="position:relative">
        <svg class="px-prices__chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="overflow:visible">
          ${grid}
          <polygon points="${areaPts.join(" ")}" fill="rgba(212,162,74,0.12)"/>
          <polyline points="${linePts}" fill="none" stroke="var(--acc)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity="0.55"/>
          <polyline points="${mavgPts}" fill="none" stroke="var(--acc)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
          ${dots}
        </svg>
        <div class="px-prices__tooltip" id="prices-tooltip" style="display:none;position:absolute;pointer-events:none;background:var(--bg2,#1a1a2e);border:1px solid rgba(230,184,101,0.35);border-radius:8px;padding:10px 14px;font-size:.78rem;min-width:160px;z-index:9;box-shadow:0 4px 18px rgba(0,0,0,.5)"></div>
      </div>`;
  }

  _bindPriceChartHover(container) {
    const tooltip = container.querySelector("#prices-tooltip");
    if (!tooltip) return;
    container.querySelectorAll(".px-chart-hit").forEach((dot) => {
      dot.addEventListener("mouseenter", (e) => {
        const p = dot.dataset.price;
        const total = dot.dataset.total;
        const qty = dot.dataset.qty;
        const bids = dot.dataset.bids;
        const date = dot.dataset.date;
        const title = dot.dataset.title;
        tooltip.innerHTML = [
          title ? `<div style="font-weight:600;margin-bottom:6px;color:var(--acc,#e6b865);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px">${title}</div>` : "",
          `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="opacity:.6">Prix unitaire</span><b style="color:var(--acc,#e6b865)">${fmtMoney(p)}</b></div>`,
          `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="opacity:.6">Total</span><b>${fmtMoney(total)}</b></div>`,
          `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="opacity:.6">Quantité</span><b>${fmtInt(qty)}</b></div>`,
          `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="opacity:.6">Enchères</span><b>${fmtInt(bids)}</b></div>`,
          `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="opacity:.6">Date</span><b>${date}</b></div>`,
        ].join("");
        tooltip.style.display = "block";
        const wrap = dot.closest(".px-prices__chart-wrap");
        const wrapR = wrap.getBoundingClientRect();
        const dotR = dot.getBoundingClientRect();
        let left = dotR.left - wrapR.left + 12;
        const tipW = 220;
        if (left + tipW > wrapR.width) left = dotR.left - wrapR.left - tipW - 12;
        let top = dotR.top - wrapR.top - 120;
        if (top < 4) top = dotR.top - wrapR.top + 20;
        tooltip.style.left = Math.max(0, left) + "px";
        tooltip.style.top = top + "px";
      });
      dot.addEventListener("mouseleave", () => { tooltip.style.display = "none"; });
    });
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Règlement (site)
     ══════════════════════════════════════════════════════════ */
  async loadReglement() {
    const body = $("[data-reglement-body]");
    if (!body) return;
    let data = {};
    try {
      data = await getJSON(`${API}/site-reglement`) || {};
    } catch (_) {}
    const titleEl = $("[data-reglement-title]");
    const leadEl = $("[data-reglement-lead]");
    if (titleEl && (data.title || "").trim()) {
      titleEl.innerHTML = this.renderReglementInline(data.title);
    }
    if (leadEl && (data.lead || "").trim()) {
      leadEl.textContent = data.lead;
    }
    body.innerHTML = (data.content || "").trim()
      ? this.renderReglementMarkdown(data.content)
      : this.defaultReglementHtml();
  }

  renderReglementInline(src) {
    const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
    return escape(src)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
  }

  renderReglementMarkdown(src) {
    // Minimal markdown subset: ## headings, paragraphs, **bold**, *em*, [text](url)
    const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
    const inline = (s) => escape(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let para = [];
    const flush = () => {
      if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; }
    };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { flush(); continue; }
      const h2 = line.match(/^##\s+(.*)$/);
      const h3 = line.match(/^###\s+(.*)$/);
      const h1 = line.match(/^#\s+(.*)$/);
      if (h2) { flush(); out.push(`<h2>${inline(h2[1])}</h2>`); continue; }
      if (h3) { flush(); out.push(`<h3>${inline(h3[1])}</h3>`); continue; }
      if (h1) { flush(); out.push(`<h2>${inline(h1[1])}</h2>`); continue; }
      para.push(line);
    }
    flush();
    return out.join("\n");
  }

  defaultReglementHtml() {
    return `
      <h2>§ 1. Participer aux enchères</h2>
      <p>L'accès est libre après authentification via Discord. Chaque enchérisseur est identifié par son compte et sa signature sur le serveur.</p>
      <h2>§ 2. Placement des mises</h2>
      <p>Les mises doivent respecter le pas minimum indiqué sur chaque vente. L'auto-extension est active sur la plupart des ventes.</p>
      <h2>§ 3. Adjudication</h2>
      <p>À l'expiration du chronomètre, l'objet est adjugé à l'enchérisseur le plus haut.</p>
      <p style="opacity:.55;font-style:italic;margin-top:24px">Le règlement complet n'a pas encore été publié par la modération.</p>`;
  }

  defaultReglementMarkdown() {
    return [
      "## § 1. Participer aux enchères",
      "L'accès est libre après authentification via Discord. Chaque enchérisseur est identifié par son compte et sa signature sur le serveur. Les comptes non vérifiés peuvent se voir demander une validation supplémentaire avant de miser.",
      "Toute enchère est ferme et définitive. En cas de rétractation, l'objet est reproposé et l'enchérisseur défaillant peut être exclu temporairement.",
      "",
      "## § 2. Placement des mises",
      "Les mises doivent respecter le pas minimum indiqué sur chaque vente. Les mises sont enregistrées dans l'ordre d'arrivée — l'horodatage Discord fait foi.",
      "L'auto-extension est active sur la plupart des ventes : une mise placée dans les dernières minutes prolonge le chronomètre, afin de permettre aux autres enchérisseurs de répondre.",
      "",
      "## § 3. Adjudication",
      "À l'expiration du chronomètre, l'objet est adjugé à l'enchérisseur le plus haut. La transaction est confirmée en jeu par le vendeur et le bot ; un litige peut être ouvert via un ticket en cas de problème.",
      "L'achat immédiat, lorsqu'il est proposé, clôt l'enchère instantanément et prévaut sur toute mise en cours.",
      "",
      "## § 4. Comportement",
      "Sont prohibés : les fausses mises, le pompage artificiel, la multi-comptes, les attaques envers d'autres enchérisseurs ou vendeurs, et toute tentative de détournement du système de frais.",
      "Les modérateurs peuvent, à leur discrétion, avertir, suspendre ou bannir un compte. Les sanctions sont progressives mais immédiates en cas de fraude avérée.",
      "",
      "## § 5. Taxes et finalisation",
      "Une taxe de **5 %** sur la vente est appliquée aux ventes supérieures à 1M $ et reversée à la trésorerie publique de la maison.",
      "Les membres qui **boostent** le serveur (Nitro) bénéficient d'une réduction automatique de **−1 %** sur leur taxe de vente, soit **4 %** au taux par défaut.",
      "",
      "## § 6. Contact",
      "Pour toute question, ouvrez un ticket depuis cette interface ou contactez un modérateur directement sur Discord.",
    ].join("\n");
  }

  /* ══════════════════════════════════════════════════════════
     VIEW: Admin — tabbed panel
     ══════════════════════════════════════════════════════════ */
  async loadAdmin() {
    const root = $("[data-admin]");
    if (!root) return;

    if (!this.session.is_manager && !this.session.is_owner) {
      root.innerHTML = `
        <div class="px-form-wall">
          <p><b>Accès restreint.</b>Cette vue est réservée aux modérateurs de la maison.</p>
        </div>`;
      return;
    }

    // Render tabs shell (once)
    if (!root.querySelector(".px-admin__tabs")) {
      root.innerHTML = `
        <nav class="px-admin__tabs">
          <button class="px-admin__tab px-admin__tab--active" type="button" data-admin-tab="requests">Demandes</button>
          <button class="px-admin__tab" type="button" data-admin-tab="warnings">Avertissements</button>
          <button class="px-admin__tab" type="button" data-admin-tab="antiabuse">Anti-abus</button>
          <button class="px-admin__tab" type="button" data-admin-tab="taxes">Taxes</button>
          <button class="px-admin__tab" type="button" data-admin-tab="paladium">Paladium</button>
          <button class="px-admin__tab" type="button" data-admin-tab="dedup">Dedup d'images</button>
          <button class="px-admin__tab" type="button" data-admin-tab="forensics">Forensique</button>
          <button class="px-admin__tab" type="button" data-admin-tab="ratings">Notes</button>
          <button class="px-admin__tab" type="button" data-admin-tab="embeds">Embeds</button>
          <button class="px-admin__tab" type="button" data-admin-tab="site_rules">Règlement site</button>
          <button class="px-admin__tab" type="button" data-admin-tab="lookup">Recherche</button>
        </nav>
        <div class="px-admin__panel" data-admin-panel>Chargement…</div>`;

      $$("[data-admin-tab]", root).forEach((btn) => {
        btn.addEventListener("click", () => {
          $$("[data-admin-tab]", root).forEach((b) => b.classList.remove("px-admin__tab--active"));
          btn.classList.add("px-admin__tab--active");
          this.loadAdminTab(btn.dataset.adminTab);
        });
      });
    }

    this.loadAdminTab("requests");
  }

  async loadAdminTab(name) {
    const panel = $("[data-admin-panel]");
    if (!panel) return;
    panel.innerHTML = `<div class="px-req__empty" style="padding:40px 20px">Chargement…</div>`;
    const loader = {
      requests:  () => this.adminRenderRequests(panel),
      warnings:  () => this.adminRenderWarnings(panel),
      antiabuse: () => this.adminRenderAntiAbuse(panel),
      taxes:     () => this.adminRenderTaxes(panel),
      paladium:  () => this.adminRenderPaladium(panel),
      dedup:     () => this.adminRenderDedup(panel),
      forensics: () => this.adminRenderForensics(panel),
      ratings:   () => this.adminRenderRatings(panel),
      embeds:    () => this.adminRenderEmbeds(panel),
      site_rules: () => this.adminRenderSiteRules(panel),
      lookup:    () => this.adminRenderLookup(panel),
    }[name];
    if (loader) loader();
  }

  /* ─── Demandes ─── */
  async adminRenderRequests(panel) {
    let rows = [];
    try {
      const d = await getJSON(`${API}/requests?status=pending&limit=30&guild_id=${AUCTION_GUILD_ID}`);
      rows = (d.requests || []).filter((r) => (r.status || "").toLowerCase() === "pending");
    } catch (e) {
      panel.innerHTML = `<div class="px-req__empty" style="padding:30px 20px">Impossible de charger les demandes.</div>`;
      return;
    }
    panel.innerHTML = `<section class="px-admin__section"><h3>Demandes en attente · ${rows.length}</h3><div data-admin-reqs></div></section>`;
    const wrap = panel.querySelector("[data-admin-reqs]");
    if (!rows.length) {
      wrap.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Aucune demande en attente.</div>`;
      return;
    }
    rows.forEach((r) => {
      const row = document.createElement("div");
      row.className = "px-admin__row";
      row.innerHTML = `
        <div>
          <div class="px-admin__row-title">${escapeHtml(r.title || "Demande")}</div>
          <span class="px-admin__row-meta">${userLink(r.author_id, r.author_name || "—", { bare: true })} · ${fmtMoney(r.starting_price || 0)} · ${r.duration_hours || 24} h</span>
        </div>
        <div class="px-admin__row-actions">
          <button class="px-admin__btn px-admin__btn--ok"   data-approve-btn>Approuver</button>
          <button class="px-admin__btn px-admin__btn--deny" data-deny="${escapeHtml(r.id)}">Refuser</button>
        </div>`;
      row.querySelector("[data-approve-btn]").addEventListener("click", () => this.adminApprove(r));
      wrap.appendChild(row);
    });
    wrap.querySelectorAll("[data-deny]").forEach((b) =>
      b.addEventListener("click", () => this.adminDeny(b.dataset.deny))
    );
  }

  async adminApprove(req) {
    // Build modal overlay
    const existing = document.getElementById("px-approve-overlay");
    if (existing) existing.remove();
    const overlay = document.createElement("div");
    overlay.id = "px-approve-overlay";
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px";
    overlay.innerHTML = `
      <div style="background:var(--bg-1,#111);border:1px solid var(--line-2,#2a2a2a);padding:24px;max-width:480px;width:100%;max-height:90vh;overflow:auto">
        <h3 style="margin:0 0 16px;font-size:18px">Approuver la demande</h3>
        <div style="display:flex;flex-direction:column;gap:12px">
          <label style="display:flex;flex-direction:column;gap:4px">
            <span style="font-size:12px;opacity:.7">Titre</span>
            <input data-f="title" type="text" value="${escapeHtml(req.title || "")}" style="padding:8px;background:var(--bg-2,#1a1a1a);border:1px solid var(--line-2,#2a2a2a);color:inherit">
          </label>
          <label style="display:flex;flex-direction:column;gap:4px">
            <span style="font-size:12px;opacity:.7">Catégorie Discord (salon parent)</span>
            <select data-f="category" style="padding:8px;background:var(--bg-2,#1a1a1a);border:1px solid var(--line-2,#2a2a2a);color:inherit">
              <option value="">Chargement…</option>
            </select>
          </label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <label style="display:flex;flex-direction:column;gap:4px">
              <span style="font-size:12px;opacity:.7">Prix de départ</span>
              <input data-f="price" type="number" min="1" value="${req.starting_price || 0}" style="padding:8px;background:var(--bg-2,#1a1a1a);border:1px solid var(--line-2,#2a2a2a);color:inherit">
            </label>
            <label style="display:flex;flex-direction:column;gap:4px">
              <span style="font-size:12px;opacity:.7">Durée (h, 1–72)</span>
              <input data-f="duration" type="number" min="1" max="72" value="${req.duration_hours || 24}" style="padding:8px;background:var(--bg-2,#1a1a1a);border:1px solid var(--line-2,#2a2a2a);color:inherit">
            </label>
          </div>
          <label style="display:flex;flex-direction:column;gap:4px">
            <span style="font-size:12px;opacity:.7">Achat immédiat (optionnel, ≥ 3× prix)</span>
            <input data-f="buynow" type="number" min="0" value="${req.buy_now_price || ""}" style="padding:8px;background:var(--bg-2,#1a1a1a);border:1px solid var(--line-2,#2a2a2a);color:inherit">
          </label>
          <div data-err style="color:#ef4444;font-size:13px;display:none"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
            <button data-cancel class="px-admin__btn">Annuler</button>
            <button data-submit class="px-admin__btn px-admin__btn--ok">Approuver</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const $f = (sel) => overlay.querySelector(sel);
    const errEl = $f("[data-err]");
    const showErr = (msg) => { errEl.textContent = msg; errEl.style.display = ""; };

    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
    $f("[data-cancel]").addEventListener("click", () => overlay.remove());

    // Load categories for the request's guild
    const gid = req.guild_id || AUCTION_GUILD_ID;
    const sel = $f("[data-f='category']");
    try {
      const d = await getJSON(`${API}/requests/categories?guild_id=${encodeURIComponent(gid)}`);
      const cats = d.categories || [];
      if (!cats.length) {
        sel.innerHTML = `<option value="">Aucune catégorie trouvée</option>`;
      } else {
        sel.innerHTML = cats.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");
      }
    } catch (e) {
      sel.innerHTML = `<option value="">Erreur de chargement</option>`;
    }

    $f("[data-submit]").addEventListener("click", async () => {
      errEl.style.display = "none";
      const category_id = sel.value;
      if (!category_id) { showErr("Sélectionnez une catégorie."); return; }
      const title = $f("[data-f='title']").value.trim();
      if (!title) { showErr("Titre requis."); return; }
      const starting_price = parseInt($f("[data-f='price']").value, 10);
      if (!starting_price || starting_price <= 0) { showErr("Prix de départ invalide."); return; }
      const duration_hours = parseInt($f("[data-f='duration']").value, 10);
      if (!duration_hours || duration_hours < 1 || duration_hours > 72) { showErr("Durée entre 1 et 72 heures."); return; }
      const buyRaw = $f("[data-f='buynow']").value.trim();
      const buy_now_price = buyRaw ? parseInt(buyRaw, 10) : null;
      const body = { category_id, title, starting_price, duration_hours };
      if (buy_now_price) body.buy_now_price = buy_now_price;
      try {
        await postJSON(`${API}/requests/${encodeURIComponent(req.id)}/approve`, body);
        overlay.remove();
        toast("success", "Demande approuvée", "L'objet ouvrira à l'enchère.");
        this.loadAdminTab("requests");
      } catch (e) {
        showErr(e.message || "Approbation refusée.");
      }
    });
  }
  async adminDeny(id) {
    const reason = prompt("Raison du refus (visible par le demandeur) :") || "Non conforme";
    try {
      await postJSON(`${API}/requests/${encodeURIComponent(id)}/deny`, { reason });
      toast("info", "Demande refusée", reason);
      this.loadAdminTab("requests");
    } catch (e) { toast("error", "Refus impossible", e.message || "Erreur."); }
  }

  /* ─── Avertissements ─── */
  async adminRenderWarnings(panel) {
    let warnings = [];
    try {
      const d = await getJSON(`${API}/warnings`);
      warnings = d.warnings || [];
    } catch (e) {
      panel.innerHTML = `<div class="px-req__empty" style="padding:30px 20px">Endpoint indisponible.</div>`;
      return;
    }
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Nouvel avertissement</h3>
        <form class="px-form" data-admin-warn-form style="background:transparent;border:0;padding:0">
          <div class="px-form__grid">
            <div class="px-form__field">
              <label class="px-form__lbl">ID du joueur</label>
              <input type="text" name="user_id" inputmode="numeric" required placeholder="842389984350699570">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Durée (jours, 7–365)</label>
              <input type="text" name="days" inputmode="numeric" required value="30">
            </div>
            <div class="px-form__field px-form__field--wide">
              <label class="px-form__lbl">Motif</label>
              <input type="text" name="reason" required placeholder="Mensonge sur la vente, faux PSC, etc.">
            </div>
          </div>
          <div class="px-form__actions">
            <button type="submit" class="px-btn px-btn--primary">Appliquer l'avertissement</button>
          </div>
        </form>
      </section>
      <section class="px-admin__section">
        <h3>Avertissements actifs · ${warnings.length}</h3>
        <div data-admin-warn-list></div>
      </section>`;
    const list = panel.querySelector("[data-admin-warn-list]");
    if (!warnings.length) {
      list.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Aucun avertissement actif.</div>`;
    } else {
      warnings.forEach((w) => {
        const row = document.createElement("div");
        row.className = "px-admin__row";
        const expires = w.expires_at ? new Date(w.expires_at * 1000).toLocaleDateString("fr-FR") : "—";
        row.innerHTML = `
          <div>
            <div class="px-admin__row-title">${userLink(w.user_id, w.user_name, { bare: true })}</div>
            <span class="px-admin__row-meta">${escapeHtml(w.reason || "—")} · expire ${expires}</span>
          </div>
          <div class="px-admin__row-actions">
            <button class="px-admin__btn px-admin__btn--deny" data-unwarn="${escapeHtml(String(w.user_id))}">Retirer</button>
          </div>`;
        list.appendChild(row);
      });
      list.querySelectorAll("[data-unwarn]").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            await postJSON(`${API}/unwarn`, { user_id: Number(b.dataset.unwarn) });
            toast("success", "Avertissement retiré");
            this.loadAdminTab("warnings");
          } catch (e) { toast("error", "Retrait impossible", e.message || "Erreur."); }
        })
      );
    }

    panel.querySelector("[data-admin-warn-form]").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        user_id: Number((fd.get("user_id") || "").toString().trim()),
        days:    Number((fd.get("days")    || "30").toString().trim()),
        reason:  (fd.get("reason") || "").toString().trim(),
      };
      if (!body.user_id || !body.days || !body.reason) {
        toast("error", "Champs manquants", "ID, durée et motif sont requis.");
        return;
      }
      try {
        await postJSON(`${API}/warn`, body);
        toast("success", "Avertissement appliqué", `${body.days} jours`);
        this.loadAdminTab("warnings");
      } catch (err) { toast("error", "Application refusée", err.message || "Erreur."); }
    });
  }

  /* ─── Anti-abuse config ─── */
  async adminRenderAntiAbuse(panel) {
    let cfg;
    try {
      const d = await getJSON(`${API}/config/anti-abuse`);
      cfg = d.config || {};
    } catch (e) {
      panel.innerHTML = `<div class="px-req__empty" style="padding:30px 20px">Config indisponible.</div>`;
      return;
    }
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Règles anti-abus</h3>
        <form class="px-form" data-admin-antiabuse-form style="background:transparent;border:0;padding:0">
          <div class="px-form__grid">
            <div class="px-form__field">
              <label class="px-form__lbl">Objets actifs max / vendeur</label>
              <input type="text" name="seller_max_active" inputmode="numeric" value="${cfg.seller_max_active ?? ""}" placeholder="ex. 3">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Buy-now max / acheteur</label>
              <input type="text" name="buyer_max_buy_now_count" inputmode="numeric" value="${cfg.buyer_max_buy_now_count ?? ""}" placeholder="ex. 5">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Fenêtre (heures)</label>
              <input type="text" name="buyer_max_buy_now_window_hours" inputmode="numeric" value="${cfg.buyer_max_buy_now_window_hours ?? ""}" placeholder="ex. 24">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Validité vérif (jours)</label>
              <input type="text" name="verif_valid_days" inputmode="numeric" value="${cfg.verif_valid_days ?? ""}" placeholder="ex. 30">
            </div>
          </div>
          <label class="px-form__lbl" style="display:flex;gap:8px;align-items:center;margin-top:12px;text-transform:none;font-size:13px;letter-spacing:0">
            <input type="checkbox" name="is_enabled" ${cfg.is_enabled ? "checked" : ""}>
            Règles anti-abus activées
          </label>
          <div class="px-form__actions">
            <button type="submit" class="px-btn px-btn--primary">Enregistrer</button>
          </div>
        </form>
      </section>`;
    panel.querySelector("[data-admin-antiabuse-form]").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const numOrNull = (v) => v === "" || v == null ? null : Number(v);
      const body = {
        seller_max_active: numOrNull(fd.get("seller_max_active")),
        buyer_max_buy_now_count: numOrNull(fd.get("buyer_max_buy_now_count")),
        buyer_max_buy_now_window_hours: numOrNull(fd.get("buyer_max_buy_now_window_hours")),
        verif_valid_days: numOrNull(fd.get("verif_valid_days")),
        is_enabled: !!fd.get("is_enabled"),
      };
      Object.keys(body).forEach((k) => { if (body[k] === null) delete body[k]; });
      try {
        await postJSON(`${API}/config/anti-abuse`, body);
        toast("success", "Configuration enregistrée");
      } catch (err) { toast("error", "Enregistrement refusé", err.message || "Erreur."); }
    });
  }

  /* ─── Taxes ─── */
  async adminRenderTaxes(panel) {
    let d;
    try {
      d = await getJSON(`${API}/config/tax-rates`);
    } catch (e) {
      panel.innerHTML = `<div class="px-req__empty" style="padding:30px 20px">Endpoint taxes indisponible.</div>`;
      return;
    }
    const rates = d.rates || [];
    const unpaid = d.unpaid || [];
    const defaults = d.defaults || {};
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Appliquer un taux sur mesure</h3>
        <form class="px-form" data-admin-tax-form style="background:transparent;border:0;padding:0">
          <div class="px-form__grid">
            <div class="px-form__field">
              <label class="px-form__lbl">ID joueur</label>
              <input type="text" name="user_id" inputmode="numeric" required>
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Taux (0–1, ex. 0.05)</label>
              <input type="text" name="tax_rate" required placeholder="0.05">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Plafond ($)</label>
              <input type="text" name="max_tax" inputmode="numeric" placeholder="optionnel">
            </div>
          </div>
          <div class="px-form__actions">
            <button type="submit" class="px-btn px-btn--primary">Appliquer</button>
            <span class="px-form__hint">Défauts · ${defaults.tax_rate != null ? (defaults.tax_rate * 100).toFixed(1) + " %" : "—"} · plafond ${defaults.max_tax != null ? fmtMoney(defaults.max_tax) : "—"} · Boost Nitro : -1 % sur la taxe</span>
          </div>
        </form>
      </section>
      <section class="px-admin__section">
        <h3>Taux personnalisés · ${rates.length}</h3>
        <div data-admin-tax-rates></div>
      </section>
      <section class="px-admin__section">
        <h3>Taxes impayées · ${unpaid.length}</h3>
        <div data-admin-tax-unpaid></div>
      </section>`;
    const ratesWrap = panel.querySelector("[data-admin-tax-rates]");
    if (!rates.length) ratesWrap.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Aucun taux personnalisé.</div>`;
    else {
      rates.forEach((r) => {
        const row = document.createElement("div");
        row.className = "px-admin__row";
        const baseRate = Number(r.tax_rate);
        const effRate = r.effective_rate != null ? Number(r.effective_rate) : baseRate;
        const isBooster = !!r.is_booster;
        const isAuto = !!r.is_auto;
        const ratePart = isBooster
          ? `<s style="opacity:.55">${(baseRate * 100).toFixed(1)} %</s> <b style="color:#f4b946">${(effRate * 100).toFixed(1)} %</b> <span style="background:rgba(244,185,70,.15);color:#f4b946;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:700;margin-left:4px">◆ BOOST −1 %</span>`
          : `${(baseRate * 100).toFixed(1)} %`;
        const autoBadge = isAuto ? ` <span style="opacity:.6;font-size:10px">(auto)</span>` : "";
        const actionBtn = isAuto
          ? ""
          : `<button class="px-admin__btn px-admin__btn--deny" data-tax-del="${escapeHtml(String(r.user_id))}">Supprimer</button>`;
        row.innerHTML = `
          <div>
            <div class="px-admin__row-title">${userLink(r.user_id, r.user_name, { bare: true })}${autoBadge}</div>
            <span class="px-admin__row-meta">${ratePart} · plafond ${r.max_tax != null ? fmtMoney(r.max_tax) : "—"}</span>
          </div>
          <div class="px-admin__row-actions">${actionBtn}</div>`;
        ratesWrap.appendChild(row);
      });
      ratesWrap.querySelectorAll("[data-tax-del]").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            await fetch(`${API}/config/tax-rates`, {
              method: "DELETE",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
              body: JSON.stringify({ user_id: Number(b.dataset.taxDel) }),
            });
            toast("success", "Taux supprimé");
            this.loadAdminTab("taxes");
          } catch (e) { toast("error", "Suppression impossible"); }
        })
      );
    }
    const upWrap = panel.querySelector("[data-admin-tax-unpaid]");
    if (!unpaid.length) upWrap.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Aucune taxe impayée.</div>`;
    else {
      unpaid.slice(0, 20).forEach((u) => {
        const row = document.createElement("div");
        row.className = "px-admin__row";
        row.innerHTML = `
          <div>
            <div class="px-admin__row-title">${escapeHtml(u.title || "Objet")}</div>
            <span class="px-admin__row-meta">${userLink(u.creator_id, u.creator_name, { bare: true })} · dû ${fmtMoney(u.tax_due || 0)}</span>
          </div>
          <div class="px-admin__row-actions">
            <button class="px-admin__btn px-admin__btn--ok" data-confirm-tax="${escapeHtml(u.auction_id || "")}">Valider payée</button>
          </div>`;
        upWrap.appendChild(row);
      });
      upWrap.querySelectorAll("[data-confirm-tax]").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            await postJSON(`${API}/${encodeURIComponent(b.dataset.confirmTax)}/confirm-tax`, {});
            toast("success", "Taxe validée");
            this.loadAdminTab("taxes");
          } catch (e) { toast("error", "Validation refusée", e.message || "Erreur."); }
        })
      );
    }
    panel.querySelector("[data-admin-tax-form]").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        user_id: Number((fd.get("user_id") || "").toString().trim()),
        tax_rate: Number((fd.get("tax_rate") || "").toString().trim()),
        max_tax: (fd.get("max_tax") || "").toString().trim() ? Number((fd.get("max_tax") || "").toString().trim()) : null,
      };
      if (!body.user_id || isNaN(body.tax_rate)) {
        toast("error", "Champs manquants");
        return;
      }
      try {
        await postJSON(`${API}/config/tax-rates`, body);
        toast("success", "Taux appliqué");
        this.loadAdminTab("taxes");
      } catch (err) { toast("error", "Application refusée", err.message || "Erreur."); }
    });
  }

  /* ─── Paladium pending (with screenshots) ─── */
  async adminRenderPaladium(panel) {
    let rows = [];
    try {
      const d = await getJSON(`${API}/paladium/pending`);
      rows = d.requests || [];
    } catch (e) {
      panel.innerHTML = `<div class="px-req__empty" style="padding:30px 20px">Endpoint indisponible.</div>`;
      return;
    }
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Demandes de liaison Paladium · ${rows.length}</h3>
        <p class="px-form__hint">Vérifiez que le pseudo Minecraft apparaît bien sur la capture (menu, chat, tab…) avant d'approuver.</p>
        <div class="px-admin__gallery" data-admin-pala></div>
      </section>`;
    const wrap = panel.querySelector("[data-admin-pala]");
    if (!rows.length) {
      wrap.innerHTML = `<div class="px-req__empty" style="padding:40px 20px;grid-column:1/-1">Aucune demande en attente.</div>`;
      return;
    }
    rows.forEach((r) => {
      const card = document.createElement("article");
      card.className = "px-admin__card";
      const avatarUrl = r.avatar && r.user_id
        ? `https://cdn.discordapp.com/avatars/${r.user_id}/${r.avatar}.${String(r.avatar).startsWith("a_") ? "gif" : "png"}?size=64`
        : null;
      const initial = (r.discord_name || "?").slice(0, 1).toUpperCase();
      const screenshot = r.screenshot_filename
        ? `/api/auctions/paladium/screenshot/${encodeURIComponent(r.screenshot_filename)}`
        : null;
      const requested = r.requested_at
        ? new Date(r.requested_at * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })
        : "—";
      card.innerHTML = `
        <header class="px-admin__card-head">
          <div class="px-admin__card-avatar">
            ${avatarUrl ? `<img src="${avatarUrl}" alt="">` : `<span>${escapeHtml(initial)}</span>`}
          </div>
          <div class="px-admin__card-who">
            <div class="px-admin__card-name">${userLink(r.user_id, r.discord_name, { bare: true })}</div>
            <div class="px-admin__card-meta">Minecraft · <b>${escapeHtml(r.minecraft_username || "—")}</b></div>
            <div class="px-admin__card-meta">Déposée ${escapeHtml(requested)}</div>
          </div>
        </header>
        ${screenshot
          ? `<a class="px-admin__shot" href="${screenshot}" target="_blank" rel="noopener"><img src="${screenshot}" alt="Capture" loading="lazy"></a>`
          : `<div class="px-admin__shot-missing">Aucune capture fournie</div>`}
        <footer class="px-admin__card-foot">
          <button class="px-admin__btn px-admin__btn--ok"   data-pala-ok="${escapeHtml(String(r.user_id))}">Approuver</button>
          <button class="px-admin__btn px-admin__btn--deny" data-pala-no="${escapeHtml(String(r.user_id))}">Refuser</button>
        </footer>`;
      wrap.appendChild(card);
    });
    wrap.querySelectorAll("[data-pala-ok]").forEach((b) =>
      b.addEventListener("click", async () => {
        try { await postJSON(`${API}/paladium/approve`, { user_id: Number(b.dataset.palaOk) }); toast("success", "Liaison approuvée"); this.loadAdminTab("paladium"); }
        catch (e) { toast("error", "Approbation refusée", e.message || "Erreur."); }
      })
    );
    wrap.querySelectorAll("[data-pala-no]").forEach((b) =>
      b.addEventListener("click", async () => {
        try { await postJSON(`${API}/paladium/deny`, { user_id: Number(b.dataset.palaNo) }); toast("info", "Demande refusée"); this.loadAdminTab("paladium"); }
        catch (e) { toast("error", "Refus impossible", e.message || "Erreur."); }
      })
    );
  }

  /* ─── Dedup d'images (with thumbnails) ─── */
  async adminRenderDedup(panel) {
    let d;
    try {
      d = await getJSON(`${API}/image-dedup`);
    } catch (e) {
      panel.innerHTML = `<div class="px-req__empty" style="padding:30px 20px">Endpoint indisponible.</div>`;
      return;
    }
    const dups = (d.duplicates || []).filter((x) => !x.dismissed);
    const dismissed = (d.duplicates || []).filter((x) => x.dismissed);
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Duplicatas détectés · ${dups.length}</h3>
        <div class="px-form__actions" style="margin-bottom:12px">
          <button type="button" class="px-btn px-btn--primary" data-dedup-scan>Lancer un nouveau scan</button>
          <span class="px-form__hint">${d.total_images || 0} images analysées · ${dismissed.length} paires ignorées</span>
        </div>
        <div class="px-admin__dedup" data-dedup-list></div>
      </section>`;
    const list = panel.querySelector("[data-dedup-list]");
    if (!dups.length) {
      list.innerHTML = `<div class="px-req__empty" style="padding:40px 20px;grid-column:1/-1">Aucun duplicata à traiter.</div>`;
    } else {
      const typeLabels = { exact: "Copie exacte", near_duplicate: "Quasi-identique", suspicious: "Suspect" };
      const typeClasses = { exact: "is-exact", near_duplicate: "is-near", suspicious: "is-susp" };
      dups.forEach((p) => {
        const label = typeLabels[p.match_type] || p.match_type || "match";
        const cls = typeClasses[p.match_type] || "";
        const img1 = `/api/auctions/chat/image/${encodeURIComponent(p.image_1)}`;
        const img2 = `/api/auctions/chat/image/${encodeURIComponent(p.image_2)}`;
        const pair = document.createElement("article");
        pair.className = "px-admin__dedup-pair";
        pair.innerHTML = `
          <header class="px-admin__dedup-head">
            <span class="px-admin__dedup-badge ${cls}">${escapeHtml(label)}</span>
            <span class="px-admin__dedup-dist">distance ${Number(p.combined_distance || p.phash_distance || 0).toFixed(1)}</span>
          </header>
          <div class="px-admin__dedup-imgs">
            <figure>
              <a href="${img1}" target="_blank" rel="noopener"><img src="${img1}" alt="" loading="lazy"></a>
              <figcaption>
                <code>${escapeHtml((p.auction_1 || "?").slice(0, 10))}</code>
                ${p.user_1 ? userLink(p.user_1, p.user_1_name, { bare: true }) : ""}
              </figcaption>
            </figure>
            <span class="px-admin__dedup-vs">↔</span>
            <figure>
              <a href="${img2}" target="_blank" rel="noopener"><img src="${img2}" alt="" loading="lazy"></a>
              <figcaption>
                <code>${escapeHtml((p.auction_2 || "?").slice(0, 10))}</code>
                ${p.user_2 ? userLink(p.user_2, p.user_2_name, { bare: true }) : ""}
              </figcaption>
            </figure>
          </div>
          <footer class="px-admin__card-foot">
            <button class="px-admin__btn" data-dedup-dismiss='${JSON.stringify({ i1: p.image_1, i2: p.image_2 })}'>Marquer vérifié</button>
          </footer>`;
        list.appendChild(pair);
      });
      list.querySelectorAll("[data-dedup-dismiss]").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            const pair = JSON.parse(b.dataset.dedupDismiss);
            await postJSON(`${API}/image-dedup/dismiss`, { image_1: pair.i1, image_2: pair.i2 });
            toast("info", "Paire marquée vérifiée");
            this.loadAdminTab("dedup");
          } catch (e) { toast("error", "Impossible", e.message || "Erreur."); }
        })
      );
    }
    panel.querySelector("[data-dedup-scan]").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.classList.add("is-loading");
      btn.disabled = true;
      try {
        const r = await postJSON(`${API}/image-dedup/scan`, {});
        toast("success", "Scan terminé", `${r.duplicates_found || 0} duplicatas sur ${r.total_scanned || 0} images.`);
        this.loadAdminTab("dedup");
      } catch (err) { toast("error", "Scan impossible", err.message || "Erreur."); }
      finally { btn.classList.remove("is-loading"); btn.disabled = false; }
    });
  }

  /* ─── Lookup ─── */
  async adminRenderLookup(panel) {
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Recherche d'audit</h3>
        <form class="px-form" data-admin-lookup-form style="background:transparent;border:0;padding:0">
          <div class="px-form__grid">
            <div class="px-form__field">
              <label class="px-form__lbl">ID joueur OU ID enchère</label>
              <input type="text" name="q" required placeholder="842389984350699570 ou edf06ee6">
            </div>
          </div>
          <div class="px-form__actions">
            <button type="submit" class="px-btn px-btn--primary">Rechercher</button>
          </div>
        </form>
        <div data-admin-lookup-results style="margin-top:16px"></div>
      </section>`;
    panel.querySelector("[data-admin-lookup-form]").addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = (new FormData(e.target).get("q") || "").toString().trim();
      if (!q) return;
      const results = panel.querySelector("[data-admin-lookup-results]");
      results.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Chargement…</div>`;
      try {
        const param = /^\d{15,}$/.test(q) ? `user_id=${encodeURIComponent(q)}` : `auction_id=${encodeURIComponent(q)}`;
        const d = await getJSON(`${API}/admin/lookup?${param}`);
        const auctions = d.auctions || [];
        const taxes = d.taxes || [];
        results.innerHTML = `
          <div style="font-family:var(--ff-mono);font-size:11px;color:var(--ink-3);margin-bottom:8px">${auctions.length} enchères · ${taxes.length} taxes</div>
          ${auctions.slice(0, 10).map((a) => `
            <div class="px-admin__row">
              <div>
                <div class="px-admin__row-title">${escapeHtml(a.title || "Objet")}</div>
                <span class="px-admin__row-meta">${userLink(a.creator_id, a.creator_name, { bare: true })} · ${escapeHtml(a.status || "—")} · ${fmtMoney(a.current_bid || 0)}</span>
              </div>
            </div>`).join("")}`;
      } catch (err) {
        results.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Aucun résultat / endpoint indisponible.</div>`;
      }
    });
  }

  /* ─── Forensics ─── */
  async adminRenderForensics(panel) {
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Analyse forensique</h3>
        <div class="px-admin__filters" data-forensics-filters>
          <button class="px-tab px-tab--active" type="button" data-forensics-filter="FLAGGED">Suspectes</button>
          <button class="px-tab" type="button" data-forensics-filter="FRAUD">Fraudes</button>
          <button class="px-tab" type="button" data-forensics-filter="OK">Validées</button>
          <button class="px-tab" type="button" data-forensics-filter="ALL">Tout</button>
          <button class="px-admin__btn" type="button" data-forensics-backfill style="margin-left:auto">Relancer l'analyse</button>
        </div>
        <div class="px-admin__gallery" data-forensics-list></div>
      </section>`;
    const list = panel.querySelector("[data-forensics-list]");
    const loadDecision = async (dec) => {
      list.innerHTML = `<div class="px-req__empty" style="padding:30px 20px;grid-column:1/-1">Chargement…</div>`;
      try {
        const d = await getJSON(`${API}/forensics?decision=${encodeURIComponent(dec)}&limit=30`);
        const imgs = d.images || [];
        if (!imgs.length) {
          list.innerHTML = `<div class="px-req__empty" style="padding:30px 20px;grid-column:1/-1">Aucune image.</div>`;
          return;
        }
        list.innerHTML = "";
        imgs.forEach((img) => {
          const url = `/api/auctions/chat/image/${encodeURIComponent(img.filename)}`;
          const dec = (img.decision || "FLAGGED").toUpperCase();
          const decCls = dec === "FRAUD" ? "is-deny" : dec === "OK" ? "is-ok" : "is-warn";
          const score = img.score != null ? Number(img.score).toFixed(2) : "—";
          const card = document.createElement("article");
          card.className = "px-admin__card";
          card.innerHTML = `
            <header class="px-admin__card-head">
              <div class="px-admin__card-who">
                <div class="px-admin__card-name">${escapeHtml(img.filename.slice(0, 14))}…</div>
                <div class="px-admin__card-meta">Enchère · <code>${escapeHtml((img.auction_id || "—").slice(0, 10))}</code></div>
                <div class="px-admin__card-meta">Score · ${score}</div>
                <div class="px-admin__card-meta">État · <span class="px-admin__state ${decCls}">${escapeHtml(dec)}</span></div>
              </div>
            </header>
            <a class="px-admin__shot" href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="" loading="lazy"></a>
            <footer class="px-admin__card-foot">
              <button class="px-admin__btn px-admin__btn--ok" data-fx-ok="${escapeHtml(img.filename)}">Valider</button>
              <button class="px-admin__btn px-admin__btn--deny" data-fx-fraud="${escapeHtml(img.filename)}">Marquer fraude</button>
            </footer>`;
          list.appendChild(card);
        });
        list.querySelectorAll("[data-fx-ok]").forEach((b) =>
          b.addEventListener("click", async () => {
            try { await postJSON(`${API}/forensics/review`, { filename: b.dataset.fxOk, decision: "OK" }); toast("success", "Image validée"); loadDecision(dec); }
            catch (e) { toast("error", "Erreur", e.message); }
          })
        );
        list.querySelectorAll("[data-fx-fraud]").forEach((b) =>
          b.addEventListener("click", async () => {
            try { await postJSON(`${API}/forensics/review`, { filename: b.dataset.fxFraud, decision: "FRAUD" }); toast("info", "Image marquée fraude"); loadDecision(dec); }
            catch (e) { toast("error", "Erreur", e.message); }
          })
        );
      } catch (e) {
        list.innerHTML = `<div class="px-req__empty" style="padding:30px 20px;grid-column:1/-1">Endpoint indisponible.</div>`;
      }
    };
    panel.querySelectorAll("[data-forensics-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        panel.querySelectorAll("[data-forensics-filter]").forEach((b) => b.classList.remove("px-tab--active"));
        btn.classList.add("px-tab--active");
        loadDecision(btn.dataset.forensicsFilter);
      });
    });
    panel.querySelector("[data-forensics-backfill]").addEventListener("click", async () => {
      try {
        await postJSON(`${API}/forensics/backfill`, {});
        toast("success", "Analyse relancée");
      } catch (e) { toast("error", "Erreur", e.message); }
    });
    loadDecision("FLAGGED");
  }

  /* ─── Ratings ─── */
  async adminRenderRatings(panel) {
    let d;
    try {
      d = await getJSON(`${API}/ratings?limit=30`);
    } catch (e) {
      panel.innerHTML = `<div class="px-req__empty" style="padding:30px 20px">Endpoint indisponible.</div>`;
      return;
    }
    const stats = d.stats || {};
    const reviews = d.reviews || [];
    const top = stats.top_vendors || [];
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Statistiques</h3>
        <div class="px-profile__view-grid" style="border-radius:0">
          <div class="px-profile__view-stat">
            <span class="px-profile__view-stat-lbl">Total notes</span>
            <div class="px-profile__view-stat-val">${fmtInt(stats.total_ratings || 0)}</div>
          </div>
          <div class="px-profile__view-stat">
            <span class="px-profile__view-stat-lbl">Note moyenne</span>
            <div class="px-profile__view-stat-val px-profile__view-stat-val--gold">${(stats.avg_rating || 0).toFixed(2)} / 5</div>
          </div>
        </div>
      </section>
      ${top.length ? `
      <section class="px-admin__section">
        <h3>Vendeurs les mieux notés</h3>
        <div class="px-admin__list">
          ${top.slice(0, 10).map((v, i) => `
            <div class="px-admin__row">
              <div>
                <div class="px-admin__row-title">${i + 1}. ${userLink(v.user_id, v.name, { bare: true })}</div>
                <span class="px-admin__row-meta">${v.count || 0} notes · moyenne ${(v.avg || 0).toFixed(2)}</span>
              </div>
              <div class="px-admin__row-actions"><span class="px-admin__stars">${"★".repeat(Math.round(v.avg || 0))}${"☆".repeat(5 - Math.round(v.avg || 0))}</span></div>
            </div>`).join("")}
        </div>
      </section>` : ""}
      <section class="px-admin__section">
        <h3>Derniers avis · ${reviews.length}</h3>
        <div class="px-admin__list" data-admin-reviews></div>
      </section>`;
    const rl = panel.querySelector("[data-admin-reviews]");
    if (!reviews.length) {
      rl.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Aucun avis.</div>`;
    } else {
      reviews.forEach((rv) => {
        const when = rv.created_at ? new Date(rv.created_at * 1000).toLocaleDateString("fr-FR") : "—";
        const row = document.createElement("div");
        row.className = "px-admin__row";
        row.innerHTML = `
          <div>
            <div class="px-admin__row-title">${userLink(rv.rater_id, rv.rater_name, { bare: true })} <em style="color:var(--ink-4);font-style:normal"> → </em> ${userLink(rv.rated_id, rv.rated_name, { bare: true })}</div>
            <span class="px-admin__row-meta">${escapeHtml((rv.comment || "—").slice(0, 120))} · ${when}</span>
          </div>
          <div class="px-admin__row-actions"><span class="px-admin__stars">${"★".repeat(rv.rating || 0)}${"☆".repeat(5 - (rv.rating || 0))}</span></div>`;
        rl.appendChild(row);
      });
    }
  }

  /* ─── Embeds editor ─── */
  /* ─── Règlement site (markdown) ─── */
  async adminRenderSiteRules(panel) {
    let data = {};
    try {
      data = await getJSON(`${API}/site-reglement`) || {};
    } catch (_) {}
    const currentContent = (data.content || "").trim() || this.defaultReglementMarkdown();
    const currentTitle = data.title || "Le règlement *de la maison*";
    const currentLead = data.lead || "Les enchères Paladium sont publiques, tenues par des modérateurs humains, et arbitrées selon les règles suivantes. Participer, c'est accepter ce cadre.";

    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Règlement du site</h3>
        <p class="px-form__hint" style="margin:-4px 0 12px">
          Markdown supporté : <code>## titre</code>, paragraphes, <code>**gras**</code>, <code>*italique*</code>, <code>[texte](url)</code>.
        </p>
        <form class="px-form" data-admin-site-rules-form style="background:transparent;border:0;padding:0">
          <div class="px-form__field">
            <label class="px-form__lbl">Titre principal (markdown inline pour <code>*emphase*</code>)</label>
            <input type="text" name="title" maxlength="240" value="${escapeHtml(currentTitle)}" placeholder="Le règlement *de la maison*">
          </div>
          <div class="px-form__field">
            <label class="px-form__lbl">Intro (paragraphe sous le titre)</label>
            <textarea name="lead" rows="3" maxlength="2000" style="font-family:var(--ff-sans)">${escapeHtml(currentLead)}</textarea>
          </div>
          <div class="px-form__field">
            <label class="px-form__lbl">Corps du règlement</label>
            <textarea name="content" rows="20" style="font-family:var(--ff-mono);font-size:13px;line-height:1.55">${escapeHtml(currentContent)}</textarea>
          </div>
          <div class="px-form__actions">
            <button type="submit" class="px-btn px-btn--primary">Enregistrer le règlement</button>
            <button type="button" class="px-btn px-btn--ghost" data-admin-site-rules-preview>Aperçu</button>
            <span class="px-form__hint">Les visiteurs verront ce contenu sur l'onglet « Règlement ».</span>
          </div>
        </form>
        <div data-admin-site-rules-preview-box class="px-rules" style="margin-top:18px;display:none"></div>
      </section>`;

    const form = panel.querySelector("[data-admin-site-rules-form]");
    const preview = panel.querySelector("[data-admin-site-rules-preview-box]");
    const previewBtn = panel.querySelector("[data-admin-site-rules-preview]");

    previewBtn.addEventListener("click", () => {
      const fd = new FormData(form);
      const title = (fd.get("title") || "").toString();
      const lead = (fd.get("lead") || "").toString();
      const text = (fd.get("content") || "").toString();
      preview.innerHTML = `
        <header class="px-rules__hero">
          <span class="px-rules__eyebrow">Règlement</span>
          <h1 class="px-rules__title">${this.renderReglementInline(title)}</h1>
          <p class="px-rules__lead">${escapeHtml(lead)}</p>
        </header>
        <article class="px-rules__art">${this.renderReglementMarkdown(text)}</article>`;
      preview.style.display = preview.style.display === "none" ? "" : "none";
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const body = {
        title: (fd.get("title") || "").toString(),
        description: (fd.get("content") || "").toString(),
        footer_text: (fd.get("lead") || "").toString(),
        sections: [],
      };
      try {
        const r = await fetch(`${API}/admin/embeds/site_rules`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
          body: JSON.stringify(body),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        toast("success", "Règlement enregistré", "Les visiteurs voient déjà la nouvelle version.");
      } catch (err) {
        toast("error", "Enregistrement refusé", err.message || "Erreur.");
      }
    });
  }

  async adminRenderEmbeds(panel) {
    panel.innerHTML = `
      <section class="px-admin__section">
        <h3>Éditeur d'embeds Discord</h3>
        <div class="px-admin__filters">
          <button class="px-tab px-tab--active" type="button" data-embed-kind="rules">Règlement</button>
          <button class="px-tab" type="button" data-embed-kind="guide">Guide</button>
        </div>
        <div data-embed-editor>Chargement…</div>
      </section>`;
    panel.querySelectorAll("[data-embed-kind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        panel.querySelectorAll("[data-embed-kind]").forEach((b) => b.classList.remove("px-tab--active"));
        btn.classList.add("px-tab--active");
        this.loadEmbedKind(btn.dataset.embedKind);
      });
    });
    this.loadEmbedKind("rules");
  }

  async loadEmbedKind(kind) {
    const box = $("[data-embed-editor]");
    if (!box) return;
    box.innerHTML = `<div class="px-req__empty" style="padding:20px 0">Chargement…</div>`;
    let embed = {};
    try {
      const d = await getJSON(`${API}/admin/embeds/${encodeURIComponent(kind)}`);
      embed = d.embed || d || {};
    } catch (e) {}
    let channels = [];
    try {
      const d = await getJSON(`${API}/admin/text-channels`);
      channels = d.channels || [];
    } catch (e) {}

    // Initialize section state
    this.embedState = this.embedState || {};
    this.embedState[kind] = {
      title: embed.title || "",
      description: embed.description || "",
      color: embed.color ? "#" + Number(embed.color).toString(16).padStart(6, "0") : "",
      thumbnail_url: embed.thumbnail_url || "",
      image_url: embed.image_url || "",
      footer_text: embed.footer_text || "",
      sections: Array.isArray(embed.sections) ? embed.sections.map((s, i) => ({
        id: s.id || `s${Date.now()}${i}`,
        label: s.label || "",
        emoji: s.emoji || "",
        style: s.style || "secondary",
        description: s.description || "",
      })) : [],
    };

    box.innerHTML = `
      <div class="px-embed__editor">
        <form class="px-form px-embed__form" data-embed-form style="background:transparent;border:0;padding:0">
          <div class="px-form__field">
            <label class="px-form__lbl">Titre</label>
            <input type="text" name="title" value="${escapeHtml(this.embedState[kind].title)}">
          </div>
          <div class="px-form__field">
            <label class="px-form__lbl">Description (markdown, max 4096)</label>
            <textarea name="description" rows="8" style="font-family:var(--ff-sans)">${escapeHtml(this.embedState[kind].description)}</textarea>
          </div>
          <div class="px-form__grid">
            <div class="px-form__field">
              <label class="px-form__lbl">Couleur (hex)</label>
              <input type="text" name="color" value="${escapeHtml(this.embedState[kind].color)}" placeholder="#d4a24a">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Footer</label>
              <input type="text" name="footer_text" value="${escapeHtml(this.embedState[kind].footer_text)}" placeholder="Pied d'embed">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Image (URL)</label>
              <input type="text" name="image_url" value="${escapeHtml(this.embedState[kind].image_url)}">
            </div>
            <div class="px-form__field">
              <label class="px-form__lbl">Miniature (URL)</label>
              <input type="text" name="thumbnail_url" value="${escapeHtml(this.embedState[kind].thumbnail_url)}">
            </div>
          </div>

          <div class="px-embed__sections">
            <header class="px-embed__sec-head">
              <h4>Boutons / sections · <span data-embed-sec-count>${this.embedState[kind].sections.length}</span></h4>
              <button type="button" class="px-admin__btn" data-embed-sec-add>+ Ajouter un bouton</button>
            </header>
            <div class="px-embed__sec-list" data-embed-sec-list></div>
          </div>

          <div class="px-form__grid" style="margin-top:16px">
            <div class="px-form__field">
              <label class="px-form__lbl">Canal (pour envoi)</label>
              <select name="channel_id">
                <option value="">— choisir —</option>
                ${channels.map((c) => `<option value="${escapeHtml(String(c.id))}">#${escapeHtml(c.name)}</option>`).join("")}
              </select>
            </div>
          </div>
          <div class="px-form__actions">
            <button type="submit" class="px-btn px-btn--primary" data-embed-action="save">Enregistrer</button>
            <button type="button" class="px-btn px-btn--gold-outline" data-embed-action="send">Envoyer sur Discord</button>
            <button type="button" class="px-btn px-btn--ghost" data-embed-action="update">Mettre à jour le dernier envoi</button>
          </div>
        </form>

        <aside class="px-embed__preview">
          <header class="px-embed__preview-head">Aperçu</header>
          <div class="px-embed__preview-body" data-embed-preview></div>
          <div class="px-embed__preview-buttons" data-embed-preview-btns></div>
        </aside>
      </div>`;

    this.renderEmbedSections(kind);
    this.renderEmbedPreview(kind);

    const form = box.querySelector("[data-embed-form]");
    // Live-sync state on input
    form.addEventListener("input", () => {
      const fd = new FormData(form);
      const st = this.embedState[kind];
      st.title = (fd.get("title") || "").toString();
      st.description = (fd.get("description") || "").toString();
      st.color = (fd.get("color") || "").toString();
      st.footer_text = (fd.get("footer_text") || "").toString();
      st.image_url = (fd.get("image_url") || "").toString();
      st.thumbnail_url = (fd.get("thumbnail_url") || "").toString();
      this.renderEmbedPreview(kind);
    });

    box.querySelector("[data-embed-sec-add]").addEventListener("click", () => {
      this.embedState[kind].sections.push({
        id: `s${Date.now()}`,
        label: "Nouveau",
        emoji: "",
        style: "secondary",
        description: "",
      });
      this.renderEmbedSections(kind);
      this.renderEmbedPreview(kind);
    });

    const doPut = async () => {
      const st = this.embedState[kind];
      const body = {
        title: st.title,
        description: st.description,
        footer_text: st.footer_text,
        image_url: st.image_url,
        thumbnail_url: st.thumbnail_url,
        sections: st.sections,
      };
      const colorStr = (st.color || "").replace("#", "").trim();
      if (colorStr) body.color = parseInt(colorStr, 16);
      const r = await fetch(`${API}/admin/embeds/${encodeURIComponent(kind)}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    };
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try { await doPut(); toast("success", "Embed enregistré"); }
      catch (err) { toast("error", "Enregistrement refusé", err.message); }
    });
    form.querySelector('[data-embed-action="send"]').addEventListener("click", async () => {
      const channelId = (new FormData(form).get("channel_id") || "").toString();
      if (!channelId) { toast("error", "Choisissez un canal"); return; }
      try {
        await doPut();
        await postJSON(`${API}/admin/embeds/${encodeURIComponent(kind)}/send`, { channel_id: Number(channelId) });
        toast("success", "Embed envoyé sur Discord");
      } catch (err) { toast("error", "Envoi refusé", err.message); }
    });
    form.querySelector('[data-embed-action="update"]').addEventListener("click", async () => {
      try {
        await doPut();
        await postJSON(`${API}/admin/embeds/${encodeURIComponent(kind)}/update`, {});
        toast("success", "Message mis à jour");
      } catch (err) { toast("error", "Mise à jour refusée", err.message); }
    });
  }

  renderEmbedSections(kind) {
    const list = $("[data-embed-sec-list]");
    const count = $("[data-embed-sec-count]");
    if (!list) return;
    const sections = this.embedState[kind].sections;
    if (count) count.textContent = sections.length;
    list.innerHTML = "";
    if (!sections.length) {
      list.innerHTML = `<div class="px-req__empty" style="padding:14px">Aucun bouton. Cliquez sur + pour en ajouter.</div>`;
      return;
    }
    sections.forEach((s, idx) => {
      const card = document.createElement("div");
      card.className = "px-embed__sec-card";
      card.innerHTML = `
        <div class="px-embed__sec-row">
          <div class="px-form__field">
            <label class="px-form__lbl">Libellé</label>
            <input type="text" data-sec-field="label" value="${escapeHtml(s.label)}" placeholder="Règles">
          </div>
          <div class="px-form__field" style="max-width:80px">
            <label class="px-form__lbl">Emoji</label>
            <input type="text" data-sec-field="emoji" value="${escapeHtml(s.emoji)}" placeholder="📜" maxlength="8">
          </div>
          <div class="px-form__field" style="max-width:140px">
            <label class="px-form__lbl">Style</label>
            <select data-sec-field="style">
              <option value="primary"   ${s.style === "primary" ? "selected" : ""}>Primaire (bleu)</option>
              <option value="secondary" ${s.style === "secondary" ? "selected" : ""}>Secondaire</option>
              <option value="success"   ${s.style === "success" ? "selected" : ""}>Succès (vert)</option>
              <option value="danger"    ${s.style === "danger" ? "selected" : ""}>Danger (rouge)</option>
            </select>
          </div>
          <div class="px-embed__sec-actions">
            <button type="button" class="px-admin__btn" data-sec-up    title="Monter">↑</button>
            <button type="button" class="px-admin__btn" data-sec-down  title="Descendre">↓</button>
            <button type="button" class="px-admin__btn px-admin__btn--deny" data-sec-del title="Supprimer">×</button>
          </div>
        </div>
        <div class="px-form__field" style="margin-top:10px">
          <label class="px-form__lbl">Contenu (affiché quand l'utilisateur clique sur le bouton)</label>
          <textarea rows="3" data-sec-field="description" style="font-family:var(--ff-sans)">${escapeHtml(s.description)}</textarea>
        </div>`;
      card.querySelectorAll("[data-sec-field]").forEach((input) => {
        input.addEventListener("input", () => {
          s[input.dataset.secField] = input.value;
          this.renderEmbedPreview(kind);
        });
      });
      card.querySelector("[data-sec-up]").addEventListener("click", () => {
        if (idx > 0) {
          const arr = this.embedState[kind].sections;
          [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
          this.renderEmbedSections(kind);
          this.renderEmbedPreview(kind);
        }
      });
      card.querySelector("[data-sec-down]").addEventListener("click", () => {
        const arr = this.embedState[kind].sections;
        if (idx < arr.length - 1) {
          [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
          this.renderEmbedSections(kind);
          this.renderEmbedPreview(kind);
        }
      });
      card.querySelector("[data-sec-del]").addEventListener("click", () => {
        this.embedState[kind].sections.splice(idx, 1);
        this.renderEmbedSections(kind);
        this.renderEmbedPreview(kind);
      });
      list.appendChild(card);
    });
  }

  renderEmbedPreview(kind) {
    const body = $("[data-embed-preview]");
    const btns = $("[data-embed-preview-btns]");
    if (!body) return;
    const st = this.embedState[kind];
    const color = (st.color || "#d4a24a").replace(/[^#0-9a-fA-F]/g, "") || "#d4a24a";
    body.innerHTML = `
      <div class="px-embed__preview-stripe" style="background:${escapeHtml(color.startsWith("#") ? color : "#" + color)}"></div>
      <div class="px-embed__preview-inner">
        ${st.title ? `<div class="px-embed__preview-title">${escapeHtml(st.title)}</div>` : ""}
        ${st.description ? `<div class="px-embed__preview-desc">${escapeHtml(st.description).replace(/\n/g, "<br>")}</div>` : ""}
        ${st.image_url ? `<img class="px-embed__preview-image" src="${escapeHtml(st.image_url)}" alt="">` : ""}
        ${st.footer_text ? `<div class="px-embed__preview-footer">${escapeHtml(st.footer_text)}</div>` : ""}
      </div>`;
    if (btns) {
      if (!st.sections.length) { btns.innerHTML = ""; return; }
      btns.innerHTML = st.sections.map((s) => {
        if (!s.label) return "";
        const style = s.style || "secondary";
        return `<span class="px-embed__btn px-embed__btn--${style}">${s.emoji ? escapeHtml(s.emoji) + " " : ""}${escapeHtml(s.label)}</span>`;
      }).join("");
    }
  }

  /* ══════════════════════════════════════════════════════════
     MODAL — lot detail + bidding
     ══════════════════════════════════════════════════════════ */
  async openModal(auctionId) {
    if (!auctionId) return;
    const modal = $("[data-modal]");
    if (!modal) return;

    // Close drawer if open
    this.closeDrawer();

    modal.hidden = false;
    document.body.classList.add("modal-open");
    this.modal.open = true;
    this.modal.auctionId = auctionId;

    // Reset panels
    $("[data-modal-history]").innerHTML = `<li class="px-modal__history-empty">Chargement de l'historique…</li>`;
    const chatBox = $("[data-modal-chat]");
    if (chatBox) chatBox.innerHTML = `<li class="px-chat__empty">Chargement du salon…</li>`;

    // Reset tab state
    this.setModalTab("history");
    this.bindModalChatForm();
    this.bindModalAutobidForm();
    this.bindModalTabs();

    try {
      await this.fetchModalData();
    } catch (e) {
      toast("error", "Impossible de charger l'objet", e.message);
      this.closeModal();
      return;
    }

    // Load chat + autobid in parallel
    this.loadAuctionChat(auctionId).catch(() => {});
    if (this.session.logged_in) this.loadAutobid(auctionId).catch(() => {});

    // Start modal countdown ticker
    if (this.modal.timerHandle) clearInterval(this.modal.timerHandle);
    this.modal.timerHandle = setInterval(() => this.tickModalCountdown(), 1000);

    // Start modal poll
    if (this.modal.pollHandle) clearInterval(this.modal.pollHandle);
    this.modal.pollHandle = setInterval(() => {
      this.fetchModalData().catch(() => {});
      if (this.modal.activeTab === "chat") this.loadAuctionChat(this.modal.auctionId).catch(() => {});
    }, POLL.modal);

    // Focus first button
    setTimeout(() => $("[data-modal-bid-input]")?.focus(), 200);
  }

  /* ----- Modal tabs ----- */
  bindModalTabs() {
    $$("[data-modal-tab]").forEach((btn) => {
      if (btn.__bound) return;
      btn.__bound = true;
      btn.addEventListener("click", () => this.setModalTab(btn.dataset.modalTab));
    });
  }
  setModalTab(name) {
    this.modal.activeTab = name;
    $$("[data-modal-tab]").forEach((b) => b.classList.toggle("px-modal__tab--active", b.dataset.modalTab === name));
    $$("[data-modal-pane]").forEach((p) => { p.hidden = p.dataset.modalPane !== name; });
  }

  /* ----- Auction chat ----- */
  async loadAuctionChat(auctionId) {
    const box = $("[data-modal-chat]");
    const cnt = $("[data-modal-chat-cnt]");
    if (!box || !auctionId) return;
    let d;
    try {
      d = await getJSON(`${API}/${encodeURIComponent(auctionId)}/chat?limit=80`);
    } catch (e) {
      box.innerHTML = `<li class="px-chat__empty">Salon indisponible.</li>`;
      return;
    }
    const msgs = d.messages || [];
    if (cnt) cnt.textContent = `${msgs.length}`;
    if (!msgs.length) {
      box.innerHTML = `<li class="px-chat__empty">Aucun message. Soyez le premier à commenter cet objet.</li>`;
      return;
    }
    box.innerHTML = "";
    msgs.slice(-80).forEach((m) => {
      const initial = (m.username || "?").slice(0, 1).toUpperCase();
      const avatar = m.avatar_hash && m.user_id
        ? `https://cdn.discordapp.com/avatars/${m.user_id}/${m.avatar_hash}.png?size=64`
        : null;
      const when = m.created_at ? new Date(m.created_at * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "";
      const li = document.createElement("li");
      li.className = "px-chat__msg";
      li.innerHTML = `
        <div class="px-chat__msg-avatar">
          ${avatar ? `<img src="${avatar}" alt="">` : `<span>${escapeHtml(initial)}</span>`}
        </div>
        <div class="px-chat__msg-body">
          <div class="px-chat__msg-head">
            <span class="px-chat__msg-who">${userLink(m.user_id, m.username || "anonyme", { bare: true })}</span>
            <span class="px-chat__msg-time">${when}</span>
          </div>
          <div class="px-chat__msg-text">${escapeHtml(m.content || "")}</div>
        </div>`;
      box.appendChild(li);
    });
    box.scrollTop = box.scrollHeight;
  }

  bindModalChatForm() {
    const form = $("[data-modal-chat-form]");
    if (!form || form.__bound) return;
    form.__bound = true;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!this.session.logged_in) {
        toast("error", "Connexion requise", "Connectez-vous pour commenter.");
        return;
      }
      const input = $("[data-modal-chat-input]");
      const val = (input?.value || "").trim();
      if (!val) return;
      try {
        await postJSON(`${API}/${encodeURIComponent(this.modal.auctionId)}/chat`, { content: val });
        input.value = "";
        await this.loadAuctionChat(this.modal.auctionId);
      } catch (err) {
        toast("error", "Message refusé", err.message || "Erreur.");
      }
    });
  }

  /* ----- Autobid ----- */
  async loadAutobid(auctionId) {
    const panel = $("[data-modal-autobid]");
    if (!panel) return;
    panel.style.display = "";
    try {
      const d = await getJSON(`${API}/${encodeURIComponent(auctionId)}/auto-bid`);
      const current = Number(d.auto_bid || 0);
      const stateEl = $("[data-autobid-state]");
      const cancelBtn = $("[data-autobid-cancel]");
      const input = $("[data-autobid-input]");
      if (stateEl) {
        if (current > 0) { stateEl.textContent = `activée · ${fmtMoney(current, this.modal.data?.currency || "$")}`; stateEl.classList.add("is-on"); }
        else { stateEl.textContent = "inactive"; stateEl.classList.remove("is-on"); }
      }
      if (cancelBtn) cancelBtn.style.display = current > 0 ? "" : "none";
      if (input && current > 0) input.value = String(current);
    } catch (e) {
      panel.style.display = this.session.logged_in ? "" : "none";
    }
  }

  bindModalAutobidForm() {
    const form = $("[data-autobid-form]");
    if (form && !form.__bound) {
      form.__bound = true;
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!this.session.logged_in) { toast("error", "Connexion requise", "Connectez-vous pour activer l'enchère automatique."); return; }
        const input = $("[data-autobid-input]");
        const val = Number((input?.value || "").replace(/[^\d]/g, ""));
        const min = minBidFor(this.modal.data?.current_bid || this.modal.data?.starting_price || 0);
        if (val < min) {
          toast("error", "Plafond trop bas", `Le minimum est ${fmtMoney(min, this.modal.data?.currency || "$")}.`);
          return;
        }
        try {
          await postJSON(`${API}/${encodeURIComponent(this.modal.auctionId)}/auto-bid`, { max_amount: val });
          toast("success", "Enchère automatique activée", `Plafond fixé à ${fmtMoney(val, this.modal.data?.currency || "$")}.`);
          await this.loadAutobid(this.modal.auctionId);
        } catch (err) {
          toast("error", "Activation refusée", err.message || "Erreur.");
        }
      });
    }
    const cancel = $("[data-autobid-cancel]");
    if (cancel && !cancel.__bound) {
      cancel.__bound = true;
      cancel.addEventListener("click", async () => {
        try {
          await fetch(`${API}/${encodeURIComponent(this.modal.auctionId)}/auto-bid`, {
            method: "DELETE",
            headers: { "X-CSRF-Token": getCsrf() },
            credentials: "same-origin",
          });
          toast("info", "Enchère automatique désactivée");
          await this.loadAutobid(this.modal.auctionId);
        } catch (err) {
          toast("error", "Désactivation impossible", err.message || "Erreur.");
        }
      });
    }
  }

  closeModal() {
    const modal = $("[data-modal]");
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove("modal-open");
    this.modal.open = false;
    this.modal.auctionId = null;
    this.modal.data = null;
    if (this.modal.pollHandle) { clearInterval(this.modal.pollHandle); this.modal.pollHandle = null; }
    if (this.modal.timerHandle) { clearInterval(this.modal.timerHandle); this.modal.timerHandle = null; }
  }

  async fetchModalData() {
    const id = this.modal.auctionId;
    if (!id) return;
    const [detail, bids] = await Promise.all([
      getJSON(`${API}/${encodeURIComponent(id)}`),
      getJSON(`${API}/${encodeURIComponent(id)}/bids`).catch(() => ({ bids: [] })),
    ]);

    this.modal.data = detail;
    if (this.modal.initialRemain === 0 || !this.modal.initialRemain) {
      this.modal.initialRemain = detail.remaining_seconds || detail.end_time
        ? Math.max(1, (detail.end_time || 0) - (Date.now() / 1000))
        : 3600;
    }
    detail._lastSync = Date.now() / 1000;

    this.renderModalDetail(detail);
    this.renderModalHistory(bids.bids || detail.bid_history || []);
    this.tickModalCountdown();
  }

  renderModalDetail(a) {
    const setTxt = (sel, val) => { const el = $(sel); if (el) el.textContent = val; };
    const cur = a.currency || "$";

    setTxt("[data-modal-title]", a.title || "Sans titre");
    setTxt("[data-modal-desc]", a.description && a.description.length > 3 ? a.description : "Objet présenté à la vente publique. Placez votre enchère.");
    setTxt("[data-modal-cat]", (a.category_name || "divers").replace(/[^\p{L}\p{N} ·&'-]/gu, "").trim() || "divers");
    const sellerSlot = $("[data-modal-seller]");
    if (sellerSlot) {
      sellerSlot.innerHTML = a.creator_id
        ? userLink(a.creator_id, a.creator_name || "anonyme", { bare: true })
        : escapeHtml(a.creator_name || "anonyme");
    }
    setTxt("[data-modal-bids]", a.total_bids ?? 0);

    // Update the big currency glyph in the bid input
    const currEl = $("[data-modal-currency]");
    if (currEl) currEl.textContent = cur === "PB" ? "PB" : "$";
    if (currEl) currEl.classList.toggle("px-modal__currency--pb", cur === "PB");

    const priceEl = $("[data-modal-price]");
    const newPrice = fmtMoneyFull(a.current_bid || a.starting_price, cur);
    if (priceEl) {
      if (this.modal.lastPrice != null && this.modal.lastPrice !== newPrice) {
        priceEl.classList.remove("is-flash");
        void priceEl.offsetWidth;
        priceEl.classList.add("is-flash");
      }
      priceEl.textContent = newPrice;
      this.modal.lastPrice = newPrice;
    }

    const bidderEl = $("[data-modal-bidder]");
    if (bidderEl) {
      if (a.bidder_name && a.bidder_name !== "???") {
        bidderEl.innerHTML = a.current_bidder_id
          ? userLink(a.current_bidder_id, a.bidder_name, { bare: true })
          : escapeHtml(a.bidder_name);
        bidderEl.style.color = "";
      } else {
        bidderEl.textContent = "première mise à venir";
        bidderEl.style.color = "var(--ink-3)";
      }
    }

    setTxt("[data-modal-start]", fmtMoney(a.starting_price, cur));
    setTxt("[data-modal-autoext]", a.auto_extend ? "activée" : "—");

    // Date de l'enchère — visible sur les enchères PENDING / ENDED
    const endRow = $("[data-modal-end-row]");
    if (endRow) {
      const showDate = (a.status === "PENDING" || a.status === "ENDED") && a.end_time;
      if (showDate) {
        const d = new Date(a.end_time * 1000);
        setTxt("[data-modal-end]", d.toLocaleString("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
        endRow.style.display = "";
      } else {
        endRow.style.display = "none";
      }
    }

    const buyRow = $("[data-modal-buy-row]");
    const buyEl = $("[data-modal-buy]");
    const buyBtn = $("[data-modal-buynow]");
    const buySide = $("[data-modal-buy-side]");
    if (a.buy_now_price) {
      if (buyRow) buyRow.style.display = "";
      if (buyEl) buyEl.textContent = fmtMoney(a.buy_now_price, cur);
      if (buyBtn) buyBtn.style.display = "";
      if (buySide) buySide.textContent = fmtMoney(a.buy_now_price, cur);
    } else {
      if (buyRow) buyRow.style.display = "none";
      if (buyBtn) buyBtn.style.display = "none";
    }

    // Auth wall vs form
    const wall = $("[data-modal-wall]");
    const form = $("[data-modal-form]");
    if (this.session.logged_in && a.status === "ACTIVE") {
      if (wall) wall.style.display = "none";
      if (form) form.style.display = "";
      // Set min bid placeholder
      const input = $("[data-modal-bid-input]");
      const min = minBidFor(a.current_bid || a.starting_price);
      if (input && !input.value) input.placeholder = fmtInt(min);
      const minLbl = $("[data-modal-min]");
      if (minLbl) minLbl.textContent = fmtMoney(min, cur);
    } else if (a.status !== "ACTIVE") {
      if (wall) {
        wall.style.display = "";
        wall.innerHTML = `<div class="px-modal__wall-txt"><b>Cet objet est clôturé.</b>Le marteau est tombé — les inscriptions sont figées.</div>`;
      }
      if (form) form.style.display = "none";
    } else {
      if (wall) {
        wall.style.display = "";
        wall.innerHTML = `
          <div class="px-modal__wall-txt">
            <b>Connectez-vous pour participer.</b>
            L'accès est libre après authentification via Discord.
          </div>
          <a class="px-btn px-btn--primary" href="/login?next=/auctions">Se connecter</a>
        `;
      }
      if (form) form.style.display = "none";
    }

    this.syncFavoriteUI();
  }

  renderModalHistory(bids) {
    const root = $("[data-modal-history]");
    const cnt = $("[data-modal-history-cnt]");
    if (!root) return;
    if (cnt) cnt.textContent = `${bids.length} mise${bids.length > 1 ? "s" : ""}`;
    if (!bids.length) {
      root.innerHTML = `<li class="px-modal__history-empty">En attente d'une première enchère.</li>`;
      return;
    }
    const cur = (this.modal.data && this.modal.data.currency) || "$";
    const sorted = [...bids].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    root.innerHTML = "";
    sorted.slice(0, 50).forEach((b) => {
      const li = document.createElement("li");
      li.innerHTML = `
        <div class="px-modal__history-who">
          ${userLink(b.user_id, b.user_name || "anonyme", { bare: true })}
          <span class="px-modal__history-time">${fmtRelTime(b.timestamp)}</span>
        </div>
        <span class="px-modal__history-amt">${fmtMoney(b.amount, cur)}</span>
      `;
      root.appendChild(li);
    });
  }

  tickModalCountdown() {
    const a = this.modal.data;
    if (!a) return;
    const lastSync = a._lastSync || Date.now() / 1000;
    const elapsed = (Date.now() / 1000) - lastSync;
    const remain = Math.max(0, (a.remaining_seconds || 0) - elapsed);

    const total = this.modal.initialRemain || Math.max(remain, 1);
    const pct = Math.max(0, Math.min(1, 1 - (remain / total)));
    const fill = $("[data-modal-fill]");
    if (fill) fill.style.transform = `scaleX(${1 - pct})`;

    const status = $("[data-modal-status]");
    if (status) {
      status.classList.remove("is-warn", "is-hot");
      if (remain <= 0) {
        status.textContent = "ADJUGÉ — vente clôturée";
        status.classList.add("is-hot");
      } else if (remain < 60) {
        status.textContent = `DERNIÈRES SECONDES · ${fmtRemain(remain)}`;
        status.classList.add("is-hot");
      } else if (remain < 600) {
        status.textContent = `Le marteau s'approche · ${fmtRemain(remain)}`;
        status.classList.add("is-warn");
      } else {
        status.textContent = `Plateau en cours · ${fmtRemain(remain)}`;
      }
    }
  }

  applyQuickBid(kind) {
    const a = this.modal.data;
    if (!a) return;
    const input = $("[data-modal-bid-input]");
    if (!input) return;
    const current = Number(a.current_bid || a.starting_price || 0);
    let value;
    if (kind === "min") {
      value = minBidFor(current);
    } else {
      const pct = Number(kind) / 100;
      value = Math.max(minBidFor(current), Math.round(current * (1 + pct)));
    }
    input.value = String(value);
    this.validateBidInput();
    input.focus();
  }

  validateBidInput() {
    const input = $("[data-modal-bid-input]");
    const err = $("[data-modal-hint-err]");
    const submit = $("[data-modal-submit]");
    if (!input || !this.modal.data) return;
    const raw = input.value.replace(/[^\d]/g, "");
    input.value = raw;
    const val = Number(raw);
    const min = minBidFor(this.modal.data.current_bid || this.modal.data.starting_price || 0);
    if (!raw) {
      if (err) { err.style.display = "none"; err.textContent = ""; }
      if (submit) submit.disabled = true;
      return;
    }
    if (val < min) {
      if (err) { err.style.display = ""; err.textContent = `minimum ${fmtMoney(min)}`; }
      if (submit) submit.disabled = true;
      return;
    }
    if (err) { err.style.display = "none"; err.textContent = ""; }
    if (submit) submit.disabled = false;
  }

  async submitBid() {
    const input = $("[data-modal-bid-input]");
    const submit = $("[data-modal-submit]");
    if (!input || !this.modal.data || !this.modal.auctionId) return;
    const val = Number(input.value.replace(/[^\d]/g, ""));
    const min = minBidFor(this.modal.data.current_bid || this.modal.data.starting_price || 0);
    const cur = this.modal.data.currency || "$";
    if (val < min) {
      toast("error", "Enchère trop basse", `Le minimum est ${fmtMoney(min, cur)}.`);
      return;
    }

    if (submit) { submit.classList.add("is-loading"); submit.disabled = true; }
    try {
      const res = await postJSON(`${API}/${encodeURIComponent(this.modal.auctionId)}/bid`, { amount: val });
      if (res.needs_verify) {
        toast("info", "Vérification requise", "Ouvrez le lien envoyé par le bot Discord.");
      } else {
        toast("success", "Enchère enregistrée", `Votre mise de ${fmtMoney(val, cur)} a été placée.`);
        input.value = "";
        await this.fetchModalData();
        await this.refreshAuctions().catch(() => {});
      }
    } catch (e) {
      if (e.code === "login_required") {
        toast("error", "Connexion requise", "Connectez-vous pour placer une enchère.");
        this.renderModalDetail(this.modal.data);
      } else {
        toast("error", "Enchère refusée", e.message || "Erreur inconnue.");
      }
    } finally {
      if (submit) { submit.classList.remove("is-loading"); submit.disabled = false; }
    }
  }

  async submitBuyNow() {
    if (!this.modal.data || !this.modal.auctionId) return;
    const btn = $("[data-modal-buynow]");
    if (btn) { btn.classList.add("is-loading"); btn.disabled = true; }
    try {
      const res = await postJSON(`${API}/${encodeURIComponent(this.modal.auctionId)}/buy_now`);
      if (res.needs_verify) {
        toast("info", "Vérification requise", "Ouvrez le lien envoyé par le bot Discord.");
      } else {
        const cur = this.modal.data.currency || "$";
        toast("success", "Objet adjugé", `Vous avez acquis cet objet pour ${fmtMoney(res.price || this.modal.data.buy_now_price, cur)}.`);
        await this.refreshAuctions().catch(() => {});
        this.closeModal();
      }
    } catch (e) {
      if (e.code === "login_required") {
        toast("error", "Connexion requise", "Connectez-vous pour l'achat immédiat.");
      } else {
        toast("error", "Achat refusé", e.message || "Erreur inconnue.");
      }
    } finally {
      if (btn) { btn.classList.remove("is-loading"); btn.disabled = false; }
    }
  }

  async toggleFavorite(auctionId, fromModal = false) {
    if (!this.session.logged_in) {
      toast("error", "Connexion requise", "Connectez-vous pour marquer un favori.");
      return;
    }
    try {
      // Guild id from a known auction in feed, fallback to 0
      let guildId = 0;
      const found = this.feedRaw.find((a) => a.auction_id === auctionId);
      if (found && found.guild_id) guildId = Number(found.guild_id);
      else if (this.modal.data && this.modal.data.guild_id) guildId = Number(this.modal.data.guild_id);

      const res = await postJSON(`${API}/${encodeURIComponent(auctionId)}/favorite`, { guild_id: guildId });
      if (res.added) {
        this.favorites.add(auctionId);
        toast("success", "Favori ajouté", "Cet objet figure désormais dans votre pupitre.");
      } else {
        this.favorites.delete(auctionId);
        toast("info", "Favori retiré", "L'objet a été retiré de vos favoris.");
      }
      this.syncFavoriteUI();
    } catch (e) {
      toast("error", "Favori impossible", e.message || "Erreur inconnue.");
    }
  }

  /* ══════════════════════════════════════════════════════════
     DRAWER — my bids + favorites
     ══════════════════════════════════════════════════════════ */
  async openDrawer() {
    const d = $('[data-drawer="mybids"]');
    if (!d) return;
    d.hidden = false;
    const wall = $("[data-drawer-wall]");
    const body = $("[data-drawer-body]");
    if (!this.session.logged_in) {
      if (wall) wall.style.display = "";
      if (body) body.style.display = "none";
      return;
    }
    if (wall) wall.style.display = "none";
    if (body) body.style.display = "";
    await Promise.all([
      this.loadMyBids(),
      this.loadMyFavorites(),
    ]);
  }

  closeDrawer() {
    const d = $('[data-drawer="mybids"]');
    if (d) d.hidden = true;
  }

  async loadMyBids() {
    const list = $("[data-drawer-bids]");
    const cnt  = $("[data-drawer-bids-cnt]");
    if (!list) return;
    list.innerHTML = `<li class="px-drawer__empty">Chargement…</li>`;
    try {
      const data = await getJSON(`${API}/my-bids`);
      const rows = data.auctions || [];
      if (cnt) cnt.textContent = `${rows.length} actives`;
      if (!rows.length) {
        list.innerHTML = `<li class="px-drawer__empty">Aucune enchère en cours. Lancez-vous.</li>`;
        return;
      }
      list.innerHTML = "";
      rows.slice(0, 20).forEach((a) => {
        const li = document.createElement("li");
        const cat = (a.category_name || "divers").replace(/[^\p{L}\p{N} ·&'-]/gu, "").trim() || "divers";
        li.innerHTML = `
          <div>
            <div class="px-drawer__item-title">${escapeHtml(a.title || "Sans titre")}</div>
            <span class="px-drawer__item-meta">${escapeHtml(cat).slice(0, 24)} · ${fmtRemain(a.remaining_seconds || 0)}</span>
          </div>
          <div class="px-drawer__item-amt">
            ${fmtMoney(a.current_bid || 0, a.currency || "$")}
            <small>${a.total_bids || 0} enchères</small>
          </div>
        `;
        li.addEventListener("click", () => {
          this.closeDrawer();
          this.openModal(a.auction_id);
        });
        list.appendChild(li);
      });
    } catch (e) {
      list.innerHTML = `<li class="px-drawer__empty">Impossible de charger vos enchères.</li>`;
    }
  }

  async loadMyFavorites() {
    const list = $("[data-drawer-favs]");
    const cnt  = $("[data-drawer-favs-cnt]");
    if (!list) return;
    list.innerHTML = `<li class="px-drawer__empty">Chargement…</li>`;
    try {
      const data = await getJSON(`${API}/favorites`);
      const rows = data.auctions || [];
      if (cnt) cnt.textContent = `${rows.length}`;
      if (!rows.length) {
        list.innerHTML = `<li class="px-drawer__empty">Aucun favori pour l'instant.</li>`;
        return;
      }
      list.innerHTML = "";
      rows.slice(0, 20).forEach((a) => {
        const li = document.createElement("li");
        li.innerHTML = `
          <div>
            <div class="px-drawer__item-title">${escapeHtml(a.title || "Sans titre")}</div>
            <span class="px-drawer__item-meta">${escapeHtml(a.creator_name || "—")}</span>
          </div>
          <div class="px-drawer__item-amt">
            ${fmtMoney(a.current_bid || 0, a.currency || "$")}
            <small>${a.status === "ACTIVE" ? fmtRemain(a.remaining_seconds || 0) : "clôturé"}</small>
          </div>
        `;
        li.addEventListener("click", () => {
          this.closeDrawer();
          this.openModal(a.auction_id);
        });
        list.appendChild(li);
      });
    } catch (e) {
      list.innerHTML = `<li class="px-drawer__empty">Impossible de charger vos favoris.</li>`;
    }
  }
}

/* ───────────── boot ───────────── */
const house = new House();
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => house.start());
} else {
  house.start();
}
