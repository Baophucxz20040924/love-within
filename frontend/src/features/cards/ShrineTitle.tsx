import { Avatar } from '../../components/Avatar';
import type { ShrineTitleView } from './types';
import './shrine.css';

/** The title a player wears from Lò Thiêng. Renders nothing without one. */
export function TitleBadge({ title }: { title: ShrineTitleView | null | undefined }) {
  if (!title) return null;
  return <span className={`shrine-title shrine-title--${title.id}`}>{title.name}</span>;
}

/** An avatar inside the frame of the title its player wears (a plain avatar without one). */
export function FramedAvatar({ name, src, size, title }: { name: string; src: string | null; size: number; title: ShrineTitleView | null | undefined }) {
  const avatar = <Avatar name={name} src={src} size={size} />;
  return title ? <span className={`shrine-frame shrine-frame--${title.id}`}>{avatar}</span> : avatar;
}

const TWO_DECIMALS = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
/** Big amounts as people say them: 300 tỷ, 1,5 triệu. Rounded down, so it never claims more than there is. */
export function sayEmber(value: number): string {
  const say = (unit: number, word: string) => `${TWO_DECIMALS.format(Math.floor((value / unit) * 100) / 100)} ${word}`;
  if (value >= 1_000_000_000) return say(1_000_000_000, 'tỷ');
  if (value >= 1_000_000) return say(1_000_000, 'triệu');
  return value.toLocaleString('vi-VN');
}
