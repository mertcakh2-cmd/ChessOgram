import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js';
import { StockfishEngine } from './engine.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const STORAGE_USERS = 'chessogram_local_users_v1';
const STORAGE_SESSION = 'chessogram_local_session_v1';
const STORAGE_STATS = 'chessogram_stats_v1';
const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const MATERIAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const DEFAULT_FEN = 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP3PPP/RNBQ1RK1 w - - 0 9';

let engine = null;
let currentUser = { name: 'Guest', guest: true };
let authMode = 'login';
let authOrigin = 'welcome';
let currentStatsKey = 'guest';
let analysisGame = new Chess();
let analysisStartFen = new Chess().fen();
let analysisHistory = [];
let analysisResults = [];
let positionAnalyses = [];
let analysisPly = 0;
let analysisFlipped = false;
let playGame = new Chess();
let playFlipped = false;
let playSelectedSquare = null;
let playLegalSquares = [];
let playEnded = false;
let selectedBot = { elo: 1200, name: 'The Strategist', skill: 5, depth: 6 };
let humanPreEvalPromise = null;
let currentAnalysisUsername = null;
let apiGames = [];
let toastTimeout = null;
let cinemaAfterClose = null;

function safeJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || ''); } catch { return fallback; }
}

function showToast(message, type = 'normal') {
  const toast = $('#toast');
  toast.textContent = message;
  toast.dataset.type = type;
  toast.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('show'), 3200);
}

function setEngineStatus(state) {
  const light = $('#engine-light');
  if (light) light.classList.toggle('ready', state === 'ready');
  if (state === 'loading') showToast('Loading Stockfish into your browser…');
  if (state === 'error') showToast('Stockfish could not start. Check the engine setup.', 'error');
}

function getEngine() {
  if (!engine) engine = new StockfishEngine(setEngineStatus);
  return engine;
}

function hashToBase64(bytes) {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

async function derivePassword(password, salt) {
  if (!window.crypto?.subtle) throw new Error('Secure password storage needs HTTPS or localhost.');
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 160000, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

function showAuth(mode = 'login', origin = 'welcome') {
  authMode = mode;
  authOrigin = origin;
  $('#auth-modal').hidden = false;
  $('#auth-error').textContent = '';
  $('#auth-form').reset();
  const register = mode === 'register';
  $('#auth-eyebrow').textContent = register ? 'MAKE IT YOURS' : 'WELCOME BACK';
  $('#auth-title').textContent = register ? 'Create your profile.' : 'Good to see you.';
  $('#auth-subtitle').textContent = register ? 'A private profile, saved only in this browser.' : 'Sign in to your local ChessOgram profile.';
  $('#auth-submit').innerHTML = register ? 'Create local profile <span>→</span>' : 'Log in <span>→</span>';
  $('#auth-password').autocomplete = register ? 'new-password' : 'current-password';
  $('#auth-switch-line').innerHTML = register
    ? 'Already have a profile? <button class="inline-button" id="auth-switch">Log in</button>'
    : 'No profile yet? <button class="inline-button" id="auth-switch">Create one</button>';
  $('#auth-switch').addEventListener('click', () => showAuth(register ? 'login' : 'register', origin), { once: true });
  setTimeout(() => $('#auth-username').focus(), 40);
}

function closeAuth() {
  $('#auth-modal').hidden = true;
}

function bootApp(name, guest) {
  currentUser = { name, guest };
  currentStatsKey = guest ? 'guest' : name.toLowerCase();
  $('#welcome-screen').hidden = true;
  $('#app').hidden = false;
  $('#profile-name').textContent = name;
  $('#dropdown-name').textContent = name;
  $('#profile-avatar').textContent = name.slice(0, 1).toUpperCase();
  $('#dropdown-type').textContent = guest ? 'Guest session · this device' : 'Local profile · this device';
  $('#account-action').textContent = guest ? 'Create a local account' : 'Switch profile';
  updateStats();
  showView('home');
  closeAuth();
  $('#today-label').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date()).toUpperCase();
}

function logout() {
  localStorage.removeItem(STORAGE_SESSION);
  sessionStorage.removeItem('chessogram_guest_session');
  $('#profile-dropdown').hidden = true;
  $('#app').hidden = true;
  $('#welcome-screen').hidden = false;
  currentUser = { name: 'Guest', guest: true };
  showToast('You have left this session.');
}

function updateStats() {
  const allStats = safeJSON(STORAGE_STATS, {});
  const stats = allStats[currentStatsKey] || { games: 0, brilliant: 0, lastStudy: null, streak: 0 };
  $('#stat-games').textContent = String(stats.games || 0);
  $('#stat-brilliant').textContent = String(stats.brilliant || 0);
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const active = stats.lastStudy === today || stats.lastStudy === yesterday;
  $('#stat-streak').textContent = stats.streak ? `${stats.streak} day${stats.streak === 1 ? '' : 's'}` : 'Start today';
  $('#streak-fill').style.width = `${active ? Math.min(100, 14 + (stats.streak || 0) * 12) : 14}%`;
}

function addStudyStats(brilliantCount = 0) {
  const allStats = safeJSON(STORAGE_STATS, {});
  const stats = allStats[currentStatsKey] || { games: 0, brilliant: 0, lastStudy: null, streak: 0 };
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  if (stats.lastStudy !== today) {
    stats.streak = stats.lastStudy === yesterday ? (stats.streak || 0) + 1 : 1;
    stats.lastStudy = today;
  }
  stats.games = (stats.games || 0) + 1;
  stats.brilliant = (stats.brilliant || 0) + brilliantCount;
  allStats[currentStatsKey] = stats;
  localStorage.setItem(STORAGE_STATS, JSON.stringify(allStats));
  updateStats();
}

function showView(view) {
  const names = { home: 'OVERVIEW', analyze: 'ANALYZE', play: 'PLAY BOTS' };
  $$('.view-section').forEach((section) => { section.hidden = section.id !== `view-${view}`; });
  $$('.side-link').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  $('#breadcrumb-current').textContent = names[view] || 'OVERVIEW';
  $('#profile-dropdown').hidden = true;
  if (view === 'analyze') renderAnalysisBoard();
  if (view === 'play') renderPlayBoard();
}

function renderPreviewBoard() {
  const game = new Chess(DEFAULT_FEN);
  const board = $('#preview-board');
  board.innerHTML = '';
  game.board().forEach((rank, row) => rank.forEach((piece, col) => {
    const square = document.createElement('div');
    square.className = `preview-square ${(row + col) % 2 ? 'dark' : 'light'}`;
    if (piece) {
      const image = document.createElement('img');
      image.src = pieceImage(piece);
      image.alt = '';
      square.append(image);
    }
    board.append(square);
  }));
}

function pieceImage(piece) {
  return `./assets/pieces/${piece.color}${piece.type.toUpperCase()}.svg`;
}

function renderBoard(targetId, game, flipped = false, selected = null, legal = [], lastMove = null) {
  const boardElement = document.getElementById(targetId);
  if (!boardElement) return;
  boardElement.innerHTML = '';
  const board = game.board();
  const rankOrder = flipped ? [0,1,2,3,4,5,6,7] : [7,6,5,4,3,2,1,0];
  const fileOrder = flipped ? [7,6,5,4,3,2,1,0] : [0,1,2,3,4,5,6,7];
  for (const rankIndex of rankOrder) {
    for (const fileIndex of fileOrder) {
      const piece = board[rankIndex][fileIndex];
      const file = 'abcdefgh'[fileIndex];
      const rank = String(rankIndex + 1);
      const squareName = `${file}${rank}`;
      const square = document.createElement('button');
      square.type = 'button';
      square.className = `square ${(rankIndex + fileIndex) % 2 ? 'dark' : 'light'}`;
      square.dataset.square = squareName;
      square.setAttribute('role', 'gridcell');
      square.setAttribute('aria-label', `${squareName}${piece ? ` ${piece.color === 'w' ? 'white' : 'black'} ${PIECE_NAMES[piece.type]}` : ''}`);
      if (selected === squareName) square.classList.add('selected');
      if (legal.includes(squareName)) square.classList.add('legal');
      if (lastMove && (lastMove.from === squareName || lastMove.to === squareName)) square.classList.add('last-move');
      if (piece) {
        const image = document.createElement('img');
        image.src = pieceImage(piece);
        image.alt = `${piece.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[piece.type]}`;
        image.draggable = false;
        square.append(image);
      }
      boardElement.append(square);
    }
  }
  renderCoordinates(targetId.replace('-board', '-coordinates'), flipped);
}

function renderCoordinates(targetId, flipped = false) {
  const container = document.getElementById(targetId);
  if (!container) return;
  container.innerHTML = '';
  const files = flipped ? 'hgfedcba' : 'abcdefgh';
  const ranks = flipped ? '12345678' : '87654321';
  [...files].forEach((file, i) => {
    const span = document.createElement('span');
    span.className = 'coord-file';
    span.textContent = file;
    span.style.left = `${(i + .5) * 12.5}%`;
    container.append(span);
  });
  [...ranks].forEach((rank, i) => {
    const span = document.createElement('span');
    span.className = 'coord-rank';
    span.textContent = rank;
    span.style.top = `${(i + .5) * 12.5}%`;
    container.append(span);
  });
}

function renderAnalysisBoard() {
  const fen = currentAnalysisFen();
  let displayGame;
  try { displayGame = new Chess(fen); } catch { displayGame = analysisGame; }
  const lastMove = analysisPly > 0 ? analysisHistory[analysisPly - 1] : null;
  renderBoard('analysis-board', displayGame, analysisFlipped, null, [], lastMove);
  $('#move-counter').textContent = `${analysisPly} / ${analysisHistory.length}`;
  $('#move-total').textContent = String(analysisHistory.length);
  $('#first-move').disabled = analysisPly === 0;
  $('#prev-move').disabled = analysisPly === 0;
  $('#next-move').disabled = analysisPly >= analysisHistory.length;
  $('#last-move').disabled = analysisPly >= analysisHistory.length;
  const position = positionAnalyses[analysisPly];
  if (position) {
    const whiteCp = fen.split(' ')[1] === 'w' ? position.scoreCp : -position.scoreCp;
    updateEvaluation(whiteCp, position.bestmove, analysisPly ? analysisResults[analysisPly - 1] : null);
  } else {
    updateEvaluation(0, null, null);
  }
  renderAnalysisMoveList();
}

function currentAnalysisFen() {
  if (analysisPly === 0) return analysisStartFen;
  return analysisHistory[analysisPly - 1]?.after || analysisStartFen;
}

function updateEvaluation(whiteCp, bestmove, moveResult) {
  const bounded = Math.max(-1500, Math.min(1500, whiteCp || 0));
  const whiteHeight = Math.max(5, Math.min(95, 50 + bounded / 30));
  const prefix = whiteCp > 20 ? '+' : whiteCp < -20 ? '−' : '±';
  $('#eval-white').style.height = `${whiteHeight}%`;
  $('#eval-black').style.height = `${100 - whiteHeight}%`;
  $('#eval-score').textContent = `${prefix}${Math.abs((whiteCp || 0) / 100).toFixed(2)}`;
  $('#eval-summary').textContent = moveResult
    ? `${moveResult.classification.label} · ${moveResult.lossCp > 0 ? `${Math.round(moveResult.lossCp)} cp lost` : 'No measurable loss'}${moveResult.brilliant ? ' · A tactical sacrifice found.' : ''}`
    : analysisHistory.length ? 'Starting position · engine evaluation' : 'Load a game and run analysis to see the evaluation.';
  $('#best-continuation').textContent = bestmove ? uciToSan(currentAnalysisFen(), bestmove) : '—';
}

function uciToSan(fen, uci) {
  try {
    const copy = new Chess(fen);
    const move = copy.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
    return move?.san || uci;
  } catch { return uci || '—'; }
}

function renderAnalysisMoveList() {
  const list = $('#move-list');
  if (!analysisHistory.length) {
    list.innerHTML = '<div class="empty-state"><span class="empty-glyph">⌁</span><b>Your moves will appear here.</b><small>Import a game to get started.</small></div>';
    return;
  }
  const rows = [];
  for (let i = 0; i < analysisHistory.length; i += 2) {
    const white = buildMoveCell(i);
    const black = i + 1 < analysisHistory.length ? buildMoveCell(i + 1) : '<span></span>';
    rows.push(`<div class="move-row"><span class="move-number">${Math.floor(i / 2) + 1}.</span>${white}${black}</div>`);
  }
  list.innerHTML = rows.join('');
  list.querySelectorAll('[data-ply]').forEach((button) => button.addEventListener('click', () => goToPly(Number(button.dataset.ply) + 1)));
}

function buildMoveCell(index) {
  const move = analysisHistory[index];
  const result = analysisResults[index];
  const active = analysisPly === index + 1 ? 'active' : '';
  const badge = result ? `<span class="move-badge ${result.brilliant ? 'brilliant' : result.classification.key === 'blunder' ? 'blunder' : ''}">${result.brilliant ? '✦' : result.classification.short}</span>` : '';
  return `<div class="move-cell"><button class="move-pick ${active}" data-ply="${index}">${escapeHTML(move.san)}</button>${badge}</div>`;
}

function goToPly(ply) {
  analysisPly = Math.max(0, Math.min(analysisHistory.length, ply));
  renderAnalysisBoard();
}

function flipBoard(which) {
  if (which === 'analysis') {
    analysisFlipped = !analysisFlipped;
    renderAnalysisBoard();
  } else {
    playFlipped = !playFlipped;
    renderPlayBoard();
  }
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function classifyMove(lossCp) {
  if (lossCp <= 10) return { key: 'best', label: 'Best move', short: 'BEST' };
  if (lossCp <= 25) return { key: 'excellent', label: 'Excellent', short: 'EXC' };
  if (lossCp <= 55) return { key: 'good', label: 'Good', short: 'GOOD' };
  if (lossCp <= 110) return { key: 'inaccuracy', label: 'Inaccuracy', short: 'INAC' };
  if (lossCp <= 220) return { key: 'mistake', label: 'Mistake', short: 'MISS' };
  return { key: 'blunder', label: 'Blunder', short: 'BLDR' };
}

function isTacticalSacrifice(move, afterFen) {
  try {
    const after = new Chess(afterFen);
    const offeredPiece = after.get(move.to);
    if (!offeredPiece || MATERIAL[offeredPiece.type] < 3) return false;
    return after.moves({ verbose: true }).some((reply) => reply.to === move.to && String(reply.flags).includes('c'));
  } catch { return false; }
}

function uciForMove(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

function updatePlayerLabels(headers = {}) {
  const whiteName = headers.White || currentAnalysisUsername || 'White';
  const blackName = headers.Black || 'Black';
  $('#player-name').textContent = whiteName;
  $('#opponent-name').textContent = blackName;
  $('#player-meta').textContent = 'White';
  $('#opponent-meta').textContent = 'Black';
  $('#player-rating').textContent = headers.WhiteElo || '—';
  $('#opponent-rating').textContent = headers.BlackElo || '—';
}

function loadPgn(text, source = 'PGN import') {
  try {
    const game = new Chess();
    game.loadPgn(text, { strict: false });
    const moves = game.history({ verbose: true });
    if (!moves.length) throw new Error('No moves were found in that PGN.');
    analysisGame = game;
    analysisHistory = moves;
    analysisStartFen = moves[0].before || new Chess().fen();
    analysisResults = [];
    positionAnalyses = [];
    analysisPly = moves.length;
    const headers = game.getHeaders();
    updatePlayerLabels(headers);
    const white = headers.White || 'White';
    const black = headers.Black || 'Black';
    $('#analysis-subtitle').textContent = `${white} vs ${black} · ${moves.length} half-moves · ${source}`;
    $('#pgn-input').hidden = true;
    $('#pgn-tools').hidden = true;
    renderAnalysisBoard();
    showView('analyze');
    showToast('Game loaded. Run analysis when ready.');
    return true;
  } catch (error) {
    showToast(error.message || 'Could not read this PGN.', 'error');
    return false;
  }
}

async function runAnalysis() {
  const typedPgn = $('#pgn-input').value.trim();
  if (typedPgn) {
    const currentFen = analysisGame.fen();
    if (!analysisHistory.length || analysisGame.pgn() !== typedPgn) {
      if (!loadPgn(typedPgn, 'manual PGN')) return;
    }
  }
  if (!analysisHistory.length) {
    showToast('Import a PGN or choose one of your recent games first.');
    $('#pgn-input').hidden = false;
    $('#pgn-tools').hidden = false;
    $('#pgn-input').focus();
    return;
  }

  const progress = $('#analysis-progress');
  const progressFill = $('#analysis-progress-fill');
  const progressLabel = $('#analysis-progress-label');
  const progressCount = $('#analysis-progress-count');
  const runButton = $('#run-analysis-btn');
  progress.hidden = false;
  runButton.disabled = true;
  runButton.textContent = 'Analyzing…';
  progressFill.style.width = '0%';
  analysisResults = [];
  positionAnalyses = [];
  analysisPly = 0;
  renderAnalysisMoveList();
  const maximum = Math.min(analysisHistory.length, 120);
  if (maximum < analysisHistory.length) showToast('Analyzing the first 120 half-moves to keep the browser responsive.');

  try {
    const sf = getEngine();
    await sf.init();
    progressLabel.textContent = 'Evaluating the starting position…';
    let before = await sf.evaluate(analysisStartFen, 9);
    positionAnalyses.push(before);
    for (let i = 0; i < maximum; i++) {
      const move = analysisHistory[i];
      progressLabel.textContent = `Reading move ${Math.floor(i / 2) + 1}${move.color === 'w' ? ' · White' : ' · Black'}…`;
      const after = await sf.evaluate(move.after, 9);
      const lossCp = Math.max(0, before.scoreCp + after.scoreCp);
      const playedUci = uciForMove(move);
      const brilliant = playedUci === before.bestmove && lossCp <= 25 && isTacticalSacrifice(move, move.after);
      analysisResults.push({
        move,
        beforeEval: before.scoreCp,
        afterEval: after.scoreCp,
        bestBefore: before.bestmove,
        bestAfter: after.bestmove,
        lossCp,
        brilliant,
        classification: brilliant ? { key: 'brilliant', label: 'Brilliant', short: '✦' } : classifyMove(lossCp),
      });
      positionAnalyses.push(after);
      before = after;
      const percent = Math.round(((i + 1) / maximum) * 100);
      progressFill.style.width = `${percent}%`;
      progressCount.textContent = `${percent}%`;
    }
    if (maximum < analysisHistory.length) {
      analysisHistory = analysisHistory.slice(0, maximum);
      analysisGame = new Chess(analysisStartFen);
      analysisResults.forEach((entry) => analysisGame.move({ from: entry.move.from, to: entry.move.to, promotion: entry.move.promotion }));
    }
    analysisPly = analysisHistory.length;
    renderAnalysisBoard();
    const brilliantMoves = analysisResults.filter((entry) => entry.brilliant);
    addStudyStats(brilliantMoves.length);
    progressLabel.textContent = `Analysis complete · ${analysisResults.length} half-moves evaluated`;
    progressCount.textContent = '100%';
    showToast(`Analysis complete. ${brilliantMoves.length} brilliant moment${brilliantMoves.length === 1 ? '' : 's'} found.`);
    if (brilliantMoves.length) {
      const firstIndex = analysisResults.findIndex((entry) => entry.brilliant);
      cinemaAfterClose = () => goToPly(firstIndex + 1);
      showBrilliantMoment(analysisResults[firstIndex].move, firstIndex);
    }
  } catch (error) {
    console.error(error);
    progressLabel.textContent = error.message || 'Analysis could not finish.';
    showToast(error.message || 'Stockfish analysis failed.', 'error');
  } finally {
    runButton.disabled = false;
    runButton.innerHTML = 'Analyze game <span>↗</span>';
    setTimeout(() => { progress.hidden = true; }, 7000);
  }
}

function showBrilliantMoment(move, index) {
  const image = $('#cinema-piece');
  image.src = `./assets/pieces/${move.color}${move.piece.toUpperCase()}.svg`;
  image.alt = `${move.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[move.piece]}`;
  $('#cinema-notation').textContent = `${Math.floor(index / 2) + 1}${move.color === 'w' ? '.' : '…'} ${move.san} · A tactical sacrifice, accurately found.`;
  const stars = $('#cinema-stars');
  stars.innerHTML = '';
  for (let i = 0; i < 46; i++) {
    const star = document.createElement('span');
    star.className = 'cinema-star';
    star.style.left = `${Math.random() * 100}%`;
    star.style.top = `${Math.random() * 100}%`;
    star.style.animationDelay = `${Math.random() * 2.5}s`;
    star.style.animationDuration = `${2 + Math.random() * 3}s`;
    stars.append(star);
  }
  $('#brilliant-modal').hidden = false;
}

function closeBrilliant() {
  $('#brilliant-modal').hidden = true;
  if (typeof cinemaAfterClose === 'function') cinemaAfterClose();
  cinemaAfterClose = null;
}

async function fetchJsonp(url) {
  return new Promise((resolve, reject) => {
    const callbackName = `ChessOgramCallback${Date.now()}${Math.floor(Math.random() * 10000)}`;
    const script = document.createElement('script');
    const timer = setTimeout(() => finish(new Error('Chess.com public data request timed out.')), 18000);
    function finish(error, data) {
      clearTimeout(timer);
      delete window[callbackName];
      script.remove();
      if (error) reject(error); else resolve(data);
    }
    window[callbackName] = (data) => finish(null, data);
    script.onerror = () => finish(new Error('The public game endpoint could not be reached.'));
    const separator = url.includes('?') ? '&' : '?';
    script.src = `${url}${separator}callback=${callbackName}`;
    document.head.append(script);
  });
}

async function fetchPublicJson(url) {
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Public API returned ${response.status}.`);
    return await response.json();
  } catch (error) {
    // Some browser/network combinations block cross-origin fetch; the API also supports JSONP.
    if (error.message?.startsWith('Public API returned ')) throw error;
    return fetchJsonp(url);
  }
}

function formatGameDate(timestamp) {
  if (!timestamp) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(timestamp * 1000));
}

function gameResultForUsername(game, username) {
  const normalized = username.toLowerCase();
  const white = game.white?.username?.toLowerCase() === normalized;
  const player = white ? game.white : game.black;
  const opponent = white ? game.black : game.white;
  let result = 'Game';
  if (player?.result === 'win') result = 'Win';
  else if (['checkmated', 'timeout', 'resigned', 'lose', 'abandoned'].includes(player?.result)) result = 'Loss';
  else if (['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(player?.result)) result = 'Draw';
  return { white, player, opponent, result };
}

async function searchUserGames(username) {
  const cleaned = username.trim().replace(/^@/, '');
  if (!/^[a-zA-Z0-9_.-]{2,30}$/.test(cleaned)) {
    showToast('Enter a valid Chess.com username.', 'error');
    return;
  }
  const button = $('#fetch-games-btn');
  const status = $('#import-status');
  button.disabled = true;
  button.textContent = 'Looking…';
  status.className = 'import-status';
  status.textContent = `Checking public games for @${cleaned}…`;
  $('#game-results').hidden = true;
  try {
    const archivesData = await fetchPublicJson(`https://api.chess.com/pub/player/${encodeURIComponent(cleaned)}/games/archives`);
    const archives = Array.isArray(archivesData.archives) ? archivesData.archives : [];
    if (!archives.length) throw new Error('No public game archives were found for that username.');
    const latestArchives = archives.slice(-3).reverse();
    const games = [];
    for (const archiveUrl of latestArchives) {
      try {
        const archive = await fetchPublicJson(archiveUrl);
        if (Array.isArray(archive.games)) games.push(...archive.games);
      } catch (error) {
        console.warn('Could not read one archive:', error);
      }
    }
    const unique = new Map();
    games.filter((game) => game.pgn).forEach((game) => unique.set(game.uuid || game.url || `${game.end_time}-${game.white?.username}`, game));
    apiGames = [...unique.values()].sort((a, b) => (b.end_time || 0) - (a.end_time || 0)).slice(0, 18);
    currentAnalysisUsername = cleaned;
    if (!apiGames.length) throw new Error('No games with PGN data were found in the latest public archives.');
    status.className = 'import-status success';
    status.textContent = `Found ${apiGames.length} recent public games for @${cleaned}. Choose one to analyze.`;
    renderGameResults(cleaned);
  } catch (error) {
    console.error(error);
    status.className = 'import-status error';
    status.textContent = error.message || 'Could not reach the public games API. Try again or paste a PGN.';
  } finally {
    button.disabled = false;
    button.innerHTML = 'Find my games <span>→</span>';
  }
}

function renderGameResults(username) {
  const container = $('#game-results');
  container.innerHTML = '';
  apiGames.forEach((game, index) => {
    const resultData = gameResultForUsername(game, username);
    const date = formatGameDate(game.end_time);
    const timeClass = (game.time_class || game.time_control || 'chess').toString().toUpperCase();
    const opponent = resultData.opponent?.username || (resultData.white ? game.black?.username : game.white?.username) || 'Opponent';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'game-result';
    button.innerHTML = `<span class="game-result-main"><b>${escapeHTML(username)} vs ${escapeHTML(opponent)}</b><small>${escapeHTML(date)} · ${escapeHTML(timeClass)}</small></span><span class="game-result-meta"><b>${escapeHTML(resultData.result)}</b><small>${resultData.player?.rating || '—'} Elo</small></span>`;
    button.addEventListener('click', () => {
      $('#pgn-input').value = game.pgn;
      loadPgn(game.pgn, `Chess.com public game · ${date}`);
      currentAnalysisUsername = username;
      const headers = analysisGame.getHeaders();
      updatePlayerLabels(headers);
    });
    container.append(button);
  });
  container.hidden = false;
}

function showPgnTools() {
  currentAnalysisUsername = null;
  showView('analyze');
  $('#pgn-input').hidden = false;
  $('#pgn-tools').hidden = false;
  $('#pgn-input').focus();
}

function renderPlayBoard() {
  const lastMove = playGame.history({ verbose: true }).at(-1) || null;
  renderBoard('play-board', playGame, playFlipped, playSelectedSquare, playLegalSquares, lastMove);
  renderPlayMoveList();
}

function renderPlayMoveList() {
  const list = $('#play-move-list');
  const moves = playGame.history({ verbose: true });
  if (!moves.length) {
    list.innerHTML = '<div class="empty-state compact-empty"><span class="empty-glyph">♘</span><b>Make your first move.</b><small>Your opponent will respond.</small></div>';
    return;
  }
  const rows = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push(`<div class="play-move-line"><span>${Math.floor(i / 2) + 1}.</span><span>${escapeHTML(moves[i]?.san || '')}</span><span>${escapeHTML(moves[i + 1]?.san || '')}</span></div>`);
  }
  list.innerHTML = rows.join('');
}

function chooseBot(button) {
  $$('.bot-option').forEach((option) => option.classList.toggle('selected', option === button));
  selectedBot = {
    elo: Number(button.dataset.elo),
    name: button.dataset.name,
    skill: Number(button.dataset.skill),
    depth: Number(button.dataset.depth),
  };
  $('#bot-opponent-name').textContent = selectedBot.name;
  $('#bot-opponent-meta').textContent = `Training bot · ${selectedBot.elo}`;
  $('#bot-opponent-rating').textContent = String(selectedBot.elo);
}

function startBotGame() {
  playGame = new Chess();
  playEnded = false;
  playSelectedSquare = null;
  playLegalSquares = [];
  $('#bot-player-name').textContent = currentUser.name;
  $('#play-turn-label').textContent = 'Your move';
  $('#play-status').textContent = 'READY';
  renderPlayBoard();
  prepareHumanTurn();
  showToast(`New game against ${selectedBot.name} · approx. ${selectedBot.elo} Elo.`);
}

async function prepareHumanTurn() {
  if (playEnded || playGame.isGameOver() || playGame.turn() !== 'w') return;
  $('#play-turn-label').textContent = 'Preparing position…';
  try {
    const fen = playGame.fen();
    humanPreEvalPromise = getEngine().evaluate(fen, 7);
    await humanPreEvalPromise;
    $('#play-turn-label').textContent = 'Your move';
  } catch (error) {
    humanPreEvalPromise = null;
    $('#play-turn-label').textContent = 'Engine unavailable';
    showToast(error.message, 'error');
  }
}

async function handlePlaySquare(squareName) {
  if (playEnded || playGame.isGameOver() || playGame.turn() !== 'w') return;
  const piece = playGame.get(squareName);
  if (playSelectedSquare && playSelectedSquare === squareName) {
    playSelectedSquare = null;
    playLegalSquares = [];
    renderPlayBoard();
    return;
  }
  if (playSelectedSquare && piece?.color === 'w' && !playLegalSquares.includes(squareName)) {
    selectPlaySquare(squareName);
    return;
  }
  if (playSelectedSquare) {
    try {
      const preEval = await (humanPreEvalPromise || getEngine().evaluate(playGame.fen(), 7));
      const move = playGame.move({ from: playSelectedSquare, to: squareName, promotion: 'q' });
      playSelectedSquare = null;
      playLegalSquares = [];
      if (move) {
        renderPlayBoard();
        const afterEval = await getEngine().evaluate(playGame.fen(), 7);
        const lossCp = Math.max(0, preEval.scoreCp + afterEval.scoreCp);
        const brilliant = uciForMove(move) === preEval.bestmove && lossCp <= 25 && isTacticalSacrifice(move, playGame.fen());
        if (brilliant) {
          $('#play-status').textContent = 'BRILLIANT';
          cinemaAfterClose = () => { if (!finishPlayIfOver()) makeBotMove(); };
          showBrilliantMoment(move, playGame.history().length - 1);
          return;
        }
        if (finishPlayIfOver()) return;
        await makeBotMove();
      } else {
        if (piece?.color === 'w') selectPlaySquare(squareName);
        else renderPlayBoard();
      }
    } catch (error) {
      playSelectedSquare = null;
      playLegalSquares = [];
      renderPlayBoard();
      showToast(error.message || 'That move is not legal.', 'error');
    }
    return;
  }
  if (piece?.color === 'w') selectPlaySquare(squareName);
}

function selectPlaySquare(squareName) {
  playSelectedSquare = squareName;
  playLegalSquares = playGame.moves({ square: squareName, verbose: true }).map((move) => move.to);
  renderPlayBoard();
}

async function makeBotMove() {
  if (playEnded || playGame.isGameOver()) return;
  $('#play-turn-label').textContent = `${selectedBot.name} is thinking…`;
  $('#play-status').textContent = 'THINKING';
  try {
    const response = await getEngine().evaluate(playGame.fen(), selectedBot.depth, {
      mode: 'bot', skill: selectedBot.skill, elo: selectedBot.elo,
    });
    if (!response.bestmove) throw new Error('The bot did not return a move.');
    const best = response.bestmove;
    playGame.move({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best[4] || 'q' });
    renderPlayBoard();
    if (finishPlayIfOver()) return;
    $('#play-turn-label').textContent = 'Your move';
    $('#play-status').textContent = 'IN PROGRESS';
    prepareHumanTurn();
  } catch (error) {
    $('#play-turn-label').textContent = 'Bot unavailable';
    $('#play-status').textContent = 'ERROR';
    showToast(error.message || 'The training bot could not move.', 'error');
  }
}

function finishPlayIfOver() {
  if (!playGame.isGameOver()) return false;
  playEnded = true;
  let message = 'Game drawn.';
  if (playGame.isCheckmate()) message = playGame.turn() === 'w' ? `${selectedBot.name} wins by checkmate.` : 'You win by checkmate. Nice finish!';
  else if (playGame.isStalemate()) message = 'Draw by stalemate.';
  else if (playGame.isThreefoldRepetition()) message = 'Draw by repetition.';
  else if (playGame.isInsufficientMaterial()) message = 'Draw by insufficient material.';
  $('#play-turn-label').textContent = 'Game over';
  $('#play-status').textContent = 'FINISHED';
  showToast(message);
  return true;
}

function undoPlayTurn() {
  if (!playGame.history().length) return;
  playGame.undo();
  playEnded = false;
  if (playGame.turn() === 'b' && playGame.history().length) playGame.undo();
  playSelectedSquare = null;
  playLegalSquares = [];
  $('#play-turn-label').textContent = 'Your move';
  $('#play-status').textContent = 'IN PROGRESS';
  renderPlayBoard();
  prepareHumanTurn();
}

function downloadCurrentPgn() {
  if (!analysisHistory.length) return showToast('There is no game to download yet.');
  const blob = new Blob([analysisGame.pgn({ maxWidth: 88, newline: '\n' })], { type: 'application/x-chess-pgn' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'chessogram-game.pgn';
  anchor.click();
  URL.revokeObjectURL(url);
}

function bindEvents() {
  $('#welcome-guest').addEventListener('click', () => {
    sessionStorage.setItem('chessogram_guest_session', '1');
    bootApp('Guest', true);
  });
  $('#welcome-login').addEventListener('click', () => showAuth('login'));
  $('#welcome-register').addEventListener('click', () => showAuth('register'));
  $('#auth-close').addEventListener('click', closeAuth);
  $('#auth-modal').addEventListener('click', (event) => { if (event.target === $('#auth-modal')) closeAuth(); });

  $('#auth-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const usernameRaw = $('#auth-username').value.trim();
    const username = usernameRaw.toLowerCase();
    const password = $('#auth-password').value;
    const error = $('#auth-error');
    error.textContent = '';
    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(usernameRaw)) {
      error.textContent = 'Use 3–24 letters, numbers, underscores, or hyphens.';
      return;
    }
    if (password.length < 6) {
      error.textContent = 'Your password needs at least 6 characters.';
      return;
    }
    const users = safeJSON(STORAGE_USERS, {});
    const submit = $('#auth-submit');
    submit.disabled = true;
    submit.textContent = authMode === 'register' ? 'Creating…' : 'Checking…';
    try {
      if (authMode === 'register') {
        if (users[username]) throw new Error('That local username already exists on this device.');
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const hash = await derivePassword(password, salt);
        users[username] = { displayName: usernameRaw, salt: hashToBase64(salt), passwordHash: hashToBase64(hash), createdAt: Date.now() };
        localStorage.setItem(STORAGE_USERS, JSON.stringify(users));
      } else {
        const record = users[username];
        if (!record) throw new Error('No local profile with that username. Create one on this device first.');
        const hash = await derivePassword(password, base64ToBytes(record.salt));
        const expected = base64ToBytes(record.passwordHash);
        if (hash.length !== expected.length || !hash.every((value, index) => value === expected[index])) {
          throw new Error('That password does not match this local profile.');
        }
      }
      localStorage.setItem(STORAGE_SESSION, username);
      sessionStorage.removeItem('chessogram_guest_session');
      const displayName = users[username]?.displayName || usernameRaw;
      bootApp(displayName, false);
      showToast(authMode === 'register' ? 'Your local profile is ready.' : 'Welcome back.');
    } catch (err) {
      error.textContent = err.message || 'Could not complete sign-in.';
    } finally {
      submit.disabled = false;
      submit.innerHTML = authMode === 'register' ? 'Create local profile <span>→</span>' : 'Log in <span>→</span>';
    }
  });

  $$('.side-link').forEach((button) => button.addEventListener('click', () => showView(button.dataset.view)));
  $('#hero-analyze').addEventListener('click', () => showView('analyze'));
  $('#hero-play').addEventListener('click', () => showView('play'));
  $('#profile-menu').addEventListener('click', () => { $('#profile-dropdown').hidden = !$('#profile-dropdown').hidden; });
  $('#account-action').addEventListener('click', () => {
    $('#profile-dropdown').hidden = true;
    if (currentUser.guest) showAuth('register', 'app'); else logout();
  });
  $('#logout-action').addEventListener('click', logout);
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.topbar-right')) $('#profile-dropdown').hidden = true;
  });

  $('#username-form').addEventListener('submit', (event) => {
    event.preventDefault();
    searchUserGames($('#chess-username').value);
  });
  $('#manual-import-btn').addEventListener('click', showPgnTools);
  $('#load-pgn-btn').addEventListener('click', () => {
    $('#pgn-input').hidden = !$('#pgn-input').hidden;
    $('#pgn-tools').hidden = $('#pgn-input').hidden;
    if (!$('#pgn-input').hidden) $('#pgn-input').focus();
  });
  $('#choose-pgn-file').addEventListener('click', () => $('#pgn-file').click());
  $('#parse-pgn-btn').addEventListener('click', () => loadPgn($('#pgn-input').value, 'manual PGN'));
  $('#pgn-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    $('#pgn-input').value = text;
    loadPgn(text, file.name);
    event.target.value = '';
  });
  $('#run-analysis-btn').addEventListener('click', runAnalysis);
  $('#first-move').addEventListener('click', () => goToPly(0));
  $('#prev-move').addEventListener('click', () => goToPly(analysisPly - 1));
  $('#next-move').addEventListener('click', () => goToPly(analysisPly + 1));
  $('#last-move').addEventListener('click', () => goToPly(analysisHistory.length));
  $('#flip-analysis').addEventListener('click', () => flipBoard('analysis'));
  $('#download-pgn').addEventListener('click', downloadCurrentPgn);

  $('#bot-grid').addEventListener('click', (event) => {
    const button = event.target.closest('.bot-option');
    if (button) chooseBot(button);
  });
  $('#start-bot-game').addEventListener('click', startBotGame);
  $('#play-board').addEventListener('click', (event) => {
    const square = event.target.closest('[data-square]');
    if (square) handlePlaySquare(square.dataset.square);
  });
  $('#flip-play').addEventListener('click', () => flipBoard('play'));
  $('#new-game').addEventListener('click', startBotGame);
  $('#undo-play').addEventListener('click', undoPlayTurn);
  $('#resign-game').addEventListener('click', () => {
    playEnded = true;
    $('#play-turn-label').textContent = 'Game ended';
    $('#play-status').textContent = 'ENDED';
    showToast('Practice game ended. Start a new one whenever you are ready.');
  });
  $('#cinema-continue').addEventListener('click', closeBrilliant);
  $('#cinema-skip').addEventListener('click', closeBrilliant);
  $('#brilliant-modal').addEventListener('click', (event) => { if (event.target === $('#brilliant-modal')) closeBrilliant(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!$('#brilliant-modal').hidden) closeBrilliant();
      if (!$('#auth-modal').hidden) closeAuth();
    }
  });
}

function addPgnToolsMarkup() {
  const input = $('#pgn-input');
  const tools = document.createElement('div');
  tools.id = 'pgn-tools';
  tools.className = 'pgn-tools-row';
  tools.hidden = true;
  tools.innerHTML = '<button class="btn btn-outline btn-small" id="choose-pgn-file" type="button">Choose .pgn file</button><button class="btn btn-primary btn-small" id="parse-pgn-btn" type="button">Load pasted PGN <span>→</span></button>';
  input.insertAdjacentElement('afterend', tools);
}

function restoreSession() {
  const session = localStorage.getItem(STORAGE_SESSION);
  if (session) {
    const users = safeJSON(STORAGE_USERS, {});
    if (users[session]) {
      bootApp(users[session].displayName || session, false);
      return;
    }
  }
  if (sessionStorage.getItem('chessogram_guest_session')) bootApp('Guest', true);
}

renderPreviewBoard();
addPgnToolsMarkup();
bindEvents();
restoreSession();
renderAnalysisBoard();
renderPlayBoard();
