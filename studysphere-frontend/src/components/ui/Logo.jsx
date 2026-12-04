import { Sparkles } from 'lucide-react';

export default function Logo({ size = 32, withText = true }) {
  return (
    <span className="logo">
      <span className="logo__mark" style={{ width: size, height: size }}>
        <Sparkles size={size * 0.55} aria-hidden />
      </span>
      {withText && <span className="logo__text">StudySphere</span>}
    </span>
  );
}
