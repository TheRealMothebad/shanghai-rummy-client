//Card faces and backs, as HTML strings.
//
//Every face-up card carries data-card="<id>" and every face-down card in a player's hand carries
//data-card="back:<seat>:<n>", so the renderer can tell which element is which card from one render to
//the next and glide it to its new spot (see fx.js).

import { card_name, is_joker, is_wild, rank_name, SUIT_SYMBOLS } from "./rules.js";

export function is_red(card) {
  return card[1] === "h" || card[1] === "d";
}

//rank as printed in the corner
function corner_rank(card) {
  return is_joker(card) ? "★" : rank_name(card[0]);
}

function face_html(card) {
  if (is_joker(card)) {
    return `<div class="face joker">
      <span class="corner tl">J<br>O<br>K<br>E<br>R</span>
      <span class="pip">★</span>
      <span class="corner br">J<br>O<br>K<br>E<br>R</span>
    </div>`;
  }
  const rank = corner_rank(card);
  const suit = SUIT_SYMBOLS[card[1]];
  return `<div class="face">
    <span class="corner tl">${rank}<br>${suit}</span>
    <span class="pip">${suit}</span>
    <span class="corner br">${rank}<br>${suit}</span>
    ${is_wild(card) ? `<span class="wildmark" title="wild"></span>` : ""}
  </div>`;
}

//a card. opts: down (show the back), cls (extra classes), attrs (extra attributes), as (what a wild
//stands for, shown under it), style
export function card_html(card, opts = {}) {
  const cls = ["card"];
  if (is_red(card)) cls.push("red");
  if (is_wild(card)) cls.push("wild");
  if (opts.down) cls.push("down");
  if (opts.cls) cls.push(opts.cls);
  const as = opts.as ? `<span class="as">${opts.as}</span>` : "";
  return `<div class="${cls.join(" ")}" data-card="${card}" title="${card_name(card)}" ${opts.attrs ?? ""} ${opts.style ? `style="${opts.style}"` : ""}>
    <div class="inner">${face_html(card)}<div class="back"></div></div>${as}
  </div>`;
}

//a face-down card in someone's hand
export function back_html(seat, n, opts = {}) {
  return `<div class="card down ${opts.cls ?? ""}" data-card="back:${seat}:${n}" ${opts.style ? `style="${opts.style}"` : ""}>
    <div class="inner"><div class="face"></div><div class="back"></div></div>
  </div>`;
}

//a face-down card with no identity (the stock)
export function plain_back_html(cls = "") {
  return `<div class="card down ${cls}"><div class="inner"><div class="face"></div><div class="back"></div></div></div>`;
}
