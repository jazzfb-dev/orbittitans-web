// The Orbit client. Pages are rendered (and sanitised) on the server; this
// script only adds interactions: posting, reactions, reports, moderation,
// image resizing, sharing and the live chat. Chat text from other people is
// always inserted with textContent, never as markup.
(function () {
  "use strict";

  var tg = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? window.Telegram.WebApp : null;
  var initData = tg ? tg.initData : "";
  if (tg) { try { tg.ready(); tg.expand(); } catch (e) { /* older clients */ } }

  var main = document.getElementById("orbit-main");
  if (!main) return;

  function headers(extra) {
    var h = { "x-orbit": "1" };
    if (initData) h["x-telegram-init-data"] = initData;
    for (var k in extra || {}) h[k] = extra[k];
    return h;
  }

  function call(path, body, opts) {
    opts = opts || {};
    var isRaw = body instanceof Blob;
    return fetch(path, {
      method: opts.method || "POST",
      credentials: "same-origin",
      headers: headers(isRaw ? { "content-type": body.type } : body ? { "content-type": "application/json" } : {}),
      body: isRaw ? body : body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { data.status = res.status; return data; });
    }).catch(function () { return { ok: false, message: "Network problem. Check your connection and try again." }; });
  }

  var toastTimer;
  function toast(msg) {
    var t = document.querySelector(".orb-toast");
    if (!t) { t = document.createElement("div"); t.className = "orb-toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3200);
  }

  // Inside Telegram there is no cookie: fetch the same page body with
  // initData so the person sees their signed-in view.
  function refresh(path) {
    path = path || main.getAttribute("data-path") || location.pathname;
    return fetch("/api/orbit/frag?path=" + encodeURIComponent(path), { headers: headers(), credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.html) return;
        closeChats();
        main.innerHTML = d.html; // server-rendered and escaped, same as the page itself
        if (d.title) document.title = d.title;
        if (location.hash) { var el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }
      }).catch(function () {});
  }
  if (initData && main.querySelector('[data-signed-in="0"], .orb-space--locked')) refresh();

  function go(url) {
    if (url.split("#")[0] === location.pathname + location.search) {
      if (initData) refresh().then(function () { if (url.indexOf("#") > -1) location.hash = url.split("#")[1]; });
      else { location.hash = url.split("#")[1] || ""; location.reload(); }
    } else location.href = url;
  }

  // ---- images: resize in the browser (also strips EXIF location) -------------
  function resize(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return reject(new Error("Use a PNG, JPEG, WebP or GIF image."));
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var max = 1280, w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, max / Math.max(w, h));
        var canvas = document.createElement("canvas");
        canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        var tryQ = function (q) {
          canvas.toBlob(function (blob) {
            if (!blob) return reject(new Error("Couldn't read that image."));
            if (blob.size > 400 * 1024 && q > 0.45) return tryQ(q - 0.15);
            if (blob.size > 400 * 1024) return reject(new Error("That image is too large even after resizing."));
            resolve(blob);
          }, "image/webp", q);
        };
        tryQ(0.82);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Couldn't read that image.")); };
      img.src = url;
    });
  }

  function uploadIfAny(form) {
    var input = form.querySelector('input[type="file"]');
    if (!input || !input.files || !input.files[0]) return Promise.resolve(null);
    return resize(input.files[0]).then(function (blob) {
      return call("/api/orbit/image", blob).then(function (r) {
        if (!r.ok) throw new Error(r.message || "Image upload failed.");
        return r.imageId;
      });
    });
  }

  // ---- forms -------------------------------------------------------------------
  document.addEventListener("submit", function (e) {
    var form = e.target;
    var kind = form.getAttribute("data-orb-form");
    if (kind) {
      e.preventDefault();
      var msg = form.querySelector(".orb-form__msg");
      var btn = form.querySelector('button[type="submit"]');
      var say = function (t, ok) { if (msg) { msg.textContent = t; msg.classList.toggle("is-ok", !!ok); } };
      btn.disabled = true;
      say("Posting…", true);
      uploadIfAny(form).then(function (imageId) {
        var f = form.elements;
        var data = { body: f.body.value, imageId: imageId };
        if (kind === "thread") { data.space = form.getAttribute("data-space"); data.title = f.title.value; data.tags = f.tags.value; }
        else data.threadId = Number(form.getAttribute("data-thread"));
        return call("/api/orbit/" + kind, data);
      }).then(function (r) {
        btn.disabled = false;
        if (!r.ok) return say(r.message || "That didn't post. Please try again.");
        say("Posted ✓", true);
        if (tg && tg.HapticFeedback) try { tg.HapticFeedback.notificationOccurred("success"); } catch (x) {}
        go(r.url);
      }).catch(function (err) { btn.disabled = false; say(err.message || "That didn't post."); });
      return;
    }
    if (form.hasAttribute("data-orb-chat-form")) {
      e.preventDefault();
      var input = form.querySelector("input");
      var panel = form.closest("[data-orb-chat]");
      if (panel && panel._ws && panel._ws.readyState === 1 && input.value.trim()) {
        panel._ws.send(JSON.stringify({ type: "say", text: input.value }));
        input.value = "";
      }
    }
  });

  // ---- clicks ------------------------------------------------------------------
  var reportPost = null;
  document.addEventListener("click", function (e) {
    var t = e.target.closest("button, a");
    if (!t) return;

    if (t.hasAttribute("data-orb-react")) {
      var counter = t.querySelector("[data-n]");
      t.disabled = true;
      call("/api/orbit/react", { postId: Number(t.getAttribute("data-post")), kind: t.getAttribute("data-orb-react") }).then(function (r) {
        t.disabled = false;
        if (!r.ok) return toast(r.message || "That didn't work.");
        t.classList.toggle("is-on", r.on);
        t.setAttribute("aria-pressed", String(r.on));
        counter.textContent = r.count || "";
        if (tg && tg.HapticFeedback) try { tg.HapticFeedback.selectionChanged(); } catch (x) {}
      });
    } else if (t.hasAttribute("data-orb-report")) {
      reportPost = Number(t.getAttribute("data-orb-report"));
      var dlg = document.getElementById("orb-report-dialog");
      if (dlg && dlg.showModal) dlg.showModal();
    } else if (t.hasAttribute("data-orb-best")) {
      call("/api/orbit/best", { threadId: Number(t.getAttribute("data-thread")), postId: Number(t.getAttribute("data-orb-best")) }).then(function (r) {
        if (!r.ok) return toast(r.message || "That didn't work.");
        go(location.pathname + (r.best ? "#p" + r.best : ""));
      });
    } else if (t.hasAttribute("data-orb-delete")) {
      if (!window.confirm("Delete this post? This can't be undone.")) return;
      call("/api/orbit/delete", { postId: Number(t.getAttribute("data-orb-delete")) }).then(function (r) {
        if (!r.ok) return toast(r.message || "That didn't work.");
        go(r.url);
      });
    } else if (t.hasAttribute("data-orb-mod")) {
      call("/api/orbit/mod", { action: t.getAttribute("data-orb-mod"), postId: Number(t.getAttribute("data-post")) || undefined, threadId: Number(t.getAttribute("data-thread")) || undefined }).then(function (r) {
        if (!r.ok) return toast(r.message || "That didn't work.");
        toast("Done ✓");
        go(location.pathname + location.search);
      });
    } else if (t.hasAttribute("data-orb-quote")) {
      var form = document.querySelector('[data-orb-form="reply"]');
      if (!form) return;
      var post = document.getElementById("p" + t.getAttribute("data-orb-quote"));
      var name = post ? post.querySelector(".orb-author").textContent : "";
      var text = post ? post.querySelector(".orb-md").innerText.trim().split("\n")[0].slice(0, 140) : "";
      var ta = form.elements.body;
      ta.value = "> " + name + ": " + text + "\n\n" + ta.value;
      ta.focus();
      form.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (t.hasAttribute("data-orb-share") && navigator.share && !tg) {
      e.preventDefault();
      navigator.share({ title: t.getAttribute("data-title"), url: t.getAttribute("data-url") }).catch(function () {});
    } else if (t.hasAttribute("data-orb-share") && tg) {
      e.preventDefault();
      try { tg.openTelegramLink(t.href); } catch (x) { location.href = t.href; }
    } else if (t.hasAttribute("data-orb-logout")) {
      call("/api/orbit/logout", {}).then(function () { location.reload(); });
    } else if (t.hasAttribute("data-orb-chat-toggle")) {
      toggleChat(t.closest("[data-orb-chat]"), t);
    } else if (t.hasAttribute("data-orb-chat-del")) {
      var p = t.closest("[data-orb-chat]");
      if (p && p._ws) p._ws.send(JSON.stringify({ type: "del", id: Number(t.getAttribute("data-orb-chat-del")) }));
    }
  });

  document.addEventListener("close", function (e) {
    if (!e.target.matches || !e.target.matches("#orb-report-dialog")) return;
    var dlg = e.target;
    if (dlg.returnValue !== "send" || !reportPost) return;
    var checked = dlg.querySelector('input[name="reason"]:checked');
    call("/api/orbit/report", { postId: reportPost, reason: checked ? checked.value : "Other" }).then(function (r) {
      toast(r.message || (r.ok ? "Thanks for the report." : "That didn't work."));
      if (r.held) go(location.pathname);
    });
    reportPost = null;
  }, true);

  // ---- live chat -------------------------------------------------------------
  function closeChats() {
    var panels = document.querySelectorAll("[data-orb-chat]");
    for (var i = 0; i < panels.length; i++) if (panels[i]._ws) { panels[i]._closing = true; panels[i]._ws.close(); }
  }

  function line(panel, m, me) {
    var log = panel.querySelector(".orb-chat__log");
    var li = document.createElement("li");
    li.id = "c" + m.id;
    var who = document.createElement("span");
    who.className = "who";
    who.textContent = m.name + (m.team ? " · Team" : m.tier ? " · " + m.tier.charAt(0).toUpperCase() + m.tier.slice(1) : "");
    var text = document.createElement("span");
    text.textContent = m.text;
    var when = document.createElement("time");
    when.className = "when";
    var d = new Date(m.at * 1000);
    when.dateTime = d.toISOString();
    when.textContent = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    li.appendChild(who); li.appendChild(text); li.appendChild(when);
    if (me && me.team) {
      var del = document.createElement("button");
      del.type = "button"; del.className = "orb-link"; del.textContent = "remove";
      del.setAttribute("data-orb-chat-del", String(m.id));
      li.appendChild(document.createTextNode(" ")); li.appendChild(del);
    }
    var atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.appendChild(li);
    while (log.children.length > 200) log.removeChild(log.firstChild);
    if (atBottom) log.scrollTop = log.scrollHeight;
  }

  function sys(panel, text) {
    var li = document.createElement("li");
    li.className = "sys";
    li.textContent = text;
    var log = panel.querySelector(".orb-chat__log");
    log.appendChild(li);
    log.scrollTop = log.scrollHeight;
  }

  function connect(panel, attempt) {
    if (initData) {
      // Swap initData for a 60-second ticket; never put initData in a URL.
      call("/api/orbit/chat-ticket", { space: panel.getAttribute("data-orb-chat") }).then(function (r) {
        if (panel._closing || !document.body.contains(panel)) return;
        if (!r.ok || !r.ticket) return sys(panel, "Live chat isn't available right now.");
        openSocket(panel, attempt, "?ticket=" + encodeURIComponent(r.ticket));
      });
      return;
    }
    openSocket(panel, attempt, "");
  }

  function openSocket(panel, attempt, query) {
    var proto = location.protocol === "https:" ? "wss://" : "ws://";
    var url = proto + location.host + "/api/orbit/chat/" + panel.getAttribute("data-orb-chat") + query;
    var ws;
    try { ws = new WebSocket(url); } catch (e) { return sys(panel, "Live chat isn't available right now."); }
    panel._ws = ws;
    panel._closing = false;
    var me = null, ping;
    ws.onopen = function () { attempt = 0; ping = setInterval(function () { if (ws.readyState === 1) ws.send('{"type":"ping"}'); }, 30000); };
    ws.onmessage = function (ev) {
      var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (d.type === "hello") {
        me = d.me;
        panel.querySelector(".orb-chat__log").textContent = "";
        if (!d.history.length) sys(panel, "No messages yet. Say hello ♛");
        d.history.forEach(function (m) { line(panel, m, me); });
        setOnline(panel, d.online);
      } else if (d.type === "msg") line(panel, d.m, me);
      else if (d.type === "del") { var li = document.getElementById("c" + d.id); if (li) li.remove(); }
      else if (d.type === "online") setOnline(panel, d.n);
      else if (d.type === "error") toast(d.message);
    };
    ws.onclose = function () {
      clearInterval(ping);
      if (panel._closing || !document.body.contains(panel)) return;
      var wait = Math.min(30000, 1000 * Math.pow(2, attempt || 0));
      sys(panel, "Disconnected. Reconnecting…");
      setTimeout(function () { if (!panel._closing && document.body.contains(panel)) connect(panel, (attempt || 0) + 1); }, wait);
    };
  }

  function setOnline(panel, n) {
    var el = panel.querySelector("[data-orb-online]");
    if (el) el.textContent = n ? "· " + n + " here" : "";
  }

  function toggleChat(panel, btn) {
    if (!panel) return;
    var body = panel.querySelector(".orb-chat__body");
    var open = body.hidden;
    body.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    btn.textContent = open ? "Close" : "Open";
    if (open) connect(panel, 0);
    else if (panel._ws) { panel._closing = true; panel._ws.close(); panel._ws = null; setOnline(panel, 0); }
  }
})();
