//Offline practice: game.html?demo runs a whole game in the browser against bots, with no server.
//DemoSocket stands in for the WebSocket. Behind it is the server's own Room class (bundled into
//rules.js), so the page talks to exactly the same code as it would online.
//
//  ?demo            you + 3 bots
//  ?demo=6          6 players in total (2 to 10)
//  &seed=123        repeatable shuffles
//  &speed=2         faster bots
//  &start           skip the waiting room
//  &auto            a bot plays your seat too (but leaves "Ready" at the end of a round to you)
//  &rounds=1,2      only play these rounds
//  &skip=200        fast-forward that many moves before the page connects (implies &start and &auto
//                   for those moves), to get straight to an interesting spot when testing the page

import { Game, GreedyBot, make_rng, Room } from "./rules.js";

const BOT_NAMES = ["Pip", "Mabel", "Otto", "Juniper", "Biscuit", "Wren", "Ferdinand", "Clover", "Rocco"];

export class DemoSocket {
  constructor(params) {
    this.readyState = 0;
    const players = Math.min(10, Math.max(2, +params.get("demo") || 4));
    const seed = +params.get("seed") || Math.floor(Math.random() * 2 ** 31);
    const speed = Math.max(0.2, +params.get("speed") || 1);
    console.log(`demo: ${players} players, seed ${seed}`);
    this.rng = make_rng(seed ^ 0x5bd1e995);
    this.room = new Room("demo", "Practice game", { seed });
    let name = "You";
    try {
      name = localStorage.getItem("username") || name;
    } catch {}
    this.room.add_player(name);

    //each bot keeps its own copy of the game, fed by the room like any other player
    this.bots = [];
    for (let seat = 1; seat < players; seat++) {
      const bot = { seat, brain: new GreedyBot(), view: null };
      bot.send = (msg) => {
        const m = JSON.parse(msg);
        if (m.t === "state") bot.view = new Game(m.state);
        else if (m.t === "events") for (const ev of m.events) bot.view.apply(ev);
      };
      this.room.add_player(BOT_NAMES[seat - 1]);
      this.room.connect(seat, bot.send);
      this.bots.push(bot);
    }
    //your seat, when a bot is playing it
    this.you_bot = { seat: 0, brain: new GreedyBot(), view: null };
    this.you_bot.send = (msg) => {
      const m = JSON.parse(msg);
      if (m.t === "state") this.you_bot.view = new Game(m.state);
      else if (m.t === "events") for (const ev of m.events) this.you_bot.view.apply(ev);
    };
    this.auto = params.has("auto");
    const skip = +params.get("skip") || 0;
    if (params.has("start") || skip > 0) {
      const settings = { buy_grace_ms: 0 };
      if (params.get("rounds")) settings.rounds = params.get("rounds").split(",").map(Number);
      this.room.receive(0, JSON.stringify({ a: "settings", settings }), () => {});
      this.room.receive(0, JSON.stringify({ a: "start" }), () => {});
    }
    if (skip > 0) {
      this.room.connect(0, this.you_bot.send);
      for (let i = 0; i < skip && this.room.game.s.phase !== "game_over"; i++) this.tick(true);
      this.room.disconnect(0, this.you_bot.send);
    }
    this.timer = setInterval(() => this.tick(), 500 / speed);
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 0);
  }

  send(data) {
    if (this.readyState !== 1) return;
    //the first message is the player id, like the real server
    if (!this.me) {
      //messages to the page go through one queue, delivered in order. (a setTimeout per message can
      //arrive out of order: browsers delay timers set from inside other timers, but not ones set from a
      //click, so a later message could overtake an earlier one. a real WebSocket never does that.)
      this.outbox = [];
      this.me = (msg) => {
        this.outbox.push(msg);
        if (this.outbox.length === 1) {
          setTimeout(() => {
            const batch = this.outbox;
            this.outbox = [];
            for (const m of batch) this.onmessage?.({ data: m });
          }, 0);
        }
      };
      this.room.connect(0, this.me);
      return;
    }
    if (!this.room.receive(0, data, this.me)) this.close();
  }

  close() {
    clearInterval(this.timer);
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }

  //bots that aren't up can buy (or ready up) at any time; the bot who's up makes one move per tick
  tick(fast_forward = false) {
    const g = this.room.game;
    if (g.s.phase === "lobby" || g.s.phase === "game_over") return;
    if (fast_forward || this.auto) {
      if (this.auto && !fast_forward && !this.you_connected_bot) {
        this.room.connect(0, this.you_bot.send);
        this.you_connected_bot = true;
      }
      const move = this.you_bot.brain.act(this.you_bot.view, 0, this.rng);
      if (move && (fast_forward || move.a !== "ready")) this.room.receive(0, JSON.stringify(move), this.you_bot.send);
    }
    const act = (bot) => {
      const move = bot.brain.act(bot.view, bot.seat, this.rng);
      if (move) this.room.receive(bot.seat, JSON.stringify(move), bot.send);
    };
    for (const bot of this.bots) {
      if (!(g.in_round() && g.s.active === bot.seat)) act(bot);
    }
    const up = this.bots.find(b => b.seat === g.s.active);
    if (up && g.in_round()) act(up);
  }
}
