// OrbitTitans site behaviour. No dependencies.
//
// Edit SITE to point the buttons at your Telegram bot, channel and group.
// Each tier button opens the bot with a start parameter, so the bot can
// jump straight to the matching Stars invoice. Until `bot` is set, every
// bot button falls back to the free channel.
const SITE = {
  bot: "ObritTitansBot",
  channel: "OrbitTitans_Intel",
  group: "OrbitVault_web",
};

const tg = (user, start) => `https://t.me/${user}${start ? `?start=${start}` : ""}`;
const channelLink = tg(SITE.channel);
const botLink = (start) => (SITE.bot ? tg(SITE.bot, start) : channelLink);

const tgLinks = {
  bot: botLink(),
  channel: channelLink,
  group: tg(SITE.group),
  support: botLink("support"),
  scout: botLink("tier_scout"),
  pro: botLink("tier_pro"),
  council: botLink("tier_council"),
};

document.documentElement.classList.add("js");

// Telegram links, keeping the referral code if the visitor arrived with ?ref=CODE.
const ref = new URLSearchParams(location.search).get("ref");
const safeRef = ref && /^[A-Za-z0-9_-]{1,48}$/.test(ref) ? ref : null;

document.querySelectorAll("[data-tg]").forEach((a) => {
  const key = a.dataset.tg;
  let href = tgLinks[key] || tgLinks.bot;
  if (SITE.bot && safeRef && ["bot", "scout", "pro", "council"].includes(key)) {
    href = botLink(`ref_${safeRef}`);
  }
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
});
document.querySelectorAll("[data-tg-handle]").forEach((el) => (el.textContent = SITE.bot ? `@${SITE.bot}` : "our bot"));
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

// Mobile menu.
const toggle = document.querySelector("[data-nav-toggle]");
if (toggle && nav) {
  const setOpen = (open) => {
    nav.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => setOpen(!nav.classList.contains("is-open")));
  nav.querySelectorAll(".nav__links a").forEach((a) => a.addEventListener("click", () => setOpen(false)));
  document.addEventListener("keydown", (e) => e.key === "Escape" && setOpen(false));
}

// Copy link, keeping the visitor's referral code so friends are credited.
document.querySelectorAll("[data-copy-link]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const url = `${location.origin}/${safeRef ? `?ref=${safeRef}` : ""}`;
    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = "Link copied";
    } catch {
      btn.textContent = url;
    }
    setTimeout(() => (btn.textContent = "Copy link"), 2400);
  });
});
