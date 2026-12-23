'use client';

import { useEffect, useState } from 'react';

/** The value once it has stopped changing for `ms`. Used so typing in a search box sends one request, not one per key. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}
