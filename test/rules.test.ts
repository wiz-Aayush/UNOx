// One test for each rule we agreed on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDeck, isFairHand, shuffled, secureRng, type Card, type Color, type Kind } from "../src/cards.ts";
import { Game, MoveError } from "../src/game.ts";
import { DEFAULT_SETTINGS, gameMinutes, settingsProblem, teamSizesFor, type Settings } from "../src/settings.ts";

let nextId = 1000;
const c = (kind: Kind, color: Color | null = null, value?: number): Card =>
  value === undefined ? { id: nextId++, kind, color } : { id: nextId++, kind, color, value };
const num = (color: Color, value: number) => c("number", color, value);

/** A game with exact hands. Player "a" starts and the top card is red 5. */
function setup(hands: Card[][], settings: Partial<Settings> = {}, teams?: number[]) {
  const ids = "abcdefghij".slice(0, hands.length).split("");
  const game = new Game(
    ids.map((id, i) => (teams ? { id, name: id, team: teams[i]! } : { id, name: id })),
    { ...DEFAULT_SETTINGS, whoStarts: "lastWinner", ...settings },
    { lastWinner: "a" },
  );
  hands.forEach((hand, i) => (game.players.find((p) => p.id === ids[i])!.hand = hand));
  game.discard = [num("red", 5)];
  game.color = "red";
  return game;
}
const hand = (game: Game, id: string) => game.players.find((p) => p.id === id)!.hand;
/** Filler cards that match nothing useful. */
const junk = (n: number) => Array.from({ length: n }, () => num("green", 1));

test("deck has 115 cards with the agreed counts", () => {
  const deck = buildDeck(DEFAULT_SETTINGS.specials);
  const count = (k: Kind) => deck.filter((x) => x.kind === k).length;
  assert.equal(deck.length, 115);
  assert.deepEqual(
    [count("number"), count("ban1"), count("ban2"), count("reverse"), count("draw2")], [76, 8, 4, 8, 8]);
  assert.deepEqual(
    [count("wild"), count("wild4"), count("swap"), count("shuffle"), count("wild6")], [4, 4, 1, 1, 1]);
  assert.equal(buildDeck({ ban2: false, swap: false, shuffle: false, wild6: false }).length, 108);
});

test("player limits, team sizes and game times", () => {
  const ok = (startingCards: number, players: number) =>
    settingsProblem({ ...DEFAULT_SETTINGS, startingCards } as Settings, players) === null;
  for (const [cards, max] of [[7, 10], [8, 9], [9, 8], [10, 8]] as const) {
    assert.ok(ok(cards, max));
    assert.ok(!ok(cards, max + 1));
  }
  assert.ok(!ok(7, 1));
  assert.deepEqual([4, 5, 6, 7, 8, 9, 10].map(teamSizesFor), [[2], [], [3, 2], [], [4, 2], [3], [5, 2]]);
  assert.deepEqual([3, 5, 7, 10].map((n) => gameMinutes(n, 7)), [10, 15, 20, 25]);
  assert.equal(gameMinutes(8, 9), 30);
});

test("deal: right hand size, number first, fair hands", () => {
  for (let i = 0; i < 300; i++) {
    const g = new Game("abcdefgh".split("").map((id) => ({ id, name: id })), { ...DEFAULT_SETTINGS, startingCards: 10 });
    assert.ok(g.players.every((p) => p.hand.length === 10 && isFairHand(p.hand)));
    assert.equal(g.topCard.kind, "number");
  }
});

test("shuffle puts every card in every position about equally often", () => {
  const spots = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
  for (let i = 0; i < 50000; i++) shuffled([0, 1, 2, 3, 4], secureRng).forEach((v, at) => spots[v]![at]!++);
  for (const n of spots.flat()) assert.ok(n > 9500 && n < 10500, `got ${n}, expected about 10000`);
});

test("match by colour, number or symbol, and nothing else", () => {
  const cards = [num("red", 1), num("blue", 5), num("blue", 6), c("wild"), c("ban1", "blue")];
  const g = setup([cards, junk(3)]);
  assert.deepEqual(cards.map((x) => g.canPlay(g.current, x)), [true, true, false, true, false]);
  g.discard = [c("ban1", "red")];
  assert.ok(g.canPlay(g.current, cards[4]!));
  assert.throws(() => g.play("a", cards[2]!.id), MoveError);
  assert.throws(() => g.play("b", hand(g, "b")[0]!.id), /not your turn/);
});

test("Ban Once skips 1, Ban Twice skips 2", () => {
  for (const [kind, next] of [["ban1", "c"], ["ban2", "d"]] as const) {
    const card = c(kind, "red");
    const g = setup([[card, ...junk(3)], junk(3), junk(3), junk(3)]);
    g.play("a", card.id);
    assert.equal(g.current.id, next);
  }
});

test("with 2 players, both bans and Reverse let you play again", () => {
  for (const kind of ["ban1", "ban2", "reverse"] as const) {
    const card = c(kind, "red");
    const g = setup([[card, ...junk(3)], junk(3)]);
    g.play("a", card.id);
    assert.equal(g.current.id, "a");
  }
});

test("Reverse changes direction", () => {
  const card = c("reverse", "red");
  const g = setup([[card, ...junk(3)], junk(3), junk(3)]);
  g.play("a", card.id);
  assert.equal(g.current.id, "c");
});

test("stacking off: next player draws and is skipped", () => {
  const card = c("draw2", "red");
  const g = setup([[card, ...junk(3)], [c("draw2", "blue")], junk(3)], { stacking: "off" });
  g.play("a", card.id);
  assert.equal(hand(g, "b").length, 3);
  assert.equal(g.current.id, "c");
});

test("stacking +2 only: +2 on +2 works, +4 cannot be answered", () => {
  const first = c("draw2", "red"), blue = c("draw2", "blue"), four = c("wild4");
  const g = setup([[first, ...junk(3)], [blue, four, ...junk(2)], junk(3)]);
  g.play("a", first.id);
  assert.ok(!g.canPlay(g.current, four));
  g.play("b", blue.id);
  g.draw("c");
  assert.equal(hand(g, "c").length, 7);
  assert.equal(g.current.id, "a");

  const four2 = c("wild4");
  const h = setup([[four2, ...junk(3)], [c("draw2", "blue"), ...junk(2)], junk(3)]);
  h.play("a", four2.id, { color: "blue" });
  assert.equal(hand(h, "b").length, 7);
  assert.equal(h.current.id, "c");
});

test("stacking all: the +4 red, red +2, blue +2 example gives 8", () => {
  const four = c("wild4"), red2 = c("draw2", "red"), wrong = c("draw2", "yellow"), blue2 = c("draw2", "blue");
  const g = setup([[four, ...junk(3)], [red2, wrong, ...junk(2)], [blue2, ...junk(2)], junk(3)], { stacking: "all" });
  g.play("a", four.id, { color: "red" });
  assert.ok(!g.canPlay(g.current, wrong), "+2 of another colour must not go on +4");
  g.play("b", red2.id);
  g.play("c", blue2.id);
  assert.equal(g.stack, 8);
  g.draw("d");
  assert.equal(hand(g, "d").length, 11);
  assert.equal(g.current.id, "a");
});

test("stacking all: +4 and +6 answer anything, other cards never do", () => {
  const six = c("wild6");
  const b = [c("wild4"), c("draw2", "blue"), num("blue", 3), c("ban1", "blue"), c("swap"), c("wild")];
  const g = setup([[six, ...junk(3)], b, junk(3)], { stacking: "all" });
  g.play("a", six.id, { color: "blue" });
  assert.deepEqual(b.map((x) => g.canPlay(g.current, x)), [true, true, false, false, false, false]);
});

test("+4 and +6 need no card of the current colour, unless set to anytime", () => {
  for (const kind of ["wild4", "wild6"] as const) {
    const card = c(kind);
    assert.ok(!setup([[card, num("red", 1)], junk(3)]).canPlay(null as never, card));
    const strict = setup([[card, num("red", 1)], junk(3)]);
    assert.ok(!strict.canPlay(strict.current, card));
    const free = setup([[card, num("red", 1)], junk(3)], { wildDraw: "anytime" });
    assert.ok(free.canPlay(free.current, card));
  }
});

test("draw 1: a playable card can be played or kept, nothing else can", () => {
  const red = num("red", 1);
  const g = setup([[red, ...junk(2)], junk(3)]);
  const drawn = num("red", 9);
  g.drawPile.push(drawn);
  g.draw("a");
  assert.equal(g.phase, "drawn");
  assert.ok(!g.canPlay(g.current, red));
  assert.ok(g.canPlay(g.current, drawn));
  g.pass("a");
  assert.equal(g.current.id, "b");

  const h = setup([junk(3), junk(3)]);
  h.drawPile.push(num("blue", 2));
  h.draw("a");
  assert.equal(h.current.id, "b");
});

test("draw until you can play", () => {
  const g = setup([junk(3), junk(3)], { drawRule: "untilPlayable" });
  g.drawPile.push(num("red", 9), num("blue", 2), num("blue", 3));
  g.draw("a");
  assert.equal(hand(g, "a").length, 6);
  assert.equal(g.phase, "drawn");
});

test("empty draw pile reshuffles the discard pile but keeps the top card", () => {
  const g = setup([junk(3), junk(3)]);
  g.drawPile = [];
  g.discard = [num("blue", 1), num("blue", 2), num("red", 5)];
  g.draw("a");
  assert.equal(g.topCard.value, 5);
  assert.equal(g.discard.length, 1);
  assert.equal(g.drawPile.length, 1);
});

test("nothing left to draw anywhere: the game ends on fewest cards", () => {
  const g = setup([junk(3), junk(2)]);
  g.drawPile = [];
  g.draw("a");
  g.draw("b");
  assert.equal(g.result?.reason, "stuck");
  assert.deepEqual(g.result?.winners, ["b"]);
});

test("Swap Hands swaps, then uses the chosen colour", () => {
  const swap = c("swap"), mine = junk(2), theirs = [num("blue", 1)];
  const g = setup([[swap, ...mine], junk(3), theirs]);
  g.play("a", swap.id);
  assert.equal(g.phase, "choosing");
  assert.throws(() => g.choose("a", { target: "a" }), /can't swap/);
  g.choose("a", { target: "c" });
  g.choose("a", { color: "blue" });
  assert.equal(hand(g, "a"), theirs);
  assert.deepEqual(hand(g, "c"), mine);
  assert.equal(g.color, "blue");
  assert.equal(g.current.id, "b");
  // The swap left "a" on 1 card, so the game called UNO: no catching.
  assert.throws(() => g.catchUno("b", "a"), /nothing to catch/);
});

test("Shuffle Hands deals everything out evenly, starting with the next player", () => {
  const card = c("shuffle");
  const g = setup([[card, ...junk(6)], junk(1), junk(3)]);
  g.play("a", card.id, { color: "red" });
  assert.deepEqual(["a", "b", "c"].map((id) => hand(g, id).length), [3, 4, 3]);
});

test("UNO: pressed in time is safe, forgotten costs 2 cards", () => {
  const make = () => setup([[num("red", 1), num("red", 2)], junk(3), junk(3)]);
  const safe = make();
  safe.callUno("a");
  safe.play("a", hand(safe, "a")[0]!.id);
  assert.throws(() => safe.catchUno("b", "a"), /nothing to catch/);

  const caught = make();
  caught.play("a", hand(caught, "a")[0]!.id);
  caught.catchUno("c", "a");
  assert.equal(hand(caught, "a").length, 3);
  assert.throws(() => caught.catchUno("b", "a"), /nothing to catch/);

  const late = make();
  late.play("a", hand(late, "a")[0]!.id);
  late.draw("b");
  assert.throws(() => late.catchUno("c", "a"), /nothing to catch/);
});

test("UNO: only with 2 cards, and drawing cancels it", () => {
  const g = setup([junk(3), junk(3)]);
  assert.throws(() => g.callUno("a"), /2 cards/);
  const h = setup([junk(2), junk(3)]);
  h.callUno("a");
  h.drawPile.push(num("blue", 2));
  h.draw("a");
  assert.equal(h.players[0]!.calledUno, false);
});

test("any card can be the last one, and Swap or Shuffle then do nothing", () => {
  for (const kind of ["wild4", "wild6", "swap", "shuffle", "wild"] as const) {
    const card = c(kind), others = junk(3);
    const g = setup([[card], others]);
    g.play("a", card.id);
    assert.deepEqual(g.result?.winners, ["a"]);
    assert.equal(hand(g, "b"), others);
  }
});

test("podium: plays on for 2nd and 3rd", () => {
  const g = setup([[num("red", 1)], [num("red", 2)], [num("red", 3)], junk(3), junk(3)], { gameEnds: "podium" });
  for (const id of ["a", "b", "c"]) g.play(id, hand(g, id)[0]!.id);
  assert.deepEqual(g.result?.places, [["a"], ["b"], ["c"]]);
});

test("podium: finishing on Swap still needs a colour but swaps nothing", () => {
  const swap = c("swap"), others = junk(3);
  const g = setup([[swap], others, junk(3)], { gameEnds: "podium" });
  g.play("a", swap.id);
  g.choose("a", { color: "green" });
  assert.equal(hand(g, "b"), others);
  assert.equal(g.current.id, "b");
});

test("turn timeout: draws 1, takes the stack, or picks for you", () => {
  const g = setup([junk(3), junk(3)]);
  g.drawPile.push(num("red", 9)); // playable, but time is up so it is kept
  g.timeout();
  assert.equal(hand(g, "a").length, 4);
  assert.equal(g.current.id, "b");

  const two = c("draw2", "red");
  const s = setup([[two, ...junk(3)], junk(3), junk(3)]);
  s.play("a", two.id);
  s.timeout();
  assert.equal(hand(s, "b").length, 5);

  const wild = c("wild");
  const w = setup([[wild, num("blue", 1), num("blue", 2), num("red", 3)], junk(3)]);
  w.play("a", wild.id);
  w.timeout();
  assert.equal(w.color, "blue");
});

test("3 missed turns in a row removes you; drawing resets the count", () => {
  const g = setup([junk(3), junk(3), junk(3)]);
  const b = g.players[1]!;
  for (let round = 0; round < 3; round++) {
    while (g.current !== b) { g.draw(g.current.id); if (g.phase === "drawn") g.pass(g.current.id); }
    g.timeout();
  }
  assert.equal(b.status, "removed");
  assert.equal(b.hand.length, 0);

  const h = setup([junk(3), junk(3)]);
  h.players[0]!.missedTurns = 2;
  h.draw("a");
  assert.equal(h.players[0]!.missedTurns, 0);
});

test("leaving: turn moves on, and the last player left wins", () => {
  const g = setup([junk(3), junk(3), junk(3)]);
  g.removePlayer("a");
  assert.equal(g.current.id, "b");
  g.removePlayer("c");
  assert.deepEqual(g.result?.winners, ["b"]);
});

test("game time up: stack is drawn first, then fewest cards wins", () => {
  const two = c("draw2", "red");
  const g = setup([[two, ...junk(3)], junk(2), junk(3)]);
  g.gameTimeUp();
  assert.equal(g.phase, "turn");
  g.play("a", two.id);
  assert.equal(hand(g, "b").length, 4);
  assert.equal(g.result?.reason, "timeUp");
  assert.deepEqual(g.result?.places, [["a", "c"], ["b"]]); // same cards and points: they share it
});

test("game time up: a tie on cards goes to the lowest points", () => {
  const g = setup([[c("wild"), num("green", 1)], [num("green", 9), num("green", 9)], junk(5)]);
  g.gameTimeUp();
  g.play("a", hand(g, "a")[0]!.id, { color: "red" });
  // a has 1 card. Now b against c on equal cards:
  assert.deepEqual(g.result?.winners, ["a"]);
  const h = setup([junk(5), [c("wild"), num("green", 1)], [num("green", 9), num("green", 9)]]);
  h.gameTimeUp();
  h.timeout();
  assert.deepEqual(h.result?.winners, ["c"]);
});

test("teams: seats alternate, and one finisher wins it for the team", () => {
  const g = setup([[num("red", 1)], junk(3), junk(3), junk(3)], { teamSize: 2 }, [0, 0, 1, 1]);
  assert.deepEqual(g.players.map((p) => p.team), [0, 1, 0, 1]);
  g.play("a", hand(g, "a")[0]!.id);
  assert.deepEqual([...g.result!.winners].sort(), ["a", "b"]);
  assert.deepEqual(g.result?.winningTeams, [0]);
});

test("teams: teammates can't catch you, opponents can", () => {
  const g = setup([[num("red", 1), num("red", 2)], junk(3), junk(3), junk(3)], { teamSize: 2 }, [0, 0, 1, 1]);
  g.play("a", hand(g, "a")[0]!.id);
  assert.throws(() => g.catchUno("b", "a"), /teammate/);
  g.catchUno("c", "a");
});

test("teams: time up uses the average, so a missing teammate is fair", () => {
  // Team 0: a (4) after b left. Team 1: c (3) + d (3).
  const g = setup([junk(3), junk(1), junk(3), junk(3)], { teamSize: 2 }, [0, 0, 1, 1]);
  g.removePlayer("b");
  g.gameTimeUp();
  g.timeout();
  assert.deepEqual(g.result?.winningTeams, [1]);
});

test("teams must be even", () => {
  assert.throws(() => setup([junk(3), junk(3), junk(3), junk(3)], { teamSize: 2 }, [0, 0, 0, 1]), /needs 2 players/);
  assert.throws(() => setup([junk(3), junk(3), junk(3), junk(3), junk(3)], { teamSize: 2 }), /can't be split/);
});

test("players only see their own cards, plus teammates' if the admin allows it", () => {
  const see = (teammatesSeeCards: boolean) =>
    setup([junk(3), junk(3), junk(3), junk(3)], { teamSize: 2, teammatesSeeCards }, [0, 0, 1, 1])
      .viewFor("a").players.filter((p) => p.hand).map((p) => p.id);
  assert.deepEqual(see(false), []);
  assert.deepEqual(see(true), ["b"]);
});
