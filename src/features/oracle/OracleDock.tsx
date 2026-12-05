import { MessageCircle, X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { isPairRequest, isTakeControl, oracleName, parseDirection } from './commands';
import { VoiceInput } from './VoiceInput';
import { currentGame, waitForGame } from './gameBridge';
import './oracle.css';

const edge = import.meta.env.VITE_SUPABASE_URL + '/functions/v1/';
const hostedBolt = 'https://wu-tang-financial-we-ktxe.bolt.host';
function pairingServerHost(): string {
  try { return new URL(edge).host; } catch { return 'Unavailable'; }
}
type ChatLine = { speaker: string; text: string };
type Room = { host: string; code: string };
type Ack = { ack: number; result: string };
type Props = {
  screens: Record<string, string>;
  listedScreens?: readonly string[];
  home: string;
  getScreen?: () => string;
  onNavigate?: (screen: string) => void;
};
const help =
  'Try “list tabs”, “open X-Men powers”, “open Danny Phantom”, “open sacred geometry”, “open Maxwell’s Gate”, “open Daemon Capital”, “open Mr. Glass”, “open Performance”, “show public revenue”, “God mode”, “play all three arenas”, “open Vault Lock”, “play B2”, “take 2 from stack A”, “hint” or “pause”. To connect ChatGPT, type “pair” or tap “Pair with my ChatGPT”.';

async function hostCall(path: string, host = '', body = {}) {
  const response = await fetch(edge + 'oracle-workspace/' + path, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...(host ? { Authorization: 'Bearer ' + host } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(9000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data !== 'object') {
    const message = typeof data?.error === 'string' ? data.error : 'Oracle connection unavailable. Try again.';
    throw Object.assign(new Error(message), { status: response.status });
  }
  return data;
}

export function OracleDock({ screens, listedScreens, home, getScreen, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [room, setRoom] = useState<Room | null>(null);
  const [pairing, setPairing] = useState(false);
  const [connection, setConnection] = useState('');
  const [pairingUnreachable, setPairingUnreachable] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const pairingPrompt = useRef<HTMLTextAreaElement>(null);
  const active = useRef<Room | null>(null);
  const questions = useRef<Array<{ question: string; questionId: string }>>([]);
  const wake = useRef<() => void>(() => {});
  const ack = useRef<Ack | null>(null);
  const generation = useRef(0);
  const add = (speaker: string, text: string) => setLines((prev) => [...prev.slice(-39), { speaker, text }]);
  const screenId = () => getScreen?.() ?? location.hash.slice(1);
  function navigate(id:string) {
    if(onNavigate) onNavigate(id);
    else if(location.hash === '#' + id) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else location.hash = id;
  }
  const screen = () => screens[screenId()] ?? screens[home] ?? home;
  const onGameScreen = () => screenId() === 'play' || screenId() === 'vault';
  const board = () => screen() + (onGameScreen() && currentGame() ? ' | ' + currentGame()!.status() : '');
  const execute = async (text: string, remote = false): Promise<string> => {
    const epoch = generation.current;
    const action = parseDirection(text, screens);
    if (!action) {
      if (remote) return 'Unrecognized command. No action taken.';
      if (active.current) {
        if (questions.current.length >= 20) {
          return 'Your chat queue is full. Wait for a reply before sending another question.';
        }
        questions.current.push({ question: text.slice(0, 1200), questionId: crypto.randomUUID() });
        wake.current();
        return 'Queued for your Oracle chat. Replies appear here while ChatGPT is listening.';
      }
      return help;
    }
    if (action.kind === 'screens') return (listedScreens ?? Object.values(screens)).join(', ');
    if (action.kind === 'help') return help;
    if (action.kind === 'powers' || (action.kind === 'navigate' && action.screen === 'x-men' && onGameScreen())) {
      window.dispatchEvent(new Event('rise:open-xmen'));
      return 'Opened X-Men powers.';
    }
    if (action.kind === 'hedge-powers') {
      window.dispatchEvent(new CustomEvent('rise:open-hedge-powers', { detail: action.family }));
      return 'Opened ' + ({ phantom: 'Danny Phantom', geometry: 'Sacred geometry', maxwell: 'Maxwell’s Gate', glass: 'Mr. Glass' })[action.family] + '.';
    }
    if (action.kind === 'navigate') {
      navigate(action.screen);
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
    if (action.kind === 'status') {
      if (onGameScreen() && !currentGame()) await waitForGame();
      if (epoch !== generation.current) return 'Direction canceled.';
      if (onGameScreen() && !currentGame()) return screen() + ' | Strategy table is still loading.';
      return board();
    }
    if (action.kind === 'pause' && !currentGame()) return 'No game is running on this screen.';
    if (action.kind !== 'pause' && (!onGameScreen() || !currentGame())) {
      const target = 'play';
      navigate(target);
      await waitForGame();
      if (screenId() !== target) return 'Direction canceled.';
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
    let busy = false;
    let urgent = false;
    let confirmed = false;
    function requestSync() {
      urgent = true;
      clearTimeout(timer);
      if (!busy && !canceled) void sync();
    }
    wake.current = requestSync;
    async function sync() {
      if (busy || canceled || active.current !== room) return;
      busy = true;
      urgent = false;
      const sentAck = ack.current;
      try {
        const data = await hostCall('sync', room!.host, {
          board: live.current.board().slice(0, 900),
          keepAlive: true,
          ...(questions.current[0] ?? { question: '', questionId: '' }),
          ...sentAck,
        });
        if (canceled || active.current !== room) return;
        if (sentAck && ack.current === sentAck) ack.current = null;
        setConnection(confirmed ? 'ChatGPT connected' : 'Waiting for ChatGPT');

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
          confirmed = true;
          setConnection('ChatGPT connected');
          if (
            answer && data.pending.questionId && questions.current[0]?.questionId === data.pending.questionId
          ) questions.current.shift();
          urgent = true;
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
      busy = false;
      if (!canceled) timer = setTimeout(() => void sync(), urgent ? 0 : document.hidden ? 2400 : 850);
    }
    document.addEventListener('visibilitychange', requestSync);
    void sync();
    return () => {
      wake.current = () => {};
      document.removeEventListener('visibilitychange', requestSync);
      canceled = true;
      clearTimeout(timer);
    };
  }, [room]);
  async function pair() {
    if (pairing || active.current) return;
    setPairing(true);
    setPairingUnreachable(false);
    const epoch = generation.current;
    try {
      const next: Room = await hostCall('pair');
      const token = /^[0-9a-f]{32}$/;
      if (typeof next.host !== 'string' || typeof next.code !== 'string' ||
          !token.test(next.host) || !token.test(next.code)) {
        throw Error('Pairing unavailable. Try again.');
      }
      if (epoch !== generation.current) {
        void hostCall('end', next.host).catch(() => {});
        return;
      }
      ack.current = null;
      questions.current = [];
      active.current = next;
      setRoom(next);
      setConnection('Connecting…');
      add('Oracle', 'Copy the pairing prompt below and paste it into your ChatGPT Oracle chat. Keep this Bolt tab open.');
    } catch (e) {
      if (epoch !== generation.current) return;
      // A browser does not expose the HTTP status of a refused CORS preflight.
      if (e instanceof TypeError || (e instanceof Error && 'status' in e && e.status === 403)) {
        setPairingUnreachable(true);
        setConnection('This tab could not reach Oracle pairing.');
      } else {
        setConnection(e instanceof Error ? e.message : 'Pairing failed.');
      }
    } finally {
      setPairing(false);
    }
  }
  function takeControl() {
    ++generation.current;
    const old = active.current;
    active.current = null;
    setRoom(null);
    questions.current = [];
    ack.current = null;
    if (old) void hostCall('end', old.host).catch(() => {});
    currentGame()?.run({ kind: 'pause' });
    setConnection('');
    setPairingUnreachable(false);
    add('Oracle', 'You have control. Remote directions are disconnected and autoplay is paused.');
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    add('You', text);
    if (isTakeControl(text)) {
      takeControl();
      return;
    }
    if (isPairRequest(text)) {
      if (active.current) {
        add('Oracle', 'A pairing room is already open. Use the pairing prompt below if you have not connected yet.');
      } else {
        await pair();
      }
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
      '. Use direct_workspace for replies and supported directions, then verify the result. Send a short greeting into the app to confirm pairing. Use wait_for_direction to listen while this chat is active. Answer each queued question in the app, then check for the next.'
    : '';
  async function copyPairingPrompt() {
    try {
      if (typeof navigator.clipboard?.writeText === 'function') {
        await navigator.clipboard.writeText(prompt);
        add('Oracle', 'Pairing prompt copied. Paste it into your Oracle plugin chat.');
        return;
      }
    } catch {
      // Tablet browsers and embedded previews may deny clipboard access.
    }
    pairingPrompt.current?.focus();
    pairingPrompt.current?.select();
    add('Oracle', 'Pairing prompt selected. Use your device’s Copy action, then paste it into Oracle in ChatGPT.');
  }
  return (
    <aside
      aria-label='Oracle assistant'
      className='oracle-dock text-zinc-100'
    >
      {open && (
        <section id='oracle-chat' className='oracle-dialog mb-2 flex max-h-[74dvh] w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-3 overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 p-4 shadow-2xl'>
          <header className='flex items-start justify-between gap-3'>
            <div>
              <h2 className='font-semibold'>{oracleName}</h2>
              <p className='text-xs text-zinc-400' role='status'>{connection || 'Local controls'}</p>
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
                Give me a direction. Try “God mode” or “play all three arenas”.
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
          {!room && pairingUnreachable && (
            <div className='space-y-2 text-sm text-zinc-300'>
              {(window.origin !== hostedBolt || window.top !== window) && (
                <a href={hostedBolt + '/'} className='text-cyan-300 underline' target='_blank' rel='noreferrer'>
                  Open hosted Bolt dashboard
                </a>
              )}
              <details>
                <summary>Connection details</summary>
                <p className='break-all'>Browser origin: {window.origin === 'null' ? 'Sandboxed preview (no origin)' : window.origin}</p>
                <p className='break-all'>Pairing server: {pairingServerHost()}</p>
              </details>
            </div>
          )}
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
                <summary>ChatGPT pairing prompt · renews while connected</summary>
                <p className='my-2 text-zinc-300'>
                  Copy the prompt below into your ChatGPT Oracle chat. This only connects navigation and
                  practice play in this open tab. The room renews while this tab stays connected and expires after 30 minutes without a successful sync. Take control disconnects it. It does not start or stop Bolt’s background workers.
                </p>
                <code className='break-all select-all'>{room.code}</code>
                <textarea
                  ref={pairingPrompt}
                  aria-label='ChatGPT pairing prompt'
                  className='mt-2 w-full resize-y rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-base'
                  value={prompt}
                  rows={3}
                  readOnly
                />
                <div className='mt-2 flex flex-wrap gap-3'>
                  <button
                    className='underline'
                    onClick={() => void copyPairingPrompt()}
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
        aria-controls='oracle-chat'
        onClick={() => setOpen(!open)}
        className='oracle-bubble'
      >
        {open ? <X aria-hidden='true' size={20} /> : <MessageCircle aria-hidden='true' size={20} />}{open ? 'Close chat' : 'Ask Oracle'}
      </button>
    </aside>
  );
}
const ORACLE_PLUGIN_URL = 'https://chatgpt.com/plugins/plugin_asdk_app_6b10a3d0ec9c81918c7e43eb7ddaafed';
