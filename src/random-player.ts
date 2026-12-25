// A player that makes random legal moves. Used for testing and the demo.
// This is NOT the 1v1 bot: that one comes later and will actually think.
import { COLORS, type Rng } from "./cards.ts";
import { Game } from "./game.ts";

export function randomMove(game: Game, rng: Rng): void {
  const me = game.current;
  const pick = <T>(list: readonly T[]): T => list[rng(list.length)]!;

  // Sometimes an opponent tries to catch someone who forgot UNO.
  if (rng(2) === 0) {
    for (const target of game.active.filter((p) => p.hand.length === 1)) {
      const catcher = game.active.find((p) => p !== target && (p.team === null || p.team !== target.team));
      try { if (catcher) game.catchUno(catcher.id, target.id); } catch { /* they did press it */ }
    }
  }

  if (game.phase === "choosing") {
    const others = game.active.filter((p) => p !== me);
    return game.choose(me.id, { color: pick(COLORS), target: pick(others).id });
  }

  const playable = me.hand.filter((c) => game.canPlay(me, c));
  if (playable.length > 0 && rng(20) !== 0) {
    if (me.hand.length === 2 && rng(4) !== 0) game.callUno(me.id);
    return game.play(me.id, pick(playable).id);
  }
  if (game.phase === "drawn") game.pass(me.id);
  else game.draw(me.id);
}
