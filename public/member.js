// Member + Research Archive pages. Sign-in is Telegram Mini App initData,
// sent as a header on each API call and verified server-side; this script
// holds no secrets and trusts nothing it renders — every string from the
// API goes in with textContent, never as markup.
(function () {
  "use strict";

  var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  var initData = tg && typeof tg.initData === "string" ? tg.initData : "";
  if (tg) {
    try { tg.ready(); tg.expand(); } catch (e) { /* older clients */ }
  }

  function el(id) { return document.getElementById(id); }
  function show(id, on) { var n = el(id); if (n) n.hidden = !on; }
  function text(id, value) { var n = el(id); if (n) n.textContent = value; }

  function api(path) {
    return fetch(path, {
      headers: initData ? { "x-telegram-init-data": initData } : {},
      credentials: "same-origin",
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { status: res.status, data: data };
      });
    });
  }

  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  // ---- /member -----------------------------------------------------------

  function renderMember(me) {
    text("member-status", "Signed in with Telegram. ♛");
    show("member-signed-out", false);
    show("member-card", true);
    show("member-referral", true);

    var name = me.user && me.user.firstName ? me.user.firstName : "Titan";
    text("member-name", "Welcome, " + name);
    var badge = el("member-tier");
    if (badge) {
      badge.textContent = me.isAdmin && !me.tier ? "Team" : me.tierName ? me.tierName + " member" : "Free account";
      badge.className = "badge " + (me.tier || me.isAdmin ? "badge--green" : "badge--grey");
    }
    if (me.tier && me.accessUntilIso) {
      text("member-access", "Access through " + fmtDate(me.accessUntilIso) +
        ". Memberships renew automatically in Telegram Stars; manage or cancel in Telegram Settings › My Stars.");
    } else if (me.isAdmin) {
      text("member-access", "Team account: member areas are unlocked.");
    } else {
      text("member-access", "No active membership yet. The free channel and the Vault are always open, and memberships live in the bot under /members.");
    }
    text("member-bonus", me.bonusDays > 0
      ? "Referral bonus: " + me.bonusDays + " day" + (me.bonusDays === 1 ? "" : "s") +
        (me.tier ? " included in your access date above." : " waiting for when you join.")
      : "");
    text("member-academy", "Titan Academy: " + me.academy.completed + " of " + me.academy.total + " lessons passed.");
    text("member-scan", "Scanner: " + me.scan.note);

    text("member-referral-link", me.referral.link);
    text("member-invites", "Invited: " + me.referral.invited + " · Joined the club: " + me.referral.joined +
      ". Each member who joins through your link adds +" + me.referral.bonusDaysEach + " days.");

    var copyBtn = el("member-copy");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var done = function () { text("member-copy-state", "Copied ✓"); };
        var fail = function () { text("member-copy-state", "Copy failed — long-press the link above."); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(me.referral.link).then(done, fail);
        } else {
          fail();
        }
      });
    }
  }

  function memberSignedOut(message) {
    text("member-status", message || "Not signed in.");
    show("member-signed-out", true);
    show("member-card", false);
    show("member-referral", false);
  }

  function initMember() {
    if (!initData) {
      memberSignedOut("Not signed in — this page needs Telegram.");
      return;
    }
    api("/api/me").then(function (r) {
      if (r.status === 200 && r.data && r.data.ok) renderMember(r.data);
      else memberSignedOut("Sign-in could not be verified. Reopen this page from the bot and try again.");
    }).catch(function () {
      memberSignedOut("Could not reach the server. Check your connection and reopen from the bot.");
    });
  }

  // ---- /archive ----------------------------------------------------------

  var archiveNotes = [];

  function renderArchive() {
    var list = el("archive-list");
    if (!list) return;
    while (list.firstChild) list.removeChild(list.firstChild);
    var days = Number((el("archive-when") || {}).value || 0);
    var cutoff = days > 0 ? Date.now() - days * 86400000 : 0;
    var shown = archiveNotes.filter(function (n) {
      return !cutoff || new Date(n.createdAtIso).getTime() >= cutoff;
    });
    if (!shown.length) {
      var empty = document.createElement("p");
      empty.textContent = archiveNotes.length
        ? "Nothing in that date range. Try a wider range or a different search."
        : "Nothing here yet for your tier. New briefings and notes land here as they are published.";
      list.appendChild(empty);
      return;
    }
    shown.forEach(function (n) {
      var card = document.createElement("article");
      card.className = "card";
      var meta = document.createElement("p");
      var badge = document.createElement("span");
      badge.className = "badge badge--grey";
      badge.textContent = (n.kind === "brief" ? "Weekly briefing" : "Research desk note") + " · " + n.tierName + "+";
      meta.appendChild(badge);
      var when = document.createElement("span");
      when.textContent = "  " + fmtDate(n.createdAtIso);
      meta.appendChild(when);
      var title = document.createElement("h3");
      title.textContent = n.title;
      card.appendChild(meta);
      card.appendChild(title);
      String(n.body || "").split(/\n+/).forEach(function (para) {
        if (!para.trim()) return;
        var p = document.createElement("p");
        p.textContent = para;
        card.appendChild(p);
      });
      if (n.truncated) {
        var more = document.createElement("p");
        more.textContent = "… (trimmed here — the full text is in the bot)";
        card.appendChild(more);
      }
      list.appendChild(card);
    });
  }

  function loadArchive() {
    var q = (el("archive-q") || {}).value || "";
    var kind = (el("archive-kind") || {}).value || "";
    var params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (kind) params.set("kind", kind);
    var path = "/api/archive" + (params.toString() ? "?" + params.toString() : "");
    text("archive-status", "Loading…");
    api(path).then(function (r) {
      if (r.status === 200 && r.data && r.data.ok) {
        archiveNotes = r.data.notes || [];
        text("archive-status", archiveNotes.length
          ? archiveNotes.length + " item" + (archiveNotes.length === 1 ? "" : "s") + " for your tier. " + (r.data.nfa || "")
          : "Signed in. " + (r.data.nfa || ""));
        show("archive-filters", true);
        show("archive-signed-out", false);
        renderArchive();
      } else if (r.status === 403) {
        archiveNotes = [];
        text("archive-status", (r.data && r.data.message) || "The archive is for members.");
        show("archive-filters", false);
        show("archive-signed-out", false);
        renderArchive();
      } else {
        text("archive-status", "Sign-in could not be verified. Reopen this page from the bot and try again.");
        show("archive-signed-out", true);
        show("archive-filters", false);
      }
    }).catch(function () {
      text("archive-status", "Could not reach the server. Check your connection and reopen from the bot.");
      show("archive-signed-out", true);
    });
  }

  function initArchive() {
    if (!initData) {
      text("archive-status", "Not signed in — this page needs Telegram.");
      show("archive-signed-out", true);
      return;
    }
    var form = el("archive-filters");
    if (form) {
      form.addEventListener("submit", function (ev) { ev.preventDefault(); loadArchive(); });
    }
    var when = el("archive-when");
    if (when) when.addEventListener("change", renderArchive);
    loadArchive();
  }

  if (el("member-status")) initMember();
  if (el("archive-status")) initArchive();
})();
