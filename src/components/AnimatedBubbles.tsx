import React from 'react';

interface BubbleSpec {
  id: number;
  left: string;
  bottom: string;
  size: number;
  duration: string;
  delay: string;
  drift: string;
  opacity: number;
  variant: 'rise' | 'float';
}

const BUBBLES: BubbleSpec[] = [
  { id: 1, left: '5%', bottom: '-12%', size: 110, duration: '24s', delay: '0s', drift: '22px', opacity: 0.28, variant: 'rise' },
  { id: 2, left: '14%', bottom: '-18%', size: 62, duration: '18s', delay: '-4s', drift: '-16px', opacity: 0.34, variant: 'rise' },
  { id: 3, left: '25%', bottom: '-14%', size: 148, duration: '30s', delay: '-9s', drift: '28px', opacity: 0.22, variant: 'rise' },
  { id: 4, left: '36%', bottom: '-10%', size: 46, duration: '16s', delay: '-2s', drift: '14px', opacity: 0.38, variant: 'rise' },
  { id: 5, left: '47%', bottom: '-20%', size: 92, duration: '21s', delay: '-11s', drift: '-22px', opacity: 0.30, variant: 'rise' },
  { id: 6, left: '58%', bottom: '-15%', size: 170, duration: '28s', delay: '-6s', drift: '24px', opacity: 0.20, variant: 'rise' },
  { id: 7, left: '69%', bottom: '-12%', size: 54, duration: '17s', delay: '-13s', drift: '-14px', opacity: 0.36, variant: 'rise' },
  { id: 8, left: '79%', bottom: '-16%', size: 124, duration: '25s', delay: '-7s', drift: '18px', opacity: 0.26, variant: 'rise' },
  { id: 9, left: '90%', bottom: '-10%', size: 74, duration: '19s', delay: '-3s', drift: '-20px', opacity: 0.32, variant: 'rise' },
  { id: 10, left: '8%', bottom: '68%', size: 220, duration: '14s', delay: '0s', drift: '12px', opacity: 0.16, variant: 'float' },
  { id: 11, left: '76%', bottom: '58%', size: 260, duration: '18s', delay: '-5s', drift: '-16px', opacity: 0.16, variant: 'float' },
  { id: 12, left: '42%', bottom: '28%', size: 180, duration: '16s', delay: '-8s', drift: '14px', opacity: 0.14, variant: 'float' },
];

export const AnimatedBubbles: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none overflow-hidden z-0 no-print"
    >
      {/* Deep royal navy atmospheric wash */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_15%,rgba(37,99,235,0.22),transparent_50%),radial-gradient(circle_at_85%_80%,rgba(14,165,233,0.16),transparent_50%)] dark:bg-[radial-gradient(circle_at_15%_15%,rgba(37,99,235,0.28),transparent_52%),radial-gradient(circle_at_85%_80%,rgba(56,189,248,0.18),transparent_52%)]" />

      {BUBBLES.map((b) => (
        <span
          key={b.id}
          className={`absolute rounded-full ${
            b.variant === 'rise' ? 'tontine-bubble-rise' : 'tontine-bubble-float'
          }`}
          style={
            {
              left: b.left,
              bottom: b.bottom,
              width: `${b.size}px`,
              height: `${b.size}px`,
              '--bubble-duration': b.duration,
              '--bubble-delay': b.delay,
              '--bubble-drift': b.drift,
              '--bubble-opacity': b.opacity,
              opacity: b.opacity,
              background:
                'radial-gradient(circle at 30% 30%, rgba(147, 197, 253, 0.55) 0%, rgba(37, 99, 235, 0.22) 48%, rgba(15, 23, 42, 0.04) 100%)',
              border: '1px solid rgba(147, 197, 253, 0.28)',
              boxShadow: 'inset 0 0 18px rgba(191, 219, 254, 0.22)',
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};
