// Watch the computer play one full game:  npm run demo
// Choose the number of players:           npm run demo -- 6
import { cardName, secureRng } from "./cards.ts";
import { Game, type GameEvent } from "./game.ts";
import { randomMove } from "./random-player.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";

const names = ["Asha", "Ben", "Chitra", "Dev", "Esha", "Farhan", "Gita", "Hari", "Isha", "Jay"];
const count = Number(process.argv[2] ?? 4);
const game = new Game(
  names.slice(0, count).map((name) => ({ id: name, name })),
  { ...DEFAULT_SETTINGS, stacking: "all" },
);

function describe(e: GameEvent): string {
  switch (e.type) {
    case "start": return `First card: ${cardName(e.card)}. ${e.player} starts.`;
    case "play": return `${e.player} plays ${cardName(e.card)}`;
    case "color": return `   colour is now ${e.color}`;
    case "draw": return `${e.player} draws ${e.count}${e.why === "uno" ? " (forgot UNO)" : ""}`;
    case "skip": return `   ${e.player} is skipped`;
    case "swap": return `   ${e.player} swaps hands with ${e.target}`;
    case "shuffleHands": return `   all hands are shuffled`;
    case "uno": return `   ${e.player}: UNO!`;
    case "caught": return `   ${e.by} catches ${e.player}!`;
    case "finished": return `${e.player} has no cards left!`;
    case "removed": return `${e.player} left the game`;
    case "over": return `\nWinner: ${e.result.winners.join(", ")}`;
  }
}

let shown = 0;
while (true) {
  for (; shown < game.events.length; shown++) console.log(describe(game.events[shown]!));
  if (game.phase === "over") break;
  randomMove(game, secureRng);
}
