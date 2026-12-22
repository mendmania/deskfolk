import { useEffect, useState } from 'react';
import { useUi } from './store';

/** Reduced motion if the employee chose it here, or if the operating system asks for it. */
export function useReducedMotion(): boolean {
  const setting = useUi((state) => state.app?.settings.reducedMotion ?? 'system');
  const [system, setSystem] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setSystem(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return setting === 'on' || (setting === 'system' && system);
}
