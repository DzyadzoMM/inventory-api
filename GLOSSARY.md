# Inventory

Inventory API for a small shop: warehouse stock and the people who manage it.

## Access

**Worker**:
A person who works in the warehouse and has an account in the API.
_Avoid_: User, employee, account

**Session**:
A period during which a Worker is signed in on one device. It starts at login and ends at logout or when it expires.
_Avoid_: Login, token
