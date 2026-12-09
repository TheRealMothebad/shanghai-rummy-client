// shared/cards.ts
var RANKS = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "T",
  "J",
  "Q",
  "K"
];
var SUITS = [
  "s",
  "h",
  "d",
  "c"
];
var SUIT_SYMBOLS = {
  s: "\u2660",
  h: "\u2665",
  d: "\u2666",
  c: "\u2663"
};
var MIN_DECKS = 2;
var MAX_DECKS = 4;
var DECK_SIZE = 54;
var CARD_ID = /^(?:[A2-9TJQK][shdc][0-3]|\*\*[0-7])$/;
function is_card_id(x) {
  return typeof x === "string" && CARD_ID.test(x);
}
function is_joker(card) {
  return card.startsWith("**");
}
function is_two(card) {
  return card[0] === "2";
}
function is_wild(card) {
  return is_joker(card) || is_two(card);
}
function rank_of(card) {
  return is_joker(card) ? null : card[0];
}
function suit_of(card) {
  return is_joker(card) ? null : card[1];
}
function rank_value(rank) {
  return RANKS.indexOf(rank) + 1;
}
function rank_at(pos) {
  return pos === 14 ? "A" : RANKS[pos - 1];
}
function card_points(card) {
  if (is_joker(card)) return 50;
  const rank = card[0];
  if (rank === "2") return 20;
  if (rank === "A") return 15;
  return rank_value(rank) <= 7 ? 5 : 10;
}
function hand_points(cards) {
  let total = 0;
  for (const card of cards) {
    total += card_points(card);
  }
  return total;
}
function decks_for(players) {
  return players <= 5 ? 2 : players <= 8 ? 3 : 4;
}
function build_deck(decks) {
  const deck = [];
  for (let d = 0; d < decks; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push(rank + suit + d);
      }
    }
    deck.push("**" + 2 * d, "**" + (2 * d + 1));
  }
  return deck;
}
function rank_name(rank) {
  return rank === "T" ? "10" : rank;
}
function card_name(card) {
  if (is_joker(card)) return "Joker";
  return rank_name(card[0]) + SUIT_SYMBOLS[card[1]];
}
function suit_order(cards) {
  const present = new Set(cards.filter((c) => !is_wild(c)).map((c) => c[1]));
  const black = [
    "s",
    "c"
  ].filter((s) => present.has(s));
  const red = [
    "h",
    "d"
  ].filter((s) => present.has(s));
  const [first, second] = red.length > black.length ? [
    red,
    black
  ] : [
    black,
    red
  ];
  const order = [];
  for (let i = 0; i < 2; i++) {
    if (first[i]) order.push(first[i]);
    if (second[i]) order.push(second[i]);
  }
  return order;
}
function sort_cards(cards, by) {
  const suits = suit_order(cards);
  const key = (card) => {
    if (is_joker(card)) return [
      2,
      0,
      0,
      +card[2]
    ];
    const suit = suits.includes(card[1]) ? suits.indexOf(card[1]) : SUITS.indexOf(card[1]);
    const rank = card[0] === "A" ? 14 : rank_value(card[0]);
    const wild = is_two(card) ? 1 : 0;
    return by === "suit" ? [
      wild,
      suit,
      rank,
      +card[2]
    ] : [
      wild,
      rank,
      suit,
      +card[2]
    ];
  };
  return [
    ...cards
  ].sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i];
    }
    return 0;
  });
}

// shared/melds.ts
var MIN_SET = 3;
var MIN_RUN = 4;
var MAX_RUN = 14;
var set = (min = MIN_SET) => ({
  type: "set",
  min
});
var run = (min = MIN_RUN) => ({
  type: "run",
  min
});
var CONTRACTS = [
  [],
  [
    set(),
    set()
  ],
  [
    set(),
    run()
  ],
  [
    run(),
    run()
  ],
  [
    set(),
    set(),
    set()
  ],
  [
    set(),
    run(7)
  ],
  [
    set(),
    set(),
    run(5)
  ],
  [
    run(),
    run(),
    run()
  ],
  [
    set(),
    run(10)
  ],
  [
    set(),
    set(),
    set(),
    run(5)
  ],
  [
    run(5),
    run(5),
    run(5)
  ]
];
var ROUND_COUNT = CONTRACTS.length - 1;
function contract_text(round) {
  const groups = [];
  for (const type of [
    "set",
    "run"
  ]) {
    const by_min = /* @__PURE__ */ new Map();
    for (const r of CONTRACTS[round].filter((r2) => r2.type === type)) {
      by_min.set(r.min, (by_min.get(r.min) ?? 0) + 1);
    }
    for (const [min, count] of by_min) {
      groups.push(`${count} ${type}${count > 1 ? "s" : ""} of ${min}`);
    }
  }
  return groups.join(" + ");
}
function natural_at(card, suit, pos) {
  if (is_joker(card) || card[1] !== suit) return false;
  if (card[0] === "A") return pos === 1 || pos === 14;
  return rank_value(card[0]) === pos;
}
function has_duplicates(cards) {
  return new Set(cards).size !== cards.length;
}
function analyze_set(cards) {
  if (cards.length < MIN_SET) return {
    ok: false,
    error: "A set needs at least 3 cards."
  };
  if (has_duplicates(cards)) return {
    ok: false,
    error: "The same card is in there twice."
  };
  let rank = null;
  for (const card of cards) {
    if (is_wild(card)) continue;
    if (rank === null) {
      rank = card[0];
    } else if (card[0] !== rank) {
      return {
        ok: false,
        error: "Every real card in a set has to be the same rank."
      };
    }
  }
  return {
    ok: true,
    rank
  };
}
function run_from(cards, suit, lo) {
  let naturals = 0;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (natural_at(card, suit, lo + i)) {
      naturals++;
    } else if (!is_wild(card)) {
      return null;
    }
  }
  return naturals;
}
function run_suit(cards) {
  const real = cards.filter((c) => !is_wild(c));
  if (real.length === 0) return {
    ok: false,
    error: "At least half the cards in a run have to be real."
  };
  const suit = real[0][1];
  if (real.some((c) => c[1] !== suit)) return {
    ok: false,
    error: "Every card in a run has to be the same suit."
  };
  return {
    ok: true,
    suit
  };
}
function analyze_run(cards) {
  if (cards.length < MIN_RUN) return {
    ok: false,
    error: "A run needs at least 4 cards."
  };
  if (cards.length > MAX_RUN) return {
    ok: false,
    error: "A run can't be longer than ace to ace."
  };
  if (has_duplicates(cards)) return {
    ok: false,
    error: "The same card is in there twice."
  };
  const s = run_suit(cards);
  if (!s.ok) return s;
  let best = null;
  for (let lo = 1; lo + cards.length - 1 <= MAX_RUN; lo++) {
    const naturals = run_from(cards, s.suit, lo);
    if (naturals !== null && (best === null || naturals > best.naturals)) {
      best = {
        lo,
        naturals
      };
    }
  }
  if (best === null) return {
    ok: false,
    error: "Those cards aren't in order."
  };
  if (best.naturals * 2 < cards.length) {
    return {
      ok: false,
      error: "At least half the cards in a run have to be real."
    };
  }
  return {
    ok: true,
    suit: s.suit,
    lo: best.lo,
    naturals: best.naturals
  };
}
function run_naturals(meld) {
  return run_from(meld.cards, meld.suit, meld.lo) ?? 0;
}
function run_hi(meld) {
  return meld.lo + meld.cards.length - 1;
}
function run_ranks(meld) {
  return meld.cards.map((_, i) => rank_at(meld.lo + i));
}
function arrange_run(cards, spare_wilds = "high") {
  const len = cards.length;
  if (len < MIN_RUN || len > MAX_RUN || has_duplicates(cards)) return null;
  const s = run_suit(cards);
  if (!s.ok) return null;
  const suit = s.suit;
  const real = cards.filter((c) => !is_wild(c));
  const aces = real.filter((c) => c[0] === "A");
  const fixed = real.filter((c) => c[0] !== "A");
  const wilds = cards.filter((c) => is_wild(c));
  let best = null;
  for (let lo = 1; lo + len - 1 <= MAX_RUN; lo++) {
    const slots = new Array(len).fill(null);
    const place = (card, pos) => {
      const i = pos - lo;
      if (i < 0 || i >= len || slots[i] !== null) return false;
      slots[i] = card;
      return true;
    };
    let ok = fixed.every((c) => place(c, rank_value(c[0])));
    for (const ace of aces) {
      ok = ok && (place(ace, 1) || place(ace, 14));
    }
    if (!ok) continue;
    let naturals = real.length;
    const spare = [];
    for (const wild of wilds) {
      if (is_two(wild) && wild[1] === suit && place(wild, 2)) {
        naturals++;
      } else {
        spare.push(wild);
      }
    }
    for (let i = 0; i < len; i++) {
      if (slots[i] === null) slots[i] = spare.shift();
    }
    if (naturals * 2 < len) continue;
    if (best === null || naturals > best.naturals || naturals === best.naturals && spare_wilds === "high") {
      best = {
        order: slots,
        naturals
      };
    }
  }
  return best ? best.order : null;
}
function arrange_set(cards) {
  return [
    ...cards.filter((c) => !is_wild(c)),
    ...cards.filter((c) => is_wild(c))
  ];
}
function analyze_meld(spec) {
  return spec.type === "set" ? analyze_set(spec.cards) : analyze_run(spec.cards);
}
function build_meld(id, owner, spec) {
  if (spec.type === "set") {
    const a2 = analyze_set(spec.cards);
    if (!a2.ok) throw new Error("build_meld: invalid set " + spec.cards.join(" "));
    return {
      id,
      owner,
      type: "set",
      rank: a2.rank,
      cards: [
        ...spec.cards
      ]
    };
  }
  const a = analyze_run(spec.cards);
  if (!a.ok) throw new Error("build_meld: invalid run " + spec.cards.join(" "));
  return {
    id,
    owner,
    type: "run",
    suit: a.suit,
    lo: a.lo,
    cards: [
      ...spec.cards
    ]
  };
}
function check_contract(round, melds) {
  const contract = CONTRACTS[round];
  if (!contract) return "That round doesn't exist.";
  if (melds.length !== contract.length) {
    return `You need exactly ${contract_text(round)} to go down.`;
  }
  for (const spec of melds) {
    const a = analyze_meld(spec);
    if (!a.ok) return a.error;
  }
  for (const type of [
    "set",
    "run"
  ]) {
    const mins = contract.filter((r) => r.type === type).map((r) => r.min).sort((a, b) => b - a);
    const lens = melds.filter((m) => m.type === type).map((m) => m.cards.length).sort((a, b) => b - a);
    if (mins.length !== lens.length) {
      return `You need exactly ${contract_text(round)} to go down.`;
    }
    for (let i = 0; i < mins.length; i++) {
      if (lens[i] < mins[i]) {
        return `This round needs ${contract_text(round)}.`;
      }
    }
  }
  return null;
}
function layoff_fit(meld, card, end) {
  if (meld.type === "set") {
    if (is_wild(card) || meld.rank === null || card[0] === meld.rank) return {
      ok: true,
      end: "hi"
    };
    return {
      ok: false,
      error: `That set is ${rank_name(meld.rank)}s.`
    };
  }
  const len = meld.cards.length;
  const options = [];
  for (const e of [
    "hi",
    "lo"
  ]) {
    const pos = e === "hi" ? run_hi(meld) + 1 : meld.lo - 1;
    if (pos < 1 || pos > MAX_RUN) continue;
    const natural = natural_at(card, meld.suit, pos);
    if (natural || is_wild(card)) options.push({
      end: e,
      pos,
      natural
    });
  }
  options.sort((a, b) => Number(b.natural) - Number(a.natural));
  const choice = end ? options.find((o) => o.end === end) : options[0];
  if (!choice) {
    if (options.length === 0) return {
      ok: false,
      error: "That card doesn't fit on that run."
    };
    return {
      ok: false,
      error: "That card doesn't fit on that end of the run."
    };
  }
  const naturals = run_naturals(meld) + (choice.natural ? 1 : 0);
  if (naturals * 2 < len + 1) {
    return {
      ok: false,
      error: "At least half the cards in a run have to be real."
    };
  }
  return {
    ok: true,
    end: choice.end
  };
}
function apply_layoff(meld, card, end) {
  if (meld.type === "set") {
    meld.cards.push(card);
    if (meld.rank === null && !is_wild(card)) meld.rank = card[0];
  } else if (end === "hi") {
    meld.cards.push(card);
  } else {
    meld.cards.unshift(card);
    meld.lo--;
  }
}
function swap_fit(meld, card, index) {
  if (meld.type !== "run") return {
    ok: false,
    error: "You can only swap wilds out of runs."
  };
  if (!Number.isInteger(index) || index < 0 || index >= meld.cards.length) {
    return {
      ok: false,
      error: "There's no card there."
    };
  }
  const pos = meld.lo + index;
  const old = meld.cards[index];
  if (!is_wild(old) || natural_at(old, meld.suit, pos)) {
    return {
      ok: false,
      error: "That card isn't standing in as a wild."
    };
  }
  if (!natural_at(card, meld.suit, pos)) {
    return {
      ok: false,
      error: `Only the ${rank_name(rank_at(pos))}${SUIT_SYMBOLS[meld.suit]} can replace that wild.`
    };
  }
  return {
    ok: true
  };
}
function apply_swap(meld, card, index) {
  const old = meld.cards[index];
  meld.cards[index] = card;
  return old;
}
function meld_label(meld) {
  if (meld.type === "set") return meld.rank ? `${rank_name(meld.rank)}s` : "wild set";
  const sym = SUIT_SYMBOLS[meld.suit];
  return `${rank_name(rank_at(meld.lo))}${sym}\u2013${rank_name(rank_at(run_hi(meld)))}${sym}`;
}

// shared/game.ts
var MIN_PLAYERS = 2;
var MAX_PLAYERS = 10;
var HAND_SIZE = 11;
var EASY_COOLDOWN_MS = 3e3;
var MIN_BUYS = 2;
var MAX_BUYS = 10;
var MAX_GRACE_MS = 1e4;
var DEFAULT_SETTINGS = {
  buys_per_round: 3,
  buy_grace_ms: 3e3,
  wild_swaps: true,
  must_discard_to_go_out: false,
  decks: null,
  rounds: Array.from({
    length: ROUND_COUNT
  }, (_, i) => i + 1)
};
function new_state() {
  return {
    phase: "lobby",
    host: 0,
    settings: clone(DEFAULT_SETTINGS),
    players: [],
    round_idx: -1,
    dealer: 0,
    active: 0,
    melds: [],
    next_meld_id: 0,
    discard: [],
    discard_face_down: false,
    stock_count: 0,
    buy: null,
    round_winner: null
  };
}
function clone(x) {
  return JSON.parse(JSON.stringify(x));
}
function merge_settings(current, change) {
  if (typeof change !== "object" || change === null) return "Bad settings.";
  const c = change;
  const next = clone(current);
  for (const key of Object.keys(c)) {
    const v = c[key];
    switch (key) {
      case "buys_per_round":
        if (!Number.isInteger(v) || v < MIN_BUYS || v > MAX_BUYS) return `Buys per round must be ${MIN_BUYS} to ${MAX_BUYS}.`;
        next.buys_per_round = v;
        break;
      case "buy_grace_ms":
        if (!Number.isInteger(v) || v < 0 || v > MAX_GRACE_MS) return "The buy grace period must be 0 to 10 seconds.";
        next.buy_grace_ms = v;
        break;
      case "wild_swaps":
      case "must_discard_to_go_out":
        if (typeof v !== "boolean") return `${key} must be true or false.`;
        next[key] = v;
        break;
      case "decks":
        if (v !== null && (!Number.isInteger(v) || v < MIN_DECKS || v > MAX_DECKS)) {
          return `Decks must be ${MIN_DECKS} to ${MAX_DECKS}, or automatic.`;
        }
        next.decks = v;
        break;
      case "rounds": {
        if (!Array.isArray(v) || v.length === 0 || v.length > ROUND_COUNT) return "Pick at least one round.";
        if (!v.every((r) => Number.isInteger(r) && r >= 1 && r <= ROUND_COUNT)) return "Unknown round.";
        const rounds = [
          ...new Set(v)
        ].sort((a, b) => a - b);
        next.rounds = rounds;
        break;
      }
      default:
        return `Unknown setting ${key}.`;
    }
  }
  return next;
}
function redact_state(s, viewer) {
  const out = clone(s);
  if (s.phase !== "round_over" && s.phase !== "game_over") {
    for (const p of out.players) {
      if (p.seat !== viewer) p.hand = null;
    }
  }
  return out;
}
function redact_event(ev, viewer) {
  switch (ev.type) {
    case "deal":
      return {
        ...ev,
        hands: ev.hands.map((h, i) => i === viewer && h ? [
          ...h
        ] : null)
      };
    case "draw":
      return ev.from === "stock" && ev.seat !== viewer ? {
        ...ev,
        card: null
      } : ev;
    case "bought":
      return ev.seat !== viewer ? {
        ...ev,
        penalty: null
      } : ev;
    default:
      return ev;
  }
}
var Game = class {
  s;
  constructor(state) {
    this.s = state ?? new_state();
  }
  // ---------- questions about the state ----------
  get players() {
    return this.s.players;
  }
  //the round number being played (1 to 10), or null before the first deal
  round() {
    return this.s.round_idx >= 0 ? this.s.settings.rounds[this.s.round_idx] : null;
  }
  contract() {
    const r = this.round();
    return r === null ? null : CONTRACTS[r];
  }
  contract_text() {
    const r = this.round();
    return r === null ? "" : contract_text(r);
  }
  //how many decks this game is (or will be) played with
  deck_count() {
    return this.s.settings.decks ?? decks_for(this.s.players.length);
  }
  is_last_round() {
    return this.s.round_idx >= this.s.settings.rounds.length - 1;
  }
  next_seat(seat) {
    return (seat + 1) % this.s.players.length;
  }
  meld(id) {
    return this.s.melds.find((m) => m.id === id);
  }
  discard_top() {
    return this.s.discard.length ? this.s.discard[this.s.discard.length - 1] : null;
  }
  in_round() {
    return this.s.phase === "draw" || this.s.phase === "play";
  }
  has_card(seat, card) {
    const hand = this.s.players[seat]?.hand;
    return !!hand && hand.includes(card);
  }
  //could this player buy the current discard (ignoring whether they've already asked)?
  buy_eligible(seat) {
    const b = this.s.buy;
    const p = this.s.players[seat];
    const own_ok = this.s.players.length === 2;
    return !!b && !!p && this.s.phase === "draw" && seat !== this.s.active && (seat !== b.by || own_ok) && !p.is_down && p.buys_left > 0;
  }
  //who gets the discard if the active player draws from the stock: the requester soonest in turn order
  buy_winner() {
    const b = this.s.buy;
    if (!b || b.requests.length === 0) return null;
    for (let i = 1, seat = this.next_seat(this.s.active); i < this.s.players.length; i++, seat = this.next_seat(seat)) {
      if (b.requests.includes(seat) && this.buy_eligible(seat)) return seat;
    }
    return null;
  }
  //ms left before the active player may draw from the stock. no wait if nobody could buy anyway
  grace_left(now) {
    const b = this.s.buy;
    if (!b || this.s.settings.buy_grace_ms <= 0) return 0;
    if (!this.s.players.some((p) => this.buy_eligible(p.seat))) return 0;
    return Math.max(0, b.opened_at + this.s.settings.buy_grace_ms - now);
  }
  //lowest score first
  standings() {
    return [
      ...this.s.players
    ].sort((a, b) => a.score - b.score || a.seat - b.seat);
  }
  // ---------- is this move allowed? (null = yes, otherwise why not) ----------
  check_move(seat, move, now) {
    switch (move.a) {
      case "settings":
        return this.check_settings(seat, move.settings);
      case "start":
        return this.check_start(seat);
      case "draw":
        return this.check_draw(seat, move.from, now);
      case "buy":
        return this.check_buy(seat);
      case "unbuy":
        return this.check_unbuy(seat);
      case "down":
        return this.check_down(seat, move.melds);
      case "layoff":
        return this.check_layoff(seat, move.card, move.meld, move.end);
      case "swap":
        return this.check_swap(seat, move.card, move.meld, move.index);
      case "discard":
        return this.check_discard(seat, move.card);
      case "ready":
        return this.check_ready(seat);
      case "next":
        return this.check_next(seat);
      case "easy":
        return this.check_easy(seat, now);
      case "skip":
        return this.check_skip(seat);
    }
  }
  seat_ok(seat) {
    return Number.isInteger(seat) && seat >= 0 && seat < this.s.players.length ? null : "You're not in this game.";
  }
  //common to every move made during your own turn
  turn_ok(seat, phase) {
    const bad = this.seat_ok(seat);
    if (bad) return bad;
    if (!this.in_round()) return "There's no round being played.";
    if (seat !== this.s.active) return "It's not your turn.";
    if (this.s.phase !== phase) return phase === "draw" ? "You've already drawn." : "Draw a card first.";
    return null;
  }
  check_settings(seat, change) {
    if (this.s.phase !== "lobby") return "Settings can only be changed before the game starts.";
    if (seat !== this.s.host) return "Only the host can change the settings.";
    const merged = merge_settings(this.s.settings, change);
    return typeof merged === "string" ? merged : null;
  }
  check_start(seat) {
    if (this.s.phase !== "lobby") return "The game has already started.";
    if (seat !== this.s.host) return "Only the host can start the game.";
    if (this.s.players.length < MIN_PLAYERS) return `You need at least ${MIN_PLAYERS} players.`;
    if (this.s.players.length > MAX_PLAYERS) return `At most ${MAX_PLAYERS} players can play.`;
    if (this.deck_count() * DECK_SIZE < this.s.players.length * HAND_SIZE + 1) {
      return `${this.deck_count()} decks isn't enough cards for ${this.s.players.length} players.`;
    }
    return null;
  }
  check_draw(seat, from, now) {
    const bad = this.turn_ok(seat, "draw");
    if (bad) return bad;
    if (from === "discard") {
      if (this.s.discard.length === 0) return "The discard pile is empty.";
      if (this.s.discard_face_down) return "That card is face down.";
      if (this.s.players[seat].is_down) return "Once you've gone down you can only draw from the stock.";
      return null;
    }
    const wait = this.grace_left(now);
    if (wait > 0) return `Give the others a moment to buy (${Math.ceil(wait / 1e3)}s).`;
    return null;
  }
  check_buy(seat) {
    const bad = this.seat_ok(seat);
    if (bad) return bad;
    const b = this.s.buy;
    const p = this.s.players[seat];
    if (!b || this.s.phase !== "draw") return "There's nothing to buy right now.";
    if (seat === this.s.active) return "It's your turn, just take it.";
    if (seat === b.by && this.s.players.length > 2) return "You can't buy back your own discard.";
    if (p.is_down) return "You can't buy after going down.";
    if (p.buys_left <= 0) return "You've used all your buys this round.";
    if (b.requests.includes(seat)) return "You've already asked to buy it.";
    return null;
  }
  check_unbuy(seat) {
    const bad = this.seat_ok(seat);
    if (bad) return bad;
    if (!this.s.buy || !this.s.buy.requests.includes(seat)) return "You haven't asked to buy anything.";
    return null;
  }
  check_down(seat, melds) {
    const bad = this.turn_ok(seat, "play");
    if (bad) return bad;
    const p = this.s.players[seat];
    if (p.is_down) return "You've already gone down this round.";
    const used = melds.flatMap((m) => m.cards);
    if (new Set(used).size !== used.length) return "The same card is in there twice.";
    if (!used.every((c) => this.has_card(seat, c))) return "Those cards aren't all in your hand.";
    if (this.s.settings.must_discard_to_go_out && used.length >= p.hand_count) {
      return "You need to keep a card to discard.";
    }
    return check_contract(this.round(), melds);
  }
  check_layoff(seat, card, meld_id, end) {
    const bad = this.turn_ok(seat, "play");
    if (bad) return bad;
    const p = this.s.players[seat];
    if (!p.is_down) return "You have to go down before you can lay off.";
    if (!this.has_card(seat, card)) return "That card isn't in your hand.";
    const meld = this.meld(meld_id);
    if (!meld) return "That meld doesn't exist.";
    if (this.s.settings.must_discard_to_go_out && p.hand_count <= 1) return "You need to keep a card to discard.";
    const fit = layoff_fit(meld, card, end);
    return fit.ok ? null : fit.error;
  }
  check_swap(seat, card, meld_id, index) {
    const bad = this.turn_ok(seat, "play");
    if (bad) return bad;
    if (!this.s.settings.wild_swaps) return "Wild swaps are turned off for this game.";
    if (!this.s.players[seat].is_down) return "You have to go down before you can swap a wild.";
    if (!this.has_card(seat, card)) return "That card isn't in your hand.";
    const meld = this.meld(meld_id);
    if (!meld) return "That meld doesn't exist.";
    const fit = swap_fit(meld, card, index);
    return fit.ok ? null : fit.error;
  }
  check_discard(seat, card) {
    const bad = this.turn_ok(seat, "play");
    if (bad) return bad;
    if (!this.has_card(seat, card)) return "That card isn't in your hand.";
    return null;
  }
  check_ready(seat) {
    const bad = this.seat_ok(seat);
    if (bad) return bad;
    if (this.s.phase !== "round_over") return "The round isn't over.";
    if (this.s.players[seat].ready) return "You're already ready.";
    return null;
  }
  check_next(seat) {
    if (this.s.phase !== "round_over") return "The round isn't over.";
    if (seat !== this.s.host) return "Only the host can start the next round.";
    return null;
  }
  check_easy(seat, now) {
    const bad = this.seat_ok(seat);
    if (bad) return bad;
    const at = this.s.players[seat].easy_at;
    if (at !== null && now - at < EASY_COOLDOWN_MS) return "Easy there.";
    return null;
  }
  check_skip(seat) {
    if (seat !== this.s.host) return "Only the host can skip a player.";
    if (!this.in_round()) return "There's no round being played.";
    const p = this.s.players[this.s.active];
    if (p.connected) return `${p.name} is still connected.`;
    return null;
  }
  // ---------- changing the state ----------
  take_from_hand(p, card) {
    if (p.hand) {
      const i = p.hand.indexOf(card);
      if (i < 0) throw new Error(`${card} is not in ${p.name}'s hand`);
      p.hand.splice(i, 1);
    }
    p.hand_count--;
  }
  add_to_hand(p, card) {
    if (p.hand) {
      if (card === null) throw new Error(`a hidden card went into ${p.name}'s known hand`);
      p.hand.push(card);
    }
    p.hand_count++;
  }
  take_from_discard(card) {
    const top = this.s.discard.pop();
    if (top !== card) throw new Error(`expected ${card} on top of the discard, found ${top}`);
  }
  apply(ev) {
    const s = this.s;
    switch (ev.type) {
      case "join":
        s.players[ev.seat] = {
          seat: ev.seat,
          name: ev.name,
          connected: false,
          hand: null,
          hand_count: 0,
          buys_left: 0,
          is_down: false,
          score: 0,
          round_scores: [],
          ready: false,
          easy_at: null
        };
        break;
      case "presence":
        s.players[ev.seat].connected = ev.connected;
        break;
      case "settings":
        s.settings = clone(ev.settings);
        break;
      case "deal":
        s.phase = "draw";
        s.round_idx = ev.round_idx;
        s.dealer = ev.dealer;
        s.active = this.next_seat(ev.dealer);
        s.melds = [];
        s.discard = [
          ev.discard
        ];
        s.discard_face_down = false;
        s.stock_count = ev.stock_count;
        s.buy = {
          card: ev.discard,
          by: null,
          requests: [],
          opened_at: ev.t
        };
        s.round_winner = null;
        for (const p of s.players) {
          const hand = ev.hands[p.seat];
          p.hand = hand ? [
            ...hand
          ] : null;
          p.hand_count = HAND_SIZE;
          p.buys_left = s.settings.buys_per_round;
          p.is_down = false;
          p.ready = false;
        }
        break;
      case "draw": {
        const p = s.players[ev.seat];
        if (ev.from === "discard") {
          if (ev.card === null) throw new Error("draw from discard without a card");
          this.take_from_discard(ev.card);
        } else {
          s.stock_count--;
        }
        this.add_to_hand(p, ev.card);
        s.buy = null;
        s.phase = "play";
        break;
      }
      case "buy":
        s.buy.requests.push(ev.seat);
        break;
      case "unbuy":
        s.buy.requests = s.buy.requests.filter((x) => x !== ev.seat);
        break;
      case "bought": {
        const p = s.players[ev.seat];
        this.take_from_discard(ev.card);
        this.add_to_hand(p, ev.card);
        p.buys_left--;
        if (ev.has_penalty) {
          s.stock_count--;
          this.add_to_hand(p, ev.penalty);
        }
        break;
      }
      case "down": {
        const p = s.players[ev.seat];
        for (const spec of ev.melds) {
          for (const card of spec.cards) this.take_from_hand(p, card);
          s.melds.push(build_meld(s.next_meld_id++, ev.seat, spec));
        }
        p.is_down = true;
        break;
      }
      case "layoff": {
        this.take_from_hand(s.players[ev.seat], ev.card);
        apply_layoff(this.meld(ev.meld), ev.card, ev.end);
        break;
      }
      case "swap": {
        const p = s.players[ev.seat];
        this.take_from_hand(p, ev.card);
        const wild = apply_swap(this.meld(ev.meld), ev.card, ev.index);
        this.add_to_hand(p, wild);
        break;
      }
      case "discard": {
        const p = s.players[ev.seat];
        this.take_from_hand(p, ev.card);
        s.discard.push(ev.card);
        if (p.hand_count === 0) {
          s.discard_face_down = true;
          s.buy = null;
        } else {
          s.buy = {
            card: ev.card,
            by: ev.seat,
            requests: [],
            opened_at: ev.t
          };
          s.active = this.next_seat(ev.seat);
          s.phase = "draw";
        }
        break;
      }
      case "reshuffle": {
        if (ev.count !== s.discard.length - 1) throw new Error("reshuffle count mismatch");
        s.discard = s.discard.slice(-1);
        s.stock_count += ev.count;
        break;
      }
      case "round_over":
        s.round_winner = ev.winner;
        s.buy = null;
        for (const p of s.players) {
          p.hand = [
            ...ev.hands[p.seat]
          ];
          p.hand_count = p.hand.length;
          const points = hand_points(p.hand);
          p.score += points;
          p.round_scores.push(points);
          p.ready = false;
        }
        s.phase = this.is_last_round() ? "game_over" : "round_over";
        break;
      case "ready":
        s.players[ev.seat].ready = true;
        break;
      case "easy":
        s.players[ev.seat].easy_at = ev.t;
        break;
      case "skip":
        break;
    }
  }
};
function parse_move(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "Bad message.";
  const m = raw;
  const int = (x) => Number.isInteger(x) && x >= 0 && x < 1e3;
  switch (m.a) {
    case "start":
    case "buy":
    case "unbuy":
    case "ready":
    case "next":
    case "easy":
    case "skip":
      return {
        a: m.a
      };
    case "settings":
      if (typeof m.settings !== "object" || m.settings === null) return "Bad settings.";
      return {
        a: "settings",
        settings: m.settings
      };
    case "draw":
      if (m.from !== "stock" && m.from !== "discard") return "Draw from where?";
      return {
        a: "draw",
        from: m.from
      };
    case "down": {
      if (!Array.isArray(m.melds) || m.melds.length === 0 || m.melds.length > 6) return "Bad melds.";
      const melds = [];
      for (const x of m.melds) {
        if (typeof x !== "object" || x === null) return "Bad meld.";
        const spec = x;
        if (spec.type !== "set" && spec.type !== "run") return "Bad meld type.";
        if (!Array.isArray(spec.cards) || spec.cards.length > 60 || !spec.cards.every(is_card_id)) return "Bad meld cards.";
        melds.push({
          type: spec.type,
          cards: [
            ...spec.cards
          ]
        });
      }
      return {
        a: "down",
        melds
      };
    }
    case "layoff":
      if (!is_card_id(m.card) || !int(m.meld)) return "Bad lay-off.";
      if (m.end !== void 0 && m.end !== "lo" && m.end !== "hi") return "Bad end.";
      return {
        a: "layoff",
        card: m.card,
        meld: m.meld,
        end: m.end
      };
    case "swap":
      if (!is_card_id(m.card) || !int(m.meld) || !int(m.index)) return "Bad swap.";
      return {
        a: "swap",
        card: m.card,
        meld: m.meld,
        index: m.index
      };
    case "discard":
      if (!is_card_id(m.card)) return "Bad discard.";
      return {
        a: "discard",
        card: m.card
      };
    default:
      return "Unknown move.";
  }
}

// shared/text.ts
function describe_event(ev, game, you = null) {
  const name = (seat) => seat === you ? "You" : game.players[seat]?.name ?? `Seat ${seat}`;
  const card = (c) => c === null ? "a card" : card_name(c);
  const their = (seat) => seat === you ? "your" : "their";
  switch (ev.type) {
    case "join":
      return `${name(ev.seat)} joined.`;
    case "presence":
      return `${name(ev.seat)} ${ev.connected ? "connected" : "disconnected"}.`;
    case "settings":
      return "The host changed the settings.";
    case "deal":
      return `Round ${game.round()} (${game.contract_text()}): ${name(game.s.active)} goes first, ${card(ev.discard)} turned up.`;
    case "draw":
      return ev.from === "discard" ? `${name(ev.seat)} took the ${card(ev.card)}.` : `${name(ev.seat)} drew ${ev.card ? "the " + card(ev.card) : "from the stock"}.`;
    case "buy":
      return `${name(ev.seat)} wants to buy it.`;
    case "unbuy":
      return `${name(ev.seat)} changed ${their(ev.seat)} mind about buying.`;
    case "bought":
      return `${name(ev.seat)} bought the ${card(ev.card)}${ev.penalty ? ` (and drew the ${card(ev.penalty)})` : ev.has_penalty ? " and a card from the stock" : ""}.`;
    case "down":
      return `${name(ev.seat)} went down!`;
    case "layoff": {
      const meld = game.meld(ev.meld);
      const whose = !meld ? "a" : meld.owner === ev.seat ? their(ev.seat) : meld.owner === you ? "your" : `${name(meld.owner)}'s`;
      return `${name(ev.seat)} laid off the ${card(ev.card)} on ${whose} ${meld ? meld_label(meld) : "meld"}.`;
    }
    case "swap":
      return `${name(ev.seat)} swapped the ${card(ev.card)} in for a wild.`;
    case "discard":
      return `${name(ev.seat)} discarded ${game.s.discard_face_down && game.discard_top() === ev.card ? `${their(ev.seat)} last card` : "the " + card(ev.card)}.`;
    case "reshuffle":
      return `The discard pile was shuffled into the stock (${ev.count} cards).`;
    case "round_over":
      return ev.winner === null ? "The round is over: the stock ran out." : `${name(ev.winner)} went out!`;
    case "ready":
      return `${name(ev.seat)} is ready for the next round.`;
    case "easy":
      return `${name(ev.seat)}: "Easy!"`;
    case "skip":
      return `The host skipped ${name(ev.seat)}.`;
  }
}
function status_text(game, you) {
  const s = game.s;
  const name = (seat) => seat === you ? "you" : game.players[seat]?.name ?? "?";
  switch (s.phase) {
    case "lobby":
      return you === s.host ? "Choose the settings and start the game when everyone's here." : `Waiting for ${name(s.host)} to start the game.`;
    case "round_over":
      return "Round over. Ready up for the next one.";
    case "game_over": {
      const best = game.standings()[0];
      const winners = s.players.filter((p) => p.score === best.score).map((p) => name(p.seat));
      return `Game over! ${winners.join(" and ")} ${winners.length > 1 || winners[0] === "you" ? "win" : "wins"}.`;
    }
  }
  const active = s.players[s.active];
  if (s.active !== you) {
    return s.phase === "draw" ? `Waiting for ${active.name} to draw.` : `Waiting for ${active.name} to play.`;
  }
  const top = game.discard_top();
  if (s.phase === "draw") {
    return top && game.check_draw(you, "discard", 0) === null ? `Your turn: draw from the stock or take the ${card_name(top)}.` : "Your turn: draw from the stock.";
  }
  const me = s.players[you];
  return me.is_down ? "Lay off what you can, then discard." : `Go down with ${game.contract_text()} if you can, then discard.`;
}

// server/server_game.ts
function make_rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var ServerGame = class extends Game {
  //top of the stock is the end of the array
  stock = [];
  seed;
  //every event this game has produced, unredacted, so a game can be replayed or archived
  history = [];
  rng;
  clock;
  stack;
  out = [];
  //the card the active player drew this turn, used when the host skips them
  last_drawn = null;
  constructor(options = {}) {
    super();
    this.seed = options.seed ?? Math.floor(Math.random() * 2 ** 32);
    this.rng = make_rng(this.seed);
    this.clock = options.clock ?? Date.now;
    this.stack = options.stack;
  }
  // ---------- things the network layer does ----------
  add_player(name) {
    if (this.s.phase !== "lobby") return {
      error: "The game has already started."
    };
    if (this.s.players.length >= MAX_PLAYERS) return {
      error: "The game is full."
    };
    const seat = this.s.players.length;
    this.out = [];
    this.emit({
      type: "join",
      seat,
      name
    });
    return {
      seat,
      events: this.out
    };
  }
  set_connected(seat, connected) {
    this.out = [];
    if (this.s.players[seat] && this.s.players[seat].connected !== connected) {
      this.emit({
        type: "presence",
        seat,
        connected
      });
    }
    return this.out;
  }
  //the full state as one seat may see it (null: hide every hand)
  view(viewer) {
    return redact_state(this.s, viewer);
  }
  handle(seat, raw) {
    const move = parse_move(raw);
    if (typeof move === "string") return {
      ok: false,
      error: move
    };
    const error = this.check_move(seat, move, this.clock());
    if (error) return {
      ok: false,
      error
    };
    this.out = [];
    const s = this.s;
    switch (move.a) {
      case "settings": {
        const settings = merge_settings(s.settings, move.settings);
        if (typeof settings === "string") return {
          ok: false,
          error: settings
        };
        this.emit({
          type: "settings",
          settings
        });
        break;
      }
      case "start":
      case "next":
        this.deal();
        break;
      case "draw":
        if (move.from === "stock") {
          this.draw_stock(seat);
        } else {
          const card = this.discard_top();
          this.last_drawn = card;
          this.emit({
            type: "draw",
            seat,
            from: "discard",
            card
          });
        }
        break;
      case "buy":
        this.emit({
          type: "buy",
          seat
        });
        break;
      case "unbuy":
        this.emit({
          type: "unbuy",
          seat
        });
        break;
      case "down":
        this.emit({
          type: "down",
          seat,
          melds: move.melds
        });
        break;
      case "layoff": {
        const fit = layoff_fit(this.meld(move.meld), move.card, move.end);
        if (!fit.ok) return {
          ok: false,
          error: fit.error
        };
        this.emit({
          type: "layoff",
          seat,
          card: move.card,
          meld: move.meld,
          end: fit.end
        });
        break;
      }
      case "swap":
        this.emit({
          type: "swap",
          seat,
          card: move.card,
          meld: move.meld,
          index: move.index
        });
        break;
      case "discard":
        this.emit({
          type: "discard",
          seat,
          card: move.card,
          t: this.clock()
        });
        break;
      case "ready":
        this.emit({
          type: "ready",
          seat
        });
        if (s.players.every((p) => p.ready)) this.deal();
        break;
      case "easy":
        this.emit({
          type: "easy",
          seat,
          t: this.clock()
        });
        break;
      case "skip":
        this.skip();
        break;
    }
    this.check_round_end();
    return {
      ok: true,
      events: this.out
    };
  }
  // ---------- making events ----------
  emit(ev) {
    this.apply(ev);
    this.history.push(clone(ev));
    this.out.push(ev);
  }
  shuffle(cards) {
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [cards[i], cards[j]] = [
        cards[j],
        cards[i]
      ];
    }
  }
  deal() {
    const s = this.s;
    const n = s.players.length;
    const first = s.phase === "lobby";
    const round_idx = first ? 0 : s.round_idx + 1;
    let deck = build_deck(this.deck_count());
    const stacked = this.stack?.(round_idx);
    if (stacked) {
      if (stacked.length !== deck.length || [
        ...stacked
      ].sort().join() !== [
        ...deck
      ].sort().join()) {
        throw new Error("stacked deck is not a full deck");
      }
      deck = [
        ...stacked
      ];
    } else {
      this.shuffle(deck);
    }
    const hands = [];
    for (let i = 0; i < n; i++) {
      hands.push(deck.splice(deck.length - HAND_SIZE, HAND_SIZE));
    }
    const discard = deck.pop();
    this.stock = deck;
    this.last_drawn = null;
    this.emit({
      type: "deal",
      round_idx,
      //the dealer starts as the last seat, so seat 0 (the host) goes first in round 1
      dealer: first ? n - 1 : this.next_seat(s.dealer),
      hands,
      discard,
      stock_count: this.stock.length,
      t: this.clock()
    });
  }
  //make sure there's a card in the stock, reshuffling the discard pile (all but its top) if needed
  refill_stock() {
    if (this.stock.length > 0) return true;
    const s = this.s;
    if (s.discard.length <= 1) return false;
    const cards = s.discard.slice(0, -1);
    this.shuffle(cards);
    this.stock = cards;
    this.emit({
      type: "reshuffle",
      count: cards.length
    });
    return true;
  }
  draw_stock(seat) {
    const buyer = this.buy_winner();
    const bought = this.s.buy?.card;
    if (!this.refill_stock()) {
      this.end_round(null);
      return;
    }
    const card = this.stock.pop();
    this.last_drawn = card;
    this.emit({
      type: "draw",
      seat,
      from: "stock",
      card
    });
    if (buyer !== null && bought) {
      const has_penalty = this.refill_stock();
      const penalty = has_penalty ? this.stock.pop() : null;
      this.emit({
        type: "bought",
        seat: buyer,
        card: bought,
        has_penalty,
        penalty
      });
    }
  }
  //the host moves a player along who has dropped out: draw from the stock and discard what was drawn
  skip() {
    const seat = this.s.active;
    this.emit({
      type: "skip",
      seat
    });
    if (this.s.phase === "draw") {
      this.draw_stock(seat);
    }
    if (this.s.phase !== "play") return;
    const hand = this.s.players[seat].hand;
    const card = this.last_drawn && hand.includes(this.last_drawn) ? this.last_drawn : hand[hand.length - 1];
    this.emit({
      type: "discard",
      seat,
      card,
      t: this.clock()
    });
  }
  check_round_end() {
    if (!this.in_round()) return;
    const winner = this.s.players.find((p) => p.hand_count === 0);
    if (winner) this.end_round(winner.seat);
  }
  end_round(winner) {
    this.emit({
      type: "round_over",
      winner,
      hands: this.s.players.map((p) => [
        ...p.hand
      ])
    });
  }
};

// server/room.ts
var MAX_MESSAGE = 2048;
var Room = class {
  uuid;
  name;
  game;
  //when anything last happened, for cleaning up abandoned games
  last_activity;
  //called with every batch of events, after they've been sent
  on_events;
  sockets;
  clock;
  constructor(uuid, name, options = {}) {
    this.uuid = uuid;
    this.name = name;
    this.sockets = /* @__PURE__ */ new Map();
    this.game = new ServerGame(options);
    this.clock = options.clock ?? Date.now;
    this.last_activity = this.clock();
  }
  add_player(name) {
    const r = this.game.add_player(name);
    if ("error" in r) return r.error;
    this.broadcast(r.events);
    return r.seat;
  }
  connected() {
    return [
      ...this.sockets.values()
    ].filter((set2) => set2.size > 0).length;
  }
  connect(seat, send) {
    this.broadcast(this.game.set_connected(seat, true));
    const set2 = this.sockets.get(seat) ?? /* @__PURE__ */ new Set();
    this.sockets.set(seat, set2);
    set2.add(send);
    this.send_state(seat, send);
  }
  disconnect(seat, send) {
    const set2 = this.sockets.get(seat);
    if (!set2) return;
    set2.delete(send);
    if (set2.size === 0) this.broadcast(this.game.set_connected(seat, false));
  }
  //handle one message from a connected player. false means the message was junk and the
  //connection should be closed
  receive(seat, raw, send) {
    if (raw.length > MAX_MESSAGE) return false;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return false;
    }
    if (typeof msg !== "object" || msg === null) return false;
    this.last_activity = this.clock();
    if (msg.a === "resync") {
      this.send_state(seat, send);
      return true;
    }
    const r = this.game.handle(seat, msg);
    if (!r.ok) {
      send(JSON.stringify({
        t: "error",
        msg: r.error
      }));
      this.send_state(seat, send);
      return true;
    }
    this.broadcast(r.events);
    return true;
  }
  send_state(seat, send) {
    send(JSON.stringify({
      t: "state",
      you: seat,
      name: this.name,
      state: this.game.view(seat)
    }));
  }
  broadcast(events) {
    if (events.length === 0) return;
    for (const [seat, set2] of this.sockets) {
      if (set2.size === 0) continue;
      const msg = JSON.stringify({
        t: "events",
        events: events.map((ev) => redact_event(ev, seat))
      });
      for (const send of set2) send(msg);
    }
    this.on_events?.(events);
  }
};

// server/bots.ts
function wilds_of(cards) {
  return cards.filter(is_wild).sort((a, b) => Number(is_joker(b)) - Number(is_joker(a)));
}
function set_candidates(cards, min) {
  const wilds = wilds_of(cards);
  const by_rank = /* @__PURE__ */ new Map();
  for (const card of cards) {
    if (!is_wild(card)) by_rank.set(card[0], [
      ...by_rank.get(card[0]) ?? [],
      card
    ]);
  }
  const out = [];
  for (const real of by_rank.values()) {
    const need = Math.max(0, min - real.length);
    if (need <= wilds.length) out.push([
      ...real,
      ...wilds.slice(0, need)
    ]);
  }
  if (wilds.length >= min) out.push(wilds.slice(0, min));
  return out.sort((a, b) => a.filter(is_wild).length - b.filter(is_wild).length);
}
function run_candidates(cards, min) {
  const out = [];
  for (const suit of "shdc") {
    for (let lo = 1; lo + min - 1 <= 14; lo++) {
      const slots = [];
      const used = /* @__PURE__ */ new Set();
      for (let pos = lo; pos < lo + min; pos++) {
        const real = cards.find((c) => !used.has(c) && natural_at(c, suit, pos) && !is_two(c)) ?? cards.find((c) => !used.has(c) && natural_at(c, suit, pos));
        slots.push(real ?? null);
        if (real) used.add(real);
      }
      const naturals = slots.filter((c) => c !== null).length;
      const wilds = wilds_of(cards.filter((c) => !used.has(c)));
      const gaps = min - naturals;
      if (naturals * 2 < min || gaps > wilds.length) continue;
      let k = 0;
      out.push(slots.map((c) => c ?? wilds[k++]));
    }
  }
  return out.sort((a, b) => a.filter(is_wild).length - b.filter(is_wild).length);
}
function find_contract(hand, round) {
  const reqs = [
    ...CONTRACTS[round]
  ].sort((a, b) => (a.type === b.type ? 0 : a.type === "run" ? -1 : 1) || b.min - a.min);
  let budget = 2e3;
  const search = (i, pool) => {
    if (i === reqs.length) return [];
    if (--budget < 0) return null;
    const r = reqs[i];
    const candidates = r.type === "set" ? set_candidates(pool, r.min) : run_candidates(pool, r.min);
    for (const cards of candidates.slice(0, 40)) {
      const rest = pool.filter((c) => !cards.includes(c));
      const tail = search(i + 1, rest);
      if (tail) return [
        {
          type: r.type,
          cards
        },
        ...tail
      ];
    }
    return null;
  };
  return search(0, hand);
}
var NO_CLOCK = Number.MAX_SAFE_INTEGER;
function legal(view, seat, move) {
  return view.check_move(seat, move, NO_CLOCK) === null ? move : null;
}
function pick(items, rng) {
  return items[Math.floor(rng() * items.length)];
}
function table_plays(view, seat) {
  const hand = view.players[seat].hand ?? [];
  const moves = [];
  for (const card of hand) {
    for (const meld of view.s.melds) {
      for (const end of [
        "lo",
        "hi"
      ]) {
        if (meld.type === "set" && end === "lo") continue;
        const m = {
          a: "layoff",
          card,
          meld: meld.id,
          end
        };
        if (legal(view, seat, m)) moves.push(m);
      }
      if (meld.type === "run") {
        for (let index = 0; index < meld.cards.length; index++) {
          const m = {
            a: "swap",
            card,
            meld: meld.id,
            index
          };
          if (legal(view, seat, m)) moves.push(m);
        }
      }
    }
  }
  return moves;
}
var RandomBot = class {
  kind = "random";
  act(view, seat, rng) {
    const s = view.s;
    const me = view.players[seat];
    if (s.phase === "round_over") return me.ready ? null : {
      a: "ready"
    };
    if (!view.in_round()) return null;
    if (seat !== s.active) {
      if (rng() < 0.01) return legal(view, seat, {
        a: "easy"
      });
      if (s.buy?.requests.includes(seat)) return rng() < 0.1 ? {
        a: "unbuy"
      } : null;
      return rng() < 0.3 ? legal(view, seat, {
        a: "buy"
      }) : null;
    }
    if (s.phase === "draw") {
      return legal(view, seat, {
        a: "draw",
        from: rng() < 0.3 ? "discard" : "stock"
      }) ?? {
        a: "draw",
        from: "stock"
      };
    }
    if (!me.is_down) {
      const melds = find_contract(me.hand, view.round());
      if (melds && rng() < 0.8) {
        const m = legal(view, seat, {
          a: "down",
          melds
        });
        if (m) return m;
      }
    } else if (rng() < 0.6) {
      const plays = table_plays(view, seat);
      if (plays.length) return pick(plays, rng);
    }
    return {
      a: "discard",
      card: pick(me.hand, rng)
    };
  }
};
function contract_deficit(hand, round) {
  const reqs = [
    ...CONTRACTS[round]
  ].sort((a, b) => (a.type === b.type ? 0 : a.type === "run" ? -1 : 1) || b.min - a.min);
  let pool = hand.filter((c) => !is_wild(c));
  const wilds = hand.length - pool.length;
  let need_real = 0;
  let need_any = 0;
  for (const r of reqs) {
    let best = [];
    if (r.type === "set") {
      const by_rank = /* @__PURE__ */ new Map();
      for (const c of pool) by_rank.set(c[0], [
        ...by_rank.get(c[0]) ?? [],
        c
      ]);
      for (const cards of by_rank.values()) if (cards.length > best.length) best = cards;
      best = best.slice(0, r.min);
      need_any += r.min - best.length;
    } else {
      for (const suit of "shdc") {
        for (let lo = 1; lo + r.min - 1 <= 14; lo++) {
          const used = [];
          for (let pos = lo; pos < lo + r.min; pos++) {
            const c = pool.find((c2) => !used.includes(c2) && natural_at(c2, suit, pos));
            if (c) used.push(c);
          }
          if (used.length > best.length) best = used;
        }
      }
      const half = Math.ceil(r.min / 2);
      need_real += Math.max(0, half - best.length);
      need_any += r.min - Math.max(best.length, half);
    }
    pool = pool.filter((c) => !best.includes(c));
  }
  return need_real + Math.max(0, need_any - wilds);
}
var GreedyBot = class {
  kind = "greedy";
  //would this card help?
  helps(view, seat, card) {
    const me = view.players[seat];
    const hand = me.hand;
    if (me.is_down) return view.s.melds.some((m) => layoff_fit(m, card).ok);
    const round = view.round();
    return contract_deficit([
      ...hand,
      card
    ], round) < contract_deficit(hand, round);
  }
  act(view, seat, _rng) {
    const s = view.s;
    const me = view.players[seat];
    if (s.phase === "round_over") return me.ready ? null : {
      a: "ready"
    };
    if (!view.in_round()) return null;
    const top = view.discard_top();
    if (seat !== s.active) {
      if (!s.buy || s.buy.requests.includes(seat) || !view.buy_eligible(seat)) return null;
      return this.helps(view, seat, s.buy.card) ? legal(view, seat, {
        a: "buy"
      }) : null;
    }
    if (s.phase === "draw") {
      if (top && !s.discard_face_down && this.helps(view, seat, top)) {
        const m = legal(view, seat, {
          a: "draw",
          from: "discard"
        });
        if (m) return m;
      }
      return {
        a: "draw",
        from: "stock"
      };
    }
    const hand = me.hand;
    if (!me.is_down) {
      const melds = find_contract(hand, view.round());
      if (melds) {
        const m = legal(view, seat, {
          a: "down",
          melds
        });
        if (m) return m;
      }
    } else {
      const plays = table_plays(view, seat);
      const swap = plays.find((m) => m.a === "swap");
      if (swap) return swap;
      const real = plays.find((m) => m.a === "layoff" && !is_wild(m.card));
      if (real) return real;
      const wild = plays.find((m) => m.a === "layoff");
      if (wild) return wild;
    }
    const round = view.round();
    const cost = (card) => me.is_down ? 0 : contract_deficit(hand.filter((c) => c !== card), round);
    const wilds = hand.filter(is_wild).length;
    const keep_wilds = wilds <= hand.length - wilds;
    const wild_rank = (card) => is_wild(card) === keep_wilds ? 1 : 0;
    const worst = [
      ...hand
    ].sort((a, b) => cost(a) - cost(b) || wild_rank(a) - wild_rank(b) || card_points(b) - card_points(a))[0];
    return {
      a: "discard",
      card: worst
    };
  }
};
export {
  CONTRACTS,
  DECK_SIZE,
  DEFAULT_SETTINGS,
  EASY_COOLDOWN_MS,
  Game,
  GreedyBot,
  HAND_SIZE,
  MAX_BUYS,
  MAX_DECKS,
  MAX_GRACE_MS,
  MAX_PLAYERS,
  MAX_RUN,
  MIN_BUYS,
  MIN_DECKS,
  MIN_PLAYERS,
  MIN_RUN,
  MIN_SET,
  RANKS,
  ROUND_COUNT,
  RandomBot,
  Room,
  SUITS,
  SUIT_SYMBOLS,
  ServerGame,
  analyze_meld,
  analyze_run,
  analyze_set,
  apply_layoff,
  apply_swap,
  arrange_run,
  arrange_set,
  build_deck,
  build_meld,
  card_name,
  card_points,
  check_contract,
  clone,
  contract_text,
  decks_for,
  describe_event,
  hand_points,
  is_card_id,
  is_joker,
  is_two,
  is_wild,
  layoff_fit,
  make_rng,
  meld_label,
  merge_settings,
  natural_at,
  new_state,
  parse_move,
  rank_at,
  rank_name,
  rank_of,
  rank_value,
  redact_event,
  redact_state,
  run_hi,
  run_naturals,
  run_ranks,
  sort_cards,
  status_text,
  suit_of,
  suit_order,
  swap_fit
};
