import {randomUUID} from 'node:crypto'

const directions = [[1,0], [0,1], [-1,1], [-1,0], [0,-1], [1,-1]]
const layouts = {2: [0,3], 3: [0,2,4], 4: [0,1,3,4], 6: [0,1,2,3,4,5]}
const distance = (a, b) => Math.max(Math.abs(a.q-b.q), Math.abs(a.r-b.r), Math.abs(a.q+a.r-b.q-b.r))
const holes = []
const index = new Map()
for (let r = -8; r <= 8; r++) {
  for (let q = -8; q <= 8; q++) {
    const axes = [q, -r, -q-r, -q, r, q+r]
    const outside = axes.filter(value => value > 4).length
    if (outside > 1) continue
    index.set(q + ',' + r, holes.length)
    holes.push({q, r, camp: axes.findIndex(value => value > 4)})
  }
}
const camps = directions.map((_, camp) => holes.flatMap((hole, i) => hole.camp === camp ? [i] : []))
const rays = holes.map(({q,r}) => directions.map(([dq,dr]) => {
  const ray = []
  for (let step = 1; index.has([q+dq*step,r+dr*step].join(',')); step++) {
    ray.push(index.get([q+dq*step,r+dr*step].join(',')))
  }
  return ray
}))
const stateKey = match => match.turn + ':' + match.board.join(',')
const won = (match, board = match.board) => camps[match.target[match.turn]].every(i => board[i] === match.turn)
const outsideCounts = match => match.target.map((camp, seat) =>
  10 - camps[camp].filter(i => match.board[i] === seat).length)

function scoreChange(match) {
  if (match.finishes?.length) {
    const points = match.players.map(() => 0)
    for (const finish of match.finishes) {
      finish.points.forEach((value, seat) => { points[seat] += value })
    }
    return points
  }
  if (match.winner === null) return match.players.map(() => 0)
  const outside = outsideCounts(match)
  return outside.map((count, seat) => seat === match.winner ? outside.reduce((sum,n) => sum+n, 0) : count ? -count : 0)
}

const hasFinished = (match, seat) => match.finishes?.some(finish => finish.seat === seat) ?? false

function nextSeat(match) {
  let seat = match.turn
  do {
    seat = (seat+1)%match.players.length
  } while (hasFinished(match, seat))
  return seat
}

function totals(match) {
  return scoreChange(match).map((points, seat) => points + (match.scores?.[seat] ?? 0))
}

export function jumps(match, from, board = match.board) {
  return rays[from].flatMap(ray => {
    const bridge = ray.findIndex(i => board[i] !== -1)
    if (bridge < 0) return []
    const landing = 2*bridge + 1
    const to = ray[landing]
    if (to === undefined || ray.slice(bridge+1, landing).some(i => board[i] !== -1)) return []
    const occupant = board[to]
    if (occupant === -1) return [{from, to, swap: false}]
    const target = match.target[match.turn]
    return holes[from].camp !== target && holes[to].camp === target &&
      match.home[occupant] === target ? [{from, to, swap: true}] : []
  })
}

function options(match) {
  if (match.phase === 'ended') return []
  if (match.selected !== null) return jumps(match, match.selected)
  return match.board.flatMap((seat, from) => seat === match.turn ? jumps(match, from) : [])
}

function apply(board, {from,to}) {
  ;[board[from], board[to]] = [board[to], board[from]]
}

export function newMatch(players, previous) {
  const home = layouts[players.length]
  const board = holes.map(hole => home.indexOf(hole.camp))
  const match = {id: randomUUID(), version: 0, phase: 'playing', players, board, home,
    target: home.map(camp => (camp+3)%6), turn: previous ? (previous.first+1)%players.length : 0,
    first: 0, selected: null, passes: 0, repeats: {}, winner: null, draw: null, deadline: 0, finishes: []}
  match.first = match.turn
  match.round = (previous?.round ?? (previous ? 1 : 0)) + 1
  const previousTotals = previous ? totals(previous) : []
  const standings = new Map(previous?.players.map((player, seat) => [player.id, previousTotals[seat]]))
  match.scores = players.map(player => standings.get(player.id) ?? 0)
  match.repeats[stateKey(match)] = 1
  match.deadline = Date.now() + 500
  return match
}

function endTurn(match, pass = false) {
  match.passes = pass ? match.passes + 1 : 0
  match.selected = null
  match.turn = nextSeat(match)
  const key = stateKey(match)
  match.repeats[key] = (match.repeats[key] ?? 0) + 1
  const remaining = match.players.length - (match.finishes?.length ?? 0)
  if (match.passes === remaining || match.repeats[key] >= 3) {
    match.phase = 'ended'
    match.draw = match.passes === remaining ? '剩余玩家无跳可走' : '同一局面第三次出现'
  }
  match.deadline = Date.now() + 500
  match.version++
}

function finishPlayer(match, seat) {
  const points = outsideCounts(match).map((count, other) =>
    other === seat || hasFinished(match, other) || count === 0 ? 0 : -count)
  points[seat] = -points.reduce((sum, value) => sum+value, 0) || 0
  match.finishes ??= []
  match.finishes.push({seat, points})
  match.winner ??= seat
  if (match.finishes.length === match.players.length-1) {
    match.phase = 'ended'
    match.selected = null
  } else {
    endTurn(match)
  }
}

export function play(match, seat, move) {
  if (match.phase === 'ended' || seat !== match.turn || !move) return false
  if (move.stop === true && match.selected !== null) {
    endTurn(match)
    return true
  }
  const jump = options(match).find(({from,to}) => from === move.from && to === move.to)
  if (!jump) return false
  apply(match.board, jump)
  match.selected = jump.to
  match.version++
  match.moves = [...(match.moves ?? []).slice(-63), {...jump, version: match.version}]
  if (won(match)) {
    finishPlayer(match, seat)
  } else if (!jumps(match, jump.to).length) {
    endTurn(match)
  }
  return true
}

function routes(match, board, initial) {
  const queue = initial.map(move => ({board, route: [], move}))
  const visited = new Set()
  const results = []
  for (let cursor = 0; cursor < queue.length && visited.size < 240; cursor++) {
    const {board, route, move} = queue[cursor]
    const result = board.slice()
    apply(result, move)
    const key = move.to + ':' + result.join(',')
    if (visited.has(key)) continue
    visited.add(key)
    const path = [...route, move]
    results.push({board: result, path})
    if (won(match, result)) return results
    for (const next of jumps(match, move.to, result)) queue.push({board: result, route: path, move: next})
  }
  return results
}

function chooseRoute(match, initial) {
  const targets = camps[match.target[match.turn]]
  const parity = holes.map(({q,r}) => ((q&1)<<1) | (r&1))
  const score = board => {
    const empty = targets.filter(i => board[i] !== match.turn)
    let value = -6 * empty.length
    let farthest = 0
    for (let i = 0; i < board.length; i++) {
      if (board[i] === match.turn && holes[i].camp !== match.target[match.turn]) {
        const compatible = empty.filter(to => parity[to] === parity[i])
        const destinations = compatible.length ? compatible : empty
        const remaining = Math.min(...destinations.map(to => distance(holes[i], holes[to])))
        farthest = Math.max(farthest, remaining)
        const hops = jumps(match, i, board)
        const reach = Math.min(remaining, ...hops.flatMap(({to}) => destinations.map(goal => distance(holes[to], holes[goal]))))
        value -= remaining + reach * .6 + (hops.length ? 0 : 4 + remaining * .4)
      }
    }
    return value - farthest * 1.5
  }
  const nextTurn = nextSeat(match)
  const late = outsideCounts(match)[match.turn] <= 5
  let beam = [{board: match.board, first: null}]
  let best
  const visited = new Set([match.board.join(',')])
  for (let depth = 0; depth < (late ? 6 : 2); depth++) {
    const candidates = []
    for (const entry of beam) {
      const legal = depth ? options({...match, board: entry.board, selected: null}) : initial
      for (const {board, path} of routes(match, entry.board, legal)) {
        const first = entry.first ?? path
        if (won(match, board)) return first
        const key = board.join(',')
        const repeats = match.repeats[nextTurn + ':' + key] ?? 0
        const penalty = entry.penalty ?? repeats * 18
        const rank = score(board) - penalty - depth * 2 - first.length * .03
        if (!best || rank > best.rank) best = {first, rank}
        if (visited.has(key) || (!depth && repeats >= 2)) continue
        visited.add(key)
        candidates.push({board, first, rank, penalty})
      }
    }
    beam = candidates.sort((a,b) => b.rank-a.rank).slice(0, late ? 32 : 8)
    if (!beam.length) break
  }
  return best?.first ?? initial.slice(0, 1)
}

export function advance(match, time) {
  if (match.phase === 'ended' || time < match.deadline) return false
  const legal = options(match)
  if (!legal.length) {
    endTurn(match, match.selected === null)
    return true
  }
  if (!match.players[match.turn].bot) return false
  const seat = match.turn
  for (const move of chooseRoute(match, legal)) {
    play(match, seat, move)
    if (match.phase === 'ended' || match.selected === null) return true
  }
  endTurn(match)
  return true
}

export function tableView(match, playerId) {
  const seat = match.players.findIndex(player => player.id === playerId)
  if (seat < 0) return null
  const {id, version, phase, turn, selected, winner, draw, board, home, target} = match
  return {id, version, phase, turn, selected, winner, draw, board, home, target, holes, seat, moves: match.moves ?? [],
    round: match.round ?? 1, scores: totals(match),
    finishes: match.finishes ?? [],
    result: phase === 'ended' || match.finishes?.length ? {outside: outsideCounts(match), points: scoreChange(match)} : null,
    players: match.players.map(({name,bot}) => ({name,bot})),
    legal: seat === turn ? options(match) : []}
}
