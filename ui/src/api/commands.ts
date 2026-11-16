// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Sending a command: POST do/{command} with the server's boot, this
// screen's session, its socket's epoch, the stamp read at the press
// (decision F3b.10 in docs/architecture.md), a seq and an id, and one of
// four outcomes:
//
//   done        the server did it; reply.v is the state version holding
//               its effect (the change is pending until the store has it)
//   refused     the server did nothing, and says why in its own words
//   unconfirmed no answer within 5 s, or none that can be read: it may or
//               may not have happened. The screen says "We couldn't confirm
//               it went on. Checking…" and then shows what the state says.
//   restarted   Glowstack restarted before it answered, or since the id
//               was first sent: nothing more will come of it. The screen
//               shows what is on now, with no "Try again"; a new press is a
//               new command (the build's decisions, section 11).
//
// "Never late" is the hub's promise, not this module's: the hub changes the
// house only if, on its own clock at the moment of the change, the press is
// inside its deadline (decision F5a.13). It is not a promise about when a
// frame reaches a controller. A command with no session (a script) has
// only a deadline from its arrival.
//
// Nothing here sends a command again by itself. "Try again" is the
// person's: the screen calls send again with the same id (sent.id), which
// a command that did take effect answers with its first reply. An id is
// never sent again after a restart. With no stamp (the screen is Checking
// or Lost) nothing is sent at all: the control should have been disabled.
//
// The seq goes up across reloads of the tab: it is kept with the session
// (sessionStorage), since the server orders a resumed session's values by
// it and refuses an id older than its records.

import { noteCommand } from '../kit/adjustment.ts';
import type { CalAim, CalAt, CalConfirm, CalNudge, CalOut, CalPass, CalPhoto, CalRestore, CalSet, CalSide, CalStart, CommandReply, ConflictSettle, ControllerMarkOff, DimmerRaise, DimmerSet, ErrorReply, Freshness, LookChange, LookID, LooksDuplicate, LooksFavorite, LooksRename, LooksSave, LookTakeOff, PlaceAlso, PlaceGroupSet, PlaceMove, PlaceRename, PlaceUngroup, QuickLight, Redo, Rehearse, ScheduleLocate, ScheduleRemove, ScheduleSave, ScheduleSwitch, ShowActAdd, ShowActChange, ShowCueAdd, ShowCueChange, ShowCueMove, ShowDiscard, ShowPart, ShowPutOn, ShowRedo, ShowSave, ShowSet, ShowUndo, TravelDiscard, TravelDraft, TravelDuplicate, TravelID, TravelMove, TravelRename, TravelSave, TryOnBar, TryOnChange, TryOnItem, TryOnLookSet, TryOnPutOn, Undo } from './types.gen.ts';
import { apiURL } from './base.ts';

/**
 * How long a command has to answer before it is "unconfirmed": the
 * server's commandMaxAge (4 s after the pong a command's stamp names,
 * internal/uiapi/sessions.go) and 1 s more, so past CONFIRM_MS after its
 * press a command can no longer be admitted (app/lock.ts relies on it).
 */
export const CONFIRM_MS = 5000;

/** Where the tab keeps its last seq. */
export const SEQ_KEY = 'glowstack.seq';

/** Each command's own fields. */
export interface CommandArgs {
  'look.change': LookChange;
  'look.take_off': LookTakeOff;
  quick_light: QuickLight;
  'dimmer.set': DimmerSet;
  'dimmer.raise': DimmerRaise;
  /** step: the reply's undo_step the screen showed at the press (decision 19). */
  undo: Undo;
  /** step: the reply's redo_step the screen showed at the press (decision 33). */
  redo: Redo;
  'conflict.settle': ConflictSettle;
  'tryon.start': TryOnLookSet;
  'tryon.add': TryOnLookSet;
  'tryon.change': TryOnChange;
  'tryon.drop': TryOnItem;
  'tryon.clear': Record<string, never>;
  'tryon.put_on': TryOnPutOn;
  'tryon.bar': TryOnBar;
  'looks.save': LooksSave;
  'looks.rename': LooksRename;
  'looks.duplicate': LooksDuplicate;
  'looks.delete': LookID;
  'looks.favorite': LooksFavorite;
  'looks.restore': LookID;
  'travel.save': TravelSave;
  'travel.rename': TravelRename;
  'travel.delete': TravelID;
  'travel.restore': TravelID;
  'travel.duplicate': TravelDuplicate;
  'travel.move': TravelMove;
  'travel.draft': TravelDraft;
  'travel.discard': TravelDiscard;
  /** A note for Glowstack that a controller is expected to be off: it switches nothing and sends nothing (E5.5). */
  'controller.mark_off': ControllerMarkOff;
  /** The places overlay (E7, W6a): a name, an order, a group. They change no light. */
  'place.rename': PlaceRename;
  'place.also': PlaceAlso;
  'place.move': PlaceMove;
  'place.group': PlaceGroupSet;
  'place.ungroup': PlaceUngroup;
  /** The schedule (E8, W7): a timed look saved, switched, removed; where the house is. None changes what is on now. */
  'schedule.save': ScheduleSave;
  'schedule.switch': ScheduleSwitch;
  'schedule.remove': ScheduleRemove;
  'schedule.locate': ScheduleLocate;
  // The show editor (WP20, decision 32): this session's changes to shows, its one undo list, the library's save,
  // its rehearsal slot, none of which reaches the house, and show.put_on, which does (decision 19).
  'show.set': ShowSet;
  'show.cue.add': ShowCueAdd;
  'show.cue.change': ShowCueChange;
  'show.cue.move': ShowCueMove;
  'show.cue.remove': ShowPart;
  'show.act.add': ShowActAdd;
  'show.act.change': ShowActChange;
  'show.act.remove': ShowPart;
  'show.undo': ShowUndo;
  'show.redo': ShowRedo;
  'show.discard': ShowDiscard;
  'show.save': ShowSave;
  'show.put_on': ShowPutOn;
  rehearse: Rehearse;
  /** Calibration (E6, WP17): the one session every screen shares. cal.start is the one command that lights anything. */
  'cal.aim': CalAim;
  'cal.start': CalStart;
  'cal.stop': CalAt;
  'cal.keep': CalAt;
  'cal.nudge': CalNudge;
  'cal.set': CalSet;
  'cal.side': CalSide;
  'cal.confirm': CalConfirm;
  'cal.skip': CalAt;
  'cal.out': CalOut;
  'cal.dark': CalAt;
  'cal.restore': CalRestore;
  'cal.pass': CalPass;
  'cal.back': CalAt;
  'cal.undo': CalAt;
  'cal.photo': CalPhoto;
}

export type Outcome =
  | { kind: 'done'; reply: CommandReply }
  | { kind: 'refused'; code: string; text: string; fix?: string }
  // pressed: when the command was pressed (its stamp read), on the page's
  // monotonic clock (CommandsOptions.now). It may still be admitted until
  // CONFIRM_MS after that (app/lock.ts holds an end that long).
  | { kind: 'unconfirmed'; pressed?: number }
  | { kind: 'restarted' };

/** The refusal for a press made while the link is not live: nothing was sent. */
export const NOT_SENT: Outcome = {
  kind: 'refused', code: 'not_live',
  text: "Glowstack isn't answering this screen right now, so nothing was sent.",
  fix: 'Wait for the connection, then try again.',
};

export interface SendOptions {
  /** The id: give the first send's again for "Try again"; a new one otherwise. */
  id?: string;
  /** The undo step: a drag's commands share one. */
  group?: string;
  /** The person's yes to a command that asked first ("needs_confirm"). */
  confirm?: boolean;
}

export interface Sent {
  id: string;
  outcome: Promise<Outcome>;
}

/**
 * A press: stamped when made, sent by fire (once). still, when given, is asked at the moment before posting a press
 * that waited for the link's evidence (Connection.stampAfter, WP21): false, and nothing is posted (WITHDRAWN). A
 * gesture's step is withdrawn so when its gesture is over or its screen gone while it waited (newest, sender.ts; WP21
 * review 1, M2); an end, and a completed press, are never given one: they go, or are refused and said.
 */
export interface Pressed {
  id: string;
  fire(still?: () => boolean): Sent;
}

/** A press that waited for the link and whose look went meanwhile (subjectGone): nothing was sent, and it is said. */
export const LOOK_GONE_NOT_SENT: Outcome = {
  kind: 'refused', code: 'gone',
  text: 'That look is no longer on, so nothing was sent.',
};

/** A press on a try-on that waited for the link and whose try-on went meanwhile (subjectGone). */
export const TRYON_GONE_NOT_SENT: Outcome = {
  kind: 'refused', code: 'gone',
  text: 'That try-on was discarded, so nothing was sent.',
};

/** The commands that act on the try-on the screen has (not those that begin one). */
const ON_TRYON: readonly string[] = ['tryon.change', 'tryon.drop', 'tryon.put_on'];

/**
 * subjectGone is, for a press that waited for the link's evidence (WP21 review 1), its refusal when what it acts on is
 * gone from the state the screen has now: a look's command (look.*) whose look is no longer on the house (taken off,
 * by this screen or another), or a press on the try-on (its change, a look dropped from it, Put on) whose try-on was
 * discarded or put on meanwhile. Null otherwise, and for every other command: the server judges those as it judges any.
 * Read at the moment before posting, never at the press.
 */
export function subjectGone(name: string, args: unknown, topics: { house?: { looks?: readonly { id: string }[] | null } | null; mine?: { tryon?: { looks?: readonly unknown[] | null } | null } | null }): Outcome | null {
  const a = args as { look?: unknown } | null;
  if (name.startsWith('look.') && typeof a?.look === 'string' && topics.house) {
    return (topics.house.looks ?? []).some((l) => l.id === a.look) ? null : LOOK_GONE_NOT_SENT;
  }
  if (ON_TRYON.includes(name) && topics.mine !== undefined) {
    return (topics.mine?.tryon?.looks ?? []).length > 0 ? null : TRYON_GONE_NOT_SENT;
  }
  return null;
}

/** The outcome of a step withdrawn before it was posted (Pressed.fire's still): nothing was sent, and it is not said. */
export const WITHDRAWN: Outcome = {
  kind: 'refused', code: 'withdrawn',
  text: 'Nothing was sent: the change was let go before the link answered.',
};

// The answers of presses, by id, for one who did not fire them (kit/setting.ts, S50): a completed change shows its
// value until its own command is answered. Whoever makes a press through a sender (a queue that fires it later, a
// wrapper that keeps its id) does not hand its Pressed back; so a caller collects the ids pressed while it sends, and
// asks for the answer of one. Nothing here sends anything, or fires a press early.

/** The ids pressed while collectPresses' fn runs, or null when no one is collecting. */
let collecting: string[] | null = null;
/** The outcome of each press fired and not yet answered, and who waits for one not yet fired. */
const firedOutcomes = new Map<string, Promise<Outcome>>();
const waitingFor = new Map<string, Set<(out: Promise<Outcome>) => void>>();

/** collectPresses runs fn and gives the ids of the presses it made, in order. */
export function collectPresses(fn: () => void): string[] {
  const was = collecting;
  const ids: string[] = [];
  collecting = ids;
  try {
    fn();
  } finally {
    collecting = was;
  }
  return ids;
}

/**
 * answerOf is the outcome of the press with this id once it is fired (at once, if it has been), and a way to stop
 * waiting: a press replaced in its queue before it fired never fires, and whoever waits for it lets go (cancel).
 */
export function answerOf(id: string): { outcome: Promise<Outcome>; cancel: () => void } {
  const fired = firedOutcomes.get(id);
  if (fired) return { outcome: fired, cancel: () => {} };
  let mine: ((out: Promise<Outcome>) => void) | null = null;
  const outcome = new Promise<Outcome>((resolve) => {
    mine = (out) => resolve(out);
  });
  const set = waitingFor.get(id) ?? new Set();
  set.add(mine!);
  waitingFor.set(id, set);
  return {
    outcome,
    cancel: () => {
      set.delete(mine!);
      if (set.size === 0 && waitingFor.get(id) === set) waitingFor.delete(id);
    },
  };
}

/** pressedNow tells the collector of a press made. */
function pressedNow(id: string): void {
  collecting?.push(id);
}

/** firedNow records a press fired, for answerOf, until it is answered. */
function firedNow(id: string, outcome: Promise<Outcome>): void {
  firedOutcomes.set(id, outcome);
  void outcome.then(() => firedOutcomes.delete(id));
  const set = waitingFor.get(id);
  waitingFor.delete(id);
  for (const fn of set ?? []) fn(outcome);
}

/** What a screen open across a restart was left with, to say (WORDS.restarted…). */
export interface Restart {
  /** It had a step to undo: "Undo can't take back changes made before that." */
  hadUndo: boolean;
  /** A command had no answer: "Glowstack restarted before it answered." */
  hadPending: boolean;
}

export interface CommandsOptions {
  base: string;
  /** The stamp at the press: Connection.stamp(). */
  stamp(): Freshness | null;
  /**
   * The stamp for a press stamp() had none for, while the screen was not Lost: Connection.stampAfter (WP21). A press
   * made on a page too busy to read the link (its gate still drawn open) is stamped when the link next answers, and
   * sent then; one that gets null is not sent (NOT_SENT). Without it such a press is not sent.
   */
  stampAfter?(): Promise<Freshness | null>;
  /**
   * gone is asked at the moment before posting a press that waited for the link (stampAfter): a refusal when what it
   * acts on has gone meanwhile (subjectGone, with the screen's topics then), and nothing is sent; null to send it.
   */
  gone?(name: string, args: unknown): Outcome | null;
  /** This screen's session, its socket's epoch and the server's boot, now. */
  session(): { session: string; epoch: number; boot: string };
  /** sessionStorage, or null where there is none. */
  storage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } | null;
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  /** A new id; random by default. */
  newID?: () => string;
  /** The page's monotonic clock (performance.now()): an unconfirmed outcome says when it was pressed on it. */
  now?: () => number;
}

export interface Commands {
  /**
   * floor raises the seq counter to at least n, the session's floor from a
   * socket's first message (StateMessage.seq); it never lowers it. The
   * socket calls it before that message enables any command (socket.ts).
   */
  floor(n: number): void;
  /** send presses and sends at once. */
  send<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Sent;
  /**
   * press reads the stamp now, at the press, and sends when fired: for a
   * value held back while another is in flight (newest). The hub judges
   * it by when it was pressed, so one fired late is refused, not done late.
   */
  press<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Pressed;
  /**
   * booted tells the module the server's boot, from each state message.
   * When it changes, every command without an answer ends as restarted,
   * no id from before is sent again, and the return says what the screen
   * was left with; null when the boot did not change.
   */
  booted(boot: string): Restart | null;
}

/** randomID is 16 random bytes as hex: crypto.randomUUID needs a secure page, which a home network's http is not. */
export function randomID(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function createCommands(o: CommandsOptions): Commands {
  const doFetch = o.fetch ?? ((url, init) => fetch(url, init));
  const later = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.clearTimeout ?? ((h: unknown) => clearTimeout(h as number));
  const newID = o.newID ?? randomID;
  const now = o.now ?? (() => performance.now());
  let seq = 0;
  try {
    seq = Number(o.storage?.getItem(SEQ_KEY)) || 0;
  } catch {
    // no storage: the session isn't kept across a reload either
  }
  let boot: string | null = null; // the boot the module has seen
  const sentIDs = new Set<string>(); // ids sent under the current boot
  const dead = new Set<string>(); // ids sent under an earlier boot: never again
  const unanswered = new Map<string, (out: Outcome) => void>(); // settle, by id
  let hadUndo = false;

  // floor raises the counter to the session's floor (the highest seq its
  // commands have brought, StateMessage.seq): it only rises, so a counter
  // copied with a tab, lower than the session's, never stamps below it.
  const floor = (n: number) => {
    if (!(n > seq)) return;
    seq = n;
    try {
      o.storage?.setItem(SEQ_KEY, String(seq));
    } catch {
      // as above
    }
  };

  const nextSeq = () => {
    seq += 1;
    try {
      o.storage?.setItem(SEQ_KEY, String(seq));
    } catch {
      // as above
    }
    return seq;
  };

  const post = (name: string, id: string, body: string, pressed: number): Promise<Outcome> => {
    const abort = new AbortController();
    return new Promise<Outcome>((resolve) => {
      let settled = false;
      const settle = (out: Outcome) => {
        if (settled) return;
        settled = true;
        cancel(timer);
        if (out.kind === 'unconfirmed') {
          // Its answer may yet be learned from a restart: still unanswered.
        } else {
          unanswered.delete(id);
        }
        if (out.kind === 'done') hadUndo = out.reply.undo !== null;
        resolve(out);
      };
      unanswered.set(id, settle);
      const timer = later(() => {
        // No answer in time: it may still arrive and be refused, or may
        // have been done. Either way the state will say; nothing is sent
        // again.
        abort.abort();
        settle({ kind: 'unconfirmed', pressed });
      }, CONFIRM_MS);
      doFetch(apiURL(o.base, 'do/' + name), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: abort.signal,
      }).then(async (res) => {
        const data = (await res.json()) as Partial<CommandReply & ErrorReply>;
        if (res.ok && typeof data.v === 'number') {
          settle({ kind: 'done', reply: data as CommandReply });
        } else if (!res.ok && res.status < 500 && data.error && typeof data.error.text === 'string') {
          const e = data.error;
          if (e.code === 'restarted') settle({ kind: 'restarted' });
          else settle({ kind: 'refused', code: e.code, text: e.text, ...(e.fix ? { fix: e.fix } : {}) });
        } else {
          settle({ kind: 'unconfirmed', pressed }); // an answer that says nothing for sure
        }
      }).catch(() => settle({ kind: 'unconfirmed', pressed }));
    });
  };

  const press = <N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts: SendOptions = {}): Pressed => {
    // An id carries its seq ("<seq>-…"): a new press takes the next seq,
    // and "Try again" sends the id with the seq it was made with, so the
    // server can always tell how old it is (decisions, section 11).
    const again = opts.id !== undefined ? seqOf(opts.id) : 0;
    const seqNow = again || nextSeq();
    const id = opts.id !== undefined && again ? opts.id : `${seqNow}-${newID()}`;
    const fresh = o.stamp();
    const pressed = now(); // with the stamp: the server admits it until commandMaxAge after the pong it names, which came before this
    const at = o.session();
    if (boot === null && at.boot) boot = at.boot;
    let sent: Sent | null = null;
    // An id sent before a restart is never sent again.
    pressedNow(id);
    // Any command this screen sends that does not carry an open adjustment's identity ends it (decision 36): another
    // control's, an undo, a redo. Told at the press, never of what it did.
    noteCommand(opts.group);
    if (dead.has(id) || (boot !== null && at.boot !== boot)) {
      return {
        id,
        fire: () => {
          if (!sent) firedNow(id, (sent = { id, outcome: Promise.resolve<Outcome>({ kind: 'restarted' }) }).outcome);
          return sent;
        },
      };
    }
    const bodyOf = (f: Freshness) => JSON.stringify({
      ...args, boot: at.boot, session: at.session, epoch: at.epoch, fresh: f, seq: seqNow, id,
      ...(opts.group ? { group: opts.group } : {}),
      ...(opts.confirm ? { confirm: true } : {}),
    });
    const body = fresh && bodyOf(fresh);
    // No evidence at the press, and the screen not Lost (WP21): stamped when the link next answers, and sent then,
    // under the session it was pressed in; a restart or a new socket meanwhile ends it as any would.
    const awaited = !fresh && o.stampAfter ? o.stampAfter() : null;
    return {
      id,
      fire(still) {
        // Pressed before a restart and fired after (a drag's held value):
        // nothing more comes of it.
        if (sent) return sent;
        if (dead.has(id) || (boot !== null && at.boot !== boot)) {
          sent = { id, outcome: Promise.resolve<Outcome>({ kind: 'restarted' }) };
        } else {
          if (body || awaited) sentIDs.add(id);
          sent = {
            id,
            outcome: body ? post(name, id, body, pressed)
              : awaited ? awaited.then((f) => {
                const now2 = o.session();
                if (dead.has(id) || (boot !== null && now2.boot !== boot)) return { kind: 'restarted' } as Outcome;
                if (!f || now2.session !== at.session || now2.epoch !== at.epoch) return NOT_SENT;
                // Still wanted, asked now, before anything is posted: a step whose gesture ended or whose screen
                // went while it waited is withdrawn (WP21 review 1, M2).
                if (still && !still()) return WITHDRAWN;
                // What it acts on, asked now: a look taken off or a try-on discarded while it waited (WP21 review 1).
                const left = o.gone?.(name, args);
                if (left) return left;
                return post(name, id, bodyOf(f), now());
              })
              : Promise.resolve(NOT_SENT),
          };
        }
        firedNow(id, sent.outcome);
        return sent;
      },
    };
  };

  return {
    floor,
    press,
    send: (name, args, opts) => press(name, args, opts).fire(),
    booted(next) {
      if (boot === null || next === boot) {
        boot = next;
        return null;
      }
      boot = next;
      for (const id of sentIDs) dead.add(id);
      sentIDs.clear();
      const left: Restart = { hadUndo, hadPending: unanswered.size > 0 };
      for (const settle of [...unanswered.values()]) settle({ kind: 'restarted' });
      unanswered.clear();
      hadUndo = false;
      return left;
    },
  };
}

/** seqOf is the seq an id made here begins with, or 0. */
export function seqOf(id: string): number {
  const m = /^(\d+)-/.exec(id);
  return m ? Number(m[1]) : 0;
}

/** applied reports whether a store at version v holds a done command's effect (plan 3.2, "Pending"). */
export function applied(v: number, reply: CommandReply): boolean {
  return v >= reply.v;
}

/** Newest is newest()'s sender: a value, with whether it ends its gesture, and the way to retire what waits. */
export interface Newest<T> {
  (value: T, end?: boolean): void;
  /**
   * retire drops a waiting value that is a step of a gesture now abandoned
   * (cancelled, left, the link lost): it is never sent. An end that a later
   * step pushed back waits again in its place, since the person let go of
   * it. Nothing in flight is touched: a command the server has is not undone.
   */
  retire(): void;
  /**
   * ended marks the waiting value, when it is a step, as its gesture's end:
   * the person let go at the value already handed on (WP6 review 2, M2). It
   * is not sent twice; as an end, it survives retire. With nothing waiting
   * (the value in flight, or sent) there is nothing to mark.
   */
  ended(): void;
  /** Nothing in flight and nothing waiting. */
  idle(): boolean;
}

/**
 * newest keeps at most one command in flight for one value (a dimmer, a
 * look's brightness) while it is dragged (plan 3.2, "Order"). Each value is
 * pressed when set, so it carries the stamp of its own moment; it is sent
 * at once if nothing is in flight, and otherwise only the newest press
 * waits, sent when the reply to the one in flight comes back, whatever it
 * was. Presses in between are dropped, never queued, and nothing is sent
 * twice. A step waiting can be retired (Newest.retire); the newest end not
 * yet sent is kept behind the steps after it until they are sent or
 * retired (WP5 review 4, M1).
 */
export function newest<T>(press: (value: T) => Pressed, onOutcome?: (value: T, out: Outcome) => void, alive?: (value: T) => boolean, onWithdrawn?: (value: T) => void): Newest<T> {
  type Entry = { value: T; pressed: Pressed; end: boolean };
  let busy = false;
  // The entry fired and not yet answered: a step there may still be waiting for the link's evidence, unposted.
  let flying: Entry | null = null;
  let waiting: Entry | null = null;
  // The newest end not yet sent, when a step waits in front of it.
  let behind: Entry | null = null;
  const go = (e: Entry) => {
    busy = true;
    flying = e;
    // A step fired while the link's evidence was old waits for it inside fire (WP21), unposted: asked again just before
    // it is posted, it goes only if it has been made the end or its gesture still lives (WP21 review 1, M2). An end
    // always goes.
    const still = alive ? () => e.end || alive(e.value) : undefined;
    void e.pressed.fire(still).outcome.then((out) => {
      busy = false;
      flying = null;
      let next = waiting;
      const after = behind;
      waiting = null;
      behind = null;
      // A step whose gesture is no longer live (its press ended, its permit void) is not sent; an end
      // pushed back behind it goes in its place (sender.ts, decision 29).
      if (next && !next.end && alive && !alive(next.value)) next = after;
      if (next) go(next);
      // Told after the next is sent, so idle() says whether anything is still to come. A step withdrawn unposted is
      // not an outcome to say (its gesture is over): onWithdrawn is told instead.
      if (out === WITHDRAWN) onWithdrawn?.(e.value);
      else onOutcome?.(e.value, out);
    });
  };
  const send = ((value: T, end = false) => {
    const e = { value, pressed: press(value), end };
    if (!busy) return go(e);
    if (end) behind = null;
    else if (waiting?.end) behind = waiting;
    waiting = e;
  }) as Newest<T>;
  send.retire = () => {
    if (!waiting || waiting.end) return;
    waiting = behind;
    behind = null;
  };
  send.idle = () => !busy && !waiting;
  send.ended = () => {
    // Nothing waiting: the value let go of is the one fired, which may still wait for the link's evidence, unposted;
    // marked the end, it goes whatever becomes of its gesture (WP21 review 1, M2).
    if (!waiting && flying && !flying.end) {
      flying.end = true;
      return;
    }
    if (!waiting || waiting.end) return;
    // The newest end, as a later end does: an older end pushed back behind it is superseded.
    waiting = { ...waiting, end: true };
    behind = null;
  };
  return send;
}
