import React from 'react';
import { Mic } from 'lucide-react';

// Toggle the transparent voice assistant.
export default function VoiceAssistantButton() {
  const enabled=import.meta.env.VITE_LOKI_VOICE==='true' && import.meta.env.VITE_LOKI_COMMANDS==='true';
  return <button type="button" aria-label={enabled?"Toggle Loki voice assistant":"Voice assistant (coming soon)"} aria-disabled={!enabled} onClick={()=>{if(enabled)window.dispatchEvent(new Event("lookit:loki-voice"));}}
    title={enabled?"Toggle Loki voice assistant":"Voice assistant — coming soon"} className="shrink-0 w-9 h-9 inline-flex items-center justify-center rounded-full text-[#475569] hover:bg-white/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2545]">
    <Mic aria-hidden="true" className="w-5 h-5 stroke-[2]" />
  </button>;
}
