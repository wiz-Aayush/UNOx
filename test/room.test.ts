// Rooms, admin powers, clocks and disconnects, using a pretend clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Room, type Action } from "../src/room.ts";

const SEC = 1000, MIN = 60_000;

function makeRoom(count: number) {
  const room = new Room("TESTS");
  const ids = Array.from({ length: count }, (_, i) => room.join(`P${i}`).id);
  const admin = ids[0]!;
  const act = (id: string, action: Action, now = 0) => room.act(id, action, now);
  return { room, ids, admin, act };
}
const set = (settings: unknown): Action => ({ type: "settings", settings });

test("first player is admin; others can't use admin controls", () => {
  const { room, ids, admin, act } = makeRoom(3);
  assert.equal(room.adminId, admin);
  const adminActions: Action[] = [set({ stacking: "all" }), { type: "start" }, { type: "lock", locked: true },
    { type: "kick", target: admin }, { type: "maxPlayers", value: 4 }, { type: "makeAdmin", target: ids[1]! },
    { type: "pause" }, { type: "resume" }, { type: "endGame" }, { type: "randomTeams" }];
  for (const a of adminActions) assert.throws(() => act(ids[1]!, a), /Only the admin/);
});

test("settings: bad values refused, locked during a game", () => {
  const { room, admin, act } = makeRoom(2);
  act(admin, set({ startingCards: 9, specials: { swap: false } }));
  assert.equal(room.settings.startingCards, 9);
  assert.equal(room.settings.specials.swap, false);
  assert.equal(room.settings.specials.wild6, true);
  for (const bad of [{ startingCards: 50 }, { stacking: "x" }, { __proto__x: 1 }, { constructor: 1 }, { specials: { nope: true } }, { specials: { swap: 1 } }]) {
    assert.throws(() => act(admin, set(bad)));
  }
  act(admin, { type: "start" });
  assert.throws(() => act(admin, set({ startingCards: 7 })), /locked/);
});

test("room limits: full, locked, starting cards, duplicate names", () => {
  const { room, admin, act } = makeRoom(8);
  assert.equal(room.join("p1").name, "p1 2");
  room.join("x");
  assert.throws(() => room.join("late"), /full/);
  act(admin, set({ startingCards: 10 }));
  assert.throws(() => act(admin, { type: "start" }), /up to 8 players/);
  const small = makeRoom(2);
  small.act(small.admin, { type: "lock", locked: true });
  assert.throws(() => small.room.join("x"), /locked/);
  assert.throws(() => makeRoom(0).room.join("   "), /name/);
});

test("needs 2 players", () => {
  const { admin, act } = makeRoom(1);
  assert.throws(() => act(admin, { type: "start" }), /at least 2/);
});

test("turn clock: 30 seconds, then the turn moves on", () => {
  const { room, admin, act } = makeRoom(3);
  act(admin, { type: "start" });
  const first = room.game!.current.id;
  assert.equal(room.viewFor(admin, 0).turnMs, 30 * SEC);
  assert.equal(room.tick(29.9 * SEC), false);
  assert.equal(room.tick(30 * SEC), true);
  assert.notEqual(room.game!.current.id, first);
  assert.equal(room.viewFor(admin, 30 * SEC).turnMs, 30 * SEC);
});

test("drawing a playable card late still gives 5 seconds to decide", () => {
  const { room, admin, act } = makeRoom(2);
  act(admin, { type: "start" });
  const game = room.game!, me = game.current;
  game.drawPile.push({ id: 999, kind: "wild", color: null });
  act(me.id, { type: "draw" }, 29 * SEC);
  assert.equal(game.phase, "drawn");
  assert.equal(room.viewFor(admin, 29 * SEC).turnMs, 5 * SEC);
});

test("game clock: ends after the agreed time, on fewest cards", () => {
  const { room, admin, act } = makeRoom(2);
  act(admin, { type: "start" });
  assert.equal(room.viewFor(admin, 0).gameMs, 10 * MIN);
  let now = 0;
  while (room.game && now < 11 * MIN) {
    now += SEC;
    room.tick(now);
    if (room.game && now % (20 * SEC) === 0) {
      const id = room.game.current.id;
      act(id, { type: "draw" }, now); // keep both players from missing turns
      if (room.game?.phase === "drawn") act(id, { type: "pass" }, now);
    }
  }
  assert.equal(room.results?.result.reason, "timeUp");
  assert.ok(now >= 10 * MIN && now <= 10 * MIN + 30 * SEC);
});

test("infinite: no clocks, but an offline player's turn still ends after 5 seconds", () => {
  const { room, admin, act } = makeRoom(3);
  act(admin, set({ timer: "infinite" }));
  act(admin, { type: "start" });
  assert.equal(room.viewFor(admin, 0).turnMs, null);
  assert.equal(room.viewFor(admin, 0).gameMs, null);
  assert.equal(room.tick(60 * MIN), false);
  const gone = room.game!.current.id;
  room.setOnline(gone, false, 60 * MIN);
  room.tick(60 * MIN + 5 * SEC);
  assert.notEqual(room.game!.current.id, gone);
});

test("reconnecting in time gives your normal clock back", () => {
  const { room, admin, act } = makeRoom(2);
  act(admin, { type: "start" });
  const me = room.game!.current.id;
  room.setOnline(me, false, 10 * SEC);
  assert.equal(room.viewFor(me, 10 * SEC).turnMs, 5 * SEC);
  const cards = room.game!.current.hand.length;
  room.setOnline(me, true, 12 * SEC);
  assert.equal(room.viewFor(me, 12 * SEC).turnMs, 18 * SEC);
  assert.equal(room.viewFor(me, 12 * SEC).game!.hand.length, cards);
});

test("3 missed turns: out of the game, but still in the room", () => {
  const { room, ids, admin, act } = makeRoom(3);
  act(admin, { type: "start" });
  const quiet = ids[1]!;
  let now = 0;
  for (let i = 0; i < 40 && room.game?.active.some((p) => p.id === quiet); i++) {
    now += SEC;
    const id = room.game!.current.id;
    if (id === quiet) { now += 30 * SEC; room.tick(now); continue; }
    if (room.game!.phase === "drawn") act(id, { type: "pass" }, now);
    else act(id, { type: "draw" }, now);
  }
  assert.equal(room.game!.players.find((p) => p.id === quiet)!.status, "removed");
  assert.ok(room.members.some((m) => m.id === quiet));
  assert.equal(room.viewFor(quiet, now).game!.hand.length, 0);
});

test("pause freezes both clocks and blocks moves", () => {
  const { room, admin, act } = makeRoom(2);
  act(admin, { type: "start" });
  act(admin, { type: "pause" }, 10 * SEC);
  assert.equal(room.tick(5 * MIN), false);
  assert.equal(room.viewFor(admin, 5 * MIN).turnMs, 20 * SEC);
  assert.throws(() => act(room.game!.current.id, { type: "draw" }, 5 * MIN), /paused/);
  act(admin, { type: "resume" }, 5 * MIN);
  assert.equal(room.viewFor(admin, 5 * MIN).turnMs, 20 * SEC);
  assert.equal(room.viewFor(admin, 5 * MIN).gameMs, 10 * MIN - 10 * SEC);
});

test("admin leaves or is offline for a minute: the next player takes over", () => {
  const { room, ids, admin } = makeRoom(3);
  room.leave(admin, 0);
  assert.equal(room.adminId, ids[1]);
  room.setOnline(ids[1]!, false, 0);
  room.tick(59 * SEC);
  assert.equal(room.adminId, ids[1]);
  room.tick(60 * SEC);
  assert.equal(room.adminId, ids[2]);
  assert.equal(room.members.length, 1);
});

test("game over: results, then Play again without waiting for everyone", () => {
  const { room, ids, admin, act } = makeRoom(3);
  act(admin, { type: "start" });
  const me = room.game!.current;
  me.hand = [{ id: 999, kind: "wild", color: null }];
  act(me.id, { type: "play", cardId: 999 });
  assert.equal(room.viewFor(admin, 0).screen, "results");
  assert.deepEqual(room.results!.result.winners, [me.id]);
  assert.throws(() => act(admin, { type: "start" }), /at least 2/);
  act(admin, { type: "playAgain" });
  act(ids[1]!, { type: "playAgain" });
  assert.equal(room.viewFor(admin, 0).screen, "lobby");
  act(admin, { type: "start" });
  assert.equal(room.game!.players.length, 2);
  assert.equal(room.viewFor(ids[2]!, 0).game!.hand.length, 0); // watching
});

test("someone who joins mid-game watches and sees nobody's cards", () => {
  const { room, admin, act } = makeRoom(2);
  act(admin, { type: "start" });
  const late = room.join("Late").id;
  const view = room.viewFor(late, 0);
  assert.deepEqual(view.game!.hand, []);
  assert.ok(view.game!.players.every((p) => p.hand === null));
  assert.throws(() => act(late, { type: "draw" }));
});

test("no view ever contains another player's cards or token", () => {
  const { room, ids, admin, act } = makeRoom(5);
  act(admin, { type: "start" });
  for (const id of ids) {
    const text = JSON.stringify(room.viewFor(id, 0));
    for (const m of room.members) assert.ok(!text.includes(m.token));
    const view = room.viewFor(id, 0).game!;
    assert.deepEqual(view.hand.map((c) => c.id), room.game!.players.find((p) => p.id === id)!.hand.map((c) => c.id));
    assert.ok(view.players.every((p) => p.hand === null));
    assert.ok(!("drawPile" in view));
  }
});

test("teams: picked teams are kept, the rest are filled in, too many is refused", () => {
  const { room, ids, admin, act } = makeRoom(4);
  act(admin, set({ teamSize: 2 }));
  act(ids[0]!, { type: "team", team: 1 });
  act(ids[1]!, { type: "team", team: 1 });
  act(ids[2]!, { type: "team", team: 1 });
  assert.throws(() => act(admin, { type: "start" }), /Team B has too many/);
  act(ids[2]!, { type: "team", team: null });
  act(admin, { type: "start" });
  const team = (id: string) => room.game!.players.find((p) => p.id === id)!.team;
  assert.deepEqual(ids.map(team), [1, 1, 0, 0]);
});

test("kick and hand over admin", () => {
  const { room, ids, admin, act } = makeRoom(3);
  act(admin, { type: "start" });
  act(admin, { type: "kick", target: ids[2]! });
  assert.equal(room.members.length, 2);
  assert.equal(room.game!.active.length, 2);
  act(admin, { type: "makeAdmin", target: ids[1]! });
  assert.equal(room.adminId, ids[1]);
  act(ids[1]!, { type: "endGame" });
  assert.equal(room.viewFor(admin, 0).screen, "lobby");
});

test("empty rooms are thrown away", () => {
  const { room, ids } = makeRoom(1);
  assert.equal(room.isDead(0), false);
  room.leave(ids[0]!, 0);
  assert.equal(room.isDead(0), true);
});

test("name styles: picked when joining, changeable any time, nonsense becomes comic", () => {
  const room = new Room("STYLE");
  const a = room.join("A", "pixel"), b = room.join("B", "<script>");
  assert.equal(a.style, "pixel");
  assert.equal(b.style, "comic");
  room.act(a.id, { type: "start" }, 0);
  room.act(b.id, { type: "style", style: "racer" }, 0);
  assert.deepEqual(room.viewFor(a.id, 0).styles, { [a.id]: "pixel", [b.id]: "racer" });
});

/** Plays a whole game against the bot with a pretend clock. You play the first card that fits. */
function botGame(level: string, settings: unknown = {}) {
  const room = new Room("ROBOT");
  const me = room.join("Me").id;
  room.addBot(level);
  room.act(me, { type: "settings", settings }, 0);
  room.act(me, { type: "start" }, 0);
  let now = 0;
  while (room.game && now < 40 * MIN) {
    now += 200;
    room.tick(now);
    const view = room.game?.viewFor(me);
    if (!view || view.currentPlayer !== me || now % 1000) continue;
    if (view.phase === "choosing") room.act(me, view.needsTarget ? { type: "choose", target: view.players.find((p) => p.id !== me)!.id } : { type: "choose", color: "red" }, now);
    else if (view.playable.length) {
      if (view.hand.length === 2 && !view.calledUno) room.act(me, { type: "uno" }, now);
      room.act(me, { type: "play", cardId: view.playable[0]! }, now);
    } else room.act(me, { type: view.phase === "drawn" ? "pass" : "draw" }, now);
  }
  return { room, me };
}

test("bot: finishes whole games at every level and with every kind of stacking", () => {
  for (const level of ["easy", "normal", "hard"]) {
    for (const stacking of ["off", "two", "all"]) {
      for (let i = 0; i < 25; i++) {
        const { room } = botGame(level, { stacking, drawRule: i % 2 ? "one" : "untilPlayable", gameEnds: i % 3 ? "first" : "podium" });
        assert.ok(room.results, "the game ended");
        assert.ok(["finished", "timeUp", "stuck"].includes(room.results.result.reason));
      }
    }
  }
});

test("bot: takes a moment before moving, and never moves on your turn", () => {
  const room = new Room("ROBOT");
  const me = room.join("Me").id;
  room.addBot("hard");
  room.act(me, { type: "start" }, 0);
  const mine = room.game!.current.id === me, before = room.game!.events.length;
  for (let now = 0; now <= 1000; now += 200) room.tick(now);
  assert.equal(room.game!.events.length, before);
  for (let now = 1000; now <= 4000; now += 200) room.tick(now);
  assert.equal(room.game!.events.length > before, !mine);
});

test("bot room: private, no kicking the bot, level can change, and no bots elsewhere", () => {
  const room = new Room("ROBOT");
  const me = room.join("Me").id;
  room.addBot("nonsense");
  assert.equal(room.botLevel, "normal");
  const bot = room.members.find((m) => m.bot)!.id;
  assert.throws(() => room.join("Friend"), /locked/);
  assert.throws(() => room.act(me, { type: "lock", locked: false }, 0), /just for you/);
  assert.throws(() => room.act(me, { type: "kick", target: bot }, 0), /remove the bot/);
  assert.throws(() => room.act(me, { type: "makeAdmin", target: bot }, 0), /can't be admin/);
  room.act(me, { type: "botLevel", level: "hard" }, 0);
  assert.equal(room.botLevel, "hard");
  const normal = makeRoom(2);
  assert.throws(() => normal.act(normal.admin, { type: "botLevel", level: "hard" }), /no bot/);
  room.leave(me, 0);
  assert.equal(room.isDead(0), true);
});

test("bot room: losing your connection pauses the game until you're back", () => {
  const room = new Room("ROBOT");
  const me = room.join("Me").id;
  room.addBot("easy");
  room.act(me, { type: "start" }, 0);
  room.setOnline(me, false, 100);
  const events = room.game!.events.length;
  for (let now = 200; now < 4 * MIN; now += 1000) room.tick(now);
  assert.equal(room.game!.events.length, events);
  assert.equal(room.viewFor(me, 4 * MIN).paused, true);
  room.setOnline(me, true, 4 * MIN);
  assert.equal(room.viewFor(me, 4 * MIN).paused, false);
  assert.equal(room.viewFor(me, 4 * MIN).gameMs, 10 * MIN - 100);
  room.setOnline(me, false, 5 * MIN);
  assert.equal(room.isDead(5 * MIN), false);
  assert.equal(room.isDead(11 * MIN), true);
});
