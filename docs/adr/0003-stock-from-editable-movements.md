# 0003. Stock from editable Movements

- Status: accepted
- Date: 2026-12-26

## Context

The API records Receipts and Write-offs of Products and shows the current Stock. Stock must never be negative. Workers make typing mistakes and need to fix a recorded Movement. The shop also needs to see who recorded what. There is one warehouse, a small data volume, and one API instance on SQLite (ADR-0001).

## Decision

- Stock is not stored. It is calculated from the Movements of the Product: Receipts minus Write-offs.
- Any Worker can change the quantity and the comment of a Movement. Its Product and type cannot change, and a Movement cannot be deleted. An opposite Movement fixes these mistakes.
- Each change is a Correction. It keeps the earlier quantity and comment, the Worker who made the change, and the time. The author of the Movement does not change.
- Stock must not be negative after any Movement in the history, in the order in which the Movements were recorded. A new Movement or a Correction that breaks this rule is rejected.
- The check and the write run in one database transaction.
- Quantities are stored as integer thousandths of the Unit (1.5 kg is 1500). The API uses normal numbers with up to three decimal places. Pieces are whole numbers.
- The Unit of a Product can change even if the Product has Movements. Recorded quantities are not converted. A change to pieces is rejected if a Movement or a Correction of the Product holds a fractional quantity.

## Considered options

- **Immutable Movements, fixed only by an opposite Movement.** Rejected: a typing mistake would stay in the history as two false Movements.
- **Editable Movements that keep only the last editor.** Rejected: the earlier quantity would be lost, and it matters when goods are missing.
- **Stock stored as a number on the Product.** Rejected: it can drift from the history, and each Correction would have to update it too.
- **Check only the current Stock.** Rejected: a Correction could make the Stock of a past day negative, which cannot be true.
- **Floating-point quantities.** Rejected: sums get rounding errors.

## Consequences

- Stock always agrees with the history.
- A valid Correction can be rejected because of a later Write-off. The Worker must then fix the other Movement first.
- Reading Stock gets slower as Movements grow. If this becomes a problem, we add a stored total.
- The SQLite adapter runs transactions one at a time, so two parallel Write-offs cannot make Stock negative. If we move to PostgreSQL, this needs explicit locking or serializable isolation.
- A wrong change of Unit silently changes the meaning of the whole history of the Product. Unit changes are not recorded.
