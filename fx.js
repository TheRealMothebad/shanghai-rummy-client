//Animation helpers.
//
//The table is rebuilt from scratch on every render. To make that look like cards moving rather than
//jumping, render() records where every card was before (capture), rebuilds, and then glides each card
//from its old spot to its new one (play). That's the FLIP technique: First, Last, Invert, Play.
//Cards that weren't on screen before start from a spot the caller suggests (the stock for a draw, a
//player's hand for a card they played); cards that leave can be sent somewhere as a ghost.

const reduced_motion = window.matchMedia("(prefers-reduced-motion: reduce)");

//how fast animations run: the player's setting, sped up when the table is behind
export const speed = { setting: 1, backlog: 0 };

export function T(ms) {
  let s = speed.setting || 1;
  if (speed.backlog >= 4) s *= 3;
  else if (speed.backlog >= 2) s *= 1.7;
  if (reduced_motion.matches) s *= 3;
  return Math.max(1, ms / s);
}

export const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

//where a card is and how it's turned. cards in the fan carry their angle in data-rot; the browser's
//rectangle for a turned card is too big, but its centre is still the card's centre
export function card_box(el) {
  const r = el.getBoundingClientRect();
  const rot = +el.dataset.rot || 0;
  if (!rot) return { left: r.left, top: r.top, width: r.width, height: r.height, rot: 0 };
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  return {
    left: r.left + r.width / 2 - width / 2,
    top: r.top + r.height / 2 - height / 2,
    width,
    height,
    rot,
  };
}

//where every card is right now, by id
export function capture(root) {
  const rects = new Map();
  for (const el of root.querySelectorAll("[data-card]")) {
    const r = card_box(el);
    if (r.width > 0) rects.set(el.dataset.card, r);
  }
  return rects;
}

//glide cards from where they were (before) to where they are now.
//origin(el) may return a rect for a card that wasn't there before (or null to just fade it in),
//flip(el) whether a card should turn face up on the way, delay(el, i) a stagger in ms
export function play(root, before, { origin, flip, delay, ms = 320 } = {}) {
  const els = [...root.querySelectorAll("[data-card]")];
  let i = 0;
  for (const el of els) {
    const now = card_box(el);
    if (now.width === 0) continue;
    let from = before.get(el.dataset.card);
    const fresh = !from;
    if (!from && origin) from = origin(el);
    if (!from) {
      if (fresh && origin) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: T(200) });
      continue;
    }
    const dx = from.left + from.width / 2 - (now.left + now.width / 2);
    const dy = from.top + from.height / 2 - (now.top + now.height / 2);
    const s = from.width / now.width;
    const from_rot = from.rot ?? 0;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(s - 1) < 0.01 && Math.abs(from_rot - now.rot) < 0.1) continue;
    const wait = delay ? delay(el, i++) : 0;
    el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) rotate(${from_rot}deg) scale(${s})`, zIndex: 50 },
        { transform: `translate(0, 0) rotate(${now.rot}deg) scale(1)`, zIndex: 50 },
      ],
      { duration: T(ms), delay: T(wait), easing: "cubic-bezier(.3,.7,.2,1)", fill: "backwards" },
    );
    if (fresh && flip && flip(el)) {
      //start face down and turn over halfway
      el.classList.add("down");
      setTimeout(() => el.classList.remove("down"), T(wait + ms * 0.45));
    }
  }
}

//a stand-in card that flies from one rect to another and disappears. html is the card to show
export function ghost(layer, html, from, to, ms = 380, delay = 0) {
  if (!from || !to) return;
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const el = holder.firstElementChild;
  el.removeAttribute("data-card");
  el.classList.add("ghost");
  el.style.width = from.width + "px";
  el.style.left = from.left + "px";
  el.style.top = from.top + "px";
  layer.appendChild(el);
  const s = to.width / from.width;
  const a = el.animate(
    [{ transform: "none" }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${s})` }],
    { duration: T(ms), delay: T(delay), easing: "cubic-bezier(.3,.7,.2,1)", fill: "both" },
  );
  a.onfinish = () => el.remove();
  return a;
}

//a rect the size of a card, centred in an element (for "fly to that player's hand")
export function card_rect_in(el, width) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const w = width ?? Math.min(r.width, 40);
  const h = w * 1.4;
  return new DOMRect(r.left + r.width / 2 - w / 2, r.top + r.height / 2 - h / 2, w, h);
}
