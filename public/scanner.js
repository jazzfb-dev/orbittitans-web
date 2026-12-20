// Token risk scanner client. All server/external strings are rendered with
// textContent only — never innerHTML — so token names cannot inject markup.
(function () {
  "use strict";
  var form = document.getElementById("scan-form");
  var chainEl = document.getElementById("scan-chain");
  var addressEl = document.getElementById("scan-address");
  var submitEl = document.getElementById("scan-submit");
  var resultsEl = document.getElementById("scan-results");
  if (!form || !chainEl || !addressEl || !submitEl || !resultsEl) return;

  // Prefill from ?chain=&address= (value assignment only; no auto-scan, so a
  // shared link never burns someone's free daily scans).
  try {
    var params = new URLSearchParams(window.location.search);
    var qChain = params.get("chain");
    if (qChain && Array.prototype.some.call(chainEl.options, function (o) { return o.value === qChain; }))
      chainEl.value = qChain;
    var qAddress = params.get("address");
    if (qAddress) addressEl.value = qAddress.slice(0, 80);
  } catch (e) { /* prefill is optional */ }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showMessage(text, isNotice) {
    resultsEl.replaceChildren(el("p", isNotice ? "notice" : "muted", text));
  }

  var LEVEL = {
    red: { badge: "badge badge--red", label: "Serious risk flags" },
    amber: { badge: "badge badge--amber", label: "Risk flags found" },
    grey: { badge: "badge badge--grey", label: "No major flags / not enough data" },
  };
  var MARK = { pass: "✓", fail: "✕", unknown: "?" };

  function render(result) {
    var level = LEVEL[result.level] || LEVEL.grey;
    // Low-data guard: many unknown checks must not read as clean.
    if (result.lowData && result.level === "grey")
      level = { badge: level.badge, label: "Not enough data — treat as unknown" };
    else if (result.lowData)
      level = { badge: level.badge, label: level.label + " · low data" };
    var card = el("section", "card");
    var heading = el("h2");
    var title = (result.token && (result.token.name || result.token.symbol)) || "Token";
    if (result.token && result.token.name && result.token.symbol)
      title += " (" + result.token.symbol + ")";
    heading.appendChild(document.createTextNode(title + " "));
    heading.appendChild(el("span", level.badge, level.label));
    card.appendChild(heading);
    card.appendChild(el("p", "mono-addr", (result.chainLabel || result.chain) + " · " + result.address));
    card.appendChild(el("p", null, result.summary || ""));

    var list = el("ul", "checks");
    (Array.isArray(result.checks) ? result.checks : []).forEach(function (c) {
      var li = el("li");
      var status = MARK[c.status] ? c.status : "unknown";
      var mark = el("span", "mark mark--" + status, MARK[status]);
      mark.setAttribute("aria-hidden", "true");
      li.appendChild(mark);
      li.appendChild(el("span", "sr-only", status + ": "));
      var text = el("span");
      text.appendChild(el("strong", null, String(c.label || c.id || "Check") + ". "));
      text.appendChild(document.createTextNode(String(c.detail || "")));
      li.appendChild(text);
      list.appendChild(li);
    });
    card.appendChild(list);

    var meta = [];
    if (Array.isArray(result.sources) && result.sources.length)
      meta.push("Sources: " + result.sources.join(", "));
    if (result.cached) meta.push("cached result (under an hour old)");
    if (meta.length) card.appendChild(el("p", "muted", meta.join(" · ")));
    card.appendChild(el("p", "disclaimer", String(result.disclaimer ||
      "NFA. Education and research only, not financial advice or a recommendation. High risk: you can lose everything. DYOR.")));
    resultsEl.replaceChildren(card);
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var address = addressEl.value.trim();
    if (!address) { showMessage("Paste a contract address first.", true); addressEl.focus(); return; }
    submitEl.disabled = true;
    resultsEl.setAttribute("aria-busy", "true");
    showMessage("Scanning for risk flags…", false);

    var headers = { "content-type": "application/json" };
    // If opened inside Telegram as a Mini App, the verified member tier is
    // recognised server-side (Pro+ has no daily cap). Absent elsewhere.
    try {
      var initData = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData;
      if (initData) headers["x-telegram-init-data"] = initData;
    } catch (e) { /* optional */ }

    var controller = window.AbortController ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 25000) : null;
    fetch("/api/scan", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ chain: chainEl.value, address: address }),
      signal: controller ? controller.signal : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (res.ok && data) { render(data); return; }
        var message = (data && data.message) ||
          (res.status === 429 ? "Free daily scan limit reached. Try again tomorrow, or scan in the bot as a Pro member."
            : res.status === 400 ? "That address does not look valid for the selected chain."
            : "The data sources did not answer. Try again in a minute.");
        showMessage(message, true);
      });
    }).catch(function () {
      showMessage("Network error — check your connection and try again.", true);
    }).then(function () {
      if (timer) clearTimeout(timer);
      submitEl.disabled = false;
      resultsEl.removeAttribute("aria-busy");
    });
  });
})();
