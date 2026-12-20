// React island of the yearly recap page: a story of full-bleed cards with
// progress bars, tap zones (left back, right on), arrow keys, press and hold to
// pause and an auto-advance of 6.5 s per card. One Motion animation per card
// drives both its progress bar and the advance, so a pause holds both. With
// prefers-reduced-motion the cards show their final state and nothing advances
// on its own.
import { AnimatePresence, animate, type AnimationPlaybackControls, motion } from 'motion/react';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import type { DrepTarget } from '@/components/DelegateDialog.js';
import type { CardanoNetwork } from '@/lib/config/network.js';
import type { TrackingViewer } from '@/lib/delegation/trackingOffer.js';
import { ARCHETYPE_COPY } from '@/lib/recap/archetype.js';
import { retryPendingRecapDelegation } from '@/lib/recap/reportDelegation.js';
import type { RecapPayload } from '@/lib/recap/types.js';
import { RECAP_YEAR } from '@/lib/recap/year.js';
import { useCardanoWallets } from '@/lib/wallet/useCardanoWallets.js';
import {
  CARD_COLORS,
  type CardId,
  CommunityCard,
  DARK,
  GrowthCard,
  IntroCard,
  ParticipationCard,
  RationaleCard,
  SpeedCard,
  SummaryCard,
  TreasuryCard,
  TypeCard,
  VIOLET,
  VotesCard,
  visibleCards,
} from './cards.js';
import { ReduceMotion } from './motionParts.js';
import RecapDelegate from './RecapDelegate.js';
import './recap.css';

const CARD_SECONDS = 6.5;
/** A press longer than this pauses only, its release does not also move on. */
const HOLD_MS = 250;

/** Keys typed into a field belong to the field, not to the story. */
function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));
}

interface Props {
  payload: RecapPayload;
  avatarUrl: string | null;
  target: DrepTarget;
  network: CardanoNetwork;
  viewer: TrackingViewer;
  inactive: boolean;
  pageUrl: string;
  downloadUrl: string;
}

export default function RecapStory({ payload, avatarUrl, target, network, viewer, inactive, pageUrl, downloadUrl }: Props) {
  const cards = visibleCards(payload);
  const last = cards.length - 1;
  // Unknown until mount: the deck renders on the client only, so the server
  // never emits start-of-animation styles that a reduced-motion visitor would keep.
  const [reduce, setReduce] = useState<boolean | null>(null);
  const [idx, setIdx] = useState(0);
  const [dir, setDir] = useState(1);
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const stage = useRef<HTMLElement>(null);
  // Space or K pauses until pressed again, across cards.
  const keyPaused = useRef(false);
  const fills = useRef<(HTMLElement | null)[]>([]);
  const clock = useRef<AnimationPlaybackControls | null>(null);
  const held = useRef(false);
  const pressedAt = useRef(0);
  const { wallets, scanning } = useCardanoWallets();

  useEffect(() => {
    setReduce(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    void retryPendingRecapDelegation();
  }, []);

  // Mirrors idx without waiting for a render, so quick key presses each count.
  const at = useRef(0);
  const go = useCallback(
    (to: number) => {
      const cur = at.current;
      if (to < 0 || to > last || to === cur) return;
      at.current = to;
      setDir(to > cur ? 1 : -1);
      setIdx(to);
    },
    [last],
  );

  // Bars before the current card are full, after it empty. The current one
  // fills over the card's time, or shows full with reduced motion.
  useEffect(() => {
    if (reduce === null) return;
    fills.current.forEach((el, k) => {
      if (el) el.style.width = k < idx || (k === idx && (reduce || idx === last)) ? '100%' : '0%';
    });
    const el = fills.current[idx];
    if (reduce || idx === last || !el) return;
    // A plain value with its own writes, so a frame still queued after a quick
    // move on can never paint over the widths set above.
    let live = true;
    const controls = animate(0, 100, {
      duration: CARD_SECONDS,
      ease: 'linear',
      onUpdate: (v) => {
        if (live) el.style.width = `${v}%`;
      },
      onComplete: () => {
        if (live) go(idx + 1);
      },
    });
    if (held.current || keyPaused.current) controls.pause();
    clock.current = controls;
    return () => {
      live = false;
      controls.stop();
      clock.current = null;
    };
  }, [idx, reduce, last, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || isEditable(e.target)) return;
      // An open delegate dialog owns the keyboard, the story must not move under it.
      if (document.querySelector('.drep-dialog')) return;
      if (e.key === 'ArrowRight') go(at.current + 1);
      else if (e.key === 'ArrowLeft') go(at.current - 1);
      else if (e.key === 'k' || e.key === 'K' || (e.key === ' ' && !(e.target instanceof HTMLElement && e.target.closest('button, a')))) {
        // Space on a focused button or link keeps its own meaning.
        e.preventDefault();
        keyPaused.current = !keyPaused.current;
        setPaused(keyPaused.current);
        if (keyPaused.current) clock.current?.pause();
        else if (!held.current) clock.current?.play();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  const press = () => {
    held.current = true;
    pressedAt.current = Date.now();
    clock.current?.pause();
  };
  const release = () => {
    if (!held.current) return;
    held.current = false;
    if (!keyPaused.current) clock.current?.play();
  };
  const tap = (to: number) => {
    // The zone unmounts on the first and last card. Its focus goes to the stage, not to the page body.
    const hadFocus = document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('recap-tap');
    // A long press already paused and resumed, it is not also a tap.
    const long = pressedAt.current > 0 && Date.now() - pressedAt.current > HOLD_MS;
    pressedAt.current = 0;
    if (long) return;
    go(to);
    if (hadFocus) {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!active || active === document.body) stage.current?.focus();
      });
    }
  };

  const id = cards[idx];
  const colors = CARD_COLORS[id];
  const archetype = ARCHETYPE_COPY[payload.archetype.id].name;
  const shareText = `${payload.name}'s ${RECAP_YEAR} in Cardano governance: ${archetype}.`;
  const shareUrl = `https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(pageUrl)}`;

  const card = (cardId: CardId) => {
    switch (cardId) {
      case 'intro':
        return <IntroCard p={payload} avatarUrl={avatarUrl} />;
      case 'votes':
        return <VotesCard p={payload} />;
      case 'participation':
        return <ParticipationCard p={payload} />;
      case 'rationale':
        return <RationaleCard p={payload} />;
      case 'speed':
        return <SpeedCard p={payload} />;
      case 'treasury':
        return <TreasuryCard p={payload} />;
      case 'growth':
        return <GrowthCard p={payload} />;
      case 'community':
        return <CommunityCard p={payload} />;
      case 'type':
        return <TypeCard p={payload} />;
      case 'summary':
        return (
          <SummaryCard
            p={payload}
            avatarUrl={avatarUrl}
            cta={
              <>
                <RecapDelegate
                  target={target}
                  network={network}
                  viewer={viewer}
                  inactive={inactive}
                  pageUrl={pageUrl}
                  drepId={payload.drepId}
                  wallet={{ found: wallets.length > 0, scanning }}
                  onCopied={(text) => setToast({ text, n: Date.now() })}
                />
                <div className="recap-cta__row">
                  <a className="recap-btn recap-btn--ghost" href={shareUrl} target="_blank" rel="noopener noreferrer">
                    Share on X
                  </a>
                  <a className="recap-btn recap-btn--ghost" href={downloadUrl} download>
                    Download image
                  </a>
                </div>
              </>
            }
          />
        );
    }
  };

  const section = (
    <section
      className="recap-card"
      style={{ background: colors.bg, color: colors.ink }}
      aria-roledescription="card"
      aria-label={`Card ${idx + 1} of ${cards.length}`}
      data-card={id}
    >
      {card(id)}
    </section>
  );

  // A soft glow behind the stage in the current card's colour fills the empty
  // desktop margins. Dark cards glow violet, a dark halo would read as a shadow.
  const glow = colors.bg === DARK ? VIOLET : colors.bg;

  return (
    <>
    <div className="recap-glow" style={{ '--recap-glow': glow } as CSSProperties} aria-hidden="true" />
    <section
      ref={stage}
      className="recap-stage"
      style={{ '--recap-chrome': colors.ink } as CSSProperties}
      aria-label={`${payload.name}'s ${RECAP_YEAR} recap`}
      tabIndex={-1}
      data-paused={paused || undefined}
    >
      <p className="sr-only" aria-live="polite">
        {reduce === null ? '' : `Card ${idx + 1} of ${cards.length}${paused ? ', paused' : ''}`}
      </p>
      {/* One persistent status element, so a screen reader hears each change. */}
      <div className="recap-toast" role="status">
        {toast?.text ?? ''}
      </div>
      {reduce !== null && (
        <ReduceMotion.Provider value={reduce}>
          <div className="recap-bars" aria-hidden="true">
            {cards.map((c, k) => (
              <i key={c}>
                <b
                  ref={(el) => {
                    fills.current[k] = el;
                  }}
                />
              </i>
            ))}
          </div>
          <span className="recap-brand" aria-hidden="true">
            DRepTalk
          </span>
          {/* Below the card in paint order: the card lets taps through, its buttons do not. */}
          {idx > 0 && (
            <button
              type="button"
              className="recap-tap recap-tap--back"
              aria-label="Previous card"
              onPointerDown={press}
              onPointerUp={release}
              onPointerLeave={release}
              onPointerCancel={release}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => tap(idx - 1)}
            />
          )}
          {idx < last && (
            <button
              type="button"
              className="recap-tap recap-tap--next"
              aria-label="Next card"
              onPointerDown={press}
              onPointerUp={release}
              onPointerLeave={release}
              onPointerCancel={release}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => tap(idx + 1)}
            />
          )}
          {reduce ? (
            section
          ) : (
            <AnimatePresence custom={dir}>
              <motion.div
                key={id}
                className="recap-card-wrap"
                custom={dir}
                initial={{ opacity: 0, scale: dir > 0 ? 1.06 : 0.96 }}
                animate={{ opacity: 1, scale: 1, transition: { duration: 0.45, ease: [0.2, 0.8, 0.2, 1] } }}
                exit={{ opacity: 0, scale: dir > 0 ? 0.94 : 1.04, transition: { duration: 0.35 }, pointerEvents: 'none' }}
              >
                {section}
              </motion.div>
            </AnimatePresence>
          )}
        </ReduceMotion.Provider>
      )}
    </section>
    </>
  );
}
