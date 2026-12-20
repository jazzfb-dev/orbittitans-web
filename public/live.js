// Homepage live strip: latest channel post, today's quiz, next drop.
// textContent only; hides itself on any failure.
fetch("/api/live").then((r) => (r.ok ? r.json() : null)).then((d) => {
  if (!d) return;
  if (d.latestPost?.title) {
    const a = document.getElementById("live-latest");
    a.textContent = d.latestPost.title;
    if (d.latestPost.url) a.href = d.latestPost.url;
    document.getElementById("live-latest-row").hidden = false;
  }
  document.getElementById("live-quiz").textContent = d.quiz?.question || "";
  document.getElementById("live-next").textContent =
    d.nextDrop ? `${d.nextDrop.label} · ${d.nextDrop.ukTime} UK` : "";
  document.getElementById("live-strip").hidden = false;
}).catch(() => {});
