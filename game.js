//The game page: the waiting room and the table.
//
//The page keeps its own copy of the game (a Game from rules.js) and applies every event the server sends.
//Events are queued and played one at a time: each one updates `shown` (what's on screen), re-renders the
//table, and lets fx.js glide every card from where it was to where it is now. Hand order, selection and
//the melds you're building before going down live only on this screen.
//
//Your own drags don't wait for the server: a dropped card stays where you put it ("pending") until the
//server's event comes back, then settles. If the server says no, it slides back.
//
//  game.html?uuid=...        a real game (index.html sends you here)
//  game.html?demo            practice against bots in the browser, no server: see demo.js

import {
  analyze_run,
  analyze_set,
  arrange_run,
  arrange_set,
  contract_text,
  decks_for,
  describe_event,
  EASY_COOLDOWN_MS,
  Game,
  is_wild,
  MAX_BUYS,
  MAX_DECKS,
  meld_label,
  MIN_BUYS,
  MIN_DECKS,
  rank_name,
  ROUND_COUNT,
  run_ranks,
  sort_cards,
  status_text,
  SUIT_SYMBOLS,
} from "./rules.js";
import { with_server, WS_URL } from "./config.js";
import { DemoSocket } from "./demo.js";
import { back_html, card_html, plain_back_html } from "./cards.js";
import { capture, card_rect_in, ghost, play, sleep, speed, T } from "./fx.js";
import { drag_state, init_drag } from "./drag.js";

const params = new URLSearchParams(location.search);
const DEMO = params.has("demo");
const uuid = DEMO ? "demo" : params.get("uuid");
const $ = (id) => document.getElementById(id);
const fx_layer = $("fx");
const clone = (o) => JSON.parse(JSON.stringify(o));

// =====================================================================
// Personal settings (this browser only)
// =====================================================================

const settings = { speed: 1, shortcuts: false };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem("settings") || "{}"));
} catch {}
speed.setting = settings.speed;

function save_settings() {
  speed.setting = settings.speed;
  try {
    localStorage.setItem("settings", JSON.stringify(settings));
  } catch {}
}

// =====================================================================
// State
// =====================================================================

let socket = null;
let game = null;        //the live game, up to date with the server
let shown = null;       //what's on screen, which may be a few animations behind
let you = null;
let room_name = "";
let awaiting = false;   //a move is on its way to the server
let await_timer = null;
let got_state = false;
let reconnect_tries = 0;

//only on this screen
let order = [];         //your hand in the order you've arranged it
let selected = [];      //cards you've clicked
let slots = [];         //the contract slots you're filling before going down: [{type, min, cards, low}]
let slots_round = null; //which round the slots were made for
const pending = new Map(); //card id -> lifted card waiting for the server to confirm its move
let pending_draw = null;   //{ index, clone } while a card dragged from a pile waits for the server
let buy_opened = 0;     //when (performance.now) the current buy window opened here
const easy_at = new Map();
const log_lines = [];
let flash = { text: "", until: 0 };
let reveal_until = 0;   //the scores wait until the hands have turned over at the end of a round

function snapshot(g) {
  return new Game(clone(g.s));
}

//a card you've dropped somewhere that the server hasn't confirmed yet (it's shown lifted, not in place)
function in_flight(card) {
  const c = pending.get(card);
  return !!c && !c.classList.contains("settling");
}

// =====================================================================
// Connection
// =====================================================================

function connect() {
  if (!uuid) {
    fatal("No player id. Join a game from the lobby page.");
    return;
  }
  socket = DEMO ? new DemoSocket(params) : new WebSocket(WS_URL);
  socket.onopen = () => socket.send(uuid);
  socket.onmessage = (e) => {
    try {
      on_message(JSON.parse(e.data));
    } catch (err) {
      console.error("bad message", e.data, err);
      resync();
    }
  };
  socket.onclose = (e) => {
    if (game && game.s.phase === "game_over") return;
    reconnect_tries++;
    if (e.code === 4004 || (!got_state && reconnect_tries >= 3)) {
      fatal("Couldn't join this game. It may have ended.");
      return;
    }
    set_conn_status("Connection lost, reconnecting...");
    setTimeout(connect, Math.min(5000, 800 * reconnect_tries));
  };
}

function fatal(text) {
  const el = $("conn-status");
  el.innerHTML = `${esc(text)} <a href="${with_server("index.html")}">Back to the lobbies</a>`;
  el.hidden = false;
}

function set_conn_status(text) {
  $("conn-status").textContent = text;
  $("conn-status").hidden = !text;
}

function resync() {
  if (socket && socket.readyState === 1) socket.send(JSON.stringify({ a: "resync" }));
}

//moves wait for an answer before another can be sent, so a double click can't do something twice.
//settings changes, buying and "Easy!" are safe to repeat, so they're never held up
function send(move) {
  if (!socket || socket.readyState !== 1) return false;
  if (["settings", "easy", "buy", "unbuy"].includes(move.a)) {
    socket.send(JSON.stringify(move));
    return true;
  }
  if (awaiting) return false;
  awaiting = true;
  socket.send(JSON.stringify(move));
  clearTimeout(await_timer);
  await_timer = setTimeout(() => {
    if (awaiting) {
      awaiting = false;
      resync();
    }
  }, 5000);
  return true;
}

function on_message(msg) {
  if (msg.t === "state") {
    game = new Game(msg.state);
    you = msg.you;
    room_name = msg.name;
    got_state = true;
    reconnect_tries = 0;
    awaiting = false;
    set_conn_status("");
    //we don't know how old the buy window is, so let the server decide about the grace period
    buy_opened = performance.now() - 60000;
    if (!order.length) load_order();
    reset_queue();
    shown = snapshot(game);
    drop_pending();
    render();
    return;
  }
  if (msg.t === "error") {
    show_flash(msg.msg);
    awaiting = false;
    //a fresh state follows, which puts any pending cards back
    return;
  }
  if (msg.t !== "events" || !game) return;
  //the server has caught up with us (and it checks every move anyway), so we can send again
  awaiting = false;
  for (const ev of msg.events) {
    const mine = "seat" in ev && ev.seat === you;
    try {
      game.apply(ev);
    } catch (err) {
      console.error("couldn't apply", ev, err);
      resync();
      return;
    }
    if (ev.type === "deal" || ev.type === "discard") buy_opened = performance.now();
    enqueue({ ev, post: snapshot(game), mine, text: describe_event(ev, game, you) });
  }
}

// =====================================================================
// Event queue: one event at a time, each with its own animation
// =====================================================================

const queue = [];
let running = false;
let generation = 0;

function enqueue(item) {
  queue.push(item);
  speed.backlog = queue.length;
  if (!running) run_queue();
}

function reset_queue() {
  generation++;
  queue.length = 0;
  running = false;
  speed.backlog = 0;
}

async function run_queue() {
  const g = generation;
  running = true;
  while (queue.length) {
    const item = queue.shift();
    speed.backlog = queue.length;
    try {
      await play_event(item);
    } catch (err) {
      console.error("animation failed", err);
    }
    if (g !== generation) return;
  }
  running = false;
}

//how long each kind of event holds the stage
const PACE = {
  deal: 900, draw: 420, bought: 650, down: 600, layoff: 380, swap: 450, discard: 420,
  reshuffle: 500, round_over: 900, buy: 120, unbuy: 80,
};

async function play_event(item) {
  const { ev, post } = item;
  log(item.text);
  if (ev.type === "easy") easy_at.set(ev.seat, performance.now());
  if (ev.type === "deal") {
    order = [];
    selected = [];
    slots_round = null;
  }
  if (item.mine) settle_pending(ev);
  shown = post;
  if (document.hidden) {
    render();
    return;
  }
  if (ev.type === "round_over") reveal_until = performance.now() + T(1400);
  render(hints_for(ev, item.mine));
  if (ev.type === "round_over") {
    //let the hands turn over before the scores come up
    await sleep(T(1400));
    render_results();
  }
  const ms = item.mine && ev.type !== "deal" ? 150 : PACE[ev.type] ?? 0;
  if (ms) await sleep(T(ms));
}

//my own move came back: the lifted cards it moved can now settle
function settle_pending(ev) {
  if (ev.type === "draw" && pending_draw) {
    if (ev.card && pending_draw.clone) {
      const i = Math.min(pending_draw.index, order.length);
      order = order.filter(c => c !== ev.card);
      order.splice(i, 0, ev.card);
      //dropped on a contract slot, not the fan: stage it there (it keeps its place in the hand order
      //too, so it goes back to a sensible spot if you take it out again)
      if (pending_draw.slot !== null) slots[pending_draw.slot]?.cards.push(ev.card);
      pending_draw.clone.dataset.card = ev.card;
      pending_draw.clone.classList.add("settling");
      pending.set(ev.card, pending_draw.clone);
    } else {
      pending_draw.clone?.remove();
    }
    pending_draw = null;
  }
  if (ev.type === "discard" || ev.type === "layoff" || ev.type === "swap") {
    //the card is where it was dropped; render() glides it the last little bit and drops the copy
    pending.get(ev.card)?.classList.add("settling");
  }
}

function drop_pending() {
  if (pending_draw) {
    pending_draw.clone?.remove();
    pending_draw = null;
  }
  //the cards go back to the hand: render() glides them from the lifted copies
  for (const c of pending.values()) c.classList.add("settling");
}

//where cards that weren't on screen before should come from, for this event
function hints_for(ev, mine) {
  const stock = () => card_rect_in(document.querySelector("#center .stock .card:last-of-type"), pile_width());
  const fan = (seat) => seat === you
    ? card_rect_in($("hand"), hand_width())
    : card_rect_in(document.querySelector(`[data-fan="${seat}"]`), 30);
  const in_discard = (el) => !!el.closest("#center .discard");
  const h = { exits: null, origin: null, flip: null, delay: null, ms: 340 };
  switch (ev.type) {
    case "deal":
      h.origin = () => stock();
      h.flip = (el) => !el.classList.contains("down");
      h.delay = (_el, i) => i * 22;
      h.ms = 420;
      break;
    case "draw":
    case "bought":
      //new cards come from the deck (turning face up if they're yours). the exception is the card the
      //taken discard uncovers: it was lying there face up all along, so it stays where it is
      h.origin = (el) => in_discard(el) ? el.getBoundingClientRect() : stock();
      h.flip = (el) => !el.classList.contains("down") && !in_discard(el);
      //a card someone else took goes to their hand
      if (ev.seat !== you) h.exits = { to: fan(ev.seat) };
      h.ms = 420;
      break;
    case "down":
    case "layoff":
    case "discard":
    case "swap":
      //cards come out of the player's hand
      h.origin = () => fan(ev.seat);
      h.delay = ev.type === "down" ? (_el, i) => i * 40 : null;
      if (ev.type === "swap" && ev.seat !== you) h.exits = { to: fan(ev.seat) };
      break;
    case "round_over":
      //everyone's hand turns over where it is, and the scores wait for that
      h.round_over = true;
      h.origin = (el) => el.getBoundingClientRect();
      h.flip = () => true;
      h.delay = (_el, i) => i * 15;
      break;
    case "reshuffle": {
      const from = card_rect_in(document.querySelector("#center .discard .card"), pile_width());
      for (let i = 0; i < 6; i++) ghost(fx_layer, plain_back_html(), from, stock(), 420, i * 50);
      break;
    }
  }
  if (mine && ev.type !== "deal") h.ms = 200;
  return h;
}

// =====================================================================
// Local bookkeeping
// =====================================================================

function me() {
  return shown && you !== null ? shown.players[you] : null;
}

function my_hand() {
  return me()?.hand ?? [];
}

//keep the hand order, selection and contract slots in line with the real hand
function tidy() {
  const hand = my_hand();
  order = order.filter(c => hand.includes(c));
  for (const c of hand) if (!order.includes(c)) order.push(c);
  //fresh slots for each round
  const round = shown?.round();
  const key = round ? `${round}:${shown.s.round_idx}` : null;
  if (key && slots_round !== key) {
    slots_round = key;
    slots = shown.contract().map(r => ({ type: r.type, min: r.min, cards: [], low: false }));
  }
  if (me()?.is_down || !shown?.in_round()) {
    for (const s of slots) s.cards = [];
  }
  for (const s of slots) s.cards = s.cards.filter(c => hand.includes(c) && !in_flight(c));
  const staged = slots.flatMap(s => s.cards);
  selected = selected.filter(c => hand.includes(c) && !staged.includes(c) && !in_flight(c));
  save_order();
}

function load_order() {
  try {
    order = JSON.parse(localStorage.getItem("order:" + uuid) || "[]");
  } catch {
    order = [];
  }
}

function save_order() {
  try {
    localStorage.setItem("order:" + uuid, JSON.stringify(order));
  } catch {}
}

function log(text) {
  log_lines.push(text);
  if (log_lines.length > 300) log_lines.shift();
}

function show_flash(text) {
  if (!text) return;
  flash = { text, until: performance.now() + 3500 };
  render_topbar();
}

function grace_left() {
  if (!game?.s.buy) return 0;
  return game.grace_left(game.s.buy.opened_at + (performance.now() - buy_opened));
}

function easy_cooling(seat) {
  const at = easy_at.get(seat);
  return at !== undefined && performance.now() - at < EASY_COOLDOWN_MS;
}

function arrange_slot(s) {
  if (s.type === "set") return arrange_set(s.cards);
  return arrange_run(s.cards, s.low ? "low" : "high") ?? s.cards;
}

function slot_specs() {
  return slots.map(s => ({ type: s.type, cards: arrange_slot(s) }));
}

// =====================================================================
// Rendering
// =====================================================================

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function name_of(seat) {
  return seat === you ? "You" : shown.players[seat]?.name ?? "?";
}

function rank_label(rank, suit) {
  return rank_name(rank) + SUIT_SYMBOLS[suit];
}

function css_px(name, fallback) {
  return parseFloat(getComputedStyle($("board")).getPropertyValue(name)) || fallback;
}

function pile_width() {
  return css_px("--w-pile", 64);
}

function hand_width() {
  return css_px("--w-hand", 70);
}

function render(hints = null) {
  if (!shown) return;
  tidy();
  const lobby = shown.s.phase === "lobby";
  $("waiting").hidden = !lobby;
  $("table").hidden = lobby;
  document.title = `${room_name} · Shanghai Rummy`;
  if (lobby) {
    render_waiting();
    return;
  }
  render_topbar();
  render_board(hints);
  render_results();
  if (!$("scores").hidden) render_scores();
  if (!$("log").hidden) render_log();
}

// ---------- waiting room ----------

let settings_built = false;

function build_settings() {
  const options = (el, list) => {
    el.innerHTML = list.map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join("");
  };
  const buys = [];
  for (let i = MIN_BUYS; i <= MAX_BUYS; i++) buys.push([i, String(i)]);
  options($("set-buys"), buys);
  const grace = [];
  for (let s = 0; s <= 10; s++) grace.push([s * 1000, s === 0 ? "none" : `${s} s`]);
  options($("set-grace"), grace);
  const decks = [["auto", "automatic"]];
  for (let d = MIN_DECKS; d <= MAX_DECKS; d++) decks.push([d, String(d)]);
  options($("set-decks"), decks);
  let rounds = "";
  for (let r = 1; r <= ROUND_COUNT; r++) {
    rounds += `<label class="round-option"><input type="checkbox" data-round="${r}"> ${r}: ${esc(contract_text(r))}</label>`;
  }
  $("set-rounds").innerHTML = rounds;

  const change = (s) => send({ a: "settings", settings: s });
  $("set-buys").onchange = (e) => change({ buys_per_round: +e.target.value });
  $("set-grace").onchange = (e) => change({ buy_grace_ms: +e.target.value });
  $("set-decks").onchange = (e) => change({ decks: e.target.value === "auto" ? null : +e.target.value });
  $("set-swaps").onchange = (e) => change({ wild_swaps: e.target.checked });
  $("set-discard").onchange = (e) => change({ must_discard_to_go_out: e.target.checked });
  $("set-rounds").onchange = () => {
    const rounds = [...$("set-rounds").querySelectorAll("input:checked")].map(i => +i.dataset.round);
    if (rounds.length === 0) {
      render();
      return;
    }
    change({ rounds });
  };

  //personal settings
  for (const b of $("my-speed").querySelectorAll("button")) {
    b.onclick = () => {
      settings.speed = +b.dataset.value;
      save_settings();
      render_my_settings();
    };
  }
  $("my-shortcuts").onchange = (e) => {
    settings.shortcuts = e.target.checked;
    save_settings();
  };
  settings_built = true;
}

function render_my_settings() {
  for (const b of $("my-speed").querySelectorAll("button")) {
    b.setAttribute("aria-checked", String(+b.dataset.value === settings.speed));
  }
  $("my-shortcuts").checked = settings.shortcuts;
}

function render_waiting() {
  if (!settings_built) build_settings();
  const s = shown.s;
  const host = you === s.host;
  $("room-name").textContent = room_name;
  $("waiting-status").textContent = status_text(shown, you);
  $("player-list").innerHTML = s.players.map(p =>
    `<li class="${p.connected ? "" : "offline"}">${esc(p.name)}${p.seat === s.host ? " 👑" : ""}${p.seat === you ? " (you)" : ""}${p.connected ? "" : " · offline"}</li>`
  ).join("");
  const why = game.check_start(you);
  $("start-button").hidden = !host;
  $("start-button").disabled = why !== null;
  $("start-button").title = why ?? "";

  const st = s.settings;
  $("settings-note").textContent = host ? "" : "(the host chooses)";
  for (const id of ["set-buys", "set-grace", "set-decks", "set-swaps", "set-discard"]) $(id).disabled = !host;
  $("set-buys").value = st.buys_per_round;
  $("set-grace").value = st.buy_grace_ms;
  $("set-decks").value = st.decks ?? "auto";
  $("set-decks").querySelector('option[value="auto"]').textContent = `automatic (${decks_for(s.players.length)})`;
  $("set-swaps").checked = st.wild_swaps;
  $("set-discard").checked = st.must_discard_to_go_out;
  for (const box of $("set-rounds").querySelectorAll("input")) {
    box.checked = st.rounds.includes(+box.dataset.round);
    box.disabled = !host;
  }
  render_my_settings();
}

// ---------- top bar ----------

function render_topbar() {
  if (!shown || shown.s.phase === "lobby") return;
  const s = shown.s;
  $("round-chip").innerHTML = shown.round()
    ? `Round ${shown.round()}<small>${esc(shown.contract_text())}</small>`
    : "";
  const mine = shown.in_round() && s.active === you;
  $("banner").classList.toggle("yours", mine);
  $("banner-main").textContent = status_text(shown, you);
  const flashing = performance.now() < flash.until;
  $("banner-sub").textContent = flashing ? flash.text : (log_lines.at(-1) ?? "");
  $("banner-sub").classList.toggle("flash", flashing);
}

// ---------- the table ----------

//card sizes for this screen and player count
function size_board(board) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const n = shown.players.length;
  const narrow = w < 760;
  board.classList.toggle("narrow", narrow);
  board.classList.toggle("ring", !narrow);
  board.classList.toggle("crowded", n >= 6);
  //with one or two opponents there is room to give them much bigger cards, and their pods need the
  //width to match
  const few = !narrow && n <= 3;
  board.classList.toggle("few", few);
  const unit = Math.min(w / 14, h / 9.5);
  const hand = narrow ? Math.max(54, Math.min(68, w / 7)) : Math.max(60, Math.min(104, Math.min(w / 13, h / 8)));
  const mine = Math.max(32, hand * 0.55);
  //how big an opponent's melds may get: never bigger than your own
  const [cap, share] = n <= 3 ? [72, 0.95] : n === 4 ? [52, 0.62] : n <= 7 ? [40, 0.46] : [40, 0.4];
  const opp = narrow ? 26 : Math.max(24, Math.min(cap, mine, unit * share));
  board.style.setProperty("--w-hand", hand + "px");
  board.style.setProperty("--w-mine", mine + "px");
  board.style.setProperty("--w-opp", opp + "px");
  board.style.setProperty("--w-fan", Math.max(18, opp * (few ? 0.5 : 0.66)) + "px");
  board.style.setProperty("--w-pile", Math.max(46, Math.min(76, unit * 0.95)) + "px");
}

function render_board(hints) {
  const board = $("board");
  const before = capture(document);
  size_board(board);
  board.innerHTML = `<div id="ring">${pods_html()}${center_html()}</div>${me_html()}`;
  if (board.classList.contains("ring")) place_pods();
  layout_hand();
  //the fan was just rebuilt: its cards start in their places, and only later changes (a gap opening,
  //a card being raised) animate. reading the height makes the browser apply the positions first
  const new_hand = $("hand");
  void new_hand.offsetHeight;
  new_hand.classList.remove("placing");
  update_targets();

  //cards that left, sent to where they went
  if (hints?.exits) {
    for (const [id, r] of before) {
      if (id.startsWith("back:") || board.querySelector(`[data-card="${CSS.escape(id)}"]`)) continue;
      if (in_flight(id)) continue;
      ghost(fx_layer, card_html(id), r, hints.exits.to);
    }
  }
  play(board, before, hints ?? { ms: 260 });
  //lifted copies of cards whose moves are settled can go now
  for (const [id, c] of pending) {
    if (c.classList.contains("settling")) {
      c.remove();
      pending.delete(id);
    }
  }
}

//how many buys this player has left, labelled so the dots mean something
function pips(p) {
  const total = shown.s.settings.buys_per_round;
  return `<span class="pips" title="${p.buys_left} of ${total} buys left"><span class="pips-label">buys</span>${"●".repeat(p.buys_left)}${"○".repeat(Math.max(0, total - p.buys_left))}</span>`;
}

function pods_html() {
  const s = shown.s;
  const n = s.players.length;
  const over = s.phase === "round_over" || s.phase === "game_over";
  let html = "";
  //in turn order, starting with whoever plays after you, so they sit on your left
  for (let i = 1; i < n; i++) {
    const seat = (you + i) % n;
    const p = s.players[seat];
    const active = shown.in_round() && s.active === seat;
    let fan = "";
    if (over && p.hand) {
      fan = p.hand.map(c => card_html(c)).join("");
    } else {
      for (let k = 0; k < p.hand_count; k++) fan += back_html(seat, k);
    }
    const gain = over ? `<span class="gain">+${p.round_scores.at(-1) ?? 0}</span>` : "";
    const wants = s.buy?.requests.includes(seat) ? `<span class="badge gold">wants it</span>` : "";
    html += `<div class="pod ${active ? "active" : ""} ${p.connected ? "" : "offline"}" data-seat="${seat}">
      <div class="pod-head">
        <span class="pod-name">${esc(p.name)}${seat === s.host ? " 👑" : ""}</span>
        ${p.is_down ? `<span class="badge good">down</span>` : ""}${wants}
        ${p.connected ? "" : `<span class="badge bad">offline</span>`}
        <span class="spacer"></span>${pips(p)}<span class="score">${p.score}</span>
      </div>
      <div class="fan ${over ? "open" : ""}" data-fan="${seat}">${fan}${over ? gain : `<span class="count">${p.hand_count}</span>`}</div>
      ${melds_html(seat)}
      ${easy_cooling(seat) ? `<div class="bubble">Easy!</div>` : ""}
    </div>`;
  }
  return html;
}

function melds_html(owner) {
  const melds = shown.s.melds.filter(m => m.owner === owner);
  if (!melds.length) return "";
  return `<div class="melds">${melds.map(meld_html).join("")}</div>`;
}

function meld_html(m) {
  const ranks = m.type === "run" ? run_ranks(m) : null;
  const cards = m.cards.map((c, i) => {
    const as = ranks && is_wild(c) ? rank_label(ranks[i], m.suit) : null;
    //a wild in a run can be swapped for the real card
    const attrs = ranks && is_wild(c) ? `data-drop="swap" data-meld="${m.id}" data-index="${i}"` : "";
    return card_html(c, { as, attrs });
  }).join("");
  return `<div class="meld ${m.type}" data-drop="meld" data-meld="${m.id}">
    <div class="meld-label">${esc(meld_label(m))}</div>
    <div class="meld-cards">${cards}</div>
  </div>`;
}

function center_html() {
  const s = shown.s;
  const live = game.s;
  const my_draw = live.phase === "draw" && live.active === you && game.in_round();
  const top = shown.discard_top();
  //the stock: a little stack
  const depth = Math.max(1, Math.min(4, Math.ceil(s.stock_count / 20)));
  let stock = "";
  for (let i = 0; i < depth; i++) stock += plain_back_html(`stack s${i}`);
  if (!s.stock_count) stock = `<div class="card empty-slot"></div>`;
  const can_stock = my_draw && game.check_draw(you, "stock", Number.MAX_SAFE_INTEGER) === null;
  const can_discard = my_draw && game.check_draw(you, "discard", 0) === null;
  const wait = grace_left();

  const discard = top ? card_html(top, { down: s.discard_face_down }) : `<div class="card empty-slot"></div>`;
  //the buy timer: a ring that empties over the grace period
  let ring = "";
  if (s.buy && wait > 0) {
    const total = s.settings.buy_grace_ms;
    ring = `<svg class="timer" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" pathLength="100"
      style="animation-duration:${total}ms; animation-delay:${-(total - wait)}ms"></circle></svg>`;
  }
  let chips = "";
  if (s.buy) {
    for (const seat of s.buy.requests) chips += `<span class="chip">${esc(name_of(seat))}</span>`;
    if (s.buy.requests.includes(you)) chips += `<button type="button" class="chip action" data-action="unbuy">Cancel buy</button>`;
    else if (game.check_buy(you) === null) chips += `<button type="button" class="chip action gold" data-action="buy">Buy</button>`;
  }
  return `<div id="center">
    <div class="pile stock ${can_stock ? "can-draw" : ""}" ${can_stock ? `data-drag="stock" data-action="draw-stock"` : ""}>
      <div class="stack-box" style="--stack-depth:${(depth - 1) * 2}px">${stock}</div>
      <span class="pile-label">${s.stock_count}</span>
    </div>
    <div class="pile discard ${can_discard ? "can-draw" : ""}" data-drop="discard" ${can_discard ? `data-drag="discard" data-action="draw-discard"` : ""}>
      <div class="stack-box">${discard}${ring}</div>
      <div class="chips">${chips}</div>
    </div>
  </div>`;
}

function me_html() {
  const s = shown.s;
  const p = me();
  const active = shown.in_round() && s.active === you;
  const over = s.phase === "round_over" || s.phase === "game_over";
  let zone = "";
  if (p.is_down) zone = melds_html(you);
  else if (shown.in_round()) zone = slots_html();
  const skip = shown.in_round() && you === s.host && game.check_skip(you) === null
    ? `<button type="button" class="btn small" data-action="skip">Skip ${esc(shown.players[s.active].name)}</button>`
    : "";
  const gain = over ? `<span class="gain">+${p.round_scores.at(-1) ?? 0}</span>` : "";
  const hand = order.filter(c => !slots.some(sl => sl.cards.includes(c)) && !in_flight(c));
  const dragging = new Set(drag_state.active?.cards ?? []);
  return `<section id="me" class="${active ? "active" : ""}">
    <div class="zone">${zone}</div>
    <div class="dock left">
      <div class="me-name"><strong>You</strong>${s.host === you ? " 👑" : ""}${p.is_down ? ` <span class="badge good">down</span>` : ""}</div>
      <div class="me-stats">${pips(p)}<span class="score">${p.score} pts</span>${gain}</div>
      ${skip}
    </div>
    <div class="dock right">
      <div class="easy-wrap">
        ${easy_cooling(you) ? `<span class="bubble mine">Easy!</span>` : ""}
        <button type="button" class="easy-btn" data-action="easy" title="Tell the table that was easy" ${easy_cooling(you) ? "disabled" : ""}>Easy!</button>
      </div>
      <div class="sort-btns">
        <button type="button" class="btn" data-action="sort" data-by="suit" title="Sort by suit">♠♥</button>
        <button type="button" class="btn" data-action="sort" data-by="rank" title="Sort by rank">A–K</button>
      </div>
    </div>
    <div class="hand placing" id="hand" data-drop="hand">${hand.map(c => card_html(c, {
      cls: (selected.includes(c) ? "sel " : "") + (dragging.has(c) ? "drag-src" : ""),
      attrs: `data-drag="hand"`,
    })).join("")}</div>
  </section>`;
}

//the contract slots you fill before going down
function slots_html() {
  const specs = slot_specs();
  const live_ok = game.s.active === you && game.s.phase === "play";
  const why_not = live_ok ? game.check_down(you, specs) : null;
  let html = `<div class="slots">`;
  slots.forEach((sl, i) => {
    const cards = specs[i].cards;
    let state = "empty";
    let why = "";
    let ranks = null;
    let suit = null;
    if (cards.length) {
      const a = sl.type === "set" ? analyze_set(cards) : analyze_run(cards);
      if (a.ok && cards.length >= sl.min) {
        state = "ok";
        if (sl.type === "run") {
          ranks = run_ranks({ ...a, cards });
          suit = a.suit;
        }
      } else {
        state = "bad";
        why = a.ok ? `Needs ${sl.min} cards.` : a.error;
      }
    }
    const label = sl.type === "set" ? `Set of ${sl.min}` : `Run of ${sl.min}`;
    html += `<div class="slot ${state}" data-drop="slot" data-slot="${i}">
      <div class="slot-label">${label}</div>
      ${cards.length ? "" : `<div class="slot-note">drag cards here</div>`}
      <div class="meld-cards">${cards.map((c, j) => card_html(c, {
        attrs: `data-drag="slot" data-slot="${i}"`,
        as: ranks && is_wild(c) ? rank_label(ranks[j], suit) : null,
      })).join("")}</div>
      <div class="slot-why">${esc(why)}</div>
    </div>`;
  });
  const any = slots.some(sl => sl.cards.length);
  const filled = slots.every(sl => sl.cards.length);
  let go = "";
  if (live_ok && filled && why_not === null) {
    go = `<button type="button" class="btn gold" data-action="down">Go down</button>`;
  } else if (any && live_ok && why_not) {
    go = `<span class="hint">${esc(why_not)}</span>`;
  }
  //whatever else is going on, anything you've staged can be sent back to your hand
  if (any) go += `<button type="button" class="btn small" data-action="clear-slots">Clear</button>`;
  return html + (go ? `<div class="slot-go">${go}</div>` : "") + `</div>`;
}

//opponents sit on an arc over the top of the table, in turn order from your left round to your right
function place_pods() {
  const ring = $("ring");
  const pods = [...ring.querySelectorAll(".pod")];
  const k = pods.length;
  const W = ring.clientWidth;
  const H = ring.clientHeight;
  const center = $("center");
  if (!k) {
    center.style.left = Math.round(W / 2 - center.offsetWidth / 2) + "px";
    center.style.top = Math.round(H / 2 - center.offsetHeight / 2) + "px";
    return;
  }
  const pw = Math.max(...pods.map(p => p.offsetWidth));
  const ph = Math.max(...pods.map(p => p.offsetHeight));
  const cx = W / 2;
  //the arc sits lower when there are few pods, so they use the space instead of leaving it empty
  const cy = Math.max(ph, H * (k <= 3 ? 0.8 : 0.66));
  const rx = Math.max(0, W / 2 - pw / 2 - 6);
  const ry = Math.max(0, cy - ph / 2 - 2);
  //how far below the horizontal the first and last seats go
  const dip = k >= 7 ? 0.3 : k >= 5 ? 0.15 : k >= 3 ? 0 : k === 2 ? -0.55 : 0;
  const a0 = Math.PI + dip;
  const a1 = -dip;
  //the piles sit at the bottom of the arc, close to your own melds: space above them is dead space
  const piles = {
    x: cx - center.offsetWidth / 2,
    y: Math.max(0, H - center.offsetHeight - 2),
    w: center.offsetWidth,
    h: center.offsetHeight,
  };
  center.style.left = Math.round(piles.x) + "px";
  center.style.top = Math.round(piles.y) + "px";

  //first guess: evenly along the arc
  const boxes = pods.map((pod, i) => {
    const t = k === 1 ? 0.5 : i / (k - 1);
    const a = a0 + (a1 - a0) * t;
    const w = pod.offsetWidth;
    const h = pod.offsetHeight;
    return { x: cx + rx * Math.cos(a) - w / 2, y: cy - ry * Math.sin(a) - h / 2, w, h };
  });
  const clamp = (b) => {
    b.x = Math.max(0, Math.min(W - b.w, b.x));
    b.y = Math.max(0, Math.min(H - b.h, b.y));
  };
  //then nudge apart anything that overlaps (pods of different sizes can't all sit exactly on the arc)
  const push = (a, b, fixed) => {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + 6;
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + 6;
    if (ox <= 0 || oy <= 0) return false;
    const share = fixed ? 1 : 0.5;
    if (ox < oy) {
      const d = (a.x + a.w / 2 < b.x + b.w / 2 ? -ox : ox) * share;
      a.x += d;
      if (!fixed) b.x -= d;
    } else {
      const d = (a.y + a.h / 2 < b.y + b.h / 2 ? -oy : oy) * share;
      a.y += d;
      if (!fixed) b.y -= d;
    }
    return true;
  };
  boxes.forEach(clamp);
  for (let round = 0; round < 40; round++) {
    let moved = false;
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) moved = push(boxes[i], boxes[j], false) || moved;
      moved = push(boxes[i], piles, true) || moved;
      clamp(boxes[i]);
    }
    if (!moved) break;
  }
  pods.forEach((pod, i) => {
    pod.style.left = Math.round(boxes[i].x) + "px";
    pod.style.top = Math.round(boxes[i].y) + "px";
  });
}

//your hand is a fan: the cards sit on a big circle whose centre is below the screen. the middle of the
//fan rests on the bottom edge and the outer cards dip past it
const HAND_HEADROOM = 24;  //room above the fan for a raised card
const DOCK_WIDTH = 165;    //kept clear on each side for your name and buttons
const FAN_SPACING = 0.46;  //how far apart the cards are, in card widths, when there's room
const FAN_MAX_DIP = 0.32;  //how far the outermost cards may sink, in card heights

function hand_arc(n) {
  const hand = $("hand");
  const W = hand.clientWidth;
  const w = hand_width();
  const h = w * 1.4;
  const room = $("board").classList.contains("narrow") ? W - 12 : Math.max(w * 4, W - 2 * DOCK_WIDTH);
  const R = Math.max(w * 6, Math.min(room * 0.95, w * 12));
  const widest = Math.min(
    Math.acos(1 - FAN_MAX_DIP * h / R),
    Math.asin(Math.min(1, Math.max(0, room / 2 - w * 0.75) / R)),
  );
  const step = n > 1 ? Math.min(w * FAN_SPACING / R, 2 * widest / (n - 1)) : 0;
  return { w, h, R, step, cx: W / 2, cy: HAND_HEADROOM + h / 2 + R };
}

//the centre of a card and its angle (radians), for position `slot` of n
function arc_spot(arc, slot, n) {
  const angle = (slot - (n - 1) / 2) * arc.step;
  return { angle, x: arc.cx + arc.R * Math.sin(angle), y: arc.cy - arc.R * Math.cos(angle) };
}

const degrees = (radians) => +(radians * 180 / Math.PI).toFixed(3);

//while you drag over the hand, the fan opens a gap where the card would go
function layout_hand() {
  const hand = $("hand");
  if (!hand) return;
  const d = drag_state.active;
  const gap_at = d?.hand_gap ?? null;
  const moving = new Set(d && gap_at !== null ? d.cards : []);
  const cards = [...hand.children].filter(el => !moving.has(el.dataset.card));
  const extra = gap_at !== null ? Math.max(1, d.cards.length) : 0;
  const n = cards.length + extra;
  if (!n) return;
  const arc = hand_arc(n);
  let slot = 0;
  cards.forEach((el, i) => {
    if (gap_at !== null && i === gap_at) slot += extra;
    const spot = arc_spot(arc, slot, n);
    const rot = degrees(spot.angle);
    el.style.left = (spot.x - arc.w / 2).toFixed(1) + "px";
    el.style.top = (spot.y - arc.h / 2).toFixed(1) + "px";
    el.style.transform = `rotate(${rot}deg)`;
    el.dataset.rot = String(rot);
    //which way is "up" for this card, for raising it along its own length
    el.style.setProperty("--up-x", Math.sin(spot.angle).toFixed(4));
    el.style.setProperty("--up-y", (-Math.cos(spot.angle)).toFixed(4));
    el.style.zIndex = String(slot + 1);
    slot++;
  });
}

//where in the hand a card dropped at this point would go (an index among the cards not being dragged).
//it goes by the angle from the centre of the fan, with the fan sized as if the gap were already open,
//so the answer doesn't change when the gap opens
function hand_index_at(point, exclude = []) {
  const hand = $("hand");
  if (!hand) return 0;
  const count = [...hand.children].filter(el => !exclude.includes(el.dataset.card)).length;
  const extra = Math.max(1, exclude.length);
  const n = count + extra;
  const arc = hand_arc(n);
  if (!arc.step) return 0;
  const r = hand.getBoundingClientRect();
  const angle = Math.atan2(point.x - (r.left + arc.cx), r.top + arc.cy - point.y);
  const i = Math.round(angle / arc.step + (n - 1) / 2 - (extra - 1) / 2);
  return Math.max(0, Math.min(count, i));
}

//light up everything the card(s) you're dragging could go on
function update_targets() {
  const d = drag_state.active;
  for (const el of document.querySelectorAll("#board [data-drop]")) {
    const ok = d ? accept(el, d, null).ok : false;
    el.classList.toggle("can-drop", ok && el.dataset.drop !== "hand");
  }
}

// ---------- results, scores and log ----------

function render_results() {
  const s = shown.s;
  const el = $("results");
  if ((s.phase !== "round_over" && s.phase !== "game_over") || performance.now() < reveal_until) {
    el.hidden = true;
    return;
  }
  //it slides up only when it first appears, not on every re-render
  const appearing = el.hidden;
  el.hidden = false;
  const over = s.phase === "game_over";
  const list = over
    ? shown.standings()
    : [...s.players].sort((a, b) => (a.round_scores.at(-1) ?? 0) - (b.round_scores.at(-1) ?? 0));
  const rows = list.map((p, i) => `<tr class="${p.seat === s.round_winner ? "winner" : ""} ${over && i === 0 ? "champ" : ""}">
      <td>${over ? `${i + 1}.` : ""}</td>
      <td>${esc(name_of(p.seat))}${p.seat === s.round_winner ? " <small>went out</small>" : ""}</td>
      <td class="num">+${p.round_scores.at(-1) ?? 0}</td>
      <td class="num"><strong>${p.score}</strong></td>
      ${over ? "" : `<td>${p.ready ? "✓" : ""}</td>`}
    </tr>`).join("");
  let actions;
  if (over) {
    actions = `<a class="btn primary" href="${with_server("index.html")}">Play again</a>`;
  } else {
    actions = me().ready
      ? `<span class="hint">Waiting for everyone...</span>`
      : `<button type="button" class="btn gold" data-action="ready">Next round</button>`;
    if (you === s.host) actions += `<button type="button" class="btn small" data-action="next">Start now</button>`;
  }
  const best = shown.standings()[0];
  const title = over ? (best.seat === you ? "You win!" : `${esc(best.name)} wins!`) : `Round ${shown.round()} over`;
  el.innerHTML = `<div class="sheet ${appearing ? "appear" : ""}">
    <h2>${title}</h2>
    <table><thead><tr><th></th><th></th><th class="num">Round</th><th class="num">Total</th>${over ? "" : "<th></th>"}</tr></thead><tbody>${rows}</tbody></table>
    <div class="row">${actions}</div>
  </div>`;
}

function render_scores() {
  const s = shown.s;
  const rounds = s.settings.rounds;
  const head = rounds.map(r => `<th>${r}</th>`).join("");
  const rows = s.players.map(p =>
    `<tr><td>${esc(name_of(p.seat))}</td>${rounds.map((_, i) => `<td>${p.round_scores[i] ?? ""}</td>`).join("")}<td><strong>${p.score}</strong></td></tr>`
  ).join("");
  $("scores").innerHTML = `<table><thead><tr><th>Round</th>${head}<th>Total</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function render_log() {
  $("log").innerHTML = log_lines.slice().reverse().map(l => `<div>${esc(l)}</div>`).join("");
}

// =====================================================================
// Dragging and clicking
// =====================================================================

//can these cards go on this target? (point is the pointer, for which end of a run).
//`el` in the answer is the target the answer is really about: a drop on a wild inside a run can turn
//out to be a layoff on the run it sits in, and act() needs that element, not the card
function accept(el, d, point) {
  const r = accept_on(el, d, point);
  r.el ??= el;
  return r;
}

function accept_on(el, d, point) {
  const kind = el.dataset.drop;
  const cards = d.cards;
  const one = cards.length === 1 ? cards[0] : null;
  const live = game;
  if (!live.in_round()) return { ok: kind === "hand" && d.kind === "hand", action: "arrange" };
  if (d.kind === "stock" || d.kind === "discard") {
    //a card off a pile can go straight into a contract slot instead of your hand
    if (kind !== "hand" && !(kind === "slot" && !live.players[you].is_down)) return { ok: false };
    const now = d.kind === "stock" && live.s.buy ? live.s.buy.opened_at + (performance.now() - buy_opened) : 0;
    const why = live.check_draw(you, d.kind, now);
    return why ? { ok: false, why } : { ok: true, action: "draw" };
  }
  switch (kind) {
    case "hand":
      return { ok: true, action: "arrange" };
    case "slot":
      if (live.players[you].is_down) return { ok: false };
      return { ok: true, action: "stage" };
    case "discard": {
      if (!one) return { ok: false, why: "Discard one card at a time." };
      const why = live.check_discard(you, one);
      return why ? { ok: false, why } : { ok: true, action: "discard" };
    }
    case "swap": {
      if (!one) return { ok: false };
      const why = live.check_swap(you, one, +el.dataset.meld, +el.dataset.index);
      if (!why) return { ok: true, action: "swap" };
      //maybe it fits on the meld this wild is in
      const meld = el.closest('[data-drop="meld"]');
      return meld ? accept(meld, d, point) : { ok: false, why };
    }
    case "meld": {
      if (!one) return { ok: false, why: "Lay off one card at a time." };
      const id = +el.dataset.meld;
      const m = live.meld(id);
      if (!m) return { ok: false };
      //the end nearest the pointer if the card fits there, otherwise whichever end it fits
      let ends = ["hi", "lo"];
      if (m.type === "run" && point) {
        const r = el.querySelector(".meld-cards").getBoundingClientRect();
        if (point.x < r.left + r.width / 2) ends = ["lo", "hi"];
      }
      let first = null;
      for (const end of m.type === "set" ? ["hi"] : ends) {
        const why = live.check_layoff(you, one, id, end);
        if (!why) return { ok: true, action: "layoff", end };
        first ??= why;
      }
      return { ok: false, why: first };
    }
  }
  return { ok: false };
}

//dragging a selected card takes the whole selection with it
function cards_for_drag(el) {
  const card = el.dataset.card;
  if (el.dataset.drag === "hand" && selected.includes(card) && selected.length > 1) {
    return order
      .filter(c => selected.includes(c))
      .map(c => document.querySelector(`#hand [data-card="${CSS.escape(c)}"]`))
      .filter(Boolean);
  }
  return [el];
}

const drag_game = {
  begin(el) {
    if (!shown) return null;
    const kind = el.dataset.drag;
    if (kind === "stock" || kind === "discard") {
      if (!game.in_round()) return null;
      const card_el = el.querySelector(kind === "stock" ? ".stack-box .card:last-child" : ".stack-box .card");
      if (!card_el) return null;
      return { kind, cards: [], els: [card_el], grabbed: card_el, hand_gap: null };
    }
    const card_el = el.closest("[data-card]");
    const els = cards_for_drag(card_el);
    const d = { kind, cards: els.map(e => e.dataset.card), els, grabbed: card_el, hand_gap: null };
    queueMicrotask(update_targets);
    return d;
  },
  over(target, point, d) {
    return accept(target, d, point);
  },
  moved(point, d) {
    //open a gap in the hand under the pointer
    const hand = $("hand");
    const r = hand?.getBoundingClientRect();
    const inside = r && point.y > r.top - 30 && point.y < r.bottom + 30 && point.x > r.left - 20 && point.x < r.right + 20;
    const gap = inside ? hand_index_at(point, d.cards) : null;
    if (gap !== d.hand_gap) {
      d.hand_gap = gap;
      layout_hand();
    }
  },
  drop(target, point, d) {
    const r = accept(target, d, point);
    if (!r.ok) return { ok: false, why: r.why };
    return act(r, r.el, point, d);
  },
  kept(clones, d) {
    if (d.kind === "stock" || d.kind === "discard") {
      if (pending_draw) pending_draw.clone = clones[0];
      else clones[0].remove();
      return;
    }
    d.cards.forEach((c, i) => pending.set(c, clones[i]));
    render();
  },
  click(el, e) {
    on_click(el, e);
  },
  cancel(_d, why) {
    if (why) show_flash(why);
    render();
  },
};

//do what a drop (or a click with a selection) on a target means
function act(r, target, point, d) {
  const cards = d.cards;
  switch (r.action) {
    case "arrange": {
      const at = hand_index_at(point, cards);
      const visible = [...$("hand").children].map(el => el.dataset.card).filter(c => !cards.includes(c));
      const anchor = visible[at];
      order = order.filter(c => !cards.includes(c));
      const i = anchor ? order.indexOf(anchor) : order.length;
      order.splice(i, 0, ...cards);
      for (const s of slots) s.cards = s.cards.filter(c => !cards.includes(c));
      selected = [];
      drag_state.active = null;
      render();
      return { ok: true };
    }
    case "stage": {
      const slot = slots[+target.dataset.slot];
      for (const s of slots) s.cards = s.cards.filter(c => !cards.includes(c));
      slot.cards.push(...cards);
      //a wild dropped on the left part of a run goes on the low end
      if (slot.type === "run" && cards.length === 1 && is_wild(cards[0])) {
        const rr = target.getBoundingClientRect();
        slot.low = point.x < rr.left + rr.width * 0.4;
      }
      selected = [];
      drag_state.active = null;
      render();
      return { ok: true };
    }
    case "draw": {
      const index = hand_index_at(point, []);
      const slot = target.dataset.drop === "slot" ? +target.dataset.slot : null;
      if (!send({ a: "draw", from: d.kind })) return { ok: false };
      pending_draw = { index, slot, clone: null };
      //wait where it will sit in the slot: after the cards already there, or in the middle of an
      //empty slot
      if (slot !== null) {
        const w = css_px("--w-mine", 40);
        const last = target.querySelector(".meld-cards .card:last-child");
        if (!last) return { ok: true, keep: card_rect_in(target, w) };
        const r = last.getBoundingClientRect();
        return { ok: true, keep: new DOMRect(r.left + r.width * 0.55, r.top, r.width, r.width * 1.4) };
      }
      //wait in the spot the card will take in the fan
      const hand = $("hand");
      const n = hand.children.length + 1;
      const arc = hand_arc(n);
      const spot = arc_spot(arc, index, n);
      const hr = hand.getBoundingClientRect();
      return {
        ok: true,
        keep: {
          left: hr.left + spot.x - arc.w / 2,
          top: hr.top + spot.y - arc.h / 2,
          width: arc.w,
          height: arc.h,
          rot: degrees(spot.angle),
        },
      };
    }
    case "discard": {
      if (!send({ a: "discard", card: cards[0] })) return { ok: false };
      const pile = document.querySelector("#center .discard .stack-box").getBoundingClientRect();
      const w = pile_width();
      return { ok: true, keep: new DOMRect(pile.left, pile.top, w, w * 1.4) };
    }
    case "layoff": {
      if (!send({ a: "layoff", card: cards[0], meld: +target.dataset.meld, end: r.end })) return { ok: false };
      const row = target.querySelector(".meld-cards").getBoundingClientRect();
      const one = target.querySelector(".meld-cards .card").getBoundingClientRect();
      const x = r.end === "lo" ? row.left - one.width * 0.4 : row.right - one.width * 0.6;
      return { ok: true, keep: new DOMRect(x, one.top, one.width, one.height) };
    }
    case "swap": {
      if (!send({ a: "swap", card: cards[0], meld: +target.dataset.meld, index: +target.dataset.index })) return { ok: false };
      const r2 = target.getBoundingClientRect();
      return { ok: true, keep: new DOMRect(r2.left, r2.top, r2.width, r2.width * 1.4) };
    }
  }
  return { ok: false };
}

function on_click(el, e) {
  if (!shown) return;
  const action_el = e.target.closest("[data-action]");
  //buttons work through ordinary click events (so the keyboard works too), see below
  if (e.target.closest("button")) return;
  //clicking the stock or the discard on your turn draws, whatever is selected
  if (action_el && (action_el.dataset.action === "draw-stock" || action_el.dataset.action === "draw-discard")) {
    do_action(action_el.dataset.action);
    return;
  }
  const card_el = e.target.closest("[data-card]");
  //clicking a card in your hand selects it
  if (card_el && card_el.dataset.drag === "hand") {
    const c = card_el.dataset.card;
    selected = selected.includes(c) ? selected.filter(x => x !== c) : [...selected, c];
    render();
    return;
  }
  //clicking a card in a slot sends it back to your hand
  if (card_el && card_el.dataset.drag === "slot") {
    for (const s of slots) s.cards = s.cards.filter(x => x !== card_el.dataset.card);
    render();
    return;
  }
  //with cards selected, clicking a target is the same as dropping them on it
  const target = e.target.closest("[data-drop]");
  if (target && selected.length && target.dataset.drop !== "hand") {
    const d = { kind: "hand", cards: order.filter(c => selected.includes(c)), els: [] };
    const point = { x: e.clientX, y: e.clientY };
    const r = accept(target, d, point);
    if (!r.ok) {
      show_flash(r.why ?? "");
      return;
    }
    act(r, r.el, point, d);
    selected = [];
    render();
    return;
  }
  if (action_el) do_action(action_el.dataset.action, action_el.dataset);
}

function do_action(action, data = {}) {
  switch (action) {
    case "start": send({ a: "start" }); break;
    case "draw-stock": {
      const wait = grace_left();
      if (wait > 0 && game.s.active === you) show_flash(`Give the others a moment to buy (${Math.ceil(wait / 1000)}s).`);
      else send({ a: "draw", from: "stock" });
      break;
    }
    case "draw-discard": send({ a: "draw", from: "discard" }); break;
    case "buy": send({ a: "buy" }); break;
    case "unbuy": send({ a: "unbuy" }); break;
    case "ready": send({ a: "ready" }); break;
    case "next": send({ a: "next" }); break;
    case "skip": send({ a: "skip" }); break;
    case "easy": send({ a: "easy" }); break;
    case "down": send({ a: "down", melds: slot_specs() }); break;
    case "clear-slots":
      for (const s of slots) s.cards = [];
      render();
      break;
    case "sort":
      order = sort_cards(order, data.by);
      selected = [];
      render();
      break;
    case "toggle-log":
      $("log").hidden = !$("log").hidden;
      $("scores").hidden = true;
      if (!$("log").hidden) render_log();
      break;
    case "toggle-scores":
      $("scores").hidden = !$("scores").hidden;
      $("log").hidden = true;
      if (!$("scores").hidden) render_scores();
      break;
  }
}

//buttons, anywhere. other clicks on the board (cards, piles, melds) come through drag.js
document.addEventListener("click", (e) => {
  const el = e.target.closest("button[data-action]");
  if (el && !el.disabled) do_action(el.dataset.action, el.dataset);
});

document.addEventListener("keydown", (e) => {
  if (!settings.shortcuts || !game || e.target.closest("input, select, textarea") || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "s") do_action("draw-stock");
  else if (k === "d") do_action("draw-discard");
  else if (k === "b") do_action(game.s.buy?.requests.includes(you) ? "unbuy" : "buy");
});

init_drag(fx_layer, drag_game);

window.addEventListener("resize", () => {
  if (shown && shown.s.phase !== "lobby" && !drag_state.active) render();
});

//the buy timer, "Easy!" bubbles and messages come and go with time
let tick_key = "";
setInterval(() => {
  if (!shown || shown.s.phase === "lobby" || drag_state.active) return;
  const key = [
    Math.ceil(grace_left() / 1000),
    performance.now() < flash.until,
    [...easy_at.keys()].filter(easy_cooling).join(),
  ].join("|");
  if (key !== tick_key) {
    tick_key = key;
    render_topbar();
    render();
  }
}, 250);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && shown) render();
});

connect();
