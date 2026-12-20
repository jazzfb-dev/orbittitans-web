// Scam alerts client: refreshes the board from /api/scams and submits
// reports. textContent only — alert/report strings never become markup.
// The server already rendered the board, so no-JS and fetch failure still work.
(function () {
  "use strict";

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  var listEl = document.getElementById("scam-list");
  if (listEl && window.fetch) {
    fetch("/api/scams", { headers: { accept: "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.alerts) || !data.alerts.length) return;
        var cards = data.alerts.map(function (a) {
          var card = el("article", "card");
          var heading = el("h3");
          heading.appendChild(document.createTextNode(String(a.title || "Alert") + " "));
          var severity = ["high", "medium", "info"].indexOf(a.severity) >= 0 ? a.severity : "info";
          heading.appendChild(el("span",
            "badge " + (severity === "high" ? "badge--red" : severity === "medium" ? "badge--amber" : "badge--grey"),
            severity));
          card.appendChild(heading);
          card.appendChild(el("p", null, String(a.body || "")));
          return card;
        });
        listEl.replaceChildren.apply(listEl, cards);
      })
      .catch(function () { /* keep the server-rendered board */ });
  }

  var form = document.getElementById("report-form");
  var statusEl = document.getElementById("report-status");
  if (!form || !statusEl) return;
  var reporterEl = document.getElementById("report-reporter");
  var detailsEl = document.getElementById("report-details");
  var submitEl = document.getElementById("report-submit");
  if (!reporterEl || !detailsEl || !submitEl) return;

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var details = detailsEl.value.trim();
    if (details.length < 10) {
      statusEl.replaceChildren(el("p", "notice",
        "Tell us a little more: who contacted you, from where, and what they asked you to do."));
      detailsEl.focus();
      return;
    }
    submitEl.disabled = true;
    statusEl.replaceChildren(el("p", "muted", "Sending…"));
    fetch("/api/scams/report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reporter: reporterEl.value.trim(), details: details }),
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (res.ok) {
          form.reset();
          statusEl.replaceChildren(el("p", "notice",
            (data && data.message) || "Thanks — report received for human review."));
        } else {
          statusEl.replaceChildren(el("p", "notice",
            (data && data.message) || "That report could not be sent. Please tell the team in the Vault instead."));
        }
      });
    }).catch(function () {
      statusEl.replaceChildren(el("p", "notice",
        "Network error — your report was not sent. Please try again or tell the team in the Vault."));
    }).then(function () { submitEl.disabled = false; });
  });
})();
