const room = new URLSearchParams(location.search).get('room')
const status = document.querySelector('#status')
const board = document.querySelector('#board')
const stop = document.querySelector('#stop')
const nextRound = document.querySelector('#next')
const score = document.querySelector('#score')
const standings = document.querySelector('#standings')
const seats = document.querySelector('#seats')
const colors = ['#d13c3d', '#efad32', '#268758', '#357acd', '#9259b9', '#23a6a3']
let state, selection, busy = false, closed = false, replaying = false

function orientHole(q, r, home) {
  // The camps are numbered counterclockwise. Camp 4 is at the bottom.
  const turns = (home + 2) % 6
  for (let turn = 0; turn < turns; turn++) {
    ;[q, r] = [-r, q + r]
  }
  return {x: 50 + (q + r/2)*7.1, y: 50 + r*5.47}
}

function render() {
  seats.replaceChildren(...state.players.map((_, offset) => {
    const seat = (state.seat + offset) % state.players.length
    const player = state.players[seat]
    const row = document.createElement('li')
    const avatar = document.createElement('span')
    avatar.className = 'seat-avatar'
    avatar.style.setProperty('--player-color', colors[state.home[seat]])
    avatar.textContent = player.bot ? '机' : Array.from(player.name.trim())[0] ?? '人'
    avatar.setAttribute('aria-hidden', 'true')
    const name = document.createElement('span')
    name.className = 'seat-name'
    name.textContent = seat === state.seat ? '你' : player.name
    name.title = player.name
    const points = document.createElement('strong')
    points.className = 'seat-points'
    points.textContent = state.scores[seat] > 0 ? '+' + state.scores[seat] : String(state.scores[seat])
    if (seat === state.turn && state.phase !== 'ended') row.setAttribute('aria-current', 'true')
    row.append(avatar, name, points)
    return row
  }))
  const own = !replaying && state.turn === state.seat && state.phase !== 'ended'
  const active = state.selected ?? selection
  const legal = new Map((own ? state.legal : []).filter(move => move.from === active).map(move => [move.to, move]))
  const sources = new Set(own ? state.legal.map(move => move.from) : [])
  const focused = document.activeElement?.dataset.hole
  const place = state.finishes?.findIndex(finish => finish.seat === state.seat) ?? -1
  status.textContent = state.phase === 'ended' ? (state.draw ? '和棋 · ' + state.draw : state.players[state.winner].name + '第一名') :
    place >= 0 ? '你已获得第 ' + (place+1) + ' 名' :
    own ? (state.selected !== null ? '可以连跳，或结束回合' : sources.size ? selection === undefined ? '轮到你 · 选择棋子' : '选择落点 · 虚线表示换位' : '无跳可走，自动空过') :
    '轮到 ' + state.players[state.turn].name
  status.classList.toggle('quiet', state.phase !== 'ended' && place < 0)
  stop.disabled = !own || state.selected === null
  stop.hidden = state.phase === 'ended'
  nextRound.hidden = state.phase !== 'ended'
  nextRound.disabled = !state.isOwner
  nextRound.textContent = state.isOwner ? '下一局' : '等待房主开局'
  score.hidden = false
  score.textContent = '第 ' + state.round + ' 局 · 积分'
  if (standings.open) renderScores()
  board.replaceChildren(...state.holes.map(({q,r,camp}, i) => {
    const hole = document.createElement('button')
    const seat = state.board[i]
    const move = legal.get(i)
    hole.className = 'hole'
    hole.dataset.hole = i
    const {x, y} = orientHole(q, r, state.home[state.seat])
    hole.style.left = x + '%'
    hole.style.top = y + '%'
    if (camp >= 0) hole.style.setProperty('--camp', colors[camp])
    if (seat >= 0) {
      hole.classList.add('piece')
      hole.style.setProperty('--color', colors[state.home[seat]])
    }
    if (i === active) hole.classList.add('selected')
    if (move || sources.has(i)) hole.classList.add('available')
    if (move?.swap) hole.classList.add('swap')
    hole.disabled = !own || (!move && (state.selected !== null || !sources.has(i)))
    hole.setAttribute('aria-label', [q + ',' + r, seat >= 0 ? state.players[seat].name : '空孔', move?.swap ? '换位' : move ? '跳到此处' : ''].filter(Boolean).join(' · '))
    hole.onclick = () => {
      if (move) void request({from: move.from, to: move.to})
      else {
        selection = i
        render()
      }
    }
    return hole
  }))
  if (focused !== undefined) board.querySelector('[data-hole="' + focused + '"]')?.focus()
}

function renderScores() {
  document.querySelector('#standings-title').textContent = '第 ' + state.round + ' 局积分'
  const signed = points => points > 0 ? '+' + points : String(points)
  standings.querySelector('tbody').replaceChildren(...state.players.map(({name}, seat) => {
    const row = document.createElement('tr')
    const finishes = state.finishes ?? []
    const place = finishes.findIndex(finish => finish.seat === seat)
    const rank = place >= 0 ? place+1 : !state.draw && finishes.length === state.players.length-1 ? state.players.length :
      !finishes.length && state.winner === seat ? 1 : '—'
    const values = [name, rank, state.result?.outside[seat] ?? '—',
      state.result ? signed(state.result.points[seat]) : '—', signed(state.scores[seat])]
    for (const value of values) {
      row.insertCell().textContent = value
    }
    return row
  }))
}

async function animateJump({from,to,swap}) {
  const travel = (origin, destination, lift = -10) => {
    const source = board.children[origin]
    const target = board.children[destination]
    const marble = source.cloneNode(false)
    marble.className = 'hole piece travelling'
    marble.setAttribute('aria-hidden', 'true')
    source.classList.remove('piece')
    board.append(marble)
    const dx = (parseFloat(target.style.left) - parseFloat(source.style.left)) * board.clientWidth / 100
    const dy = (parseFloat(target.style.top) - parseFloat(source.style.top)) * board.clientHeight / 100
    const transform = (x,y,scale) => 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'
    return marble.animate([
      {transform: transform(0,0,1)},
      {transform: transform(dx/2,dy/2+lift,1.16)},
      {transform: transform(dx,dy,1)}
    ], {duration: 420, easing: 'ease-in-out', fill: 'forwards'}).finished
  }
  await Promise.all(swap ? [travel(from,to), travel(to,from,10)] : [travel(from,to)])
  ;[state.board[from], state.board[to]] = [state.board[to], state.board[from]]
  render()
  if (!document.hidden) await new Promise(resolve => setTimeout(resolve, 95))
}

async function replay(next) {
  if (state?.id !== next.id || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const moves = next.moves ?? []
  if (moves.length === 64 && state.version < moves[0].version) return
  const pending = moves.filter(move => move.version > state.version)
  if (!pending.length) return
  replaying = true
  state = {...state, board: state.board.slice(), selected: null}
  render()
  try {
    for (const move of pending) {
      if (document.hidden) break
      await animateJump(move)
    }
  } finally {
    replaying = false
  }
}

async function request(move, start = false) {
  if (!room || busy || closed) return
  busy = true
  try {
    const response = await fetch('./api/chess/rooms/' + encodeURIComponent(room) + (start ? '/start' : '/match'), move || start ? {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(start ? {} : {id: state.id, version: state.version, move})
    } : undefined)
    const next = await response.json()
    if (!response.ok) {
      if ([403,404,410].includes(response.status)) closed = true
      throw new Error(next.error)
    }
    if (!next.holes) {
      closed = true
      throw new Error('该房间不是跳棋房间')
    }
    if (state?.version !== next.version || state?.id !== next.id || status.dataset.error) {
      selection = undefined
      await replay(next)
      state = next
      delete status.dataset.error
      render()
      if (next.phase === 'ended' && !standings.open) {
        renderScores()
        standings.showModal()
      }
    }
  } catch (error) {
    status.dataset.error = '1'
    status.classList.remove('quiet')
    status.textContent = error.message
  } finally {
    busy = false
  }
}

stop.onclick = () => { void request({stop: true}) }
nextRound.onclick = () => { void request(undefined, true) }
score.onclick = () => {
  renderScores()
  standings.showModal()
}
if (room) {
  void request()
  setInterval(() => { void request() }, 800)
} else status.textContent = '请从棋牌室进入跳棋房间。'
