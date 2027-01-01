import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { startTour, useStandardTours } from '@/hooks/useStandardTours';

/** Replays the tour. Renders nothing where there is no tour to show. */
export default function ShowMeAroundButton({ area, viewer, enabled = true, iconOnly = false, className = '' }) {
  const { tours } = useStandardTours({ area, viewer, enabled });
  if (!tours.length) return null;
  return (
    <Button
      type="button"
      variant={iconOnly ? 'ghost' : 'outline'}
      size={iconOnly ? 'icon' : 'sm'}
      onClick={() => startTour(area)}
      className={className}
      aria-label={iconOnly ? 'Show me around' : undefined}
      title={iconOnly ? 'Show me around' : undefined}
      data-tour="show-me-around"
      data-testid="button-show-me-around"
    >
      <Compass className={iconOnly ? 'h-5 w-5' : 'mr-2 h-4 w-4'} />
      {!iconOnly && 'Show me around'}
    </Button>
  );
}
