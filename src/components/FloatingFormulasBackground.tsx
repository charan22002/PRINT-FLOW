interface FormulaItem {
  text: string;
  left: string;
  top: string;
  size: string;
  color: 'orange' | 'grey';
  opacity: number;
  duration: string;
  delay: string;
  driftVariant: 'a' | 'b' | 'c';
}

const FORMULAS: readonly FormulaItem[] = [
  { text: 'E = mc²', left: '4%', top: '12%', size: 'clamp(15px, 1.5vw, 22px)', color: 'orange', opacity: 0.14, duration: '26s', delay: '0s', driftVariant: 'a' },
  { text: 'F = ma', left: '84%', top: '16%', size: 'clamp(14px, 1.4vw, 20px)', color: 'grey', opacity: 0.11, duration: '30s', delay: '-6s', driftVariant: 'b' },
  { text: 'V = IR', left: '14%', top: '42%', size: 'clamp(13px, 1.25vw, 18px)', color: 'grey', opacity: 0.1, duration: '28s', delay: '-11s', driftVariant: 'c' },
  { text: 'P = VI', left: '89%', top: '45%', size: 'clamp(14px, 1.35vw, 19px)', color: 'orange', opacity: 0.12, duration: '32s', delay: '-4s', driftVariant: 'a' },
  { text: 'a² + b² = c²', left: '6%', top: '74%', size: 'clamp(13px, 1.25vw, 18px)', color: 'grey', opacity: 0.1, duration: '34s', delay: '-9s', driftVariant: 'b' },
  { text: 'PV = nRT', left: '79%', top: '78%', size: 'clamp(14px, 1.35vw, 20px)', color: 'orange', opacity: 0.11, duration: '29s', delay: '-15s', driftVariant: 'c' },
  { text: '∫ f(x) dx', left: '26%', top: '8%', size: 'clamp(15px, 1.45vw, 21px)', color: 'grey', opacity: 0.08, duration: '36s', delay: '-18s', driftVariant: 'b' },
  { text: 'Σ', left: '68%', top: '26%', size: 'clamp(24px, 2.2vw, 34px)', color: 'orange', opacity: 0.09, duration: '27s', delay: '-7s', driftVariant: 'a' },
  { text: 'λ = h / p', left: '92%', top: '64%', size: 'clamp(12px, 1.15vw, 16px)', color: 'grey', opacity: 0.09, duration: '31s', delay: '-13s', driftVariant: 'a' },
  { text: 'ΔE = hν', left: '3%', top: '58%', size: 'clamp(13px, 1.2vw, 17px)', color: 'orange', opacity: 0.1, duration: '33s', delay: '-3s', driftVariant: 'c' },
  { text: 'v = u + at', left: '54%', top: '88%', size: 'clamp(13px, 1.2vw, 17px)', color: 'grey', opacity: 0.09, duration: '35s', delay: '-20s', driftVariant: 'b' },
  { text: 'sin²θ + cos²θ = 1', left: '24%', top: '92%', size: 'clamp(12px, 1.1vw, 15px)', color: 'grey', opacity: 0.08, duration: '38s', delay: '-10s', driftVariant: 'c' },
];

export function FloatingFormulasBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {FORMULAS.map((item, idx) => (
        <span
          key={idx}
          className={`formula-float-${item.driftVariant} absolute whitespace-nowrap font-mono tracking-wide ${
            item.color === 'orange' ? 'text-[#FF6D29]' : 'text-[var(--pf-formula-grey)]'
          }`}
          style={{
            left: item.left,
            top: item.top,
            fontSize: item.size,
            opacity: item.opacity,
            animationDuration: item.duration,
            animationDelay: item.delay,
          }}
        >
          {item.text}
        </span>
      ))}
    </div>
  );
}
