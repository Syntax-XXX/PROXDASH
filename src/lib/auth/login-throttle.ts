/**
 * Slows down password guessing without ever locking an account.
 *
 * - Per address: after a few failures every further attempt has to wait for a
 *   slot, and the gap between slots grows up to MAX_DELAY_MS.
 * - Global: many failures from any number of addresses add a short, capped
 *   delay to every attempt.
 * - An attempt is refused (429) only when its own address already has too many
 *   attempts waiting. No rule looks at the account name, so nobody can keep the
 *   administrator out by guessing wrong passwords for that account.
 *
 * State is in memory: it belongs to one process and starts empty on a restart.
 */

const FREE_FAILURES = 5;
const MAX_DELAY_MS = 10_000;
const MAX_WAIT_MS = 15_000;
const MAX_PENDING_PER_ADDRESS = 5;
const FORGET_AFTER_MS = 15 * 60_000;
const MAX_ADDRESSES = 10_000;

const GLOBAL_FREE_FAILURES = 30;
const GLOBAL_HALF_LIFE_MS = 60_000;
const GLOBAL_MAX_DELAY_MS = 3_000;

interface AddressState {
  failures: number;
  lastFailureAt: number;
  nextSlotAt: number;
  pending: number;
}

export type LoginPermit =
  | { ok: true; failures: number; done: (succeeded: boolean) => void }
  | { ok: false; retryAfterSeconds: number };

export class LoginThrottle {
  private readonly addresses = new Map<string, AddressState>();
  private globalScore = 0;
  private globalAt = 0;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /** Wait for this address's turn. Call `done` once the password was checked. */
  async acquire(address: string): Promise<LoginPermit> {
    const now = this.now();
    const state = this.stateFor(address, now);
    const slot = Math.max(now, state.nextSlotAt);
    const wait = slot - now;
    if (state.pending >= MAX_PENDING_PER_ADDRESS || wait > MAX_WAIT_MS) {
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
    }
    state.pending += 1;
    state.nextSlotAt = slot + this.addressDelay(state.failures);

    const total = Math.max(wait, this.globalDelay(now));
    if (total > 0) await this.sleep(total);

    let finished = false;
    return {
      ok: true,
      failures: state.failures,
      done: (succeeded) => {
        if (finished) return;
        finished = true;
        state.pending -= 1;
        // A success does not clear the record: otherwise someone with any valid
        // account could reset the delay between guesses for another one.
        if (!succeeded) this.recordFailure(state);
      },
    };
  }

  private recordFailure(state: AddressState): void {
    const now = this.now();
    state.failures += 1;
    state.lastFailureAt = now;
    state.nextSlotAt = Math.max(state.nextSlotAt, now + this.addressDelay(state.failures));
    this.globalScore = this.decayedScore(now) + 1;
    this.globalAt = now;
  }

  private addressDelay(failures: number): number {
    if (failures < FREE_FAILURES) return 0;
    return Math.min(1000 * 2 ** (failures - FREE_FAILURES), MAX_DELAY_MS);
  }

  private decayedScore(now: number): number {
    return this.globalScore * 0.5 ** ((now - this.globalAt) / GLOBAL_HALF_LIFE_MS);
  }

  private globalDelay(now: number): number {
    const excess = this.decayedScore(now) - GLOBAL_FREE_FAILURES;
    return excess <= 0 ? 0 : Math.min(excess * 100, GLOBAL_MAX_DELAY_MS);
  }

  private stateFor(address: string, now: number): AddressState {
    let state = this.addresses.get(address);
    if (state && state.pending === 0 && now - state.lastFailureAt > FORGET_AFTER_MS) {
      state = undefined;
    }
    state ??= { failures: 0, lastFailureAt: 0, nextSlotAt: 0, pending: 0 };
    // Re-inserting keeps the map ordered by last use, so the oldest goes first.
    this.addresses.delete(address);
    this.addresses.set(address, state);
    if (this.addresses.size > MAX_ADDRESSES) {
      const oldest = this.addresses.keys().next().value;
      if (oldest !== undefined) this.addresses.delete(oldest);
    }
    return state;
  }
}

declare global {
  var __infraLoginThrottle: LoginThrottle | undefined;
}

export function loginThrottle(): LoginThrottle {
  return (globalThis.__infraLoginThrottle ??= new LoginThrottle());
}
