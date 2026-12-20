const ENGINE_PATH = new URL('../engine/stockfish-19-lite-single.js', import.meta.url);

export class StockfishEngine {
  constructor(onStatus = () => {}) {
    this.onStatus = onStatus;
    this.worker = null;
    this.initialized = false;
    this.initPromise = null;
    this.pendingSearch = null;
    this.readyWaiters = [];
    this.failed = null;
  }

  async init() {
    if (this.failed) throw this.failed;
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve, reject) => {
      try {
        this.onStatus('loading');
        this.worker = new Worker(ENGINE_PATH, { name: 'chessogram-stockfish' });
        const timeout = setTimeout(() => {
          const error = new Error('Stockfish did not respond. Check that the engine files are present in assets/engine.');
          this.failed = error;
          reject(error);
        }, 25000);

        this.worker.onmessage = (event) => {
          const line = String(event.data ?? '').trim();
          if (line === 'uciok') {
            this.worker.postMessage('setoption name Threads value 1');
            this.worker.postMessage('setoption name Hash value 32');
            this.worker.postMessage('isready');
          } else if (line === 'readyok') {
            if (!this.initialized) {
              clearTimeout(timeout);
              this.initialized = true;
              this.onStatus('ready');
              resolve();
            } else {
              const waiter = this.readyWaiters.shift();
              waiter?.();
            }
          } else if (line.startsWith('info ')) {
            this.#readInfo(line);
          } else if (line.startsWith('bestmove ')) {
            if (this.pendingSearch) {
              const match = line.match(/^bestmove\s+(\S+)/);
              const bestmove = match && match[1] !== '(none)' ? match[1] : null;
              const pending = this.pendingSearch;
              this.pendingSearch = null;
              clearTimeout(pending.timeout);
              pending.resolve({ scoreCp: pending.scoreCp, bestmove });
            }
          }
        };

        this.worker.onerror = (event) => {
          const error = new Error(event.message || 'The Stockfish worker could not load.');
          this.failed = error;
          this.onStatus('error');
          if (!this.initialized) reject(error);
          if (this.pendingSearch) {
            clearTimeout(this.pendingSearch.timeout);
            this.pendingSearch.reject(error);
            this.pendingSearch = null;
          }
        };

        this.worker.postMessage('uci');
      } catch (error) {
        this.failed = error;
        this.onStatus('error');
        reject(error);
      }
    });

    return this.initPromise;
  }

  #readInfo(line) {
    if (!this.pendingSearch) return;
    const cp = line.match(/\bscore cp (-?\d+)/);
    const mate = line.match(/\bscore mate (-?\d+)/);
    if (cp) this.pendingSearch.scoreCp = Number(cp[1]);
    if (mate) {
      const moves = Number(mate[1]);
      this.pendingSearch.scoreCp = Math.sign(moves || 1) * (10000 - Math.min(999, Math.abs(moves)));
    }
    const depth = line.match(/\bdepth (\d+)/);
    if (depth) {
      this.pendingSearch.depth = Number(depth[1]);
      this.pendingSearch.onProgress?.(Number(depth[1]));
    }
  }

  async sync() {
    await this.init();
    return new Promise((resolve) => {
      this.readyWaiters.push(resolve);
      this.worker.postMessage('isready');
    });
  }

  async evaluate(fen, depth = 9, options = {}) {
    await this.init();
    if (this.pendingSearch) {
      this.worker.postMessage('stop');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    if (options.mode === 'bot') {
      const skill = Math.max(0, Math.min(20, Number(options.skill ?? 5)));
      const elo = Math.max(1320, Math.min(3190, Number(options.elo ?? 1500)));
      this.worker.postMessage('setoption name UCI_LimitStrength value true');
      this.worker.postMessage(`setoption name UCI_Elo value ${elo}`);
      this.worker.postMessage(`setoption name Skill Level value ${skill}`);
    } else {
      this.worker.postMessage('setoption name UCI_LimitStrength value false');
      this.worker.postMessage('setoption name Skill Level value 20');
    }
    await this.sync();

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.pendingSearch) {
          this.pendingSearch = null;
          reject(new Error('Stockfish search timed out. Try a lower depth.'));
        }
      }, 45000);
      this.pendingSearch = {
        scoreCp: 0,
        depth: 0,
        onProgress: options.onProgress,
        timeout,
        resolve,
        reject,
      };
      this.worker.postMessage(`position fen ${fen}`);
      this.worker.postMessage(`go depth ${Math.max(1, Math.min(18, Number(depth) || 9))}`);
    });
  }

  stop() {
    if (this.worker) this.worker.postMessage('stop');
  }

  destroy() {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
    this.initialized = false;
  }
}
