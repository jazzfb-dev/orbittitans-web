// Project Watch suggestion form. Posts JSON to /api/suggest and reports the
// result with textContent only — server messages are never injected as HTML.
(function () {
  var form = document.getElementById("suggest-form");
  var status = document.getElementById("suggest-status");
  if (!form || !status) return;

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var data = {};
    new FormData(form).forEach(function (value, key) {
      data[key] = String(value).trim();
    });
    if (!data.name || !data.chain) {
      status.textContent = "Add a project name and chain first.";
      return;
    }
    // Drop empty optional fields so the API sees them as absent.
    ["address", "link", "why"].forEach(function (key) {
      if (!data[key]) delete data[key];
    });

    var button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    status.textContent = "Sending…";

    fetch("/api/suggest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          return { ok: res.ok, body: body };
        });
      })
      .then(function (result) {
        if (result.ok && result.body && result.body.ok) {
          status.textContent = result.body.message ||
            "Thanks — suggestion received. Suggestions are research leads, not listings.";
          form.reset();
        } else {
          status.textContent = (result.body && result.body.error) ||
            "That did not go through. Check the details and try again.";
        }
      })
      .catch(function () {
        status.textContent = "That did not go through. Check your connection and try again.";
      })
      .finally(function () {
        if (button) button.disabled = false;
      });
  });
})();
