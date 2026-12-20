// The Orbit forum client. Sign-in is Telegram Mini App initData, sent as a
// header on each API call and verified server-side; this script holds no
// secrets and trusts nothing it renders — every string from the API goes in
// with textContent, never as markup, and user links are never clickable.
(function () {
  "use strict";

  var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  var initData = tg && typeof tg.initData === "string" ? tg.initData : "";
  if (tg) {
    try { tg.ready(); tg.expand(); } catch (e) { /* older clients */ }
  }

  var REACTIONS = [["crown", "♛"], ["fire", "🔥"], ["idea", "💡"], ["check", "✅"], ["pray", "🙏"]];
  var me = null; // { signedIn, userId, isAdmin, rank, newAccount } from /api/orbit/spaces

  function el(id) { return document.getElementById(id); }
  function status(msg) { var n = el("orbit-status"); if (n) n.textContent = msg || ""; }

  function api(path, body) {
    var opts = {
      method: body ? "POST" : "GET",
      headers: initData ? { "x-telegram-init-data": initData } : {},
      credentials: "same-origin",
    };
    if (body) {
      opts.headers["content-type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { status: res.status, data: data };
      });
    });
  }

  function make(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  function fmtDate(secs) {
    if (!secs) return "";
    var d = new Date(secs * 1000);
    return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
  }
  function paragraphs(container, body) {
    String(body || "").split(/\n{2,}/).forEach(function (para) {
      if (!para.trim()) return;
      var p = make("p");
      para.trim().split("\n").forEach(function (line, i) {
        if (i) p.appendChild(document.createElement("br"));
        p.appendChild(document.createTextNode(line));
      });
      container.appendChild(p);
    });
  }

  function reactionBar(kind, post) {
    var bar = make("p", "orbit-reactions");
    REACTIONS.forEach(function (pair) {
      var n = Number((post.reactions || {})[pair[0]] || 0);
      var btn = make("button", "btn btn--ghost btn--sm", pair[1] + (n ? " " + n : ""));
      btn.type = "button";
      btn.setAttribute("data-orbit-react", "");
      btn.setAttribute("data-kind", kind);
      btn.setAttribute("data-id", String(post.id));
      btn.setAttribute("data-reaction", pair[0]);
      btn.setAttribute("aria-pressed", post.myReaction === pair[0] ? "true" : "false");
      bar.appendChild(btn);
      bar.appendChild(document.createTextNode(" "));
    });
    var report = make("button", "btn btn--ghost btn--sm", "Report");
    report.type = "button";
    report.setAttribute("data-orbit-report", "");
    report.setAttribute("data-kind", kind);
    report.setAttribute("data-id", String(post.id));
    bar.appendChild(report);
    return bar;
  }

  function statusBadge(post) {
    if (post.status === "flagged") return make("span", "badge badge--amber", "Held for review");
    if (post.status === "hidden") return make("span", "badge badge--red", "Hidden by reports");
    if (post.status === "removed") return make("span", "badge badge--red", "Removed");
    return null;
  }

  function threadCard(t) {
    var card = make("article", "card");
    var h = make("h3");
    if (t.pinned) h.appendChild(document.createTextNode("📌 "));
    var link = make("a", null, t.title);
    link.href = "/orbit/thread/" + t.id;
    h.appendChild(link);
    var badge = statusBadge(t);
    if (badge) { h.appendChild(document.createTextNode(" ")); h.appendChild(badge); }
    if (t.locked) { h.appendChild(document.createTextNode(" ")); h.appendChild(make("span", "badge badge--grey", "Locked")); }
    card.appendChild(h);
    card.appendChild(make("p", "muted",
      t.authorName + " · " + fmtDate(t.createdAt) + " · " +
      t.replyCount + (t.replyCount === 1 ? " reply" : " replies")));
    card.appendChild(reactionBar("thread", t));
    return card;
  }

  function renderThreadDetail(container, data) {
    while (container.firstChild) container.removeChild(container.firstChild);
    var t = data.thread;
    var card = make("article", "card");
    var h = make("h2", null, (t.pinned ? "📌 " : "") + t.title);
    card.appendChild(h);
    var badge = statusBadge(t);
    if (badge) card.appendChild(badge);
    card.appendChild(make("p", "muted", t.authorName + " · " + fmtDate(t.createdAt) + (t.locked ? " · Locked" : "")));
    paragraphs(card, t.body);
    card.appendChild(reactionBar("thread", t));
    if (me && me.isAdmin) card.appendChild(moderateBar("thread", t));
    container.appendChild(card);
    container.appendChild(make("h2", null, "Replies"));
    if (!data.replies.length) container.appendChild(make("p", null, "No replies yet."));
    data.replies.forEach(function (p) {
      var reply = make("article", "card");
      var meta = make("p", "muted", p.authorName + " · " + fmtDate(p.createdAt));
      if (p.best) { meta.appendChild(document.createTextNode(" ")); meta.appendChild(make("span", "badge badge--green", "Best answer")); }
      var rb = statusBadge(p);
      if (rb) { meta.appendChild(document.createTextNode(" ")); meta.appendChild(rb); }
      reply.appendChild(meta);
      paragraphs(reply, p.body);
      reply.appendChild(reactionBar("reply", p));
      if (me && (me.isAdmin || me.userId === t.authorId)) {
        var best = make("button", "btn btn--ghost btn--sm", p.best ? "Unmark best answer" : "Mark best answer");
        best.type = "button";
        best.setAttribute("data-orbit-best", "");
        best.setAttribute("data-thread-id", String(t.id));
        best.setAttribute("data-reply-id", String(p.best ? "" : p.id));
        var wrap = make("p");
        wrap.appendChild(best);
        reply.appendChild(wrap);
      }
      if (me && me.isAdmin) reply.appendChild(moderateBar("reply", p));
      container.appendChild(reply);
    });
    if (!t.locked) {
      var form = make("form", "tool");
      form.id = "orbit-reply";
      form.setAttribute("data-thread-id", String(t.id));
      var area = make("textarea");
      area.id = "orbit-reply-body";
      area.maxLength = 4000;
      area.rows = 4;
      area.placeholder = "Plain text reply. Education only.";
      area.setAttribute("aria-label", "Reply");
      var btn = make("button", "btn btn--lime btn--sm", "Reply");
      btn.type = "submit";
      form.appendChild(area);
      form.appendChild(btn);
      container.appendChild(form);
      bindReplyForm(form);
    } else {
      container.appendChild(make("p", null, "This thread is locked."));
    }
  }

  function moderateBar(kind, post) {
    var bar = make("p");
    var actions = kind === "thread"
      ? [[post.pinned ? "unpin" : "pin", post.pinned ? "Unpin" : "Pin"],
         [post.locked ? "unlock" : "lock", post.locked ? "Unlock" : "Lock"],
         ["approve", "Approve"], ["remove", "Remove"]]
      : [["approve", "Approve"], ["remove", "Remove"]];
    actions.forEach(function (pair) {
      var btn = make("button", "btn btn--ghost btn--sm", pair[1]);
      btn.type = "button";
      btn.setAttribute("data-orbit-moderate", "");
      btn.setAttribute("data-kind", kind);
      btn.setAttribute("data-id", String(post.id));
      btn.setAttribute("data-action", pair[0]);
      bar.appendChild(btn);
      bar.appendChild(document.createTextNode(" "));
    });
    return bar;
  }

  function fail(r, fallback) {
    status((r.data && r.data.message) || fallback);
  }

  function bindReplyForm(form) {
    if (!form || form.getAttribute("data-bound")) return;
    form.setAttribute("data-bound", "1");
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var body = (el("orbit-reply-body") || {}).value || "";
      status("Posting…");
      api("/api/orbit/replies", { threadId: Number(form.getAttribute("data-thread-id")), body: body })
        .then(function (r) {
          if (r.status === 201) { status(r.data.message || "Reply posted."); window.location.reload(); }
          else fail(r, "Could not post that reply.");
        })
        .catch(function () { status("Could not reach the server. Try again."); });
    });
  }

  function bindNewThreadForm(form) {
    if (!form) return;
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      status("Posting…");
      api("/api/orbit/threads", {
        space: form.getAttribute("data-space"),
        title: (el("orbit-title") || {}).value || "",
        body: (el("orbit-body") || {}).value || "",
      }).then(function (r) {
        if (r.status === 201 && r.data.id) {
          status(r.data.message || "Thread posted.");
          window.location.href = "/orbit/thread/" + r.data.id;
        } else fail(r, "Could not start that thread.");
      }).catch(function () { status("Could not reach the server. Try again."); });
    });
  }

  // Delegated buttons: reactions, reports, best answer, moderation.
  document.addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button") : null;
    if (!btn) return;
    if (!initData) { status("Open The Orbit from Telegram to do that."); return; }
    if (btn.hasAttribute("data-orbit-react")) {
      api("/api/orbit/react", {
        kind: btn.getAttribute("data-kind"),
        id: Number(btn.getAttribute("data-id")),
        reaction: btn.getAttribute("data-reaction"),
      }).then(function (r) {
        if (r.data && r.data.ok) window.location.reload();
        else fail(r, "Could not react.");
      }).catch(function () { status("Could not reach the server."); });
    } else if (btn.hasAttribute("data-orbit-report")) {
      // Two-step confirm (prompt() is unreliable in Telegram webviews).
      if (!btn.getAttribute("data-armed")) {
        btn.setAttribute("data-armed", "1");
        btn.textContent = "Confirm report?";
        status("Tap Confirm report to send this to moderators.");
        return;
      }
      api("/api/orbit/report", {
        kind: btn.getAttribute("data-kind"),
        id: Number(btn.getAttribute("data-id")),
        reason: "",
      }).then(function (r) {
        if (r.data && r.data.ok) { status(r.data.message || "Reported."); window.location.reload(); }
        else fail(r, "Could not report that post.");
      }).catch(function () { status("Could not reach the server."); });
    } else if (btn.hasAttribute("data-orbit-best")) {
      var replyId = btn.getAttribute("data-reply-id");
      api("/api/orbit/best", {
        threadId: Number(btn.getAttribute("data-thread-id")),
        replyId: replyId ? Number(replyId) : null,
      }).then(function (r) {
        if (r.data && r.data.ok) window.location.reload();
        else fail(r, "Could not mark the best answer.");
      }).catch(function () { status("Could not reach the server."); });
    } else if (btn.hasAttribute("data-orbit-moderate")) {
      api("/api/orbit/moderate", {
        kind: btn.getAttribute("data-kind"),
        id: Number(btn.getAttribute("data-id")),
        action: btn.getAttribute("data-action"),
      }).then(function (r) {
        if (r.data && r.data.ok) window.location.reload();
        else fail(r, "Could not moderate that post.");
      }).catch(function () { status("Could not reach the server."); });
    }
  });

  function revealControls() {
    var signedIn = !!(me && me.signedIn);
    var notice = el("orbit-signed-out");
    if (notice) notice.hidden = signedIn;
    var form = el("orbit-new-thread");
    if (form) form.hidden = !signedIn;
    var reply = el("orbit-reply");
    if (reply) reply.hidden = !signedIn;
    document.querySelectorAll("[data-admin-only]").forEach(function (n) {
      n.hidden = !(me && me.isAdmin);
    });
    document.querySelectorAll("[data-orbit-best]").forEach(function (n) {
      var authorId = Number(n.getAttribute("data-author-id") || 0);
      n.hidden = !(signedIn && (me.isAdmin || me.userId === authorId));
    });
    if (signedIn) status(me.newAccount
      ? "Signed in. New accounts can reply and react; threads and links open after 24 hours."
      : "Signed in with Telegram. ♛");
  }

  function loadLockedSpace() {
    var list = el("orbit-threads");
    if (!list || !list.getAttribute("data-locked")) return;
    if (!initData) return;
    api("/api/orbit/threads?space=" + encodeURIComponent(list.getAttribute("data-space")))
      .then(function (r) {
        while (list.firstChild) list.removeChild(list.firstChild);
        if (r.status === 200 && r.data.ok) {
          if (!r.data.threads.length) list.appendChild(make("p", null, "No threads here yet."));
          r.data.threads.forEach(function (t) { list.appendChild(threadCard(t)); });
        } else {
          list.appendChild(make("p", null, (r.data && r.data.message) || "This space is for members."));
          var form = el("orbit-new-thread");
          if (form) form.hidden = true;
        }
      })
      .catch(function () { status("Could not reach the server."); });
  }

  function loadLockedThread() {
    var box = el("orbit-thread");
    if (!box || !box.getAttribute("data-locked")) return;
    if (!initData) return;
    api("/api/orbit/thread?id=" + encodeURIComponent(box.getAttribute("data-thread-id")))
      .then(function (r) {
        if (r.status === 200 && r.data.ok) renderThreadDetail(box, r.data);
        else {
          while (box.firstChild) box.removeChild(box.firstChild);
          box.appendChild(make("p", null, (r.data && r.data.message) || "Thread not found."));
        }
      })
      .catch(function () { status("Could not reach the server."); });
  }

  bindNewThreadForm(el("orbit-new-thread"));
  bindReplyForm(el("orbit-reply"));

  if (initData) {
    api("/api/orbit/spaces").then(function (r) {
      if (r.status === 200 && r.data.ok) me = r.data;
      revealControls();
      loadLockedSpace();
      loadLockedThread();
    }).catch(function () {
      revealControls();
      loadLockedSpace();
      loadLockedThread();
    });
  } else {
    revealControls();
  }
})();
