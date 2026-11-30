import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../src/app.js'
import {advance, jumps, newMatch, play, tableView} from '../src/checkers.js'

const players = count => Array.from({length: count}, (_, id) => ({id, name: String(id), bot: id !== 0}))
const fixture = () => {
  const match = newMatch(players(2))
  const {holes} = tableView(match, 0)
  const at = (q, r = 0) => holes.findIndex(hole => hole.q === q && hole.r === r)
  match.board.fill(-1)
  return {match, holes, at}
}

test('all room sizes have ten pieces per seat, opposite targets and an opening jump', () => {
  for (const size of [2,3,4,6]) {
    const match = newMatch(players(size))
    const view = tableView(match, 0)
    assert.equal(view.holes.length, 121)
    assert.ok(view.legal.length > 0)
    assert.equal(tableView(match, 'guest'), null)
    for (let seat = 0; seat < size; seat++) {
      assert.equal(match.board.filter(piece => piece === seat).length, 10)
      assert.equal(match.target[seat], (match.home[seat]+3)%6)
      assert.ok(advance(match, Infinity) === false)
    }
  }
})

test('swap requires a symmetric clear jump and takes effect before continued movement', () => {
  const {match, at} = fixture()
  const from = at(0,2), bridge = at(-3,2), to = at(-6,2)
  match.board[from] = 0
  match.board[bridge] = 1
  match.board[to] = 1
  match.board[at(-6,3)] = 0
  assert.equal(play(match, 0, {stop: true}), false)
  match.board[at(-4,2)] = 0
  assert.ok(!jumps(match, from).some(move => move.to === to))
  match.board[at(-4,2)] = -1
  assert.deepEqual(jumps(match, from).find(move => move.to === to), {from,to,swap: true})
  assert.ok(play(match, 0, {from,to}))
  assert.equal(match.board[from], 1)
  assert.equal(match.selected, to)
  assert.ok(play(match, 0, {from: to, to: at(-6,4)}))
  assert.deepEqual(tableView(match, 0).moves, [
    {from,to,swap:true,version:1},
    {from:to,to:at(-6,4),swap:false,version:2}
  ])
  assert.equal(match.board[from], 1)
  assert.ok(play(match, 0, {stop: true}))
  assert.equal(match.turn, 1)
})

test('a swap into the final target hole wins immediately', () => {
  const {match, holes, at} = fixture()
  holes.forEach(({camp}, i) => { if (camp === match.target[0]) match.board[i] = 0 })
  const from = at(-4,2), to = at(-6,2)
  match.board[from] = 0
  match.board[to] = 1
  assert.ok(play(match, 0, {from,to}))
  assert.equal(match.phase, 'ended')
  assert.equal(match.winner, 0)
  assert.deepEqual(tableView(match, 0).result.points, [10,-10])
})

test('multiplayer scoring pays the winner the sum of missed pieces and carries totals by player', () => {
  const members = players(3)
  const match = newMatch(members)
  const {holes} = tableView(match, 0)
  const counts = [10,6,8]
  match.board = holes.map(({camp}) => {
    const seat = match.target.indexOf(camp)
    return seat >= 0 && counts[seat]-- > 0 ? seat : -1
  })
  match.winner = 0
  match.phase = 'ended'
  const result = tableView(match, 0)
  assert.deepEqual(result.result, {outside:[0,4,2], points:[6,-4,-2]})
  assert.deepEqual(result.scores, [6,-4,-2])
  const following = newMatch([members[2],members[0],members[1]], match)
  assert.equal(following.round, 2)
  assert.deepEqual(tableView(following, 0).scores, [-2,6,-4])
  assert.equal(tableView(following, 0).result, null)
  following.phase = 'ended'
  following.draw = '和棋'
  assert.deepEqual(tableView(following, 0).scores, [-2,6,-4])
})

test('six-player ranking settles five times and leaves the last seat with deductions only', () => {
  const match = newMatch(players(6))
  const {holes} = tableView(match, 0)
  const at = (q,r) => holes.findIndex(hole => hole.q === q && hole.r === r)
  const expected = Array(6).fill(0)
  for (let seat = 0; seat < 5; seat++) {
    assert.equal(match.turn, seat)
    const camp = match.target[seat]
    const coordinates = holes.filter(hole => hole.camp === camp)
    const {from,to,bridge} = coordinates.flatMap(({q,r}) =>
      [[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]].map(([dq,dr]) => ({
        from: at(q+2*dq,r+2*dr), to: at(q,r), bridge: at(q+dq,r+dr)
      }))
    ).find(({from,bridge}) => holes[from]?.camp === -1 && holes[bridge]?.camp === -1)
    const counts = match.players.map((_, other) => other <= seat ? 10 : seat+1)
    match.board = holes.map(({camp},i) => {
      const owner = match.target.indexOf(camp)
      return owner >= 0 && i !== to && counts[owner]-- > 0 ? owner : -1
    })
    match.board[from] = seat
    match.board[bridge] = (seat+1)%6
    assert.ok(play(match, seat, {from,to}))
    const deduction = 9-seat
    const delta = match.players.map((_, other) => other < seat ? 0 : other === seat ? (5-seat)*deduction : -deduction)
    delta.forEach((points, other) => { expected[other] += points })
    assert.deepEqual(match.finishes[seat], {seat, points:delta})
    assert.deepEqual(tableView(match, 0).scores, expected)
    assert.equal(match.phase, seat === 4 ? 'ended' : 'playing')
    assert.equal(play(match, seat, {stop:true}), false)
  }
  assert.equal(expected[5], -35)
  assert.equal(expected.reduce((sum, value) => sum+value, 0), 0)
  assert.deepEqual(tableView(newMatch(match.players, match), 0).scores, expected)
})

test('the game draws on consecutive passes or a third repeated round boundary', () => {
  const {match} = fixture()
  assert.ok(advance(match, Infinity))
  assert.ok(advance(match, Infinity))
  assert.equal(match.draw, '剩余玩家无跳可走')

  const repeated = newMatch(players(2))
  for (let round = 0; round < 2; round++) {
    for (let seat = 0; seat < 2; seat++) {
      const {from,to} = tableView(repeated, seat).legal[0]
      assert.ok(play(repeated, seat, {from,to}))
      assert.ok(play(repeated, seat, {from: to, to: from}))
      assert.ok(play(repeated, seat, {stop: true}))
    }
  }
  assert.equal(repeated.draw, '同一局面第三次出现')
})

test('a bot chooses a legal route and ends its turn', () => {
  const match = newMatch(players(6))
  const {from,to} = tableView(match, 0).legal[0]
  assert.ok(play(match, 0, {from,to}))
  assert.ok(play(match, 0, {stop: true}))
  const before = match.board.slice()
  assert.ok(advance(match, Infinity))
  assert.equal(match.turn, 2)
  assert.notDeepEqual(match.board, before)
  assert.equal(match.board.filter(piece => piece === 1).length, 10)
})

test('bots play a full two-player game and a bot wins with all ten pieces at goal', () => {
  const match = newMatch(players(2).map(player => ({...player, bot:true})))
  for (let turns = 0; turns < 120 && match.phase !== 'ended'; turns++) {
    assert.ok(advance(match, Infinity))
  }
  assert.notEqual(match.winner, null)
  const view = tableView(match, 0)
  assert.equal(view.result.outside[match.winner], 0)
  assert.ok(view.result.points[match.winner] > 0)
  assert.equal(view.result.points.reduce((sum,points) => sum+points, 0), 0)
})

test('the screenshot endgame can be completed by sending blue pieces out to help', () => {
  const match = newMatch(players(2))
  const {holes} = tableView(match, 0)
  const blue = new Set(['6,-4','8,-4','1,-3','6,-3','7,-3','3,-2','5,-2','6,-2','-3,-1','3,0'])
  match.board = holes.map(hole => hole.camp === 3 ? 0 : blue.has(hole.q+','+hole.r) ? 1 : -1)
  const inGoal = () => holes.filter((hole,i) => hole.camp === 0 && match.board[i] === 1).length
  assert.equal(inGoal(), 6)
  let sentHelper = false
  for (let turns = 0; turns < 30 && match.phase !== 'ended'; turns++) {
    const version = match.version
    // Keep red fixed to exercise blue's ability to solve this position by itself.
    match.turn = 1
    assert.ok(advance(match, Infinity))
    sentHelper ||= match.moves.some(({from,to,version: step}) => step > version && holes[from].camp === 0 && holes[to].camp !== 0)
  }
  assert.ok(sentHelper)
  assert.equal(match.winner, 1)
  assert.equal(inGoal(), 10)
})

test('lobby creates a six-seat checkers room with robots and accepts versioned moves', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'zhimu-checkers-'))
  const {app, db} = createApp({uploadDir: directory, basePath: '/zhimu'})
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
  })
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    db.close()
    rmSync(directory, {recursive: true, force: true})
  })
  const root = 'http://127.0.0.1:' + server.address().port + '/zhimu'
  let cookie = ''
  const request = (path, body) => fetch(root + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'Content-Type': 'application/json', Cookie: cookie},
    body: JSON.stringify(body)
  })
  const created = await request('/api/chess/rooms', {game: 'checkers', rule: '6 人跳棋', name: '跳棋测试'})
  assert.equal(created.status, 201)
  cookie = created.headers.get('set-cookie').split(';')[0]
  const {roomId} = await created.json()
  const path = '/api/chess/rooms/' + roomId
  assert.equal((await request(path + '/start', {})).status, 409)
  for (let i = 0; i < 5; i++) assert.equal((await request(path + '/bots', {})).status, 200)
  assert.equal((await request(path + '/bots', {})).status, 409)
  const lobby = await (await request('/api/chess')).json()
  assert.equal(lobby.rooms[0].capacity, 6)
  assert.equal(lobby.rooms[0].game, '跳棋')
  assert.equal((await request('/checkers.html')).status, 200)
  const started = await request(path + '/start', {})
  assert.equal(started.status, 200)
  const state = await started.json()
  const {id, version, legal: [move]} = state
  assert.equal(state.players.filter(player => player.bot).length, 5)
  assert.equal((await request(path + '/match', {id,version,move})).status, 200)
  assert.equal((await request(path + '/match', {id,version,move})).status, 409)
  const record = JSON.parse(db.prepare('SELECT state FROM chess_matches WHERE room_id=?').get(roomId).state)
  record.phase = 'ended'
  record.winner = 0
  record.board = state.holes.map(hole => hole.camp === record.target[0] ? 0 : -1)
  db.prepare('UPDATE chess_matches SET state=?, active=0 WHERE room_id=?').run(JSON.stringify(record), roomId)
  const rematch = await (await request(path + '/start', {})).json()
  assert.equal(rematch.round, 2)
  assert.notEqual(rematch.id, id)
  assert.deepEqual(rematch.scores, [50,-10,-10,-10,-10,-10])
})
