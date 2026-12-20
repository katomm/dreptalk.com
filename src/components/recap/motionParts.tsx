// Motion building blocks shared by the recap cards: the staggered rise, count-ups,
// growing bars and background blobs. Each one renders its final state when the
// story runs with reduced motion.
import { animate, motion, type Variants } from 'motion/react';
import { createContext, type CSSProperties, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { initial } from './format.js';

/** Set by the story: with reduced motion every card renders its final state. */
export const ReduceMotion = createContext(false);

export const EASE = [0.2, 0.8, 0.2, 1] as const;

const stack: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12, delayChildren: 0.15 } },
};

const rise: Variants = {
  hidden: { opacity: 0, y: 28 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } },
};

/** The card body. Its direct `Rise` children come in one after the other. */
export function Stack({ children }: { children: ReactNode }) {
  const reduce = useContext(ReduceMotion);
  return (
    <motion.div className="recap-stack" variants={stack} initial={reduce ? false : 'hidden'} animate="show">
      {children}
    </motion.div>
  );
}

export function Rise({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <motion.div className={className} variants={rise}>
      {children}
    </motion.div>
  );
}

export function CountUp({ to, decimals = 0 }: { to: number; decimals?: number }) {
  const reduce = useContext(ReduceMotion);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (reduce || !el) return;
    const controls = animate(0, to, {
      duration: 1.4,
      delay: 0.35,
      ease: [0.1, 0.7, 0.2, 1],
      onUpdate: (v) => {
        el.textContent = v.toFixed(decimals);
      },
    });
    return () => controls.stop();
  }, [to, decimals, reduce]);
  return <span ref={ref}>{(reduce ? to : 0).toFixed(decimals)}</span>;
}

/** A bar that grows to `pct` of its track. */
export function Grow({ pct, delay, className, style, children }: {
  pct: number;
  delay: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  const reduce = useContext(ReduceMotion);
  return (
    <motion.div
      className={className}
      style={style}
      initial={reduce ? false : { width: '0%' }}
      animate={{ width: `${pct}%` }}
      transition={{ duration: 1, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

export function Blob({ style, delay = 0 }: { style: CSSProperties; delay?: number }) {
  const reduce = useContext(ReduceMotion);
  return (
    <motion.div
      className="recap-blob"
      style={style}
      initial={reduce ? false : { scale: 0.6 }}
      animate={{ scale: 1 }}
      transition={{ duration: 1.6, delay, ease: EASE }}
      aria-hidden="true"
    />
  );
}

/** The DRep's picture, or the initial when there is none or it fails to load. */
export function Avatar({ name, url, size }: { name: string; url: string | null; size: 'lg' | 'sm' }) {
  const [failed, setFailed] = useState(false);
  return url && !failed ? (
    <img className={`recap-avatar recap-avatar--${size}`} src={url} alt="" onError={() => setFailed(true)} />
  ) : (
    <div className={`recap-avatar recap-avatar--${size} recap-avatar--initial`} aria-hidden="true">
      {initial(name)}
    </div>
  );
}

