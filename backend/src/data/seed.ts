import type { DatabaseSync } from 'node:sqlite';

type Item = [name: string, category: string, price: number, options?: { qty?: number; finalSale?: boolean }];

interface SeedOrder {
  id: string;
  status: 'processing' | 'shipped' | 'delivered';
  placedDaysAgo: number;
  deliveredDaysAgo?: number;
  items: Item[];
}

interface SeedCustomer {
  name: string;
  /** Shown in the demo sign-in list so reviewers know what each customer exercises. */
  scenario: string;
  flagged?: boolean;
  orders: SeedOrder[];
}

const delivered = (id: string, deliveredDaysAgo: number, items: Item[]): SeedOrder => ({
  id,
  status: 'delivered',
  placedDaysAgo: deliveredDaysAgo + 4,
  deliveredDaysAgo,
  items,
});

/** 15 synthetic customers. Dates are relative to seeding time, so the scenarios stay valid. */
const CUSTOMERS: SeedCustomer[] = [
  { name: 'Amara Okafor', scenario: 'Recent delivery', orders: [delivered('ORD-1001', 6, [['Wireless Headphones', 'Electronics', 129], ['USB-C Cable', 'Electronics', 14.5]])] },
  { name: 'Liam Carter', scenario: 'Outside the refund window', orders: [delivered('ORD-1002', 47, [['Espresso Machine', 'Kitchen', 249]])] },
  { name: 'Sofia Reyes', scenario: 'Final sale item', orders: [delivered('ORD-1003', 5, [['Clearance Winter Coat', 'Apparel', 89, { finalSale: true }], ['Wool Scarf', 'Apparel', 35]])] },
  { name: 'Noah Kim', scenario: 'High-value order', orders: [delivered('ORD-1004', 9, [['14" Laptop', 'Electronics', 1299]])] },
  { name: 'Priya Nair', scenario: 'Many recent refunds', orders: [delivered('ORD-1005', 4, [['Running Shoes', 'Footwear', 110]]), delivered('ORD-0905', 40, [['Yoga Mat', 'Fitness', 45], ['Dumbbell Set', 'Fitness', 95], ['Water Bottle', 'Fitness', 25]])] },
  { name: 'Ethan Brooks', scenario: 'Order still in transit', orders: [{ id: 'ORD-1006', status: 'shipped', placedDaysAgo: 5, items: [['Standing Desk', 'Furniture', 420]] }] },
  { name: 'Chloe Dubois', scenario: 'Recorded as delivered', orders: [delivered('ORD-1007', 3, [['Ceramic Vase', 'Home', 68]])] },
  { name: 'Marcus Johnson', scenario: 'Account under review', flagged: true, orders: [delivered('ORD-1008', 8, [['Smart Watch', 'Electronics', 279], ['Watch Strap', 'Electronics', 29]])] },
  { name: 'Yuki Tanaka', scenario: 'Change of mind', orders: [delivered('ORD-1009', 12, [['Board Game', 'Toys', 54], ['Puzzle Set', 'Toys', 22, { qty: 2 }]])] },
  { name: 'Fatima Al-Sayed', scenario: 'Two items that together exceed $500', orders: [delivered('ORD-1010', 7, [['Air Purifier', 'Home', 320], ['Robot Vacuum', 'Home', 290]])] },
  { name: 'Daniel Novak', scenario: 'Last day of the refund window', orders: [delivered('ORD-1011', 30, [['Mechanical Keyboard', 'Electronics', 145]])] },
  { name: 'Grace Mensah', scenario: 'Recent shoe order', orders: [delivered('ORD-1012', 2, [['Leather Boots, size 39', 'Footwear', 175]])] },
  { name: 'Oliver Smith', scenario: 'Item costs exactly $500', orders: [delivered('ORD-1013', 10, [['Office Chair', 'Furniture', 500]])] },
  { name: 'Isabella Rossi', scenario: 'New order plus an older one', orders: [{ id: 'ORD-1014', status: 'processing', placedDaysAgo: 1, items: [['Desk Lamp', 'Home', 59]] }, delivered('ORD-0914', 75, [['Throw Blanket', 'Home', 42]])] },
  { name: 'Samuel Adeyemi', scenario: 'Earlier request was denied', orders: [delivered('ORD-1015', 11, [['Bluetooth Speaker', 'Electronics', 85], ['Phone Stand', 'Electronics', 19]])] },
];

/** Past requests, so history-based rules and the dashboard have something to work with. */
const HISTORY: { itemId: string; daysAgo: number; status: 'approved' | 'denied' | 'escalated'; reason: string; ruleId: string; decisionReason: string; messages: [role: 'customer' | 'assistant', body: string][] }[] = [
  ...['ORD-0905-1', 'ORD-0905-2', 'ORD-0905-3'].map((itemId, i) => ({
    itemId,
    daysAgo: 34 - i * 3,
    status: 'approved' as const,
    reason: 'damaged',
    ruleId: 'R11',
    decisionReason: 'Damaged, defective or incorrect item: Reason "damaged".',
    messages: [
      ['customer', 'This arrived damaged.'],
      ['assistant', 'Hi Priya, your refund is approved and will go back to your original payment method within 5 to 10 business days.'],
    ] as ['customer' | 'assistant', string][],
  })),
  {
    itemId: 'ORD-1015-1',
    daysAgo: 6,
    status: 'denied',
    reason: 'changed_mind',
    ruleId: 'R10',
    decisionReason: 'Opened item: Reason "changed_mind", item condition "opened".',
    messages: [
      ['customer', "I've used it for a few days and I don't like the sound."],
      ['assistant', "Hi Samuel, I'm sorry, but opened items cannot be refunded for a change of mind."],
    ],
  },
  {
    itemId: 'ORD-1008-1',
    daysAgo: 1,
    status: 'escalated',
    reason: 'defective',
    ruleId: 'R4',
    decisionReason: 'Account review: Risk flag: yes. Approved refunds in last 90 days: 0 (limit 3).',
    messages: [
      ['customer', 'The watch stopped charging after two days.'],
      ['assistant', 'Hi Marcus, a support specialist will review this request. Their update will appear right here in this chat.'],
    ],
  },
];

export function seed(db: DatabaseSync, now = new Date()): void {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const addCustomer = db.prepare('INSERT INTO customers (id, name, email, flagged, scenario) VALUES (?, ?, ?, ?, ?)');
  const addOrder = db.prepare('INSERT INTO orders (id, customer_id, status, placed_at, delivered_at) VALUES (?, ?, ?, ?, ?)');
  const addItem = db.prepare('INSERT INTO order_items (id, order_id, name, category, price_cents, quantity, final_sale) VALUES (?, ?, ?, ?, ?, ?, ?)');

  CUSTOMERS.forEach((customer, index) => {
    const customerId = `CUS-${String(index + 1).padStart(3, '0')}`;
    const email = `${customer.name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`;
    addCustomer.run(customerId, customer.name, email, customer.flagged ? 1 : 0, customer.scenario);
    for (const order of customer.orders) {
      addOrder.run(order.id, customerId, order.status, daysAgo(order.placedDaysAgo), order.deliveredDaysAgo === undefined ? null : daysAgo(order.deliveredDaysAgo));
      order.items.forEach(([name, category, price, options], i) => {
        addItem.run(`${order.id}-${i + 1}`, order.id, name, category, Math.round(price * 100), options?.qty ?? 1, options?.finalSale ? 1 : 0);
      });
    }
  });

  const addRequest = db.prepare(`
    INSERT INTO refund_requests (id, customer_id, item_id, status, amount_cents, reason, rule_id, decision_reason, ai_summary, ai_mode, created_at, updated_at)
    SELECT ?, o.customer_id, i.id, ?, i.price_cents * i.quantity, ?, ?, ?, 'Historical request from the sample data.', 'seed', ?, ?
    FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = ?`);
  const addMessage = db.prepare('INSERT INTO messages (request_id, role, body, created_at) VALUES (?, ?, ?, ?)');
  const addEvent = db.prepare('INSERT INTO audit_events (request_id, type, summary, created_at) VALUES (?, ?, ?, ?)');
  HISTORY.forEach((h, index) => {
    const id = `RF-SAMPLE${index + 1}`;
    const at = daysAgo(h.daysAgo);
    addRequest.run(id, h.status, h.reason, h.ruleId, h.decisionReason, at, at, h.itemId);
    for (const [role, body] of h.messages) addMessage.run(id, role, body, at);
    addEvent.run(id, 'seeded', 'Created by the sample data, not by a live request', at);
  });
}
