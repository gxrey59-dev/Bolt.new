import { useEffect, useRef, useState } from 'react';

interface Dictation {
  lang: string;
  start(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export function VoiceInput({ onText, onError }: { onText: (text: string) => void; onError: () => void }) {
  const browser = window as Window & {
    SpeechRecognition?: new () => Dictation;
    webkitSpeechRecognition?: new () => Dictation;
  };
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const active = useRef<Dictation>();
  const [listening, setListening] = useState(false);
  useEffect(() => () => {
    active.current?.abort();
  }, []);
  if (!Recognition) return null;
  function toggle() {
    if (active.current) {
      active.current.abort();
      return;
    }
    if (!Recognition) return;
    const recognition = new Recognition();
    active.current = recognition;
    recognition.lang = navigator.language;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript;
      if (transcript) onText(transcript.slice(0, 1200));
    };
    recognition.onerror = onError;
    recognition.onend = () => {
      active.current = undefined;
      setListening(false);
    };
    try {
      recognition.start();
      setListening(true);
    } catch {
      active.current = undefined;
      onError();
    }
  }
  return (
    <button
      type='button'
      aria-pressed={listening}
      onClick={toggle}
      className='text-sm text-cyan-300 underline'
    >
      {listening ? 'Stop dictation' : 'Dictate a direction'}
    </button>
  );
}
