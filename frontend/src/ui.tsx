import {
  AirVent, Armchair, Blocks, Cable, Check, CircleHelp, Clock, Coffee, Dices, Dumbbell, Flower2, Footprints, GlassWater,
  Headphones, Keyboard, Lamp, Laptop, LoaderCircle, Package, Puzzle, Shirt, Smartphone, Speaker, UserRound, Watch, X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import type { Message, Status } from './api';
import { formatUsd } from './lib';

/** First match wins, so more specific words come first. */
const PRODUCT_ICONS: [RegExp, LucideIcon][] = [
  [/headphone/i, Headphones],
  [/cable/i, Cable],
  [/espresso|coffee/i, Coffee],
  [/coat|scarf|blanket/i, Shirt],
  [/laptop/i, Laptop],
  [/shoe|boot/i, Footprints],
  [/dumbbell|yoga/i, Dumbbell],
  [/bottle/i, GlassWater],
  [/watch/i, Watch],
  [/puzzle/i, Puzzle],
  [/game/i, Dices],
  [/purifier/i, AirVent],
  [/vacuum/i, Blocks],
  [/keyboard/i, Keyboard],
  [/chair/i, Armchair],
  [/lamp/i, Lamp],
  [/vase/i, Flower2],
  [/speaker/i, Speaker],
  [/phone/i, Smartphone],
];

export function ProductTile({ name, large }: { name: string; large?: boolean }) {
  const Icon = PRODUCT_ICONS.find(([pattern]) => pattern.test(name))?.[1] ?? Package;
  return (
    <span className={large ? 'tile large' : 'tile'} aria-hidden="true">
      <Icon strokeWidth={1.5} />
    </span>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 9h8.500a4.500 4.500 0 0 1 0 9H10M7 9l3.500-3.500M7 9l3.500 3.500" />
      </svg>
      Refund Desk
    </span>
  );
}

const STATUS: Record<Status, [label: string, icon: LucideIcon]> = {
  processing: ['Checking', LoaderCircle],
  needs_info: ['Needs info', CircleHelp],
  approved: ['Approved', Check],
  denied: ['Denied', X],
  escalated: ['Escalated', Clock],
};

export function StatusBadge({ status }: { status: Status }) {
  const [label, Icon] = STATUS[status];
  return (
    <span className={`badge ${status}`}>
      <Icon aria-hidden="true" strokeWidth={2.500} />
      {label}
    </span>
  );
}

const SENDER: Record<Message['role'], string> = {
  customer: 'Customer',
  assistant: 'Refund assistant',
  agent: 'Support specialist',
};

interface BubbleProps {
  messages: Pick<Message, 'id' | 'role' | 'body'>[];
  customerLabel?: string;
}

export function Conversation({ messages, customerLabel = SENDER.customer }: BubbleProps) {
  return messages.map((m) => (
    <div key={m.id} className={`bubble ${m.role}`}>
      <span className="sender">
        {m.role === 'agent' && <UserRound aria-hidden="true" />}
        {m.role === 'customer' ? customerLabel : SENDER[m.role]}
      </span>
      <p>{m.body}</p>
    </div>
  ));
}

interface ReceiptProps {
  item: string;
  orderId: string;
  amountCents: number;
  reference: string;
  approvedBy: string;
}

/** The moment customers care about, so it is the one bright object in a dark interface. */
export function Receipt({ item, orderId, amountCents, reference, approvedBy }: ReceiptProps) {
  return (
    <section className="receipt" aria-label="Refund approved">
      <header>
        <span className="stamp"><Check aria-hidden="true" strokeWidth={3} /></span>
        <div>
          <h3>Refund approved</h3>
          <p>{approvedBy}</p>
        </div>
      </header>
      <p className="total">{formatUsd(amountCents)}</p>
      <dl>
        <div><dt>Item</dt><dd>{item}</dd></div>
        <div><dt>Order</dt><dd>{orderId}</dd></div>
        <div><dt>Refund to</dt><dd>Original payment method</dd></div>
        <div><dt>Arrives in</dt><dd>5 to 10 business days</dd></div>
        <div><dt>Reference</dt><dd>{reference}</dd></div>
      </dl>
    </section>
  );
}

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

/** Native <dialog>: focus trapping, Escape and the inert background come from the browser. */
export function Dialog({ title, onClose, children, wide }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog wide' : 'dialog'}
      aria-labelledby="dialog-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog-body">
        <header>
          <h2 id="dialog-title">{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close"><X /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
