const test = require('node:test');
const assert = require('node:assert/strict');
const game = require('../game');
const seats = () => [0,1,2,3].map(i => ({ name: `P${i}`, active: true }));

function setup() { const g = game.createGame(seats()); g.turn = 0; return g; }
function findCapturePosition(g, mover=0, target=1) {
  for (let a=1;a<=15;a++) for (let b=1;b<=15;b++) {
    const x=game.ROUTES[mover].outer[a], y=game.ROUTES[target].outer[b];
    if (x.r===y.r && x.c===y.c && !game.isSafe(g,mover,a)) return {from:a-1,to:b};
  }
  throw new Error('No shared unsafe route cell found');
}

test('AI returns a move from the legal-move list', () => {
  const g=setup(); g.players[0].goti[0]=2; g.pendingRoll=1;
  const legal=game.getLegalMoves(g,0,1); const choice=game.chooseAIMove(g,0,legal);
  assert.ok(legal.includes(choice));
});

test('AI prefers a move that reaches ghar', () => {
  const g=setup(); g.players[0].tod=true; g.players[0].goti=[23,4,7,10]; g.pendingRoll=1;
  const legal=game.getLegalMoves(g,0,1); assert.ok(legal.length);
  assert.equal(game.chooseAIMove(g,0,legal),0);
});

test('AI prioritizes capturing an exposed single opponent goti', () => {
  const g=setup(); const spot=findCapturePosition(g); g.players[0].goti=[spot.from,24,24,24]; g.players[1].goti[0]=spot.to; g.pendingRoll=1;
  const legal=game.getLegalMoves(g,0,1); const choice=game.chooseAIMove(g,0,legal);
  assert.equal(choice,0);
});

test('AI does not treat protected two-piece stacks as capturable', () => {
  const g=setup(); const spot=findCapturePosition(g); g.players[0].goti=[spot.from,24,24,24];
  g.players[1].goti[0]=spot.to; g.players[1].goti[1]=spot.to; g.pendingRoll=1;
  const legal=game.getLegalMoves(g,0,1); const choice=game.chooseAIMove(g,0,legal);
  game.applyMove(g,0,choice);
  assert.equal(g.players[1].goti.filter(x=>x===spot.to).length,2);
});

test('AI considers partner pieces as legal choices after Team Play unlocks', () => {
  const g=setup(); g.teamMode=true; g.teamControlEnabled=true; g.initialTurnsDone=[0,1,2,3];
  g.players[2].goti[0]=2; g.pendingRoll=1;
  const legal=game.getLegalMoves(g,0,1); const choice=game.chooseAIMove(g,0,legal);
  assert.ok(legal.some(m=>m.ownerIndex===2 && m.gotiIndex===choice.gotiIndex) || (choice && choice.ownerIndex===2));
});
