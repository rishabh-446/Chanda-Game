# Chanda — Player cards, settings, smoother moves

This update is based on the latest project ZIP uploaded in this conversation. The existing board artwork, board dimensions, and inner-route rules are preserved.

## What changed

### Player cards and dice panel
- All four active player cards use the same desktop size and remain around their respective board sides.
- The stick-roll panel is shifted slightly farther to the side of the board; the board sizing rules are otherwise unchanged.
- Individual Roll controls remain on human player cards.
- Emoji reactions remain exclusive to all-human online multiplayer; computer seats do not show emoji controls.

### Settings
- Added a Settings button on the in-game screen.
- Sound effects and background music have separate On/Off controls in Settings (the welcome-screen controls remain available too).
- Exit is available in both online and computer games. It asks for confirmation and releases the current seat.
- Restart is shown only in computer mode and restarts the game from the beginning. The server checks that the request is from the host.

### Smoother movement and slower computer turns
- Movement animation updates only the board during each step instead of re-rendering every player card and the full game screen.
- Every box is still shown one at a time, with a 520 ms interval and the existing generated wooden tap sound.
- A computer's stick result is broadcast first, then the computer waits about 1.4 seconds before moving.
- After a computer move, the next computer turn waits about 4.8 seconds so the previous move can finish and players can read the result.

## Install on Windows
1. Stop the current server with Ctrl+C in its terminal.
2. Extract this ZIP.
3. Copy the extracted `Chanda` folder into your existing `Project(1)` folder, replacing the old `Chanda` files.
4. Keep your existing `node_modules` folder. If it is missing, open a terminal in `Chanda` and run `npm install`.
5. Run `npm start` in the `Chanda` folder.
6. Refresh the browser with Ctrl+F5.

## Checks performed
- `node --check server.js` passed.
- Browser inline JavaScript syntax check passed.
- Local server HTTP smoke test passed (`/health` returned `{"ok":true}` and the game page served successfully).
- Full visual/gameplay testing across real browsers and multiple online devices has not been completed; please test the new controls locally.


## Automated AI/rules tests

- Run `npm run test:ai` in the Chanda folder to run all 9 automated tests in the terminal.
- Or start the server with `npm start`, then open `http://localhost:3000/__dev/ai-tests` to use the browser test panel.
- The browser test panel is local-development only and is disabled when `NODE_ENV=production`.
- These tests cover selected AI decisions and game rules; they do not replace full manual testing of animations, UI, or online multiplayer across devices.
