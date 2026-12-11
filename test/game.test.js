const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../game');
const seats = () => [0,1,2,3].map(i => ({ name: `P${i}`, active: true }));
function sharedLanding(mover, target) {
  for (let a=1;a<=15;a++) for (let b=1;b<=15;b++) {
    const x=rules.ROUTES[mover].outer[a], y=rules.ROUTES[target].outer[b];
    if (x.r===y.r && x.c===y.c) {
      const g=rules.createGame(seats());
      if (!rules.isSafe(g,mover,a)) return {from:a-1,target:b};
    }
  }
  throw new Error('No shared unsafe route cell found');
}
test('Team Play allows partner movement only after the first full round', () => {
  const g=rules.createGame(seats()); g.teamMode=true; g.turn=0; g.pendingRoll=1;
  g.players[2].goti[0]=1;
  assert.equal(rules.getLegalMoves(g,0,1).some(m=>m.ownerIndex===2),false);
  g.initialTurnsDone=[0,1,2,3]; g.teamControlEnabled=true;
  assert.equal(rules.getLegalMoves(g,0,1).some(m=>m.ownerIndex===2&&m.gotiIndex===0),true);
});
test('Team Play partner goti is not captured', () => {
  const g=rules.createGame(seats()); g.teamMode=true; g.teamControlEnabled=true; g.initialTurnsDone=[0,1,2,3]; g.turn=0;
  const spot=sharedLanding(0,2); g.players[0].goti[0]=spot.from; g.players[2].goti[0]=spot.target; g.pendingRoll=1;
  rules.applyMove(g,0,{ownerIndex:0,gotiIndex:0});
  assert.equal(g.players[2].goti[0],spot.target);
});
test('Capture stack rule is exactly 1 or 3; 2 and 4 are safe', () => {
  for (const count of [1,2,3,4]) {
    const g=rules.createGame(seats()); g.turn=0;
    const spot=sharedLanding(0,1); g.players[0].goti[0]=spot.from;
    for(let i=0;i<count;i++) g.players[1].goti[i]=spot.target;
    g.pendingRoll=1; rules.applyMove(g,0,0);
    assert.equal(g.players[1].goti.filter(x=>x===spot.target).length, (count===1||count===3)?0:count);
  }
});
test('Classic mode still captures a single opponent goti', () => {
  const g=rules.createGame(seats()); g.turn=0;
  const spot=sharedLanding(0,1); g.players[0].goti[0]=spot.from; g.players[1].goti[0]=spot.target; g.pendingRoll=1;
  const result=rules.applyMove(g,0,0);
  assert.equal(g.players[1].goti[0],0); assert.equal(result.captured,1);
});
