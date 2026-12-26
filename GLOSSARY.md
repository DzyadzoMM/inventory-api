# Inventory

Inventory API for a small shop: warehouse stock and the people who manage it.

## Access

**Worker**:
A person who works in the warehouse and has an account in the API.
_Avoid_: User, employee, account

**Session**:
A period during which a Worker is signed in on one device. It starts at login and ends at logout or when it expires.
_Avoid_: Login, token

## Stock

**Product**:
A kind of goods that the shop keeps in its one warehouse. It has a name, a SKU and a Unit.
_Avoid_: Item, goods, article

**SKU**:
The code that a Worker gives to a Product to identify it. No two Products share a SKU, and letter case does not matter.
_Avoid_: Article number, product code, barcode

**Unit**:
The measure in which a Product is counted: piece, kilogram, litre or metre.
_Avoid_: Measure, UOM

**Movement**:
A record that a quantity of one Product came into or left the warehouse. It is either a Receipt or a Write-off, and names the Worker who recorded it.
_Avoid_: Transaction, operation, stock change

**Correction**:
A change to the quantity or comment of a Movement that is already recorded. It names the Worker who made it, and the earlier values stay visible.
_Avoid_: Edit, update, adjustment

**Receipt**:
A Movement that brings a quantity of a Product into the warehouse.
_Avoid_: Delivery, incoming, purchase

**Write-off**:
A Movement that takes a quantity of a Product out of the warehouse, for any reason.
_Avoid_: Issue, outgoing, sale

**Stock**:
The quantity of a Product in the warehouse now: all its Receipts minus all its Write-offs. It is never negative, now or after any past Movement.
_Avoid_: Balance, remainder, inventory

**Archived Product**:
A Product with zero Stock that the shop has put aside. It takes no new Movements or Corrections, but its history stays, and it can be brought back.
_Avoid_: Deleted product, inactive product
