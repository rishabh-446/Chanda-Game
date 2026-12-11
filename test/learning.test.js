const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Use a temporary isolated copy of the module so tests never alter real learning data.
test('offline learning store aggregates anonymous game experience', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'learning.js'), 'utf8');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chanda-learning-'));
  const modulePath = path.join(dir, 'learning.js');
  fs.writeFileSync(modulePath, source);
  const learner = require(modulePath);
  assert.equal(learner.stats().gamesObserved, 0);
  assert.equal(learner.recordGame({
    winner: 2, teamMode: false, moves: 20, captures: 3,
    homeEntries: 4, humanMoves: 16, computerMoves: 4,
    players: [{}, {}, {}, {}]
  }), true);
  const stats = learner.stats();
  assert.equal(stats.gamesObserved, 1);
  assert.equal(stats.humanMoves, 16);
  assert.equal(stats.computerMoves, 4);
  assert.equal(stats.aggregate.captures, 3);
  assert.equal(stats.winsBySeat[2], 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
