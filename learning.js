// Chanda Offline Learning Store (local to this server installation).
// Stores anonymized game summaries only; no names, room codes, tokens, or chat.
const fs = require("fs");
const path = require("path");
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "learning.json");
const MAX_GAMES = 5000;

function empty() {
  return { version: 1, gamesObserved: 0, humanMoves: 0, computerMoves: 0,
    winsBySeat: [0,0,0,0], aggregate: { captures: 0, homeEntries: 0, moves: 0 },
    recent: [] };
}
function read() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    if (parsed && parsed.version === 1) return parsed;
  } catch (_) {}
  return empty();
}
function write(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = DATA_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, DATA_FILE);
}
function recordGame(summary) {
  if (!summary || !Array.isArray(summary.players) || summary.players.length !== 4) return false;
  const data = read();
  data.gamesObserved++;
  data.aggregate.moves += Math.max(0, Number(summary.moves) || 0);
  data.aggregate.captures += Math.max(0, Number(summary.captures) || 0);
  data.aggregate.homeEntries += Math.max(0, Number(summary.homeEntries) || 0);
  data.humanMoves += Math.max(0, Number(summary.humanMoves) || 0);
  data.computerMoves += Math.max(0, Number(summary.computerMoves) || 0);
  if (Number.isInteger(summary.winner) && summary.winner >= 0 && summary.winner < 4) data.winsBySeat[summary.winner]++;
  data.recent.push({
    at: new Date().toISOString(),
    winner: Number.isInteger(summary.winner) ? summary.winner : null,
    teamMode: !!summary.teamMode,
    moves: Math.max(0, Number(summary.moves) || 0),
    captures: Math.max(0, Number(summary.captures) || 0),
    homeEntries: Math.max(0, Number(summary.homeEntries) || 0),
    humanMoves: Math.max(0, Number(summary.humanMoves) || 0),
    computerMoves: Math.max(0, Number(summary.computerMoves) || 0)
  });
  if (data.recent.length > MAX_GAMES) data.recent = data.recent.slice(-MAX_GAMES);
  write(data);
  return true;
}
function stats() {
  const d = read();
  return {
    version: d.version, gamesObserved: d.gamesObserved,
    humanMoves: d.humanMoves, computerMoves: d.computerMoves,
    winsBySeat: d.winsBySeat,
    aggregate: d.aggregate,
    note: "Local offline experience store. Global sharing requires an explicitly configured hosted sync service."
  };
}
module.exports = { recordGame, stats };
