import { PRESETS, type Quality, useAuto } from '../settings/quality';
import { useSettings } from '../settings/settings';

export function useQuality(): Quality {
  const chosen = useSettings((s) => s.graphics);
  const auto = useAuto((s) => s.preset);
  return PRESETS[chosen === 'auto' ? auto : chosen];
}
