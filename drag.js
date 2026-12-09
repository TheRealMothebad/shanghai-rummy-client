//Dragging cards with mouse, touch or pen (Pointer Events).
//
//A press on an element with data-drag becomes a drag after it moves 5px; otherwise it's a click.
//While dragging, copies of the cards ("lifted" cards) follow the pointer in the fx layer and the
//originals are hidden. Listeners are on the window, so a re-render of the table mid-drag doesn't break
//anything: drop targets are found fresh under the pointer each time (data-drop elements).
//
//The game supplies:
//  begin(el, e)            -> { cards: [ids], els: [elements to lift], ... } or null if not draggable
//  over(target, point, d)  -> { ok, why } for the target under the pointer (target may be null)
//  drop(target, point, d)  -> { ok: false, why } to spring back, or { ok: true, keep: rect } to glide
//                             the lifted cards to rect and hand them over (see kept), or { ok: true }
//                             when the game has already re-rendered with the cards in their new place
//  kept(clones, d)         the lifted cards, now owned by the game until the server confirms the move
//  click(el, e)            a press that didn't move
//  cancel(d)               a drag that ended without a drop, after the cards are back
//  moved(point, d)         every pointer move during a drag (for opening a gap in the hand)

import { card_box, T } from "./fx.js";

const THRESHOLD = 5;

export const drag_state = { active: null };

export function init_drag(layer, game) {
  let press = null;

  window.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || press) return;
    const el = e.target.closest("[data-drag]");
    if (!el) return;
    press = { el, x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
  });

  window.addEventListener("pointermove", (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.moved) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < THRESHOLD) return;
      press.moved = true;
      const d = game.begin(press.el, e);
      if (!d) {
        press = null;
        return;
      }
      start(d, e);
    }
    if (drag_state.active) move(drag_state.active, e);
  });

  window.addEventListener("pointerup", (e) => {
    if (!press || e.pointerId !== press.id) return;
    const p = press;
    press = null;
    if (!p.moved) {
      game.click(p.el, e);
      return;
    }
    if (drag_state.active) finish(drag_state.active, e);
  });

  window.addEventListener("pointercancel", (e) => {
    if (!press || e.pointerId !== press.id) return;
    press = null;
    if (drag_state.active) spring_back(drag_state.active, null);
  });

  //lift copies of the cards into the fx layer, right where they are
  function start(d, e) {
    d.clones = [];
    d.origins = [];
    d.grab = null;
    d.els.forEach((el, i) => {
      const r = card_box(el);
      d.origins.push(r);
      const clone = el.cloneNode(true);
      clone.classList.add("lifted");
      clone.classList.remove("can-drop", "sel");
      delete clone.dataset.rot;
      //a card from the fan straightens up as it's lifted
      if (r.rot) {
        clone.querySelector(".inner").animate(
          [{ transform: `rotate(${r.rot}deg)` }, { transform: "none" }],
          { duration: T(140), easing: "ease-out" },
        );
      }
      clone.style.position = "fixed";
      clone.style.left = r.left + "px";
      clone.style.top = r.top + "px";
      clone.style.width = r.width + "px";
      clone.style.margin = "0";
      clone.style.zIndex = String(1000 + i);
      layer.appendChild(clone);
      d.clones.push(clone);
      el.style.visibility = "hidden";
      if (el === d.grabbed) d.grab = { dx: e.clientX - r.left, dy: e.clientY - r.top, i };
    });
    if (!d.grab) {
      const r = d.origins[0];
      d.grab = { dx: r.width / 2, dy: r.height / 2, i: 0 };
    }
    d.vx = 0;
    d.last = { x: e.clientX, t: performance.now() };
    d.target = null;
    drag_state.active = d;
    document.body.classList.add("dragging");
  }

  //the grabbed card follows the pointer, the rest of a group trail behind it in a little fan
  function place(d, x, y) {
    const first = d.origins[d.grab.i];
    const tilt = Math.max(-1.5, Math.min(1.5, d.vx * 0.18));
    d.clones.forEach((clone, i) => {
      const o = d.origins[i];
      const step = (i - d.grab.i) * Math.min(22, first.width * 0.35);
      const tx = x - d.grab.dx - o.left + step;
      const ty = y - d.grab.dy - o.top + Math.abs(i - d.grab.i) * 3;
      clone.style.transform = `translate(${tx}px, ${ty}px) rotate(${tilt}deg) scale(1.08)`;
    });
  }

  function move(d, e) {
    const now = performance.now();
    const dt = Math.max(1, now - d.last.t);
    d.vx = d.vx * 0.7 + ((e.clientX - d.last.x) / dt) * 16 * 0.3;
    d.last = { x: e.clientX, t: now };
    place(d, e.clientX, e.clientY);
    const point = { x: e.clientX, y: e.clientY };
    const target = target_at(point);
    if (target !== d.target) {
      d.target?.classList.remove("hover-ok", "hover-bad");
      d.target = target;
    }
    if (target) {
      const r = game.over(target, point, d);
      target.classList.toggle("hover-ok", !!r?.ok);
      target.classList.toggle("hover-bad", !r?.ok);
    }
    game.moved?.(point, d);
  }

  function target_at(point) {
    const el = document.elementFromPoint(point.x, point.y);
    return el ? el.closest("[data-drop]") : null;
  }

  function cleanup(d) {
    d.target?.classList.remove("hover-ok", "hover-bad");
    document.body.classList.remove("dragging");
    drag_state.active = null;
  }

  function finish(d, e) {
    const point = { x: e.clientX, y: e.clientY };
    const target = target_at(point);
    let r;
    try {
      r = target ? game.drop(target, point, d) : { ok: false, why: "" };
    } catch (err) {
      //whatever went wrong, don't leave a lifted card and a half-finished drag behind
      console.error("drop failed", err);
      r = { ok: false, why: "" };
    }
    cleanup(d);
    if (!r.ok) {
      spring_back(d, r.why);
      return;
    }
    if (r.keep) {
      //glide to where the card will end up and wait there for the server
      d.clones.forEach((clone, i) => {
        const to = r.keep;
        const rest = to.rot ? `rotate(${to.rot}deg)` : "none";
        const from = clone.getBoundingClientRect();
        clone.style.left = to.left + i * 4 + "px";
        clone.style.top = to.top + "px";
        clone.style.width = to.width + "px";
        clone.style.transform = rest;
        if (to.rot) clone.dataset.rot = String(to.rot);
        clone.animate(
          [{ transform: `translate(${from.left - to.left - i * 4}px, ${from.top - to.top}px) scale(${from.width / to.width})` }, { transform: rest }],
          { duration: T(160), easing: "cubic-bezier(.3,.7,.2,1)" },
        );
        clone.classList.remove("lifted");
        clone.classList.add("pending");
      });
      game.kept(d.clones, d);
    } else {
      //the game already re-rendered with the cards in place (and glided them there from the clones)
      for (const c of d.clones) c.remove();
    }
  }

  //back to where they came from, with a little overshoot
  function spring_back(d, why) {
    cleanup(d);
    const anims = d.clones.map((clone, i) => {
      const card = clone.dataset.card;
      const home = (card && document.querySelector(`#board [data-card="${CSS.escape(card)}"]`)) || d.els[i];
      const to = home ? card_box(home) : d.origins[i];
      const rest = to.rot ? `rotate(${to.rot}deg)` : "none";
      const from = clone.getBoundingClientRect();
      clone.style.transform = rest;
      clone.style.left = to.left + "px";
      clone.style.top = to.top + "px";
      return clone.animate(
        [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(1.08)` }, { transform: rest }],
        { duration: T(220), easing: "cubic-bezier(.34,1.56,.64,1)" },
      ).finished.catch(() => {});
    });
    Promise.all(anims).then(() => {
      for (const c of d.clones) c.remove();
      for (const el of d.els) el.style.visibility = "";
      game.cancel(d, why);
    });
  }
}
