import { type ReactNode, useId, useState } from 'react';
import { maxPool, pot } from '@/lib/governance/paramImpact.js';
import { EXAMPLE_OUTPUTS, type ExampleOutput, minAdaLovelace } from '@/lib/governance/utxoImpact.js';
import {
  approxAda,
  EXAMPLE_POOL_STAKE_ADA,
  pledgeBonusPercent,
  REF_SCRIPT_MULTIPLIER,
  REF_SCRIPT_TIER_BYTES,
  refScriptFeeLovelace,
  SIMPLE_TRANSFER_BYTES,
  saturationPointAda,
  txFeeLovelace,
  yearlyReturnAfterCostPer10kAda,
} from '@/lib/params/effects.js';
import { EPOCHS_PER_YEAR } from '@/lib/treasury/runwayProjection.js';

// What a protocol parameter means for you, with your own number: one control
// (a slider, or a picker of example outputs) and the result as a sentence in
// ada. The server renders the default result, so the sentence is in the page
// without JavaScript. Every result is an estimate and lists its assumptions.
// Props are plain numbers only, they are serialised into the page.

interface Pots {
  reservesAda: number;
  supplyAda: number;
  /** The epoch of the pots, named in the assumptions. */
  epoch?: number;
}
interface Model {
  k: number;
  a0: number;
  rho: number;
  tau: number;
}

export type EffectCalculatorProps =
  | { kind: 'fee'; a: number; b: number }
  | { kind: 'refScript'; costPerByte: number }
  | { kind: 'minUtxo'; rate: number }
  | ({ kind: 'saturation'; supplyAda: number; k: number; epoch?: number })
  | ({ kind: 'reward' } & Pots & Model)
  | ({ kind: 'minPoolCost'; minPoolCostAda: number } & Pots & Model)
  | ({ kind: 'pledge'; supplyAda: number; epoch?: number } & Model);

const DELEGATION_DEFAULT = 10_000;
const DELEGATION_MIN = 100;
const DELEGATION_MAX = 200_000_000;
const PLEDGE_DEFAULT = 100_000;
const PLEDGE_MAX = 10_000_000;
const STEPS = 1000;

const n0 = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 0 });
/** A share as a percentage, e.g. 0.003 as "0.3%". */
const percentText = (share: number) => `${(share * 100).toLocaleString('en-US', { maximumFractionDigits: 4 })}%`;
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A lovelace amount as ada with every significant digit. */
function lovelaceText(lovelace: bigint): string {
  const whole = (lovelace / 1_000_000n).toLocaleString('en-US');
  const frac = (lovelace % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${frac ? `${whole}.${frac}` : whole} ada`;
}

/** A value rounded to two significant digits, so slider steps read as round amounts. */
function roundNice(v: number): number {
  if (v < 100) return Math.round(v);
  const mag = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.round(v / mag) * mag;
}

/** A logarithmic slider between lo and hi. With withZero the first step is exactly 0. */
function logScale(lo: number, hi: number, withZero = false) {
  const ratio = Math.log(hi / lo);
  return {
    toValue: (pos: number) => (withZero && pos === 0 ? 0 : roundNice(lo * Math.exp((ratio * pos) / STEPS))),
    toPos: (v: number) => (withZero && v <= 0 ? 0 : Math.round((Math.log(Math.max(v, lo) / lo) / ratio) * STEPS)),
  };
}

interface SliderProps {
  label: string;
  value: number;
  valueText: string;
  min: number;
  max: number;
  step?: number;
  /** For a logarithmic slider: the position of a value and back. */
  scale?: { toValue: (pos: number) => number; toPos: (v: number) => number };
  onChange: (v: number) => void;
}

function Slider({ label, value, valueText, min, max, step = 1, scale, onChange }: SliderProps) {
  const id = useId();
  // A logarithmic slider keeps its own position: the amount is rounded, and
  // deriving the position back from it would undo a single arrow key step.
  const [pos, setPos] = useState(() => (scale ? scale.toPos(value) : value));
  return (
    <div className="calc__control">
      <label htmlFor={id} className="calc__label">
        {label}: <strong>{valueText}</strong>
      </label>
      <input
        id={id}
        type="range"
        min={scale ? 0 : min}
        max={scale ? STEPS : max}
        step={scale ? 1 : step}
        value={scale ? pos : value}
        aria-valuetext={valueText}
        onChange={(e) => {
          const next = Number(e.currentTarget.value);
          setPos(next);
          onChange(scale ? Math.min(max, Math.max(min, scale.toValue(next))) : next);
        }}
      />
    </div>
  );
}

function OutputPicker({ value, onChange }: { value: ExampleOutput; onChange: (o: ExampleOutput) => void }) {
  const name = useId();
  return (
    <fieldset className="calc__control calc__picker">
      <legend className="calc__label">Example output</legend>
      {EXAMPLE_OUTPUTS.map((o) => (
        <label key={o.id} className="calc__option">
          <input type="radio" name={name} value={o.id} checked={o.id === value.id} onChange={() => onChange(o)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

function Result({ sentence, assumptions }: { sentence: string; assumptions: string[] }) {
  const id = useId();
  return (
    <div className="calc__out">
      <p className="calc__result" data-testid="calc-result" aria-live="polite">
        <span className="calc__badge">Estimate</span> {sentence}
      </p>
      <p className="calc__assume-title" id={id}>
        Assumptions
      </p>
      <ul className="calc__assumptions" aria-labelledby={id}>
        {assumptions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </div>
  );
}

const potsText = (epoch: number | undefined) => (epoch === undefined ? 'the newest epoch' : `epoch ${epoch}`);

function FeeCalc({ a, b }: { a: number; b: number }) {
  const [bytes, setBytes] = useState(SIMPLE_TRANSFER_BYTES);
  const fee = txFeeLovelace(BigInt(a), BigInt(b), bytes);
  return (
    <>
      <Slider label="Transaction size" value={bytes} valueText={`${n0(bytes)} bytes`} min={150} max={16_384} onChange={setBytes} />
      <Result
        sentence={`The minimum fee for a transaction of ${n0(bytes)} bytes is ${lovelaceText(fee)}.`}
        assumptions={[
          `The fee is ${n0(a)} lovelace per byte times the size, plus ${n0(b)} lovelace.`,
          `A simple ada transfer with one input and two outputs is about ${SIMPLE_TRANSFER_BYTES} bytes.`,
          'Scripts and reference scripts add their own fees on top.',
        ]}
      />
    </>
  );
}

function RefScriptCalc({ costPerByte }: { costPerByte: number }) {
  const [bytes, setBytes] = useState(10_000);
  const fee = refScriptFeeLovelace(costPerByte, bytes);
  return (
    <>
      <Slider label="Reference script size" value={bytes} valueText={`${n0(bytes)} bytes`} min={0} max={60_000} step={100} onChange={setBytes} />
      <Result
        sentence={`Using a reference script of ${n0(bytes)} bytes adds ${lovelaceText(BigInt(fee))} to the fee.`}
        assumptions={[
          `${costPerByte.toLocaleString('en-US')} lovelace per byte for the first ${n0(REF_SCRIPT_TIER_BYTES)} bytes. The rate per byte rises by a factor of ${REF_SCRIPT_MULTIPLIER} for each further group of up to ${n0(REF_SCRIPT_TIER_BYTES)} bytes.`,
          "This is only the reference script part of the fee. The transaction's own size and its script execution add to it.",
        ]}
      />
    </>
  );
}

function MinUtxoCalc({ rate }: { rate: number }) {
  const [output, setOutput] = useState<ExampleOutput>(EXAMPLE_OUTPUTS[0]);
  const lovelace = minAdaLovelace(output.bytes, BigInt(rate));
  return (
    <>
      <OutputPicker value={output} onChange={setOutput} />
      <Result
        sentence={`${capitalize(output.phrase)} (${output.bytes} bytes) must hold at least ${lovelaceText(lovelace)}. You get it back when you spend the output.`}
        assumptions={[
          `The minimum is (160 + the output's size in bytes) times ${n0(rate)} lovelace per byte.`,
          `These examples use typical output sizes: ${EXAMPLE_OUTPUTS.map((o) => `${o.bytes} bytes for ${o.phrase}`).join(', ')}. Yours can be larger, for example with long token names.`,
        ]}
      />
    </>
  );
}

const delegationScale = logScale(DELEGATION_MIN, DELEGATION_MAX);

function SaturationCalc({ supplyAda, k, epoch }: { supplyAda: number; k: number; epoch?: number }) {
  const [stake, setStake] = useState(DELEGATION_DEFAULT);
  const point = saturationPointAda(supplyAda, k);
  const above = stake > point;
  return (
    <>
      <Slider label="Pool stake" value={stake} valueText={`${n0(stake)} ada`} min={DELEGATION_MIN} max={DELEGATION_MAX} scale={delegationScale} onChange={setStake} />
      <Result
        sentence={`Pools saturate at about ${approxAda(point)}. A pool with ${n0(stake)} ada is ${above ? 'above' : 'below'} the saturation point${above ? ', so the stake beyond it earns no extra rewards' : ''}.`}
        assumptions={[
          `Saturation point = supply divided by k (${n0(k)}), with the supply of ${potsText(epoch)}.`,
          'The supply grows as rewards leave the reserves, so the point moves a little every epoch.',
        ]}
      />
    </>
  );
}

function RewardCalc(p: Pots & Model) {
  const [stake, setStake] = useState(DELEGATION_DEFAULT);
  const point = saturationPointAda(p.supplyAda, p.k);
  const yearly = maxPool(stake, 0, p.k, p.a0, p.supplyAda) * pot(p, p) * EPOCHS_PER_YEAR;
  const above = stake > point;
  return (
    <>
      <Slider label="Your delegation" value={stake} valueText={`${n0(stake)} ada`} min={DELEGATION_MIN} max={DELEGATION_MAX} scale={delegationScale} onChange={setStake} />
      <Result
        sentence={`Delegating ${n0(stake)} ada earns about ${approxAda(yearly)} a year before pool fees.${above ? ` Above the saturation point of about ${approxAda(point)} a pool earns nothing extra, so this is capped there.` : ''}`}
        assumptions={[
          'Your stake is the only stake in the pool, and the pool has no pledge. It makes every block it is scheduled to make.',
          "Rewards are shown before the pool's fixed cost and margin.",
          `The estimate uses ${percentText(p.rho)} of the reserves per epoch and leaves out transaction fees. The treasury takes ${percentText(p.tau)} of this before staking rewards are paid.`,
          `Reserves and supply of ${potsText(p.epoch)}, with k ${n0(p.k)} and pledge influence ${p.a0} in force.`,
        ]}
      />
    </>
  );
}

const poolDelegationScale = logScale(DELEGATION_MIN, EXAMPLE_POOL_STAKE_ADA);

function MinPoolCostCalc(p: Pots & Model & { minPoolCostAda: number }) {
  const [stake, setStake] = useState(DELEGATION_DEFAULT);
  const yearly = (yearlyReturnAfterCostPer10kAda(p, p, p.minPoolCostAda, EXAMPLE_POOL_STAKE_ADA) * stake) / 10_000;
  return (
    <>
      <Slider label="Your delegation" value={stake} valueText={`${n0(stake)} ada`} min={DELEGATION_MIN} max={EXAMPLE_POOL_STAKE_ADA} scale={poolDelegationScale} onChange={setStake} />
      <Result
        sentence={`Delegating ${n0(stake)} ada to a pool of ${n0(EXAMPLE_POOL_STAKE_ADA)} ada earns about ${approxAda(yearly)} a year after the pool takes its fixed cost of ${approxAda(p.minPoolCostAda)} per epoch.`}
        assumptions={[
          `A pool of ${n0(EXAMPLE_POOL_STAKE_ADA)} ada with no pledge and no margin charges the minimum pool cost. It makes every block it is scheduled to make.`,
          'Rewards come from the reserves only. Transaction fees are left out.',
          `Reserves and supply of ${potsText(p.epoch)}, with the reward parameters in force.`,
        ]}
      />
    </>
  );
}

const pledgeScale = logScale(1000, PLEDGE_MAX, true);

function PledgeCalc(p: Model & { supplyAda: number; epoch?: number }) {
  const [pledge, setPledge] = useState(PLEDGE_DEFAULT);
  const bonus = pledgeBonusPercent(p, p, EXAMPLE_POOL_STAKE_ADA, pledge);
  return (
    <>
      <Slider label="Pledge" value={pledge} valueText={`${n0(pledge)} ada`} min={0} max={PLEDGE_MAX} scale={pledgeScale} onChange={setPledge} />
      <Result
        sentence={`A pool of ${n0(EXAMPLE_POOL_STAKE_ADA)} ada with a pledge of ${n0(pledge)} ada earns about ${bonus.toLocaleString('en-US', { maximumFractionDigits: 2 })}% more rewards than the same pool without pledge.`}
        assumptions={[
          `A pool of ${n0(EXAMPLE_POOL_STAKE_ADA)} ada stays below the saturation point. It makes every block it is scheduled to make.`,
          `Pledge influence ${p.a0} and k ${n0(p.k)} in force, with the supply of ${potsText(p.epoch)}.`,
        ]}
      />
    </>
  );
}

export default function EffectCalculator(props: EffectCalculatorProps) {
  let body: ReactNode;
  switch (props.kind) {
    case 'fee':
      body = <FeeCalc a={props.a} b={props.b} />;
      break;
    case 'refScript':
      body = <RefScriptCalc costPerByte={props.costPerByte} />;
      break;
    case 'minUtxo':
      body = <MinUtxoCalc rate={props.rate} />;
      break;
    case 'saturation':
      body = <SaturationCalc supplyAda={props.supplyAda} k={props.k} epoch={props.epoch} />;
      break;
    case 'reward':
      body = <RewardCalc {...props} />;
      break;
    case 'minPoolCost':
      body = <MinPoolCostCalc {...props} />;
      break;
    case 'pledge':
      body = <PledgeCalc {...props} />;
      break;
  }
  return <div className="calc">{body}</div>;
}
