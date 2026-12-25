# UNOx

A card game for 2 to 10 friends, with room codes, special cards and Team Mode.
Or play alone against the bot: Easy, Normal or Hard.

## Play it
1. Open this folder in VS Code (the folder with `package.json` directly inside).
2. Terminal > New Terminal, then type: `node src/start.ts`
3. Open http://localhost:3000

Friends on the same Wi-Fi can open the "same Wi-Fi" address the terminal shows.
Press Ctrl + C in the terminal to stop the game.
Needs Node.js 22.18 or newer. Nothing else to install.

## Want to change something?
| Change | File |
|---|---|
| The game's name, or the word on the big button | `public/name.js` |
| Colours, sizes, bright and dark mode | `public/style.css` (colours are at the top) |
| How the cards look | `public/cards.js` |
| Screens, buttons and movement | `public/app.js` |
| Sounds | `public/sound.js` |
| The rules | `src/game.ts` |
| How the bot plays | `src/bot.ts` |
| Admin settings, limits and times | `src/settings.ts` |
| Rooms, timers and disconnects | `src/room.ts` |

After changing something in `public`, refresh the page.
After changing something in `src`, stop the game and start it again.

Run the tests: `node --test "test/*.test.ts"`
