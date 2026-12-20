// ObritTitans site behaviour. No dependencies.
//
// Edit SITE to point the buttons at your real Telegram bot and channel.
// Each tier button opens the bot with a start parameter, so the bot can
// jump straight to the matching Stars invoice.
const SITE = {
  bot: "ObritTitansBot",
  channel: "ObritTitans",
};

const tgLinks = {
  bot: `https://t.me/${SITE.bot}`,
  channel: `https://t.me/${SITE.channel}`,
  support: `https://t.me/${SITE.bot}?start=support`,
  scout: `https://t.me/${SITE.bot}?start=tier_scout`,
  pro: `https://t.me/${SITE.bot}?start=tier_pro`,
  council: `https://t.me/${SITE.bot}?start=tier_council`,
};

document.documentElement.classList.add("js");

// Telegram links, keeping the referral code if the visitor arrived with ?ref=CODE.
const ref = new URLSearchParams(location.search).get("ref");
const safeRef = ref && /^[A-Za-z0-9_-]{1,48}$/.test(ref) ? ref : null;

document.querySelectorAll("[data-tg]").forEach((a) => {
  const key = a.dataset.tg;
  let href = tgLinks[key] || tgLinks.bot;
  if (safeRef && (key === "bot" || key in { scout: 1, pro: 1, council: 1 })) {
    href = `https://t.me/${SITE.bot}?start=ref_${safeRef}`;
  }
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
});
document.querySelectorAll("[data-tg-handle]").forEach((el) => (el.textContent = `@${SITE.bot}`));
document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = new Date().getFullYear()));

// Nav state on scroll.
const nav = document.querySelector("[data-nav]");
const onScroll = () => nav && nav.classList.toggle("is-scrolled", window.scrollY > 24);
onScroll();
window.addEventListener("scroll", onScroll, { passive: true });

// Reveal on scroll with a small stagger between siblings.
const reveals = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window) {
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        io.unobserve(entry.target);
      });
    },
    { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
  );
  reveals.forEach((el) => {
    const siblings = [...el.parentElement.children].filter((c) => c.classList.contains("reveal"));
    el.style.setProperty("--d", `${Math.min(siblings.indexOf(el), 5) * 0.08}s`);
    io.observe(el);
  });
} else {
  reveals.forEach((el) => el.classList.add("is-visible"));
}

// Cursor spotlight on cards.
document.querySelectorAll(".card").forEach((card) => {
  card.addEventListener("pointermove", (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${e.clientX - r.left}px`);
    card.style.setProperty("--my", `${e.clientY - r.top}px`);
  });
});

// Seamless marquee: duplicate the items once so the -50% loop has no gap.
document.querySelectorAll(".marquee__track").forEach((track) => {
  [...track.children].forEach((node) => {
    const clone = node.cloneNode(true);
    clone.setAttribute("aria-hidden", "true");
    track.appendChild(clone);
  });
});
