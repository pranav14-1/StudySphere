import { hueFor, initials } from '../../lib/format';

export default function Avatar({ name, size = 28 }) {
  const hue = hueFor(name);
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.38, background: `hsl(${hue} 55% 32%)`, color: `hsl(${hue} 90% 88%)` }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}
