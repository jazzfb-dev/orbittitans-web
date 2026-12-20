// Learn pages (/academy, /academy/<slug>, /glossary): search filter and
// copy-link button. Progressive enhancement only — the full list is already
// in the HTML, so everything works with this file missing or JS disabled.
// All DOM writes use textContent / hidden; no innerHTML anywhere.
(function () {
  "use strict";

  // --- Search filter -----------------------------------------------------
  var input = document.querySelector("[data-learn-search]");
  var cards = Array.prototype.slice.call(document.querySelectorAll("[data-search]"));
  var groups = Array.prototype.slice.call(document.querySelectorAll("[data-learn-group]"));
  var empty = document.querySelector("[data-learn-empty]");
  var count = document.querySelector("[data-learn-count]");
  var totalLabel = count ? count.textContent : "";

  function apply() {
    var words = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    var visible = 0;
    cards.forEach(function (card) {
      var haystack = card.getAttribute("data-search") || "";
      var show = words.every(function (w) { return haystack.indexOf(w) !== -1; });
      card.hidden = !show;
      if (show) visible++;
    });
    groups.forEach(function (group) {
      var any = group.querySelector("[data-search]:not([hidden])");
      group.hidden = !any;
    });
    if (empty) empty.hidden = visible !== 0;
    if (count) {
      count.textContent = words.length
        ? visible + " of " + cards.length + " shown"
        : totalLabel;
    }
  }

  if (input && cards.length) {
    input.addEventListener("input", apply);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { input.value = ""; apply(); }
    });
    // Deep links like /academy?q=wallet or /glossary?q=tvl.
    var q = new URLSearchParams(window.location.search).get("q");
    if (q) { input.value = q; apply(); }
  }

  // --- Copy link ---------------------------------------------------------
  document.querySelectorAll("[data-copy]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var text = btn.getAttribute("data-copy") || window.location.href;
      var status = document.querySelector("[data-copy-status]");
      var done = function (ok) {
        btn.textContent = ok ? "Copied ✓" : "Copy failed";
        if (status) status.textContent = ok ? "Link copied." : "Copy the address bar link instead.";
        setTimeout(function () { btn.textContent = "Copy link"; }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
        return;
      }
      // Fallback for older browsers / non-secure contexts.
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "absolute";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      done(ok);
    });
  });
})();
