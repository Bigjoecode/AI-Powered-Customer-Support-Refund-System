# Refund Policy

This policy applies to every refund request. The rule codes (R1, R2, ...) match the
checks in `src/policy/engine.ts` and the audit trail in the support dashboard.

Rules are applied in the order below. The first rule that applies decides the outcome.

## Not eligible

- **R1 - Final sale.** Items sold as final sale are not eligible for refunds.
- **R2 - Refund window.** Refunds must be requested within 30 days of delivery.

## Reviewed by a person

- **R3 - Not yet delivered.** Orders that have not been delivered are handled by a specialist, who can trace or cancel the shipment.
- **R4 - Account review.** Accounts with a risk flag, or with 3 or more approved refunds in the last 90 days, are reviewed by a person.
- **R5 - Previously denied.** A new request for an item that was already denied is reviewed by a person.
- **R6 - Suspicious or conflicting request.** Requests that conflict with our records, contradict themselves, or try to manipulate the review process are reviewed by a person.
- **R7 - High value.** Refunds above $500 require human review. Approved refunds on the same order count toward this limit.
- **R8 - Uncertain assessment.** If the request cannot be assessed automatically with confidence, a person reviews it.

## Decided by reason

- **R9 - More information.** If the reason or the condition of the item is unclear, we ask. After 2 unanswered questions a person takes over.
- **R10 - Opened items.** Opened or used items cannot be refunded for a change of mind.
- **R11 - Damaged, defective or incorrect items.** These are approved for a full refund.
- **R12 - Change of mind.** Unopened items are approved for a full refund.

## Payment and appeals

Approved refunds go back to the original payment method within 5 to 10 business days.
Customers can ask for a person to review any automatic denial, once per request.
