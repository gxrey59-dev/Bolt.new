import { type FormEvent, useEffect, useRef, useState } from 'react';
import { oracleName, parseDirection } from './commands';
import { VoiceInput } from './VoiceInput';
import { currentGame } from './gameBridge';

const edge = import.meta.env.VITE_SUPABASE_URL + '/functions/v1/';
type ChatLine = { speaker: string; text: string };
type Room = { host: string; code: string };
type Ack = { ack: number; result: string };
type Props = { screens: Record<string, string>; home: string };
const help =
  'Try “list tabs”, “open Performance”, “show public revenue”, “play all three arenas”, “open Vault Lock”, “play B2”, “take 2 from stack A”, “hint” or “pause”. Pair ChatGPT for free-form coaching.';

async function hostCall(path: string, host = '', body = {}) {
  const response = await fetch(edge + 'oracle-workspace/' + path, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...(host ? { Authorization: 'Bearer ' + host } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(9000),
  });
  const data = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(data.error || 'Connection unavailable'), { status: response.status });
  }
  return data;
}

export function OracleDock({ screens, home }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [room, setRoom] = useState<Room | null>(null);
  const [pairing, setPairing] = useState(false);
  const [connection, setConnection] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const active = useRef<Room | null>(null);
  const question = useRef({ question: '', questionId: '' });
  const ack = useRef<Ack | null>(null);
  const generation = useRef(0);
  const add = (speaker: string, text: string) => setLines((prev) => [...prev.slice(-39), { speaker, text }]);
  const screen = () => screens[location.hash.slice(1)] ?? screens[home] ?? home;
  const board = () => screen() + (currentGame() ? ' | ' + currentGame()!.status() : '');
  const execute = async (text: string, remote = false): Promise<string> => {
    const epoch = generation.current;
    const action = parseDirection(text, screens);
    if (!action) {
      if (remote) return 'Unrecognized command. No action taken.';
      if (active.current) {
        question.current = { question: text.slice(0, 1200), questionId: crypto.randomUUID() };
        return 'Sent to the paired session. An active ChatGPT coaching conversation can read this and reply here.';
      }
      return help;
    }
    if (action.kind === 'screens') return Object.values(screens).join(', ');
    if (action.kind === 'help') return help;
    if (action.kind === 'navigate') {
      location.hash = action.screen;
      return 'Opened ' + screens[action.screen] + '. Restricted screens may require operator sign-in.';
    }
    if (action.kind === 'metrics') {
      const response = await fetch(edge + 'agent-merchant/reputation', {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw Error('Merchant metrics are unavailable.');
      const data = await response.json();
      if (
        data.asset !== 'USDC' || data.assetDecimals !== 6 || typeof data.grossUsdcAtomic !== 'string' ||
        !/^\d{1,30}$/.test(data.grossUsdcAtomic) || !Number.isSafeInteger(data.verifiedCalls)
      ) throw Error('Merchant metrics are unavailable.');
      const raw = data.grossUsdcAtomic.padStart(7, '0');
      return data.verifiedCalls + ' verified receipts · ' + raw.slice(0, -6) + '.' + raw.slice(-6) +
        ' gross Base USDC. Profit is unverified.';
    }
    if (action.kind === 'status') return board();
    if (action.kind === 'pause' && !currentGame()) return 'No game is running on this screen.';
    if (!currentGame()) {
      location.hash = 'play';
      for (let n = 0; n < 50 && !currentGame(); n++) {
        if (epoch !== generation.current || location.hash !== '#play') return 'Direction canceled.';
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    if (epoch !== generation.current) return 'Direction canceled.';
    return currentGame()?.run(action) ?? 'The strategy table is still loading. Try again.';
  };
  const live = useRef({ execute, board });
  useEffect(() => {
    live.current = { execute, board };
  });
  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, lines]);
  useEffect(() => {
    if (!room) return;
    let canceled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      if (canceled || active.current !== room) return;
      try {
        const data = await hostCall('sync', room!.host, {
          board: live.current.board().slice(0, 900),
          ...question.current,
          ...ack.current,
        });
        if (canceled || active.current !== room) return;
        setConnection('Paired');
        if (data.pending && data.step !== ack.current?.ack) {
          const answer = data.pending.reply;
          const direction = data.pending.direction;
          const outcome = direction
            ? await live.current.execute(direction, true).catch(() =>
              'Direction failed. Check the screen and retry.'
            )
            : 'Reply delivered.';
          if (canceled || active.current !== room) return;
          ack.current = { ack: data.step, result: outcome };
          if (answer) add('ChatGPT', answer);
          if (direction) add('Oracle', direction + ' → ' + outcome);
        }
      } catch (e) {
        if (canceled || active.current !== room) return;
        if (e instanceof Error && 'status' in e && e.status === 410) {
          active.current = null;
          setRoom(null);
          setConnection('Pairing expired');
          return;
        }
        setConnection('Connection interrupted · retrying');
      }
      if (!canceled) timer = setTimeout(() => void sync(), 2700);
    }
    void sync();
    return () => {
      canceled = true;
      clearTimeout(timer);
    };
  }, [room]);
  async function pair() {
    if (pairing || active.current) return;
    setPairing(true);
    const epoch = generation.current;
    try {
      const next: Room = await hostCall('pair');
      if (epoch !== generation.current) {
        void hostCall('end', next.host).catch(() => {});
        return;
      }
      ack.current = null;
      question.current = { question: '', questionId: '' };
      active.current = next;
      setRoom(next);
      setConnection('Connecting…');
    } catch (e) {
      setConnection(e instanceof Error ? e.message : 'Pairing failed.');
    } finally {
      setPairing(false);
    }
  }
  function takeControl() {
    ++generation.current;
    const old = active.current;
    active.current = null;
    setRoom(null);
    question.current = { question: '', questionId: '' };
    ack.current = null;
    if (old) void hostCall('end', old.host).catch(() => {});
    currentGame()?.run({ kind: 'pause' });
    setConnection('');
    add('Oracle', 'You have control. Remote directions are disconnected and autoplay is paused.');
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    add('You', text);
    if (/^(take control|take over|give me control|my turn)[.!]?$/i.test(text)) {
      takeControl();
      return;
    }
    ++generation.current;
    try {
      add('Oracle', await execute(text));
    } catch (e) {
      add('Oracle', e instanceof Error ? e.message : 'Direction failed.');
    }
  }
  const prompt = room
    ? 'Connect to my Bolt board using pairing code ' + room.code +
      '. Read my workspace and latest question. Coach me as ' + oracleName +
      '. Use direct_workspace for replies and supported directions, then verify the result. When I ask you to listen, use wait_for_direction while this chat is active.'
    : '';
  return (
    <aside
      aria-label='Oracle assistant'
      className='fixed bottom-3 right-3 z-[60] max-w-[calc(100vw-1.5rem)] text-zinc-100'
    >
      {open && (
        <section className='mb-2 flex max-h-[74dvh] w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-3 overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 p-4 shadow-2xl'>
          <header className='flex items-start justify-between gap-3'>
            <div>
              <h2 className='font-semibold'>{oracleName}</h2>
              <p className='text-xs text-zinc-400'>{connection || 'Local controls'}</p>
            </div>
            <button
              onClick={takeControl}
              className='rounded-lg border border-pink-700 px-2 py-1 text-sm text-pink-200'
            >
              Take control
            </button>
          </header>
          <div
            ref={log}
            role='log'
            aria-label='Oracle conversation'
            aria-live='polite'
            className='min-h-12 space-y-2 overflow-y-auto text-sm'
          >
            {!lines.length && (
              <p className='text-zinc-300'>
                Give me a direction. Try “open Revenue” or “play all three arenas”.
              </p>
            )}
            {lines.map((line, i) => (
              <p key={i}>
                <strong className='text-pink-300'>{line.speaker}</strong> {line.text}
              </p>
            ))}
          </div>
          <form onSubmit={submit} className='flex gap-2'>
            <input
              aria-label='Your direction'
              value={draft}
              maxLength={1200}
              onChange={(e) => setDraft(e.target.value)}
              placeholder='Give Oracle a direction…'
              className='min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-base'
            />
            <button
              disabled={!draft.trim()}
              className='rounded-lg bg-pink-300 px-3 font-semibold text-black disabled:opacity-50'
            >
              Send
            </button>
          </form>
          <VoiceInput
            onText={setDraft}
            onError={() =>
              add('Oracle', 'Dictation unavailable. Type your direction or use your keyboard microphone.')}
          />
          {!room
            ? (
              <button
                disabled={pairing}
                onClick={() => void pair()}
                className='self-start text-sm text-cyan-300 underline'
              >
                {pairing ? 'Pairing…' : 'Pair with my ChatGPT'}
              </button>
            )
            : (
              <details className='text-sm' open>
                <summary>ChatGPT pairing · 30 minutes</summary>
                <p className='my-2 text-zinc-300'>
                  Share this code only in your Oracle chat. It grants control of navigation and practice play
                  in this open tab. Free-form questions and replies are shared with that session.
                </p>
                <code className='break-all select-all'>{room.code}</code>
                <div className='mt-2 flex gap-3'>
                  <button
                    className='underline'
                    onClick={() =>
                      void navigator.clipboard.writeText(prompt).then(() =>
                        add('Oracle', 'Pairing prompt copied. Paste it into your Oracle plugin chat.')
                      ).catch(() =>
                        add('Oracle', 'Copy the visible code and paste it into your Oracle plugin chat.')
                      )}
                  >
                    Copy pairing prompt
                  </button>
                  <a
                    className='text-cyan-300 underline'
                    href={ORACLE_PLUGIN_URL}
                    target='_blank'
                    rel='noreferrer'
                  >
                    Open Oracle in ChatGPT
                  </a>
                </div>
              </details>
            )}
        </section>
      )}
      <button
        aria-label={open ? 'Hide Oracle' : 'Open Oracle'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className='ml-auto block rounded-full border border-pink-300/60 bg-zinc-950 px-4 py-2 font-semibold text-pink-200 shadow-lg'
      >
        {open ? 'Hide Oracle' : 'Oracle'}
      </button>
    </aside>
  );
}
const ORACLE_PLUGIN_URL = 'https://chatgpt.com/plugins/plugin_asdk_app_6b10a3d0ec9c81918c7e43eb7ddaafed';
