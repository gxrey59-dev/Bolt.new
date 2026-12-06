import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Arrangement = { id: string; created_at: string; bpm: number; bars: number; groove: 'half-time' | 'backbeat' };

export default function MusicForge() {
  const [bpm, setBpm] = useState('90');
  const [bars, setBars] = useState('8');
  const [groove, setGroove] = useState('backbeat');
  const [items, setItems] = useState<Arrangement[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const request = useRef({ key: '', id: '' });
  const refresh = useCallback(async () => {
    const { data, error } = await supabase.rpc('rise_forge_recent');
    if (error || !Array.isArray(data)) throw Error('Could not load your arrangements.');
    setItems(data);
  }, []);
  useEffect(() => { void refresh().catch((e: Error) => setMessage(e.message)); }, [refresh]);

  async function create() {
    const tempo = Number(bpm), length = Number(bars);
    if (!Number.isInteger(tempo) || tempo < 40 || tempo > 240 || !Number.isInteger(length) || length < 1 || length > 32) {
      setMessage('Choose 40–240 BPM and 1–32 bars.');
      return;
    }
    if (working.current) return;
    working.current = true;
    setBusy(true); setMessage('');
    try {
      const key = [tempo, length, groove].join('/');
      if (key !== request.current.key) request.current = { key, id: crypto.randomUUID() };
      const { data, error } = await supabase.rpc('rise_forge_create', {
        p_id: request.current.id, p_bpm: tempo, p_bars: length, p_groove: groove,
      });
      if (error || data !== request.current.id) throw Error('Could not confirm the save. Retry with the same settings.');
      await refresh();
      request.current = { key: '', id: '' };
      setMessage('Arrangement saved.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Forge unavailable.'); }
    finally { working.current = false; setBusy(false); }
  }

  async function download(item: Arrangement) {
    try {
      const { data, error } = await supabase.rpc('rise_forge_download', { p_id: item.id });
      if (error || typeof data !== 'string' || !/^4d546864(?:[0-9a-f]{2})+$/i.test(data)) throw Error();
      const bytes = Uint8Array.from(data.match(/../g)!, hex => parseInt(hex, 16));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/midi' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'rise-' + item.groove + '-' + item.bpm + 'bpm-' + item.id.slice(0, 8) + '.mid';
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('MIDI downloaded.');
    } catch { setMessage('Could not download this arrangement.'); }
  }

  return <section className="mc-secondary" aria-label="Music Forge">
    <header className="mc-zone"><h2>Music Forge</h2></header>
    <div className="mc-secondary-body">
      <p>Create a MIDI drum track for your recording session. Import the file into your DAW and select a drum kit.</p>
      <form onSubmit={e => { e.preventDefault(); void create(); }}>
        <label>Tempo (BPM) <input type="number" min="40" max="240" required value={bpm} onChange={e => setBpm(e.target.value)} /></label>{' '}
        <label>Bars <input type="number" min="1" max="32" required value={bars} onChange={e => setBars(e.target.value)} /></label>{' '}
        <label>Groove <select value={groove} onChange={e => setGroove(e.target.value)}>
          <option value="backbeat">Backbeat</option><option value="half-time">Half-time</option>
        </select></label>{' '}
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create MIDI track'}</button>
      </form>
      {message && <p role="status">{message}</p>}
      {items.length > 0 && <ul>{items.map(item => <li key={item.id}>
        {item.bpm} BPM · {item.bars} bars · {item.groove} · {new Date(item.created_at).toLocaleString()}{' '}
        <button onClick={() => void download(item)}>Download MIDI</button>
      </li>)}</ul>}
    </div>
  </section>;
}
