import { useEffect, useState } from 'react';

const key = 'manifold.downloadCharacters';
let fallback: boolean | undefined;

export function readCharacterPreference() {
  if (fallback !== undefined) return fallback;
  try {
    return localStorage.getItem(key) !== 'false';
  } catch {
    return true;
  }
}

export function saveCharacterPreference(enabled: boolean) {
  try {
    localStorage.setItem(key, String(enabled));
    fallback = undefined;
  } catch {
    fallback =
      enabled; /* Keep this session's preference if storage is unavailable. */
  }
}

// Settings and Downloads are separate routes. Read on mount, never per packet.
export function useDownloadCharacters() {
  const [enabled] = useState(readCharacterPreference);
  const [motion] = useState(() =>
    window.matchMedia?.('(prefers-reduced-motion: reduce)'),
  );
  const [reduce, setReduce] = useState(motion?.matches ?? false);
  useEffect(() => {
    if (!motion) return;
    const sync = () => setReduce(motion.matches);
    motion.addEventListener('change', sync);
    return () => motion.removeEventListener('change', sync);
  }, [motion]);
  return enabled && !reduce;
}
