// Real connections to a real server: full online games, rejoining and bad input.
import assert from "node:assert/strict";
import { test } from "node:test";
import { WebSocket } from "ws";
import { startServer } from "../src/server.ts";

class Client {
  socket: WebSocket;
  state: any = null;
  seat: any = null;
  left: string | null = null;
  errors: string[] = [];
  onState: (() => void) | null = null;
  private open: Promise<void>;

  constructor(port: number) {
    this.socket = new WebSocket(`ws://localhost:${port}`);
    this.open = new Promise((ok) => this.socket.once("open", () => ok()));
    this.socket.on("error", () => {});
    this.socket.on("message", (data) => {
      const m = JSON.parse(String(data));
      if (m.type === "state") { this.state = m; this.onState?.(); }
      if (m.type === "joined") this.seat = m;
      if (m.type === "left") this.left = m.message;
      if (m.type === "error") this.errors.push(m.message);
    });
  }
  async send(m: unknown) {
    await this.open;
    this.socket.send(typeof m === "string" ? m : JSON.stringify(m));
  }
  /** A simple player: play the first legal card, otherwise draw. */
  autoPlay() {
    // Wait a moment before each move: the server cuts off anyone sending
    // more than 30 messages a second, which no human does.
    let waiting = false;
    this.onState = () => {
      if (waiting) return;
      waiting = true;
      setTimeout(() => { waiting = false; move(); }, 40);
    };
    const move = () => {
      const g = this.state.game;
      if (!g || g.currentPlayer !== this.state.you) return;
      if (g.phase === "choosing") {
        const target = g.players.find((p: any) => p.id !== this.state.you && p.status === "playing").id;
        void this.send(g.needsTarget ? { type: "choose", target } : { type: "choose", color: "red" });
      } else if (g.playable.length) {
        if (g.hand.length === 2 && !g.calledUno) return void this.send({ type: "uno" });
        void this.send({ type: "play", cardId: g.playable[0] });
      } else void this.send({ type: g.phase === "drawn" ? "pass" : "draw" });
    };
    this.onState();
  }
}
async function until(check: () => unknown, what: string) {
  for (let i = 0; i < 6000; i++) {
    if (check()) return;
    await new Promise((ok) => setTimeout(ok, 10));
  }
  throw new Error(`Waited too long for: ${what}`);
}
async function room(port: number, count: number) {
  const host = new Client(port);
  await host.send({ type: "create", name: "Host" });
  await until(() => host.state, "room");
  const all = [host];
  for (let i = 1; i < count; i++) {
    const c = new Client(port);
    await c.send({ type: "join", name: `P${i}`, code: host.state.code.toLowerCase() });
    await until(() => c.state, "join");
    all.push(c);
  }
  await until(() => host.state.members.length === count, "everyone");
  return all;
}

test("full online games with 2, 6 and 10 players, one with teams", { timeout: 180_000 }, async () => {
  const server = await startServer(0);
  try {
    for (const [count, teamSize] of [[2, null], [6, 3], [10, null]] as const) {
      const all = await room(server.port, count);
      await all[0]!.send({ type: "settings", settings: { stacking: "all", teamSize } });
      await all[0]!.send({ type: "start" });
      await until(() => all.every((c) => c.state.screen === "game"), "start");
      for (const c of all) c.autoPlay();
      await until(() => all.every((c) => c.state.screen === "results"), "game over");
      assert.ok(all[0]!.state.results.result.winners.length > 0);
      assert.deepEqual(all.flatMap((c) => c.errors), []);
      for (const c of all) c.socket.close();
    }
  } finally { await server.close(); }
});

test("drop out, rejoin with the same cards; a second tab takes over", async () => {
  const server = await startServer(0);
  try {
    const [a, b] = await room(server.port, 2) as [Client, Client];
    await a.send({ type: "start" });
    await until(() => b.state.game, "start");
    const cards = b.state.game.hand;
    b.socket.terminate();
    await until(() => a.state.members[1].online === false, "offline");
    const again = new Client(server.port);
    await again.send({ type: "rejoin", code: b.seat.code, token: b.seat.token });
    await until(() => again.state?.game, "rejoin");
    assert.deepEqual(again.state.game.hand, cards);
    const third = new Client(server.port);
    await third.send({ type: "rejoin", code: b.seat.code, token: b.seat.token });
    await until(() => again.left !== null && third.state, "takeover");
    assert.equal(a.state.members[1].online, true);
    const thief = new Client(server.port);
    await thief.send({ type: "rejoin", code: b.seat.code, token: "guess" });
    await until(() => thief.left !== null, "refused");
  } finally { await server.close(); }
});

test("a flood of messages gets cut off", async () => {
  const server = await startServer(0);
  try {
    const [a, b] = await room(server.port, 2) as [Client, Client];
    for (let i = 0; i < 60; i++) await b.send({ type: "draw" });
    await until(() => b.socket.readyState === WebSocket.CLOSED, "cut off");
    await until(() => a.state.members[1].online === false, "shown as offline");
  } finally { await server.close(); }
});

test("bad messages never crash the server", async () => {
  const server = await startServer(0);
  try {
    const [a, b] = await room(server.port, 2) as [Client, Client];
    await a.send({ type: "start" });
    await until(() => b.state.game, "start");
    const bad: unknown[] = ["{oops", "null", "5", "[]", {}, { type: "nope" }, { type: "play" }, { type: "play", cardId: "x" },
      { type: "choose", color: "pink" }, { type: "choose", target: {} }, { type: "catch" }, { type: "catch", target: null },
      { type: "kick", target: "x" }, { type: "settings", settings: 5 }, { type: "team", team: 1e9 }, { type: "create", name: "again" }];
    for (const m of bad) await b.send(m);
    await until(() => b.errors.length === bad.length, "all refused");
    assert.ok(!b.errors.includes("Something went wrong."), b.errors.join(" | "));
    await b.send({ type: "exit" });
    await until(() => a.state.screen === "results", "last player wins");
  } finally { await server.close(); }
});

test("serves the page files and nothing outside them", async () => {
  const server = await startServer(0);
  try {
    const get = (path: string) => fetch(`http://localhost:${server.port}${path}`);
    for (const path of ["/", "/?room=ABCDE", "/app.js", "/cards.js", "/style.css", "/fonts/bangers.woff2"]) assert.equal((await get(path)).status, 200, path);
    for (const path of ["/package.json", "/../package.json", "/%2e%2e/package.json", "/fonts/../../package.json", "/src/server.ts", "/nope.js"]) assert.equal((await get(path)).status, 404, path);
  } finally { await server.close(); }
});
