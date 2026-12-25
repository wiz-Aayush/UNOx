// Plays thousands of full games with random settings, and after every single
// move checks that no card was lost or copied and that the game makes sense.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rng } from "../src/cards.ts";
import { Game } from "../src/game.ts";
import { randomMove } from "../src/random-player.ts";
import { maxPlayers, teamSizesFor, type Settings } from "../src/settings.ts";

const GAMES = Number(process.env.GAMES ?? 5000);

/** Repeatable randomness, so a failing game can be replayed from its seed. */
function seeded(seed: number): Rng {
  return (max) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max);
  };
}

function check(game: Game, deckSize: number): void {
  const ids = [...game.drawPile, ...game.discard, ...game.players.flatMap((p) => p.hand)].map((c) => c.id);
  assert.equal(ids.length, deckSize, "card count changed");
  assert.equal(new Set(ids).size, deckSize, "a card was duplicated");
  if (game.phase === "over") {
    assert.ok(game.result!.winners.length > 0);
  } else {
    // In podium games, someone who finished on a black card still picks its colour.
    const allowed = game.phase === "choosing" ? ["playing", "finished"] : ["playing"];
    assert.ok(allowed.includes(game.current.status), "turn is on someone who left");
    assert.ok(game.active.every((p) => p.hand.length > 0), "someone is playing with no cards");
    if (game.phase !== "choosing" && game.stack > 0) assert.notEqual(game.settings.stacking, "off");
  }
}

for (const mode of ["normal", "team"] as const) {
  test(`${GAMES} random ${mode} games`, () => {
    const played: Record<string, number> = {};
    const endings: Record<string, number> = {};
    let moves = 0, longest = 0;

    for (let seed = 1; seed <= GAMES; seed++) {
      const rng = seeded(seed);
      const pick = <T>(...list: T[]): T => list[rng(list.length)]!;
      const startingCards = pick(7, 8, 9, 10) as Settings["startingCards"];
      let players = 2 + rng(maxPlayers(startingCards) - 1);
      if (mode === "team") {
        while (!teamSizesFor(players).length) players = 2 + rng(maxPlayers(startingCards) - 1);
      }
      const settings: Settings = {
        startingCards,
        stacking: pick("off", "two", "all"),
        drawRule: pick("one", "untilPlayable"),
        wildDraw: pick("strict", "anytime"),
        gameEnds: pick("first", "podium"),
        timer: "default",
        whoStarts: "random",
        specials: { ban2: pick(true, false), swap: pick(true, false), shuffle: pick(true, false), wild6: pick(true, false) },
        teamSize: mode === "team" ? pick(...teamSizesFor(players)) : null,
        teammatesSeeCards: false,
      };
      const s = settings.specials;
      const deckSize = 108 + (s.ban2 ? 4 : 0) + [s.swap, s.shuffle, s.wild6].filter(Boolean).length;
      const chaos = rng(3) === 0; // a third of games also have timeouts and people leaving
      let n = 0;

      try {
        const game = new Game(Array.from({ length: players }, (_, i) => ({ id: `p${i}`, name: `p${i}` })), settings, { rng });
        check(game, deckSize);
        while (game.phase !== "over") {
          if (chaos && rng(15) === 0) game.timeout();
          else if (chaos && rng(150) === 0) game.removePlayer(pick(...game.active).id);
          else if (chaos && rng(400) === 0) game.gameTimeUp();
          else randomMove(game, rng);
          check(game, deckSize);
          assert.ok(++n < 50000, "game never ended");
        }
        endings[game.result!.reason] = (endings[game.result!.reason] ?? 0) + 1;
      } catch (error) {
        throw new Error(`Game with seed ${seed} failed after ${n} moves: ${JSON.stringify(settings)}`, { cause: error });
      }
      const key = mode === "team" ? `${players}p teams of ${settings.teamSize}` : `${players}p`;
      played[key] = (played[key] ?? 0) + 1;
      moves += n;
      longest = Math.max(longest, n);
    }
    console.log(mode, { moves, longest, endings, played });
  });
}
