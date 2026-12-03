import React, { useRef, useState } from 'react';
import AnimatedSearchAction from '../../aiSearch/components/AnimatedSearchAction';
import VoiceAssistantButton from '../../aiSearch/components/VoiceAssistantButton';
import { MapPin, Search } from 'lucide-react';

// Search box of the Staff page (same look as the dashboard search bars).
// Only logged-in users reach this page, so it is always usable.
// With onAiSearch, Send and Enter submit questions; typing still filters live.
export default function StaffSearchBar({ value, onChange, isDesktop = false, onAiSearch, aiLoading = false, onAiClose }) {
  const inputRef = useRef(null);
  const [focused, setFocused] = useState(false);
  const focusHandlers = { onFocusCapture: e => { if (e.target === inputRef.current) setFocused(true); }, onBlurCapture: e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); } };
  const submit = () => { if (!aiLoading && value?.trim()) onAiSearch?.(value); };
  const placeholder = onAiSearch ? 'Search staff, offices, or ask…' : 'Search staff, offices';

  const onKeyDown = (e) => {
    if (!onAiSearch || aiLoading) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.nativeEvent?.isComposing) submit();
    } else if (e.key === 'Escape') {
      onAiClose?.();
    }
  };

  const actions = onAiSearch ? <>
    <VoiceAssistantButton />
    <AnimatedSearchAction active={focused} query={value} loading={aiLoading}
      onActivate={() => inputRef.current?.focus()} onSubmit={submit} />
  </> : <Search aria-hidden="true" className="w-5 h-5 text-[#475569] shrink-0 stroke-[2]" />;

  if (isDesktop) {
    return (
      <section className="w-full bg-white py-4 px-8 shrink-0 z-20">
        <div className="max-w-6xl mx-auto">
          <div className="w-full h-14 bg-[#E5EEF7] rounded-full px-6 flex items-center gap-3 shadow-inner focus-within:ring-2 focus-within:ring-[#0B2545]/20 transition" {...focusHandlers}>
            <MapPin className="w-5 h-5 text-[#475569] shrink-0 stroke-[2]" />
            <input
              ref={inputRef}
              type="text"
              maxLength={200}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={placeholder}
              aria-label="Search staff"
              className="w-full min-w-0 bg-transparent text-sm text-[#0B2545] placeholder-[#64748B] focus:outline-none font-medium"
            />
            {actions}
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="px-5 py-2.5 bg-white shrink-0">
      <div className="flex items-center gap-1.5 pl-4 pr-2 py-1.5 rounded-full bg-[#E5EEF7] text-[#4A5568] shadow-inner transition-colors focus-within:bg-[#DBE7F3]" {...focusHandlers}>
        <MapPin className="w-4 h-4 text-[#4A5568] shrink-0 stroke-[2.2]" />
        <input
          ref={inputRef}
          type="text"
          maxLength={200}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label="Search staff"
          className="w-full min-w-0 bg-transparent text-xs font-medium text-gray-800 placeholder-[#607289] focus:outline-none"
        />
        {actions}
      </div>
    </div>
  );
}
